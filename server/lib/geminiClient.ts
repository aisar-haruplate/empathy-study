import { GoogleGenAI, ThinkingLevel } from '@google/genai';

/**
 * Centralized server-side Google GenAI client.
 * GEMINI_API_KEY is read strictly from process.env on the server and never exposed to Vite.
 */
export const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

/**
 * Shared 429 rate-limit cooldown tracker per model (e.g., gemini-3.5-transcribe Free Tier caps).
 */
export const modelCooldownUntil: Record<string, number> = {};

export function parseRetryDelayMs(err: any): number {
  const msg = String(err?.message || err || '');
  const retryMatch =
    msg.match(/Please retry in ([\d.]+)s/i) || msg.match(/"retryDelay"\s*:\s*"(\d+)s"/i);
  if (retryMatch) {
    const secs = parseFloat(retryMatch[1]);
    if (Number.isFinite(secs) && secs > 0) {
      return Math.min(Math.ceil(secs * 1000) + 1000, 90000);
    }
  }
  return 45000;
}

export function extractUpstreamErrorStatus(err: any): number {
  const msg = String(err?.message || err || '');
  const status = Number(err?.status || err?.code || 0);
  if (status === 504 || err?.name === 'AbortError' || /timed out|timeout|aborted/i.test(msg)) return 504;
  if (status === 429 || /RESOURCE_EXHAUSTED|429|quota/i.test(msg)) return 429;
  if (status === 403 || /PERMISSION_DENIED|API_KEY_INVALID/i.test(msg)) return 403;
  if (status === 400) return 400;
  return 502;
}

export function parseJsonResponseText(rawText: string): any {
  try {
    return JSON.parse(rawText);
  } catch {
    let cleaned = rawText.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
      cleaned = cleaned.substring(firstBrace, lastBrace + 1);
    }
    cleaned = cleaned.replace(/,\s*([\]}])/g, '$1');
    return JSON.parse(cleaned);
  }
}

export interface StructuredJsonOptions {
  thinkingLevel?: ThinkingLevel;
  timeoutMs?: number;
  maxOutputTokens?: number;
}

export function resolveThinkingLevelForModel(
  model: string,
  requested: ThinkingLevel
): ThinkingLevel {
  // Only flash-lite models accept ThinkingLevel.MINIMAL; clamp non-flash-lite fallbacks (e.g. gemini-4-hydrogen) to LOW to avoid 400 INVALID_ARGUMENT
  if (requested === ThinkingLevel.MINIMAL && !/flash-lite/i.test(model)) {
    return ThinkingLevel.LOW;
  }
  return requested;
}

export async function generateStructuredJsonWithFallback(
  prompt: string,
  responseSchema: any,
  options?: StructuredJsonOptions
): Promise<any> {
  const thinkingLevel = options?.thinkingLevel ?? ThinkingLevel.MINIMAL;
  const timeoutMs = options?.timeoutMs ?? 15_000;
  const maxOutputTokens = options?.maxOutputTokens ?? 8192;
  const deadline = Date.now() + timeoutMs;

  const candidates: Array<{ model: string; thinkingLevel: ThinkingLevel }> = [
    { model: 'gemini-3.5-flash-lite', thinkingLevel: resolveThinkingLevelForModel('gemini-3.5-flash-lite', thinkingLevel) },
    { model: 'gemini-3.1-flash-lite', thinkingLevel: resolveThinkingLevelForModel('gemini-3.1-flash-lite', thinkingLevel) },
    { model: 'gemini-4-hydrogen', thinkingLevel: resolveThinkingLevelForModel('gemini-4-hydrogen', thinkingLevel) },
  ];

  let lastError: any = null;
  for (const candidate of candidates) {
    if (modelCooldownUntil[candidate.model] && Date.now() < modelCooldownUntil[candidate.model]) {
      continue;
    }

    const remainingMs = deadline - Date.now();
    if (remainingMs <= 500) {
      break;
    }

    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        const timeoutErr: any = new Error(
          `Gemini request timed out after ${Math.round(timeoutMs / 1000)}s (${candidate.model})`
        );
        timeoutErr.status = 504;
        reject(timeoutErr);
      }, remainingMs);
    });

    try {
      const response = await Promise.race([
        ai.models.generateContent({
          model: candidate.model,
          contents: prompt,
          config: {
            responseMimeType: 'application/json',
            responseSchema,
            maxOutputTokens,
            thinkingConfig: { thinkingLevel: candidate.thinkingLevel },
            abortSignal: controller.signal,
          },
        }),
        timeoutPromise,
      ]);
      const rawText = response.text || '';
      return parseJsonResponseText(rawText);
    } catch (err: any) {
      lastError = err;
      const errStatus = extractUpstreamErrorStatus(err);
      if (errStatus === 429) {
        modelCooldownUntil[candidate.model] = Date.now() + parseRetryDelayMs(err);
      }
      console.warn(`[Gemini JSON] ${candidate.model} failed (${errStatus}):`, err?.message || err);
      if (errStatus === 504) {
        // Hard timeout reached — do not hang waiting on additional fallbacks
        break;
      }
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  throw lastError || new Error('All Gemini structured JSON attempts failed');
}
