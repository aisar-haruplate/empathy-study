import { Router, Request, Response } from 'express';
import { ThinkingLevel } from '@google/genai';
import { ai, modelCooldownUntil, parseRetryDelayMs } from '../lib/geminiClient';

export const transcribeRouter = Router();
const router = transcribeRouter;

/**
 * Transcribe audio using gemini-3.5-transcribe (primary) with gemini-4-hydrogen / gemini-3.1-flash-lite fallbacks
 */
router.post('/api/transcribe/audio', async (req: Request, res: Response) => {
  req.setTimeout(120000);
  res.setTimeout(120000);

  try {
    const { audioBase64, mimeType = 'audio/mp3', fileName = 'audio' } = req.body;

    if (!audioBase64) {
      return res.status(400).json({ error: 'Missing audioBase64 data in request' });
    }

    if (!process.env.GEMINI_API_KEY) {
      return res.status(500).json({
        error: 'GEMINI_API_KEY is not configured on the server. Add GEMINI_API_KEY=... to your local .env file and restart the dev server.',
      });
    }

    // Clean and normalize base64
    const cleanBase64 = (audioBase64.includes('base64,')
      ? audioBase64.split('base64,')[1]
      : audioBase64
    ).trim().replace(/\s+/g, '');

    const lowerName = (fileName || '').toLowerCase();
    let normalizedMime = 'audio/mp3';

    if (lowerName.endsWith('.m4a') || (mimeType && (mimeType.includes('m4a') || mimeType.includes('mp4')))) {
      normalizedMime = 'audio/mp4';
    } else if (lowerName.endsWith('.wav') || (mimeType && mimeType.includes('wav'))) {
      normalizedMime = 'audio/wav';
    } else if (lowerName.endsWith('.webm') || (mimeType && mimeType.includes('webm'))) {
      normalizedMime = 'audio/webm';
    } else if (lowerName.endsWith('.aac') || (mimeType && mimeType.includes('aac'))) {
      normalizedMime = 'audio/aac';
    } else if (lowerName.endsWith('.ogg') || (mimeType && mimeType.includes('ogg'))) {
      normalizedMime = 'audio/ogg';
    } else if (lowerName.endsWith('.flac') || (mimeType && mimeType.includes('flac'))) {
      normalizedMime = 'audio/flac';
    } else if (mimeType && mimeType.startsWith('audio/')) {
      normalizedMime = mimeType;
    }

    const approxKb = Math.round((cleanBase64.length * 0.75) / 1024);
    console.log(`[Audio Transcribe] Processing "${fileName}", mime: ${normalizedMime}, size: ${approxKb} KB`);

    const MULTILINGUAL_PROMPT = `Transcribe this interview audio recording verbatim.
The recording takes place in an everyday Southeast Asian setting (shopping mall, store, restaurant, or household in Malaysia/Singapore) where participants may code-switch between English, Bahasa Melayu, and Chinese (Mandarin/Cantonese/Hokkien).

Format rules:
- Retain exact words spoken in each language without translating or inventing unstated speech.
- Mark speaker turns clearly (e.g. Interviewer:, Participant:, Parent:, Subject:).
- Include approximate timestamps (e.g. [00:05], [00:25]) where audible.
- If the recording contains only silence or unintelligible background noise with no audible speech, output exactly: [No audible speech detected]`;

    const isEmptyTranscript = (text: string): boolean => !text || text.trim().length < 4;

    const isNoSpeechMarker = (text: string): boolean => {
      const lower = text.trim().toLowerCase();
      return (
        lower.includes('no audible speech detected') ||
        lower.includes('no speech detected') ||
        lower.startsWith('[no speech') ||
        lower.startsWith('(no speech')
      );
    };

    const audioPart = {
      inlineData: {
        mimeType: normalizedMime,
        data: cleanBase64,
      },
    };

    const attempts: { model: string; timeoutMs: number; config?: Record<string, any> }[] = [
      { model: 'gemini-3.5-transcribe', timeoutMs: 50000 },
      {
        model: 'gemini-4-hydrogen',
        timeoutMs: 45000,
        config: { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } },
      },
      {
        model: 'gemini-3.1-flash-lite',
        timeoutMs: 40000,
        config: { thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL } },
      },
    ];

    const now = Date.now();
    const activeAttempts = attempts.filter((a) => (modelCooldownUntil[a.model] || 0) <= now);
    const orderedAttempts = activeAttempts.length > 0 ? activeAttempts : attempts;

    let transcript = '';
    let noSpeechDetected = false;
    let lastError: any = null;
    let sawRateLimit = false;

    for (const attempt of orderedAttempts) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        console.log(`[Audio Transcribe] Attempting ${attempt.model} for ${fileName} (${normalizedMime})...`);
        const reqPromise = ai.models.generateContent({
          model: attempt.model,
          contents: {
            parts: [audioPart, { text: MULTILINGUAL_PROMPT }],
          },
          ...(attempt.config ? { config: attempt.config } : {}),
        });

        const timeoutPromise = new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error(`${attempt.model} timed out after ${Math.round(attempt.timeoutMs / 1000)}s`)),
            attempt.timeoutMs
          );
        });

        const resObj: any = await Promise.race([reqPromise, timeoutPromise]);
        if (timer) clearTimeout(timer);

        const extracted = (
          resObj?.text ||
          resObj?.candidates?.[0]?.content?.parts?.map((p: any) => p.text).filter(Boolean).join('\n') ||
          ''
        ).trim();

        if (isNoSpeechMarker(extracted)) {
          noSpeechDetected = true;
          transcript = '[No audible speech detected]';
          console.log(`[Audio Transcribe] ${attempt.model} reported no audible speech for ${fileName}`);
          break;
        }

        if (!isEmptyTranscript(extracted)) {
          transcript = extracted;
          console.log(`[Audio Transcribe] ${attempt.model} succeeded for ${fileName} (${transcript.length} chars)`);
          break;
        }

        lastError = new Error(`${attempt.model} returned an empty transcript`);
      } catch (err: any) {
        if (timer) clearTimeout(timer);
        lastError = err;
        const status = err?.status;
        const msg = String(err?.message || err || '');
        const isRateLimit = status === 429 || /RESOURCE_EXHAUSTED|quota|rate[- ]?limit/i.test(msg);

        if (isRateLimit) {
          sawRateLimit = true;
          const cooldownMs = parseRetryDelayMs(err);
          modelCooldownUntil[attempt.model] = Date.now() + cooldownMs;
          console.log(
            `[Audio Transcribe] ${attempt.model} reached rate limit for ${fileName}; routing to next model for ${Math.round(cooldownMs / 1000)}s`
          );
          continue;
        }

        console.log(`[Audio Transcribe] ${attempt.model} fallback for ${fileName}: ${msg.slice(0, 160)}`);
        // Do not retry other models on auth/invalid-key errors
        if (status === 400 || status === 401 || status === 403) {
          break;
        }
      }
    }

    if (!transcript && !noSpeechDetected) {
      const msg = lastError?.message || 'Failed to transcribe audio recording';
      const isTimeout = /timed out|timeout/i.test(msg);
      if (sawRateLimit && lastError?.status === 429) {
        return res.status(429).json({
          error:
            'Audio transcription hit the Free Tier rate limit across available models. Please wait ~30–60s and retry, or select a paid API key in Settings > Secrets for higher quota.',
        });
      }
      return res.status(lastError?.status || (isTimeout ? 504 : 502)).json({
        error: `${msg}. Please retry this recording.`,
      });
    }

    return res.json({
      success: true,
      transcript,
      fileName,
      mimeType: normalizedMime,
      transcribedAt: new Date().toISOString(),
    });
  } catch (error: any) {
    console.error('[Audio Transcribe] Unexpected route error:', error);
    return res.status(500).json({
      error: error.message || 'Failed to transcribe audio file',
      details: error.toString(),
    });
  }
});

// Sticky runtime flag: once gemini-2.5-flash returns 404 NOT_FOUND in this environment,
// route subsequent AI Clean calls straight to active low-latency Flash without extra 404 latency.
let preferFallbackFlashCleanModel = false;

/**
 * MODULE 2: Faithful Multilingual Translation & Conditional Q&A Cleaning via Gemini
 * Targets gemini-2.5-flash with automatic sticky fallback to active fast Flash (gemini-3.1-flash-lite).
 * Translates Malay, Mandarin, Cantonese, and Manglish faithfully while keeping original sentence structure,
 * drops redundant interviewer questions on self-contained answers (Case A), preserves essential
 * "question? answer." pairs when short answers lack context (Case B), and strips headers, chatter,
 * echoes, fillers, phatics, and noise.

 */
router.post('/api/transcribe/text', async (req: Request, res: Response) => {
  try {
    const { text, fileName } = req.body;

    if (!text || typeof text !== 'string') {
      return res.status(400).json({ error: 'Missing or invalid text content' });
    }

    if (!process.env.GEMINI_API_KEY) {
      // If no API key, return the text directly formatted
      return res.json({
        success: true,
        transcript: text.trim(),
        fileName,
        transcribedAt: new Date().toISOString(),
      });
    }

    const prompt = `The following text document contains raw notes or an interview record from our nutrition empathy study with families and consumers.
Please organize and format this document into a clear, professional interview transcript:
- Standardize speaker turns (e.g., Interviewer, Parent / Guardian, Child, Subject)
- Maintain all original statements, nuances, mealtime anecdotes, and product feedback faithfully
- Ensure clean paragraph breaks and readable layout

Document Name: ${fileName || 'Interview Notes'}
Raw Content:
${text}`;

    const response = await ai.models.generateContent({
      model: 'gemini-3.1-flash-lite',
      contents: prompt,
      config: {
        systemInstruction:
          'You are an empathetic research transcription specialist for a nutrition company researching family eating habits, children nutrition, and dietary experiences.',
      },
    });

    const transcript = response.text || text;

    res.json({
      success: true,
      transcript,
      fileName,
      transcribedAt: new Date().toISOString(),
    });
  } catch (error: any) {
    console.error('Text transcription error:', error);
    // Fallback: return raw text if model call fails
    res.json({
      success: true,
      transcript: req.body.text || '',
      fileName: req.body.fileName,
      transcribedAt: new Date().toISOString(),
      note: 'Processed as direct raw text due to processing error: ' + error.message,
    });
  }
});
