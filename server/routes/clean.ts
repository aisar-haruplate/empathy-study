import { Router, Request, Response } from 'express';
import { ThinkingLevel } from '@google/genai';
import {
  ai,
  extractUpstreamErrorStatus,
  parseRetryDelayMs,
} from '../lib/geminiClient';
import {
  applyEmbeddedCjkGlossary,
  cleanInterviewTranscript,
  countPreservedPronouns,
  countWords,
  DEFAULT_CLEANING_OPTIONS,
  hasExcessiveCjk,
  hasUntranslatedEmbeddedCjk,
  needsEnglishTranslation,
} from '../../src/lib/textCleaning';

export const cleanRouter = Router();
const router = cleanRouter;

// ─────────────────────────────────────────────────────────────────────────────
// Concurrency-1 Paced Translation Queue (4.2s spacing -> safely under 15 RPM)
// + 90s AbortController Per-Chunk Timeout + Automatic 429 Exponential Backoff
// ─────────────────────────────────────────────────────────────────────────────

const TRANSLATION_MIN_INTERVAL_MS = 4200;
const TRANSLATION_TIMEOUT_MS = 60_000;
const TRANSLATION_CHUNK_MAX_CHARS = 2000;
const MAX_TRANSLATION_RETRIES = 3;

let translationQueueTail: Promise<void> = Promise.resolve();
let lastTranslationRequestAt = 0;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function enqueuePacedTranslation<T>(fn: () => Promise<T>): Promise<T> {
  const run = translationQueueTail.then(async () => {
    const elapsed = Date.now() - lastTranslationRequestAt;
    if (lastTranslationRequestAt > 0 && elapsed < TRANSLATION_MIN_INTERVAL_MS) {
      await sleep(TRANSLATION_MIN_INTERVAL_MS - elapsed);
    }
    lastTranslationRequestAt = Date.now();
    return fn();
  });
  translationQueueTail = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

function splitPreservingLines(input: string, maxChars = TRANSLATION_CHUNK_MAX_CHARS): string[] {
  const normalized = input.trim();
  if (normalized.length <= maxChars) return [normalized];
  const lines = normalized.split(/\r?\n/);
  const chunks: string[] = [];
  let current = '';
  for (const line of lines) {
    if (line.length > maxChars) {
      if (current) {
        chunks.push(current);
        current = '';
      }
      // Split single oversized paragraph by sentence boundaries
      const sentences = line.split(/(?<=[.!?。！？])\s+/);
      let sBuf = '';
      for (const s of sentences) {
        if (sBuf && sBuf.length + s.length + 1 > maxChars) {
          chunks.push(sBuf);
          sBuf = s;
        } else {
          sBuf = sBuf ? `${sBuf} ${s}` : s;
        }
      }
      if (sBuf) chunks.push(sBuf);
      continue;
    }
    if (current && current.length + line.length + 1 > maxChars) {
      chunks.push(current);
      current = line;
    } else {
      current = current ? `${current}\n${line}` : line;
    }
  }
  if (current) chunks.push(current);
  return chunks.filter((c) => c.trim().length > 0);
}

/**
 * Targeted fallback pass for majority-English notes where gemini-3.5-flash-lite left
 * 1–2 embedded CJK terms (e.g. "馒头", "古灵之") untranslated.
 * Translates each unique bare CJK span via a focused JSON map and replaces it inline
 * without touching any surrounding English text or line breaks.
 */
async function translateEmbeddedCjkSpans(text: string): Promise<string> {
  const withoutBrandGlosses = text.replace(/\([\s\u3400-\u9FFF\uF900-\uFAFF]+\)/g, '');
  const rawSpans = withoutBrandGlosses.match(/[\u4E00-\u9FFF\u3400-\u4DBF]+/g) || [];
  const uniqueSpans = Array.from(new Set(rawSpans));
  if (uniqueSpans.length === 0) return text;

  const spanPrompt = `Translate each Chinese word or brand name below into clean English for a Malaysian food & nutrition empathy study.
RULES:
- Output ONLY clean English or the standard romanized proper noun—NEVER add parenthetical glosses or keep Chinese characters in brackets.
- Preserve Malaysian food/TCM proper nouns cleanly (e.g., "馒头": "Mantou", "古灵之": "Gu Ling Zhi").
- Return ONLY a valid JSON object mapping each exact Chinese term to its clean English replacement.

TERMS:
${JSON.stringify(uniqueSpans)}

CONTEXT EXCERPT:
${text.slice(0, 1200)}`;

  const models = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-2.5-flash'] as const;
  for (const modelName of models) {
    try {
      const mappingJson = await enqueuePacedTranslation(async () => {
        const controller = new AbortController();
        let timeoutId: ReturnType<typeof setTimeout> | undefined;
        const isGemini25 = modelName.startsWith('gemini-2.5');
        const reqPromise = ai.models.generateContent({
          model: modelName,
          contents: spanPrompt,
          config: isGemini25
            ? {
                responseMimeType: 'application/json',
                abortSignal: controller.signal,
              }
            : {
                responseMimeType: 'application/json',
                thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
                abortSignal: controller.signal,
              },
        });
        const timeoutPromise = new Promise<never>((_, reject) => {
          timeoutId = setTimeout(() => {
            controller.abort();
            reject(new Error(`Embedded CJK span translation timed out (${modelName}).`));
          }, TRANSLATION_TIMEOUT_MS);
        });
        try {
          const response: any = await Promise.race([reqPromise, timeoutPromise]);
          return (response.text || '').trim();
        } finally {
          if (timeoutId) clearTimeout(timeoutId);
        }
      });

      const cleanedJson = mappingJson
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();
      const mapObj: Record<string, string> = JSON.parse(cleanedJson);

      let updated = text;
      // Replace longest spans first, skipping spans already inside parentheses like "(古灵之)"
      const sortedTerms = uniqueSpans.sort((a, b) => b.length - a.length);
      for (const term of sortedTerms) {
        const replacement = String(mapObj[term] || '').trim();
        if (!replacement || replacement === term) continue;
        const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        updated = updated.replace(new RegExp(`(?<!\\()${escaped}(?!\\))`, 'g'), replacement);
      }
      return applyEmbeddedCjkGlossary(updated);
    } catch (err: any) {
      console.warn(`[Embedded CJK Pass] ${modelName} failed:`, err?.message || err);
    }
  }

  return applyEmbeddedCjkGlossary(text);
}

async function invokePureTranslationChunk(chunk: string): Promise<string> {
  const systemInstruction =
    'You are an expert Malaysian market-research translator. Translate all Malay, Manglish, Mandarin, Cantonese, Hokkien, Tamil, and code-switched phrases completely into fluent, natural English while preserving exact meaning, timestamps (e.g., [00:12]), speaker labels (e.g., Interviewer:, Participant:), line breaks, and paragraph separators. STRICT ZERO-GLOSSING RULE: Never output mixed bilingual text or inline parenthetical word-by-word translations like "suka (like)", "Anak (Child)", "Berapa tahun anak (How old is the child)?", or "Ya (Yes)"—output ONLY the clean, natural English sentence (e.g., "How old is the child?" / "Yes."). Preserve Malaysian locations, retail store names, and product/TCM proper nouns cleanly without parenthetical glosses (e.g., Jaya Grocer, BioGaia, Yakult, Vitagen, Gu Ling Zhi, Mantou). Translate spoken Malaysian colloquialisms and particles naturally (e.g., "dah besarlah" -> "already grown up", "tak ada lah" -> "none at all", "kadang-kadanglah" -> "sometimes", "ah?" -> "huh?"). Do NOT summarize or omit details.';

  const prompt = `Translate every non-English or code-switched Malaysian utterance below into clean, fluent, natural English WITHOUT summarizing, dropping details, or adding inline parenthetical glosses.

STRICT TRANSLATION RULES:
1. FULL NATURAL ENGLISH OUTPUT: Translate every Malay, Manglish, Mandarin, Cantonese, Hokkien, or Tamil phrase completely into fluent, natural English while keeping exact meaning, pronouns (I, he, she, they, we, you, it, my), negations (no, not), timestamps (e.g., [00:12]), speaker labels (e.g., Interviewer:, Participant:), line breaks, and blank-line separators intact.
2. ZERO INLINE GLOSSING: NEVER output mixed bilingual text or bracketed word-by-word translations such as "suka (like)", "Anak (Child)", "Berapa tahun anak (How old is the child)?", "Ya (Yes)", or "Gu Ling Zhi (古灵之)". Output ONLY the clean English sentence (e.g., "How old is the child?", "Yes.").
3. PRESERVE PROPER NOUNS & PRODUCT NAMES: Keep Malaysian locations, venues, brands, and food/TCM proper nouns intact with proper capitalization and no bracketed glosses (e.g., Jaya Grocer, BioGaia, Yakult, Vitagen, Gu Ling Zhi, Mantou, Danone, Amway, Nutrilite, Sunglo, Emmi, Farmers Union, Fernleaf, Karihome, Epicode, Marigold, Chobani, Milo, Lotus Cheras, Jaya Grocer Elmina Lakeside Mall, AEON Mall Shah Alam, Brem Mall Kepong, Publika).
4. CLEAN MALAYSIAN COLLOQUIALISMS: Translate common spoken particles and shorthand naturally into idiomatic English:
   - "dah besarlah" -> "already grown up"
   - "tak ada lah" / "tak adalah" -> "none at all"
   - "kadang-kadanglah" -> "sometimes"
   - "ah?" -> "huh?"
5. Output ONLY the clean translated English transcript text with no commentary, no explanations, and no markdown fences.

TRANSCRIPT TO TRANSLATE INTO CLEAN NATURAL ENGLISH:
${chunk}`;

  const models = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-2.5-flash'] as const;
  let lastErr: any = null;

  for (let attempt = 0; attempt <= MAX_TRANSLATION_RETRIES; attempt++) {
    const modelName = models[Math.min(attempt, models.length - 1)];
    try {
      const text = await enqueuePacedTranslation(async () => {
        const controller = new AbortController();
        let timeoutId: ReturnType<typeof setTimeout> | undefined;
        const isGemini25 = modelName.startsWith('gemini-2.5');

        const reqPromise = ai.models.generateContent({
          model: modelName,
          contents: prompt,
          config: isGemini25
            ? {
                systemInstruction,
                abortSignal: controller.signal,
              }
            : {
                systemInstruction,
                thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
                abortSignal: controller.signal,
              },
        });

        const timeoutPromise = new Promise<never>((_, reject) => {
          timeoutId = setTimeout(() => {
            controller.abort();
            reject(
              Object.assign(
                new Error(
                  `Translation request timed out after ${Math.round(TRANSLATION_TIMEOUT_MS / 1000)}s (${modelName}).`
                ),
                { status: 504 }
              )
            );
          }, TRANSLATION_TIMEOUT_MS);
        });

        try {
          const response: any = await Promise.race([reqPromise, timeoutPromise]);
          return (response.text || '')
            .replace(/^```(?:txt|text|markdown)?\s*/i, '')
            .replace(/\s*```$/i, '')
            .trim();
        } finally {
          if (timeoutId) clearTimeout(timeoutId);
        }
      });

      if (!text) {
        throw new Error('Translation service returned an empty response.');
      }
      if (hasExcessiveCjk(text, 0.1)) {
        throw Object.assign(
          new Error(
            `Translation output from ${modelName} still contained >10% Chinese characters instead of English.`
          ),
          { status: 502 }
        );
      }

      // If input had CJK characters and the model echoed it unchanged or left bare CJK words
      // (e.g. "馒头", "古灵之") untranslated inside majority-English notes, run targeted CJK span pass
      const chunkHasCjk = /[\u4E00-\u9FFF\u3400-\u4DBF]/.test(chunk);
      if (chunkHasCjk && (text.trim() === chunk.trim() || hasUntranslatedEmbeddedCjk(text))) {
        return await translateEmbeddedCjkSpans(text);
      }
      return text;
    } catch (err: any) {
      lastErr = err;
      const status = extractUpstreamErrorStatus(err);

      // Non-retryable client error (e.g. 400, 403)
      if (status >= 400 && status < 500 && status !== 429) {
        break;
      }

      if (attempt < MAX_TRANSLATION_RETRIES) {
        const backoffMs =
          status === 429
            ? parseRetryDelayMs(err)
            : Math.min(2000 * Math.pow(2, attempt), 15000);
        console.warn(
          `[Translation Queue] Attempt ${attempt + 1}/${MAX_TRANSLATION_RETRIES + 1} (${modelName}) hit ${status}; retrying in ${Math.round(
            backoffMs / 1000
          )}s`
        );
        await sleep(backoffMs);
      }
    }
  }

  throw lastErr || new Error('Translation service failed after retries. Please try again.');
}

async function translateToEnglishIfNeeded(
  text: string,
  force = false
): Promise<{ translatedText: string; usedAi: boolean }> {
  const trimmed = text.trim();
  if (!trimmed || (!force && !needsEnglishTranslation(trimmed))) {
    return { translatedText: trimmed, usedAi: false };
  }

  if (!process.env.GEMINI_API_KEY) {
    throw Object.assign(
      new Error(
        'GEMINI_API_KEY is not configured on the server. Add GEMINI_API_KEY=... to your local .env file and restart the dev server.'
      ),
      { status: 500 }
    );
  }

  const chunks = splitPreservingLines(trimmed, TRANSLATION_CHUNK_MAX_CHARS);
  const results: string[] = [];

  // Strictly sequential (concurrency-1) chunk processing via paced queue
  for (const chunk of chunks) {
    if (!force && !needsEnglishTranslation(chunk)) {
      results.push(chunk);
      continue;
    }
    const translatedChunk = await invokePureTranslationChunk(chunk);
    results.push(translatedChunk);
  }

  return {
    translatedText: results
      .map((r) => r.trim())
      .filter(Boolean)
      .join('\n')
      .trim(),
    usedAi: true,
  };
}

/**
 * 100% Deterministic Step 2 Cleaning Endpoint.
 * Stripping interviewer turns, questions, noise, fillers, and phatics runs purely in TypeScript
 * with ZERO Gemini API calls. Gemini is invoked ONLY when non-English text requires translation.
 */
router.post('/api/clean-data', async (req: Request, res: Response) => {
  req.setTimeout(240000);
  res.setTimeout(240000);
  try {
    const { rawText, quickText, fileName = 'Transcript', options } = req.body;

    if ((!rawText || typeof rawText !== 'string') && (!quickText || typeof quickText !== 'string')) {
      return res.status(400).json({ error: 'Missing rawText or quickText to clean' });
    }

    const cleaningOptions = {
      ...DEFAULT_CLEANING_OPTIONS,
      ...(options && typeof options === 'object' ? options : {}),
    };

    const rawSource =
      typeof rawText === 'string' && rawText.trim()
        ? rawText.trim()
        : String(quickText || '').trim();
    const rawWordCount = countWords(rawSource);

    if (!rawSource) {
      return res.json({
        success: true,
        fileName,
        cleanedText: '',
        rawWordCount,
        cleanedWordCount: 0,
        removedWordsCount: rawWordCount,
        preservedPronounsCount: 0,
        cleaningStats: {
          removedInterviewerTurns: 0,
          removedFillersCount: 0,
          removedPhaticCount: 0,
          removedNoiseTagsCount: 0,
        },
        reductionPercent: rawWordCount > 0 ? 100 : 0,
        usedAiTranslation: false,
        cleanedAt: new Date().toISOString(),
      });
    }

    let sourceForDeterministicClean = rawSource;
    let usedAiTranslation = false;

    // Only call Gemini when translateToEnglish is enabled AND non-English text is detected
    if (cleaningOptions.translateToEnglish !== false && needsEnglishTranslation(rawSource)) {
      try {
        const translated = await translateToEnglishIfNeeded(rawSource);
        sourceForDeterministicClean = translated.translatedText;
        usedAiTranslation = translated.usedAi;
      } catch (translateErr: any) {
        console.error('Gemini translation error in /api/clean-data:', translateErr);
        const status = extractUpstreamErrorStatus(translateErr);
        return res.status(translateErr?.status || status).json({
          error: translateErr?.message || 'Translation service failed. Please retry.',
        });
      }
    }

    // 100% deterministic TypeScript cleaning (speaker labels, interviewer turns, questions, noise, fillers, phatics)
    const deterministicResult = cleanInterviewTranscript(
      sourceForDeterministicClean,
      {
        ...cleaningOptions,
        translateToEnglish: usedAiTranslation ? false : cleaningOptions.translateToEnglish,
      },
      'deterministic'
    );

    const cleanedText = deterministicResult.cleanedText;
    const cleanedWordCount = countWords(cleanedText);

    return res.json({
      success: true,
      fileName,
      cleanedText,
      rawWordCount,
      cleanedWordCount,
      removedWordsCount: Math.max(0, rawWordCount - cleanedWordCount),
      preservedPronounsCount: deterministicResult.preservedPronounsCount,
      cleaningStats: deterministicResult.stats,
      reductionPercent:
        rawWordCount > 0 ? Math.round(((rawWordCount - cleanedWordCount) / rawWordCount) * 100) : 0,
      usedAiTranslation,
      cleanedAt: new Date().toISOString(),
    });
  } catch (err: any) {
    console.error('Clean data error:', err);
    return res.status(500).json({ error: err.message || 'Failed to clean transcript data' });
  }
});

/**
 * Translation-only endpoint with concurrency-1 pacing (4.5s spacing) and 429 Retry-After backoff.
 * Immediately returns English input with ZERO Gemini API calls.
 */
router.post('/api/translate-english', async (req: Request, res: Response) => {
  req.setTimeout(240000);
  res.setTimeout(240000);
  try {
    const { text, fileName = 'Transcript', force = false } = req.body;

    if (!text || typeof text !== 'string') {
      return res.status(400).json({ error: 'Missing text to translate' });
    }

    const { translatedText, usedAi } = await translateToEnglishIfNeeded(text, Boolean(force));

    if (!translatedText) {
      return res.status(502).json({ error: 'Translation returned an empty result. Please retry.' });
    }

    return res.json({
      success: true,
      fileName,
      translatedText,
      wordCount: countWords(translatedText),
      preservedPronounsCount: countPreservedPronouns(translatedText),
      usedAiTranslation: usedAi,
      translatedAt: new Date().toISOString(),
    });
  } catch (err: any) {
    console.error('Translate-english error:', err);
    const status = extractUpstreamErrorStatus(err);
    const isTimeout = /timed out/i.test(err?.message || '');
    return res.status(err?.status || (isTimeout ? 504 : status)).json({
      error: err?.message || 'Failed to translate transcript to English',
    });
  }
});
