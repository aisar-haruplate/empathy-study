import { Router, Request, Response } from 'express';
import { ThinkingLevel, Type } from '@google/genai';
import {
  ai,
  extractUpstreamErrorStatus,
  generateStructuredJsonWithFallback,
} from '../lib/geminiClient';
import {
  ADKOTM_PARAMETER_CATALOG,
  ADKOTM_PARAM_MAP,
  enforceAtomicClauseAndCategoryGuard,
  enforceStrictGrounding,
  extractLocationFromFilename,
  findQuoteInUnhighlightedRange,
  getBaseParamKey,
  isChildDescriptorNotParticipantRole,
  isRetailVenueName,
  proposeTaxonomyNormalizations,
  scanMissedSignals,
  stripRecordingExtension,
  syncFlatDecodeFromFieldStates,
  verifyEvidenceQuote,
} from '../../src/lib/adkotmCopilot';
import type { ParticipantProfile, ParticipantRoleValue } from '../../src/types';
import {
  computeDecodeDiffs,
  findFieldMeta,
  findUncoveredSentences,
} from '../../src/lib/adkotmUtils';
import {
  formatSegmentationPromptBlock,
  segmentTranscriptParticipants,
  verifyScopedEvidenceQuote,
  type ParticipantBlock,
} from '../../src/lib/participantSegmentation';

export const decodeRouter = Router();
const router = decodeRouter;

const DIMENSION_DEFAULT_PARAM_KEY: Record<string, string> = {
  O: 'productsPurchased',
  A: 'foodConsumptionBehaviour',
  K: 'awarenessOnGutHealth',
  D: 'householdComposition',
  T: 'consumptionFrequency',
  M: 'motivationPreference',
};

const COMPACT_PARAM_LOOKUP = (() => {
  const map = new Map<string, string>();
  for (const p of ADKOTM_PARAMETER_CATALOG) {
    map.set(p.key.toLowerCase(), p.key);
    if (p.shortCode) {
      map.set(p.shortCode.toLowerCase(), p.key);
    }
  }
  return map;
})();

function resolveCatalogParamKey(rawCode: unknown, rawDimension: unknown): string {
  const normalizedCode = String(rawCode || '').trim().toLowerCase();
  if (normalizedCode && COMPACT_PARAM_LOOKUP.has(normalizedCode)) {
    return COMPACT_PARAM_LOOKUP.get(normalizedCode)!;
  }
  const dim = String(rawDimension || '').trim().toUpperCase();
  return DIMENSION_DEFAULT_PARAM_KEY[dim] || 'productsPurchased';
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Matches a verbatim quote in the transcript without overlapping already-claimed spans.
 */
function findNonOverlappingQuote(
  transcript: string,
  rawQuote: string,
  cursor: number,
  claimedOffsets: Array<{ start: number; end: number }>
): { start: number; end: number; matchedText: string; advanced: boolean } | null {
  const cleaned = String(rawQuote || '')
    .trim()
    .replace(/^["'\u201C\u201D\u2018\u2019]+|["'\u201C\u201D\u2018\u2019]+$/g, '')
    .trim();
  if (cleaned.length < 2) return null;

  const overlapsClaimed = (s: number, e: number) =>
    claimedOffsets.some((ex) => s < ex.end && e > ex.start);

  const tryFrom = (fromIndex: number): { start: number; end: number; matchedText: string } | null => {
    let pos = Math.max(0, Math.min(fromIndex, transcript.length));
    const lowerT = transcript.toLowerCase();
    const lowerQ = cleaned.toLowerCase();

    while (pos < transcript.length) {
      let idx = transcript.indexOf(cleaned, pos);
      if (idx === -1) {
        idx = lowerT.indexOf(lowerQ, pos);
      }
      if (idx === -1) break;
      const end = idx + cleaned.length;
      if (!overlapsClaimed(idx, end)) {
        return {
          start: idx,
          end,
          matchedText: transcript.slice(idx, end),
        };
      }
      pos = idx + 1;
    }

    const tokens = cleaned.split(/\s+/).filter(Boolean);
    if (tokens.length > 0) {
      const pattern = tokens
        .map((t) => escapeRegExp(t).replace(/['’]/g, "['’]"))
        .join('\\s+');
      try {
        const re = new RegExp(pattern, 'gi');
        re.lastIndex = Math.max(0, Math.min(fromIndex, transcript.length));
        let m: RegExpExecArray | null;
        while ((m = re.exec(transcript)) !== null) {
          if (!m[0]) break;
          const start = m.index;
          const end = start + m[0].length;
          if (!overlapsClaimed(start, end)) {
            return { start, end, matchedText: m[0] };
          }
          if (re.lastIndex === m.index) re.lastIndex++;
        }
      } catch {
        // Ignore malformed regex fallback
      }
    }

    return null;
  };

  const forward = tryFrom(cursor);
  if (forward) {
    return { ...forward, advanced: true };
  }
  if (cursor > 0) {
    const global = tryFrom(0);
    if (global) {
      return { ...global, advanced: false };
    }
  }
  return null;
}

const STRICT_ADKOTM_BOUNDARY_RULES = `STRICT QUOTE LENGTH, SPEAKER FILTER & CATEGORY BOUNDARIES:
1. MAXIMUM QUOTE LENGTH (ATOMIC 1-CLAUSE QUOTES):
   - Every "quote" MUST be ONE single concise clause or short sentence (3-14 words max; 1-2 words only for standalone entities like "Yakult", "buttermilk", "Milk", "Mummy", "overnight", "Seldom").
   - NEVER merge 3-4 consecutive sentences into one giant highlight block.
2. EXCLUDE INTERVIEWER PITCHES & SMALL-TALK BANTER:
   - COMPLETELY IGNORE lines where the HaruPlate interviewer explains the study, pitches a product, or offers vouchers ("we are planning to create a product...", "we want to study children's excretion...", "five ringgit voucher", greetings, survey questions).
   - NEVER tag idioms or casual small-talk banter ("Happy wife, happy life", "we just came for this bag") as Demographic or Object.
3. STRICT ADKOTM CATEGORY DEFINITIONS:
   - O (Object): Concrete foods, drinks, supplements, ingredients, and brands [PP1] ONLY (e.g. "homemade yogurt", "buttermilk", "probiotics", "Yakult", "yogurt drink", "normal yogurt", "old rice", "onions and green chilies", "Milk", "Packet food"). NEVER tag digestive/health explanations ("then it's good even for digestion") as Object.
     Keys: productsPurchased, brandPreferences, productCategory, foodProducts, supplementProducts, actionsToSolve, productPreference.
   - A (Activity): Concrete behaviors — eating, drinking, making, soaking, buying, or shopping (e.g. "have some culture always in the fridge. And then I remake it", "take the probiotics", "take the yakult", "buy the yakult", "soak it overnight", "pick up some rice", "make so many dishes with yogurt"). NEVER tag health beliefs ("It's the best probiotic on the earth") as Activity.
     Keys: dailyRoutine, shoppingBehaviour, foodConsumptionBehaviour, foodPreparation, eatingContext, gutHealthRemedies.
   - K (Knowledge): Respondent health beliefs, digestive/gut-health perceptions, lactose intolerance awareness, and cultural food knowledge (e.g. "Gut health is very important. For digestion and well-being", "It's the best probiotic on the earth", "lactose intolerance", "Milk is not good", "good even for digestion", "In Malaysian culture, they don't make like yogurt").
     Keys: awarenessOnGutHealth, awarenessLevel, understandingSummary.
   - D (Demographic): Actual respondent/family ages, roles, retirement/work status, nationality/cultural background, and home Residential Locations [RL] ONLY (e.g. "Indian and UK", "from the UK", "he's retired", "he's 18", "I'm Malaysian", "work in special needs", "Mummy", "papa", "Live in Puchong"). NEVER put retail malls/venues into [RL].
     STRICT FAMILY ROLE [FR] vs CHILD PROFILE SEPARATION:
     * "familyRole" [FR] MUST strictly reflect the INTERVIEW PARTICIPANT's own role ("Mum", "Dad", "Parent", "Grandparent", "Guardian", "Elderly", "Adult Self-Consumer").
     * NEVER classify a child's gender, age, or description ("Boy", "Girl", "My child", "Already grown up", "5yo girl", "2yo boy", "1 grown-up son") as "familyRole" [FR] — tag ALL child details strictly under code: "childProfile" (Child Profile / Age Group inside Demographic D).
     Keys: cohortSegment, familyRole, childProfile, residentialLocation, age, gender, householdComposition, educationLevel.
   - T (Timing): Strictly time-of-day, frequency, or duration markers ("From the past", "Every day", "not every day", "overnight", "in the morning", "when he grow up", "Seldom"). NEVER include non-time actions ("pick up some rice") inside a Timing span.
     Keys: consumptionTiming, consumptionFrequency, purchaseFrequency, purchaseTiming, purchaseOccasion.
   - M (Motivation / Preference / Pain & Metadata): Strong parent preferences, values, and product pains ("best is fresh", "Packet food, rubbish", "kids don like", "Don like vege", "like fruits") -> code:"motivationPreference". Retail fieldwork venue/mall ONLY -> code:"interviewLocation"; interview date/time -> code:"interviewTime".`;

const VALID_PARTICIPANT_ROLES: ParticipantRoleValue[] = [
  'Mum',
  'Dad',
  'Parent (Unspecified Gender)',
  'Grandparent',
  'Guardian',
  'Adult Self-Consumer',
];

function sanitizeParticipantProfile(raw: any): ParticipantProfile | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const rawRole = String(raw.participantRole || '').trim();
  const matchedRole = VALID_PARTICIPANT_ROLES.find(
    (r) => r.toLowerCase() === rawRole.toLowerCase()
  );
  if (!matchedRole) return undefined;

  const rawHousehold = String(raw.householdContext || '').trim();
  const householdContext =
    !rawHousehold || /^(null|none|n\/a|unstated|none mentioned)$/i.test(rawHousehold)
      ? null
      : rawHousehold.slice(0, 80);

  const rawConf = String(raw.detectionConfidence || '').trim();
  const detectionConfidence: ParticipantProfile['detectionConfidence'] =
    rawConf === 'Explicit' ? 'Explicit' : 'Inferred from Q&A';

  return {
    participantRole: matchedRole,
    householdContext,
    detectionConfidence,
  };
}

async function runAdkotmDecodeWithGemini(
  transcript: string,
  fileName: string,
  metadataHint?: { location?: string | null; date?: string | null },
  customRules: string[] = [],
  options?: {
    multiRespondentMode?: boolean;
    participantBlocks?: ParticipantBlock[];
    rawDialogueContext?: string;
  }
) {
  const cleanRules = Array.isArray(customRules)
    ? customRules.map((r) => String(r || '').trim()).filter(Boolean)
    : [];

  const rulesBlock =
    cleanRules.length > 0
      ? `\nSTUDY-SPECIFIC CUSTOM CODING RULES:\n${cleanRules.map((r, i) => `${i + 1}. ${r}`).join('\n')}\n`
      : '';

  const providedBlocks = Array.isArray(options?.participantBlocks)
    ? options!.participantBlocks.filter(
        (b): b is ParticipantBlock =>
          Boolean(
            b &&
              typeof b.participantId === 'string' &&
              typeof b.startOffset === 'number' &&
              typeof b.endOffset === 'number' &&
              b.endOffset > b.startOffset &&
              b.endOffset <= transcript.length
          )
      )
    : [];

  const activeBlocks =
    options?.multiRespondentMode && providedBlocks.length > 1
      ? providedBlocks
      : options?.multiRespondentMode
      ? segmentTranscriptParticipants(transcript).blocks
      : [];

  const isMultiRespondent = Boolean(options?.multiRespondentMode && activeBlocks.length > 1);

  const groundedFields: Record<string, any> = {};
  const claimedOffsets: Array<{ start: number; end: number }> = [];
  let detectedParticipantProfile: ParticipantProfile | undefined;

  const dialogueContextBlock =
    options?.rawDialogueContext &&
    options.rawDialogueContext.trim() &&
    options.rawDialogueContext.trim() !== transcript.trim()
      ? `\nORIGINAL Q&A DIALOGUE CONTEXT (for inferring Participant Profile & understanding short answers like "My child" / "Already grown up" / "Boy" — ALWAYS copy item "quote" verbatim from TRANSCRIPT below, NEVER from this context block):\n${options.rawDialogueContext.trim().slice(0, 3500)}\n`
      : '';

  if (isMultiRespondent) {
    // Multi-respondent block-by-block extraction (used automatically by Auto-Tag All when > 1 respondent block is detected)
    const multiResponseSchema = {
      type: Type.OBJECT,
      properties: {
        items: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              respondentIndex: { type: Type.INTEGER },
              category: { type: Type.STRING, enum: ['O', 'A', 'K', 'D', 'T', 'M'] },
              code: { type: Type.STRING },
              label: { type: Type.STRING },
              quote: { type: Type.STRING },
            },
            required: ['respondentIndex', 'category', 'code', 'label', 'quote'],
          },
        },
      },
      required: ['items'],
    };

    const segmentedPromptText = formatSegmentationPromptBlock({
      mode: 'multi_respondent',
      blocks: activeBlocks,
    });

    const multiPrompt = `You are a rigorous qualitative ADKOTM researcher decoding a MULTI-RESPONDENT field-note transcript containing ${activeBlocks.length} respondent blocks (P1 through P${activeBlocks.length}).
Extract clean, high-signal, non-overlapping ADKOTM insights from EVERY SINGLE respondent block from P1 through P${activeBlocks.length} without skipping any block.

MULTI-RESPONDENT EXTRACTION RULES:
- Set "respondentIndex" (1 to ${activeBlocks.length}) for every item matching its P1..P${activeBlocks.length} block.
- Extract ALL distinct respondent details per block (roles like "Mummy", child ages/genders, residential locations [RL], products/brands [PP1], formats, activities, gut health awareness, timing cues, preferences/pains) — DO NOT skip repeated phrases across Respondent #2, #3, #4, etc.
- Keep "label" clean and concise (e.g. "Kepong", "Buy BioGaia", "Gut health got awareness") — NEVER add "[Respondent #N]" prefixes to "label" or "quote".

${STRICT_ADKOTM_BOUNDARY_RULES}

OUTPUT RULES:
- Return JSON: { "items": [ { "respondentIndex": 1, "category": "D", "code": "residentialLocation", "label": "Seri Kembangan", "quote": "Live in seri Kembangan" }, ... ] }.
- "quote" MUST be an exact verbatim substring copied directly from its respondent block (1 clause, max 14 words).
- STRICT NON-OVERLAPPING SPANS: Never emit two items whose quotes overlap the same characters.
${rulesBlock}
FILENAME: ${fileName}
${metadataHint ? `METADATA HINT: location=${metadataHint.location || 'none'}, date=${metadataHint.date || 'none'}` : ''}

${segmentedPromptText}`;

    const rawPayload = await generateStructuredJsonWithFallback(multiPrompt, multiResponseSchema, {
      thinkingLevel: ThinkingLevel.MINIMAL,
      timeoutMs: 18_000,
      maxOutputTokens: 8192,
    });

    if (!rawPayload || typeof rawPayload !== 'object') {
      throw new Error('Gemini returned an invalid multi-respondent ADKOTM JSON payload.');
    }

    const rawItems: Array<{
      respondentIndex?: number;
      category?: string;
      code?: string;
      label?: string;
      quote?: string;
    }> = Array.isArray(rawPayload.items) ? rawPayload.items : [];

    const orderedItems = rawItems
      .map((item, idx) => ({ item, idx }))
      .sort((a, b) => {
        const ra =
          typeof a.item?.respondentIndex === 'number' && Number.isFinite(a.item.respondentIndex)
            ? a.item.respondentIndex
            : 1;
        const rb =
          typeof b.item?.respondentIndex === 'number' && Number.isFinite(b.item.respondentIndex)
            ? b.item.respondentIndex
            : 1;
        return ra - rb || a.idx - b.idx;
      })
      .map((x) => x.item);

    const instanceCounts: Record<string, number> = {};
    let cursor = 0;

    for (const entry of orderedItems) {
      if (!entry || typeof entry !== 'object') continue;
      const rawQuote = String(entry.quote || '')
        .trim()
        .replace(/^\[Respondent\s*#?\d+\]\s*/i, '')
        .trim();
      const rawLabel = String(entry.label || '').trim();
      if (!rawQuote || !rawLabel) continue;
      if (/^(null|none|unstated)$/i.test(rawLabel)) continue;

      const categoryRaw = String(entry.category || '').trim().toUpperCase();
      let paramKey = resolveCatalogParamKey(entry.code, categoryRaw);
      if (!ADKOTM_PARAM_MAP.has(paramKey)) {
        paramKey = resolveCatalogParamKey('', categoryRaw);
      }

      if (
        paramKey === 'interviewLocation' &&
        !isRetailVenueName(rawLabel) &&
        !isRetailVenueName(rawQuote) &&
        String(entry.code || '').toLowerCase() !== 'interviewlocation' &&
        String(entry.code || '').toLowerCase() !== 'il'
      ) {
        paramKey = 'motivationPreference';
      }

      const baseDim = (ADKOTM_PARAM_MAP.get(paramKey)?.dimension ||
        (['O', 'A', 'K', 'D', 'T', 'M'].includes(categoryRaw) ? categoryRaw : 'O')) as
        | 'O'
        | 'A'
        | 'K'
        | 'D'
        | 'T'
        | 'M';

      const guarded = enforceAtomicClauseAndCategoryGuard({
        paramKey,
        category: baseDim,
        label: rawLabel,
        quote: rawQuote,
      });
      if (!guarded) continue;

      const requestedRespIdx =
        typeof entry.respondentIndex === 'number' && Number.isFinite(entry.respondentIndex)
          ? Math.max(1, Math.min(activeBlocks.length, Math.round(entry.respondentIndex)))
          : 1;
      const preferredBlock = activeBlocks[requestedRespIdx - 1];

      const match = findQuoteInUnhighlightedRange(
        transcript,
        guarded.quote,
        claimedOffsets,
        preferredBlock
          ? { startOffset: preferredBlock.startOffset, endOffset: preferredBlock.endOffset }
          : undefined,
        cursor
      );
      if (!match || match.end <= match.start) continue;

      claimedOffsets.push({ start: match.start, end: match.end });
      if (match.advanced) {
        cursor = match.end;
      }

      const ownerIdx = activeBlocks.findIndex(
        (b) => match.start >= b.startOffset && match.start < b.endOffset
      );
      const resolvedRespIdx = ownerIdx !== -1 ? ownerIdx + 1 : requestedRespIdx;
      const finalLabel = guarded.label.replace(/^\[Respondent\s*#?\d+\]\s*/i, '').trim();
      if (!finalLabel) continue;

      const nextCount = (instanceCounts[guarded.paramKey] || 0) + 1;
      instanceCounts[guarded.paramKey] = nextCount;
      const uniqueFieldKey = nextCount === 1 ? guarded.paramKey : `${guarded.paramKey}__${nextCount}`;

      groundedFields[uniqueFieldKey] = {
        code: finalLabel,
        evidence_quote: match.matchedText,
        confidence: 'HIGH',
        status: 'STAGED',
        reasoning: null,
        source: 'transcript',
        participant_id: `P${resolvedRespIdx}`,
        start: match.start,
        end: match.end,
      };
    }
  } else {
    // Fast single-interview ADKOTM decode pass (1 respondent, zero [Respondent #N] prefixes)
    const decodeResponseSchema = {
      type: Type.OBJECT,
      properties: {
        participantProfile: {
          type: Type.OBJECT,
          properties: {
            participantRole: {
              type: Type.STRING,
              enum: [
                'Mum',
                'Dad',
                'Parent (Unspecified Gender)',
                'Grandparent',
                'Guardian',
                'Adult Self-Consumer',
              ],
            },
            householdContext: { type: Type.STRING },
            detectionConfidence: {
              type: Type.STRING,
              enum: ['Explicit', 'Inferred from Q&A'],
            },
          },
          required: ['participantRole', 'householdContext', 'detectionConfidence'],
        },
        items: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              category: { type: Type.STRING, enum: ['O', 'A', 'K', 'D', 'T', 'M'] },
              code: { type: Type.STRING },
              label: { type: Type.STRING },
              quote: { type: Type.STRING },
            },
            required: ['category', 'code', 'label', 'quote'],
          },
        },
      },
      required: ['participantProfile', 'items'],
    };

    const prompt = `You are a rigorous qualitative ADKOTM researcher decoding ONE single interview transcript from a nutrition empathy study.
Extract clean, high-signal, non-overlapping ADKOTM insights strictly from the RESPONDENT / PARTICIPANT'S statements (at most 1 crisp primary insight per parameter key), AND classify the interview participant's profile.

PARTICIPANT PROFILE CLASSIFICATION RULES:
- Infer who the INTERVIEWEE (participant) is from context clues across the transcript and any paired Q&A context:
  - "participantRole": one of "Mum" | "Dad" | "Parent (Unspecified Gender)" | "Grandparent" | "Guardian" | "Adult Self-Consumer".
  - DISAMBIGUATION RULE: NEVER classify a child's gender or age (e.g., "Boy", "5yo girl", "Already grown up") as the participant's role or as Family Role [FR].
    * If the participant says "My child", "Already grown up", "Boy" without explicit mother/father cues, classify "participantRole" as "Parent (Unspecified Gender)" (use "Mum" or "Dad" ONLY when explicit speaker cues indicate mother or father).
  - "householdContext": concise summary of dependents/children mentioned (e.g., "1 grown-up son", "5yo girl, 2yo boy", or "None mentioned").
  - "detectionConfidence": "Explicit" if participant directly stated their role (e.g. "I'm a mummy"), otherwise "Inferred from Q&A".

${STRICT_ADKOTM_BOUNDARY_RULES}

OUTPUT RULES:
- Return JSON: { "participantProfile": { "participantRole": ..., "householdContext": ..., "detectionConfidence": ... }, "items": [ { "category": "O"|"A"|"K"|"D"|"T"|"M", "code": string, "label": string, "quote": string }, ... ] }.
- "quote" MUST be an exact verbatim substring copied directly from the TRANSCRIPT below (1 clause, max 14 words).
- STRICT NON-OVERLAPPING SPANS: Never emit two items whose quotes overlap the same characters.
- "label" MUST be a concise, standardized analytical value grounded strictly in "quote". If a parameter has no clear respondent evidence, omit it.
${rulesBlock}${dialogueContextBlock}
FILENAME: ${fileName}
${metadataHint ? `METADATA HINT: location=${metadataHint.location || 'none'}, date=${metadataHint.date || 'none'}` : ''}

TRANSCRIPT:
${transcript}`;

    // Execute ONE single fast Gemini 3.5 Flash-Lite call (MINIMAL thinking, hard 15s timeout)
    const rawPayload = await generateStructuredJsonWithFallback(prompt, decodeResponseSchema, {
      thinkingLevel: ThinkingLevel.MINIMAL,
      timeoutMs: 15_000,
      maxOutputTokens: 8192,
    });

    if (!rawPayload || typeof rawPayload !== 'object') {
      throw new Error('Gemini returned an invalid ADKOTM JSON payload.');
    }

    detectedParticipantProfile = sanitizeParticipantProfile(rawPayload.participantProfile);

    const rawItems: Array<{
      category?: string;
      code?: string;
      label?: string;
      quote?: string;
    }> = Array.isArray(rawPayload.items) ? rawPayload.items : [];

    let cursor = 0;

    for (const entry of rawItems) {
      if (!entry || typeof entry !== 'object') continue;
      const rawQuote = String(entry.quote || '').trim();
      const rawLabel = String(entry.label || '').trim();
      if (!rawQuote || !rawLabel) continue;
      if (/^(null|none|unstated)$/i.test(rawLabel)) continue;

      const categoryRaw = String(entry.category || '').trim().toUpperCase();
      let paramKey = resolveCatalogParamKey(entry.code, categoryRaw);
      if (!ADKOTM_PARAM_MAP.has(paramKey)) {
        paramKey = resolveCatalogParamKey('', categoryRaw);
      }

      if (
        paramKey === 'interviewLocation' &&
        !isRetailVenueName(rawLabel) &&
        !isRetailVenueName(rawQuote) &&
        String(entry.code || '').toLowerCase() !== 'interviewlocation' &&
        String(entry.code || '').toLowerCase() !== 'il'
      ) {
        paramKey = 'motivationPreference';
      }

      const baseDim = (ADKOTM_PARAM_MAP.get(paramKey)?.dimension ||
        (['O', 'A', 'K', 'D', 'T', 'M'].includes(categoryRaw) ? categoryRaw : 'O')) as
        | 'O'
        | 'A'
        | 'K'
        | 'D'
        | 'T'
        | 'M';

      const guarded = enforceAtomicClauseAndCategoryGuard({
        paramKey,
        category: baseDim,
        label: rawLabel,
        quote: rawQuote,
      });
      if (!guarded) continue;

      // Keep single-interview decode clean: 1 crisp primary card per parameter key
      if (groundedFields[guarded.paramKey]?.code) continue;

      const match = findNonOverlappingQuote(transcript, guarded.quote, cursor, claimedOffsets);
      if (!match || match.end <= match.start) continue;

      claimedOffsets.push({ start: match.start, end: match.end });
      if (match.advanced) {
        cursor = match.end;
      }

      groundedFields[guarded.paramKey] = {
        code: guarded.label,
        evidence_quote: match.matchedText,
        confidence: 'HIGH',
        status: 'STAGED',
        reasoning: null,
        source: 'transcript',
        start: match.start,
        end: match.end,
      };
    }
  }

  // Metadata fallbacks for [IL] and interviewTime when unstated in speech
  if (!groundedFields.interviewLocation?.code) {
    const hintLoc = metadataHint?.location ? String(metadataHint.location).trim() : null;
    const filenameLoc = extractLocationFromFilename(fileName);
    const fallbackLoc = hintLoc || filenameLoc;
    if (fallbackLoc) {
      groundedFields.interviewLocation = {
        code: fallbackLoc,
        evidence_quote: hintLoc
          ? `Session metadata: ${hintLoc}`
          : `Filename metadata: ${fileName}`,
        confidence: 'HIGH',
        status: 'STAGED',
        reasoning: hintLoc
          ? 'Auto-extracted from session metadata location.'
          : 'Auto-extracted venue from recording filename.',
        source: hintLoc ? 'session_metadata' : 'filename_metadata',
      };
    }
  }

  if (!groundedFields.interviewTime?.code && metadataHint?.date) {
    const hintDate = String(metadataHint.date).trim();
    if (hintDate) {
      groundedFields.interviewTime = {
        code: hintDate,
        evidence_quote: `Session metadata date: ${hintDate}`,
        confidence: 'HIGH',
        status: 'STAGED',
        reasoning: 'Auto-extracted from session folder / metadata date.',
        source: 'session_metadata',
      };
    }
  }

  // Clean out any child-only descriptor that slipped into familyRole
  if (
    groundedFields.familyRole?.code &&
    isChildDescriptorNotParticipantRole(groundedFields.familyRole.code)
  ) {
    if (!groundedFields.childProfile?.code) {
      groundedFields.childProfile = groundedFields.familyRole;
    }
    delete groundedFields.familyRole;
  }

  // Ensure every base catalog key exists in groundedFields
  for (const param of ADKOTM_PARAMETER_CATALOG) {
    if (!groundedFields[param.key]) {
      groundedFields[param.key] = {
        code: null,
        evidence_quote: null,
        confidence: 'NULL',
        status: 'STAGED',
        reasoning: null,
      };
    }
  }

  const syncedDecode = syncFlatDecodeFromFieldStates(groundedFields, {
    participantProfile: detectedParticipantProfile,
  });

  return {
    ...syncedDecode,
    ...(detectedParticipantProfile ? { participantProfile: detectedParticipantProfile } : {}),
    missedSignals: [],
    dismissedSignalIds: [],
    decodedAt: new Date().toISOString(),
  };
}

router.post('/api/decode/adkotm', async (req: Request, res: Response) => {
  try {
    const {
      transcript,
      rawDialogueContext,
      fileName = 'Transcript',
      metadataHint,
      customRules = [],
      multiRespondentMode = false,
      participantBlocks,
    } = req.body;

    if (!transcript || typeof transcript !== 'string') {
      return res.status(400).json({ error: 'Missing transcript text to decode' });
    }

    if (!process.env.GEMINI_API_KEY) {
      return res.status(500).json({ error: 'GEMINI_API_KEY is not configured on the server. Add GEMINI_API_KEY=... to your local .env file and restart the dev server.' });
    }

    const finalDecode = await runAdkotmDecodeWithGemini(
      transcript,
      fileName,
      metadataHint,
      customRules,
      {
        multiRespondentMode: Boolean(multiRespondentMode),
        participantBlocks: Array.isArray(participantBlocks) ? participantBlocks : undefined,
        rawDialogueContext: typeof rawDialogueContext === 'string' ? rawDialogueContext : undefined,
      }
    );

    return res.json({
      success: true,
      fileName,
      decode: finalDecode,
      reviewStatus: 'needs_review',
      decodedAt: finalDecode.decodedAt,
    });
  } catch (err: any) {
    console.error('[ADKOTM Decode Error]:', err);
    const httpStatus = extractUpstreamErrorStatus(err);
    return res.status(httpStatus).json({
      error: err?.message || 'Failed to decode transcript with Gemini ADKOTM model',
    });
  }
});

/**
 * Scan Gaps:
 * Detects whether the transcript contains > 1 interview / respondent block, scans every
 * respondent block from top to bottom for all unhighlighted ADKOTM signals using
 * gemini-3.5-flash-lite (MINIMAL thinking, maxOutputTokens: 8192), matches each quote
 * sequentially against unhighlighted [start, end] ranges with zero overlap, tags secondary
 * respondents with `[Respondent #N]` in `label`, and returns `respondentCount` + `addedDrafts`.
 */
router.post('/api/copilot/missed-signals', async (req: Request, res: Response) => {
  try {
    const { transcript, fieldStates = {}, dismissedIds = [] } = req.body;
    if (!transcript || typeof transcript !== 'string') {
      return res.status(400).json({ error: 'Missing transcript string' });
    }

    if (!process.env.GEMINI_API_KEY) {
      return res.status(500).json({
        error: 'GEMINI_API_KEY is not configured on the server.',
      });
    }

    const statesObj = (fieldStates || {}) as Record<string, any>;
    const existingTags: Array<{
      fieldKey: string;
      baseKey: string;
      label: string;
      quote: string;
      status: string;
      start?: number;
      end?: number;
    }> = [];
    const claimedOffsets: Array<{ start: number; end: number }> = [];

    // Collect exact [start, end] intervals already highlighted by accepted & draft tags
    for (const [fieldKey, item] of Object.entries(statesObj)) {
      if (!item || item.status === 'REJECTED' || !item.code || !item.evidence_quote) continue;
      if (item.source === 'filename_metadata' || item.source === 'session_metadata') continue;

      let itemStart: number | undefined;
      let itemEnd: number | undefined;
      if (
        typeof item.start === 'number' &&
        typeof item.end === 'number' &&
        item.end > item.start &&
        item.end <= transcript.length
      ) {
        itemStart = item.start;
        itemEnd = item.end;
      } else {
        const match = verifyEvidenceQuote(transcript, item.evidence_quote);
        if (match && match.end > match.start) {
          itemStart = match.start;
          itemEnd = match.end;
        }
      }

      if (itemStart !== undefined && itemEnd !== undefined) {
        claimedOffsets.push({ start: itemStart, end: itemEnd });
      }

      existingTags.push({
        fieldKey,
        baseKey: getBaseParamKey(fieldKey),
        label: String(item.code),
        quote: String(item.evidence_quote),
        status: String(item.status || 'STAGED'),
        ...(itemStart !== undefined ? { start: itemStart, end: itemEnd } : {}),
      });
    }

    const segmentation = segmentTranscriptParticipants(transcript);
    const segBlocks = segmentation.blocks;
    const segmentedSection =
      segmentation.mode === 'multi_respondent' && segBlocks.length > 1
        ? formatSegmentationPromptBlock(segmentation)
        : `TRANSCRIPT:\n${transcript}`;

    const scanGapsSchema = {
      type: Type.OBJECT,
      properties: {
        respondentCount: { type: Type.INTEGER },
        items: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              respondentIndex: { type: Type.INTEGER },
              category: { type: Type.STRING, enum: ['O', 'A', 'K', 'D', 'T', 'M'] },
              code: { type: Type.STRING },
              label: { type: Type.STRING },
              quote: { type: Type.STRING },
              reason: { type: Type.STRING },
            },
            required: ['respondentIndex', 'category', 'code', 'label', 'quote', 'reason'],
          },
        },
      },
      required: ['respondentCount', 'items'],
    };

    const validKeys = ADKOTM_PARAMETER_CATALOG.map(
      (p) => `${p.key} (${p.dimension}: ${p.label})`
    ).join(', ');

    const prompt = `You are a qualitative research Copilot running "Scan Gaps" on a transcript that already has some ADKOTM highlights.

STEP 1 — DETECT MULTI-INTERVIEW / MULTI-RESPONDENT TRANSCRIPTS:
- First determine how many distinct interviews / respondents exist in this transcript ("respondentCount": 1 for a single interviewee, or 2, 3, 4, 5... if multiple respondents are present).
- Identify multiple respondents by repeated role headers ("Mummy", "Daddy", "Papa"), distinct child age/gender profiles (e.g. "5yo girl 2yo boy" vs. "3yo boy" vs. "6yo boy 2yo girl" vs. "3yo girl"), or distinct residential locations [RL] (e.g. "Live in seri Kembangan" vs. "Live in kepong" vs. "Live in Puchong" vs. "Live in cheras" vs. "Live in Ampang").
- Set "respondentIndex" (1-based: 1, 2, 3, ...) for every extracted item according to which respondent block it belongs to.

STEP 2 — EXHAUSTIVE SCAN ACROSS EVERY RESPONDENT BLOCK (TOP TO BOTTOM):
- Walk through EVERY respondent block from top to bottom and extract ALL unhighlighted ADKOTM signals (O, A, K, D, T, M) that were missed in the initial single-interview pass.
- In multi-respondent transcripts, DO NOT skip repeated phrases (e.g. "Mummy", "Gut health got awareness", "Live in ...", products/brands, child ages/genders, dietary habits, preferences, timing cues) occurring in Respondent #2, #3, #4, #5, etc.
- Keep "label" clean and descriptive (e.g. "Kepong", "BioGaia", "Gut health got awareness") and keep "quote" as the EXACT verbatim substring from the transcript — NEVER add "[Respondent #N]" prefixes to "label" or "quote".

${STRICT_ADKOTM_BOUNDARY_RULES}

ADDITIONAL SCAN GAPS RULES:
- NEVER re-extract or overlap any already-tagged [start, end] interval listed below.
- Every newly returned item must cover its own distinct, non-overlapping 1-clause quote (max 14 words) from an unhighlighted portion of the transcript.
- "code" MUST be one of the valid parameter keys below.

ALREADY TAGGED [start, end] INTERVALS (DO NOT OVERLAP THESE):
${JSON.stringify(existingTags.map((t) => ({ start: t.start, end: t.end, code: t.baseKey, label: t.label, quote: t.quote })))}

VALID PARAMETER KEYS:
${validKeys}

${segmentedSection}`;

    const parsed = await generateStructuredJsonWithFallback(prompt, scanGapsSchema, {
      thinkingLevel: ThinkingLevel.MINIMAL,
      timeoutMs: 15_000,
      maxOutputTokens: 8192,
    });

    const rawItems: Array<{
      respondentIndex?: number;
      category?: string;
      code?: string;
      label?: string;
      quote?: string;
      reason?: string;
    }> = Array.isArray(parsed?.items) ? parsed.items : [];

    const aiRespondentCount =
      typeof parsed?.respondentCount === 'number' && Number.isFinite(parsed.respondentCount)
        ? Math.max(1, Math.round(parsed.respondentCount))
        : 1;
    const structuralRespondentCount =
      segmentation.mode === 'multi_respondent' ? segBlocks.length : 1;
    const respondentCount = Math.max(1, aiRespondentCount, structuralRespondentCount);

    // Process items sequentially from Respondent #1 through #N
    const orderedItems = rawItems
      .map((item, idx) => ({ item, idx }))
      .sort((a, b) => {
        const ra =
          typeof a.item?.respondentIndex === 'number' && Number.isFinite(a.item.respondentIndex)
            ? a.item.respondentIndex
            : 1;
        const rb =
          typeof b.item?.respondentIndex === 'number' && Number.isFinite(b.item.respondentIndex)
            ? b.item.respondentIndex
            : 1;
        return ra - rb || a.idx - b.idx;
      })
      .map((x) => x.item);

    const dismissedSet = new Set<string>(Array.isArray(dismissedIds) ? dismissedIds : []);
    const addedDrafts: Array<{
      baseFieldKey: string;
      dimension: 'O' | 'A' | 'K' | 'D' | 'T' | 'M';
      label: string;
      quote: string;
      start: number;
      end: number;
      respondentIndex: number;
      participant_id: string;
      reason: string;
    }> = [];

    let cursor = 0;
    for (const entry of orderedItems) {
      if (!entry || typeof entry !== 'object') continue;
      const rawQuote = String(entry.quote || '')
        .trim()
        .replace(/^\[Respondent\s*#?\d+\]\s*/i, '')
        .trim();
      const rawLabel = String(entry.label || '').trim();
      if (!rawQuote || !rawLabel) continue;
      if (/^(null|none|unstated)$/i.test(rawLabel)) continue;

      const categoryRaw = String(entry.category || '').trim().toUpperCase();
      let paramKey = resolveCatalogParamKey(entry.code, categoryRaw);
      if (!ADKOTM_PARAM_MAP.has(paramKey)) {
        paramKey = resolveCatalogParamKey('', categoryRaw);
      }

      if (
        paramKey === 'interviewLocation' &&
        !isRetailVenueName(rawLabel) &&
        !isRetailVenueName(rawQuote) &&
        String(entry.code || '').toLowerCase() !== 'interviewlocation' &&
        String(entry.code || '').toLowerCase() !== 'il'
      ) {
        paramKey = 'motivationPreference';
      }

      const baseDim = (ADKOTM_PARAM_MAP.get(paramKey)?.dimension ||
        (['O', 'A', 'K', 'D', 'T', 'M'].includes(categoryRaw) ? categoryRaw : 'O')) as
        | 'O'
        | 'A'
        | 'K'
        | 'D'
        | 'T'
        | 'M';

      const guarded = enforceAtomicClauseAndCategoryGuard({
        paramKey,
        category: baseDim,
        label: rawLabel,
        quote: rawQuote,
      });
      if (!guarded) continue;

      const requestedRespIdx =
        typeof entry.respondentIndex === 'number' && Number.isFinite(entry.respondentIndex)
          ? Math.max(1, Math.round(entry.respondentIndex))
          : 1;

      const preferredBlock =
        segBlocks.length > 1 && requestedRespIdx <= segBlocks.length
          ? segBlocks[requestedRespIdx - 1]
          : undefined;

      const match = findQuoteInUnhighlightedRange(
        transcript,
        guarded.quote,
        claimedOffsets,
        preferredBlock
          ? { startOffset: preferredBlock.startOffset, endOffset: preferredBlock.endOffset }
          : undefined,
        cursor
      );
      if (!match || match.end <= match.start) continue;

      const id = `missed_${guarded.paramKey}_${match.start}`;
      if (dismissedSet.has(id)) continue;

      claimedOffsets.push({ start: match.start, end: match.end });
      if (match.advanced) {
        cursor = match.end;
      }

      // Resolve actual 1-based respondent index from matched character offset when blocks exist
      let resolvedRespIdx = requestedRespIdx;
      if (segBlocks.length > 1) {
        const ownerIdx = segBlocks.findIndex(
          (b) => match.start >= b.startOffset && match.start < b.endOffset
        );
        if (ownerIdx !== -1) {
          resolvedRespIdx = ownerIdx + 1;
        }
      }

      // Keep card labels clean (strip any accidental `[Respondent #N]` prefix; participant_id stays internal)
      const finalLabel = guarded.label.replace(/^\[Respondent\s*#?\d+\]\s*/i, '').trim();
      if (!finalLabel) continue;

      addedDrafts.push({
        baseFieldKey: guarded.paramKey,
        dimension: guarded.category,
        label: finalLabel,
        quote: match.matchedText,
        start: match.start,
        end: match.end,
        respondentIndex: resolvedRespIdx,
        participant_id: `P${resolvedRespIdx}`,
        reason: String(entry.reason || 'Detected by Scan Gaps').trim(),
      });
    }

    return res.json({
      success: true,
      respondentCount,
      addedDrafts,
      missedSignals: [],
    });
  } catch (err: any) {
    console.error('[Scan Gaps Error]:', err);
    const httpStatus = extractUpstreamErrorStatus(err);
    return res.status(httpStatus).json({
      error: err?.message || 'Failed to scan gaps',
    });
  }
});

/**
 * Copilot Suggest: Inspects null/weak ADKOTM parameters for implicit evidence-grounded suggestions
 */
router.post('/api/copilot/suggest', async (req: Request, res: Response) => {
  try {
    const { record, customRules = [] } = req.body;
    const transcript = record?.cleanedTranscript || record?.transcript;
    if (!record || !transcript || typeof transcript !== 'string') {
      return res.status(400).json({ error: 'Missing record transcript to inspect' });
    }
    if (!process.env.GEMINI_API_KEY) {
      return res.status(500).json({ error: 'GEMINI_API_KEY is not configured on the server. Add GEMINI_API_KEY=... to your local .env file and restart the dev server.' });
    }

    const currentFieldStates = record.adkotmDecode?.fieldStates || {};
    const emptyFields = ADKOTM_PARAMETER_CATALOG.filter((p) => {
      const existing = currentFieldStates[p.key];
      return !existing || existing.status === 'REJECTED' || !existing.code;
    });

    const targetKeys = (emptyFields.length > 0 ? emptyFields : ADKOTM_PARAMETER_CATALOG)
      .map((p) => `${p.key} (${p.label})`)
      .join(', ');

    const suggestionSchema = {
      type: Type.OBJECT,
      properties: {
        suggestions: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              targetField: { type: Type.STRING },
              suggestedCode: { type: Type.STRING },
              evidence_quote: { type: Type.STRING },
              confidence: { type: Type.STRING, enum: ['HIGH', 'MEDIUM'] },
              reasoning: { type: Type.STRING },
              participant_id: { type: Type.STRING },
              occurrence_index: { type: Type.INTEGER },
            },
            required: ['targetField', 'suggestedCode', 'evidence_quote', 'confidence', 'reasoning', 'participant_id', 'occurrence_index'],
          },
        },
      },
      required: ['suggestions'],
    };

    const segmentation = segmentTranscriptParticipants(transcript);
    const segmentedPromptSection = formatSegmentationPromptBlock(segmentation);

    const rulesNote =
      Array.isArray(customRules) && customRules.length > 0
        ? `\nCUSTOM RULES:\n${customRules.map((r: string, i: number) => `${i + 1}. ${r}`).join('\n')}\n`
        : '';

    const prompt = `Execute a 2-PASS EXHAUSTIVE SCAN -> CONTEXTUAL ADKOTM CATEGORIZATION on the cleaned interview transcript below to extract ALL meaning-bearing phrases into ADKOTM suggestions.

CONTEXT-AWARE PARTICIPANT SEGMENTATION & INLINE WORD PROTECTION:
- Respect the detected participant boundaries below (Mode A: separate P1, P2, P3... blocks for multi-respondent logs; Mode B: single P1 for continuous transcripts).
- NEVER split a participant block when words like "mummy" or "daddy" appear inside a regular sentence (e.g., "mummy don't like...", "as a mummy...").
- Tag every line from top to bottom with equal ADKOTM density and set "participant_id" ("P1", "P2", ...) and 0-based "occurrence_index" within that participant block so repeated phrases highlight accurately.

PASS 1 — EXHAUSTIVE WORD-TO-PHRASE SCAN (NO SKIPPED LINES):
- Walk through EVERY line, clause, and word from top to bottom so zero lines or respondents are skipped.
- Group adjacent words into complete, minimal meaning-bearing phrases (2–6 words, or 1 word only for standalone entities like "Mummy", "Puchong", "BioGaia", "Vitagen") rather than fragmenting multi-word concepts into isolated single words (e.g., extract "3yo girl", "picky eating", "not much awareness", "probiotic supplement", "powder form", "Gu Ling Zhi (古灵之)" as intact spans).
- NEVER deduplicate across different lines/respondents inside multi-participant notes — if "Mummy", "Live in Ampang", or a probiotic brand appears for multiple families, emit an individual suggestion for EVERY occurrence with its respective "participant_id" and "occurrence_index".

PASS 2 — CONTEXT-AWARE ADKOTM + METADATA CATEGORIZATION:
Evaluate each candidate phrase in the context of its full line/sentence before assigning "targetField":
- O (Object): Specific products, brands [PP1], formats, packaging, ingredients, foods ("probiotic supplement", "BioGaia", "Vitagen", "Gu Ling Zhi (古灵之)", "powder form", "sachet form", "yellow packaging", "vege", "fruits").
- A (Activity): Behaviors, routines, purchasing/feeding actions ("picky eating", "buy probiotics", "don't buy supplements", "seldom eat supplements", "blend fruit + vege for juice").
- K (Knowledge): Gut health awareness, beliefs, perceptions, misconceptions ("got awareness", "not much awareness", "still no gut health issue", "not sure got function or not").
- D (Demographic): Roles/cohorts ("Mummy"), child ages/genders ("3yo girl", "5yo boy"), and Residential Location [RL] ("Live in Puchong", "Live in Cheras", "Ampang") — strictly separated from Interview Location [IL].
- T (Time / Trigger): Frequencies, life-stage triggers, timing ("when he grow up", "seldom", "now").
- M (Motivation / Pain / Goal & Metadata): Underlying drivers, preferences, dislikes ("don like vege, like fruits", "kids don like") and fieldwork metadata [IL].

STRICT VERBATIM RULES:
- Only use valid field keys from TARGET ADKOTM FIELDS below.
- Each suggestion MUST include a concise analytical "suggestedCode", exact verbatim substring "evidence_quote", "participant_id", and 0-based "occurrence_index" so inline highlights always match cleanly.
${rulesNote}
TARGET ADKOTM FIELDS:
${targetKeys}

${segmentedPromptSection}`;

    const parsed = await generateStructuredJsonWithFallback(prompt, suggestionSchema);
    const paramLookup = new Map(ADKOTM_PARAMETER_CATALOG.map((p) => [p.key, p]));
    const suggestions: any[] = [];

    if (Array.isArray(parsed?.suggestions)) {
      for (const item of parsed.suggestions) {
        const param = paramLookup.get(item.targetField);
        const meta = findFieldMeta(item.targetField);
        if (!param || !meta) continue;
        const grounded = verifyScopedEvidenceQuote(
          transcript,
          item.evidence_quote,
          {
            participantId: typeof item.participant_id === 'string' ? item.participant_id : undefined,
            occurrenceIndex: typeof item.occurrence_index === 'number' ? item.occurrence_index : 0,
          },
          segmentation.blocks
        );
        const code = String(item.suggestedCode || '').trim();
        if (!code) continue;

        suggestions.push({
          id: `sug_${param.key}_${grounded ? grounded.start : Date.now()}_${suggestions.length}`,
          targetSection: meta.section,
          targetField: param.key,
          targetLabel: param.label,
          ...(meta.postAnalysisCode ? { postAnalysisCode: meta.postAnalysisCode } : {}),
          suggestedCode: code,
          evidence_quote: grounded ? grounded.matchedText : null,
          confidence: grounded ? (item.confidence === 'HIGH' ? 'HIGH' : 'MEDIUM') : 'UNVERIFIED',
          reasoning: String(item.reasoning || 'Implicit clue detected from cleaned transcript.'),
          source: grounded ? 'implicit_clue' : 'ungrounded_fallback',
          participant_id: grounded?.participantId || item.participant_id || 'P1',
          occurrence_index: grounded?.occurrenceIndex ?? (typeof item.occurrence_index === 'number' ? item.occurrence_index : 0),
        });
      }
    }

    return res.json({ success: true, suggestions });
  } catch (err: any) {
    console.error('[Copilot Suggest Error]:', err);
    return res.status(extractUpstreamErrorStatus(err)).json({
      error: err?.message || 'Failed to generate copilot suggestions',
    });
  }
});

/**
 * Copilot Normalize: Cross-interview PP & PP1 standardization proposals
 */
router.post('/api/copilot/normalize', (req: Request, res: Response) => {
  try {
    const { records = [] } = req.body;
    if (!Array.isArray(records)) {
      return res.status(400).json({ error: 'Invalid records payload' });
    }

    const aggregateProposals = proposeTaxonomyNormalizations(records);
    const recordMap = new Map<string, any>(records.map((r: any) => [r.id, r]));
    const flatProposals: any[] = [];

    for (const prop of aggregateProposals) {
      for (const recId of prop.affectedRecordIds) {
        const rec = recordMap.get(recId);
        if (!rec?.adkotmDecode) continue;
        const beforePP =
          rec.adkotmDecode.postAnalysisCodes?.PP ||
          rec.adkotmDecode.objects?.productsPurchased ||
          null;
        const beforePP1 =
          rec.adkotmDecode.postAnalysisCodes?.PP1 ||
          rec.adkotmDecode.objects?.brandPreferences ||
          null;

        flatProposals.push({
          ...prop,
          id: `${prop.id}_${recId}`,
          recordId: recId,
          fileName: stripRecordingExtension(rec.fileName),
          beforePP,
          afterPP: prop.normalizedValue,
          beforePP1,
          afterPP1: prop.preservedBrands[recId] || beforePP1,
        });
      }
    }

    return res.json({ success: true, proposals: flatProposals });
  } catch (err: any) {
    console.error('[Copilot Normalize Error]:', err);
    return res.status(500).json({ error: err?.message || 'Failed to analyze PP/PP1 normalization' });
  }
});

/**
 * Copilot Scan Gaps: Scans uncovered sentences in a record for missed signals
 */
router.post('/api/copilot/scan-gaps', async (req: Request, res: Response) => {
  try {
    const { record } = req.body;
    const transcript = record?.cleanedTranscript || record?.transcript;
    if (!record || !transcript || typeof transcript !== 'string') {
      return res.status(400).json({ error: 'Missing record transcript to scan' });
    }

    const uncoveredSentences = findUncoveredSentences(transcript, record.adkotmDecode);
    const deterministic = scanMissedSignals(
      transcript,
      record.adkotmDecode?.fieldStates || {},
      record.adkotmDecode?.dismissedSignalIds || []
    );

    const signals = deterministic
      .map((sig) => {
        const meta = findFieldMeta(sig.suggestedFieldKey);
        if (!meta) return null;
        return {
          id: sig.id,
          sentence: sig.sentence,
          suggestedSection: meta.section,
          suggestedField: meta.field,
          suggestedLabel: meta.label,
          ...(meta.postAnalysisCode ? { postAnalysisCode: meta.postAnalysisCode } : {}),
          suggestedCode: sig.suggestedCode,
          reasoning: sig.reason,
        };
      })
      .filter(Boolean);

    return res.json({
      success: true,
      signals,
      uncoveredCount: uncoveredSentences.length,
    });
  } catch (err: any) {
    console.error('[Copilot Scan Gaps Error]:', err);
    return res.status(500).json({ error: err?.message || 'Failed to scan uncovered sentences' });
  }
});

/**
 * Copilot Rules Re-Decode: Re-runs ADKOTM decode with custom rules and returns field-level diffs
 */
router.post('/api/copilot/redecode-rules', async (req: Request, res: Response) => {
  try {
    const { records = [], customRules = [] } = req.body;
    if (!Array.isArray(records) || records.length === 0) {
      return res.status(400).json({ error: 'Missing target records to re-decode' });
    }
    if (!process.env.GEMINI_API_KEY) {
      return res.status(500).json({ error: 'GEMINI_API_KEY is not configured on the server. Add GEMINI_API_KEY=... to your local .env file and restart the dev server.' });
    }

    const diffs: any[] = [];
    const decodedByRecordId: Record<string, any> = {};

    for (const record of records) {
      const textToDecode = record?.cleanedTranscript || record?.transcript;
      if (!textToDecode) continue;

      const candidateDecode = await runAdkotmDecodeWithGemini(
        textToDecode,
        record.fileName || 'Transcript',
        { location: record.sessionLocation, date: record.sessionDate },
        customRules
      );
      decodedByRecordId[record.id] = candidateDecode;

      const recordDiffs = computeDecodeDiffs(
        record.id,
        record.fileName || 'Transcript',
        record.adkotmDecode,
        candidateDecode
      );
      diffs.push(...recordDiffs);
    }

    return res.json({
      success: true,
      diffs,
      decodedByRecordId,
    });
  } catch (err: any) {
    console.error('[Copilot Re-Decode Error]:', err);
    return res.status(extractUpstreamErrorStatus(err)).json({
      error: err?.message || 'Failed to re-decode records with custom rules',
    });
  }
});
