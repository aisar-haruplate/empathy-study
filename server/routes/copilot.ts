import { Router, Request, Response } from 'express';
import { ThinkingLevel } from '@google/genai';
import {
  ai,
  extractUpstreamErrorStatus,
  modelCooldownUntil,
  parseJsonResponseText,
  parseRetryDelayMs,
  resolveThinkingLevelForModel,
} from '../lib/geminiClient';
import { isHumanVerifiedRecord } from '../../src/lib/adkotmCopilot';
import { sanitizeSuggestedFormula } from '../../src/lib/copilotActions';

export const copilotRouter = Router();
const router = copilotRouter;

/**
 * Client-Side RAG Embedding Endpoint (Gemini text-embedding-004)
 * Returns dense vector embeddings for transcript chunks and user queries.
 */
router.post('/api/ai-assistant/embed', async (req: Request, res: Response) => {
  try {
    const { texts = [] } = req.body;
    if (!Array.isArray(texts) || texts.length === 0) {
      return res.status(400).json({ error: 'Missing texts array for embedding' });
    }
    if (!process.env.GEMINI_API_KEY) {
      return res.status(500).json({ error: 'GEMINI_API_KEY is not configured' });
    }

    const capped = texts.slice(0, 40).map((t: any) => String(t || '').slice(0, 800));
    const embedRes: any = await ai.models.embedContent({
      model: 'text-embedding-004',
      contents: capped,
    });

    const vectors: number[][] = Array.isArray(embedRes?.embeddings)
      ? embedRes.embeddings.map((e: any) => (Array.isArray(e?.values) ? e.values : []))
      : embedRes?.embedding?.values
      ? [embedRes.embedding.values]
      : [];

    return res.json({ success: true, embeddings: vectors });
  } catch (err: any) {
    console.warn('[RAG Embed] text-embedding-004 unavailable, client will use BM25:', err?.message || err);
    return res.status(503).json({ success: false, error: err?.message || 'Embedding unavailable' });
  }
});

/**
 * Context-Aware AI Copilot Chat Endpoint (Steps 1–4)
 * Primary model: gemini-3.5-flash-lite (thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL })
 * Safe model-aware fallbacks: gemini-3.1-flash-lite (MINIMAL) -> gemini-4-hydrogen (clamped to LOW).
 */
router.post('/api/ai-assistant/chat', async (req: Request, res: Response) => {
  try {
    const {
      message,
      records = [],
      history = [],
      datasetSnapshot = null,
      ragPassages = [],
      activeModule = 'module4_cross',
      step3Context = null,
      step4Context = null,
    } = req.body;

    if (!message || typeof message !== 'string') {
      return res.status(400).json({ error: 'Missing message string' });
    }

    if (!process.env.GEMINI_API_KEY) {
      return res.status(500).json({
        error:
          'GEMINI_API_KEY is not configured on the server. Add GEMINI_API_KEY=... to your local .env file and restart the dev server.',
      });
    }

    const verifiedRecords = Array.isArray(records)
      ? records.filter((r: any) => isHumanVerifiedRecord(r))
      : [];
    const totalEligible = Array.isArray(records) ? records.length : 0;
    const isStep3 = activeModule === 'module3_decode';
    const isStep4 = activeModule === 'module4_cross';

    // Strict Zero-Hallucination Short-Circuit: Step 4 filtered view has 0 verified interviews
    const isFormulaOnlyRequest = /create|build|design|make.*(formula|scoring model|index)/i.test(message);
    if (
      isStep4 &&
      !isFormulaOnlyRequest &&
      ((step4Context && Number(step4Context.filteredVerifiedCount) === 0) ||
        (!step4Context && verifiedRecords.length === 0))
    ) {
      return res.json({
        success: true,
        reply:
          'Insufficient verified evidence (0 matching interviews) in the current Step 4 verified view. Clear active slicers or verify at least one interview in Step 3 before requesting synthesis.',
        modelUsed: 'guardrail-verified-check',
        insufficientEvidence: true,
        chartSpec: null,
        tableSpec: null,
        suggestedFormula: null,
        missedTagCards: [],
        contradictionCards: [],
        tagMergeCards: [],
        includeRdBriefCard: false,
        timestamp: new Date().toISOString(),
      });
    }

    // Fallback condensed snapshot if client did not send one
    const effectiveSnapshot =
      datasetSnapshot || {
        totalEligibleInterviews: totalEligible,
        totalVerifiedInterviews: verifiedRecords.length,
        totalDraftOrUnverifiedInterviews: Math.max(0, totalEligible - verifiedRecords.length),
        interviews: verifiedRecords.map((r: any, idx: number) => ({
          interviewId: r.id || `P${idx + 1}`,
          fileName: r.fileName,
          participantRole:
            r.adkotmDecode?.participantProfile?.participantRole ||
            r.adkotmDecode?.demographic?.familyRole ||
            r.adkotmDecode?.postAnalysisCodes?.FR ||
            null,
          householdContext: r.adkotmDecode?.participantProfile?.householdContext || null,
          venue: r.adkotmDecode?.postAnalysisCodes?.IL || r.sessionLocation || null,
          residentialLocation:
            r.adkotmDecode?.demographic?.residentialLocation ||
            r.adkotmDecode?.postAnalysisCodes?.RL ||
            null,
          awarenessLevel: r.adkotmDecode?.knowledge?.awarenessLevel || null,
          productsPurchased:
            r.adkotmDecode?.objects?.productsPurchased || r.adkotmDecode?.postAnalysisCodes?.PP || null,
          brands:
            r.adkotmDecode?.objects?.brandPreferences || r.adkotmDecode?.postAnalysisCodes?.PP1 || null,
          spendingPowerTier: r.spendingPower?.spendingPowerTier || null,
        })),
      };

    const recentHistoryText =
      Array.isArray(history) && history.length > 0
        ? history
            .slice(-6)
            .map(
              (h: any) =>
                `${h.sender === 'user' ? 'User' : 'Analyst'}: ${String(h.text || '').slice(0, 320)}`
            )
            .join('\n')
        : 'None';

    const stepModeBlock = isStep3
      ? `ACTIVE WORKSPACE MODE: STEP 3 (DECODE THEMES — SINGLE-INTERVIEW CODING & TAXONOMY COPILOT)
CURRENTLY SELECTED INTERVIEW CONTEXT (Transcript, Participant Profile, Existing Tags, Taxonomy, Duplicate Tag Candidates):
${JSON.stringify(step3Context || {}, null, 2)}

STEP 3 ACTION CARD CAPABILITIES (Populate the relevant array whenever applicable!):
A. **Gap & Missed-Signal Scanner** -> return \`missedTagCards\`:
   - Compare \`step3Context.cleanedTranscript\` against \`step3Context.adkotmTaxonomy\` (A, D, K, O, T, M) and \`step3Context.existingTags\`.
   - Surface important untagged signals (e.g., tagged Yogurt (O), but missed Every morning (T) or For digestion (M)).
   - Each card MUST use an exact verbatim quote copied directly from \`cleanedTranscript\`, an existing \`fieldKey\` from \`adkotmTaxonomy\`, \`recordId\`: "${step3Context?.selectedRecordId || ''}", \`dimension\` ("A"|"D"|"K"|"O"|"T"|"M"), concise \`code\`, \`label\`, and \`reason\`.
B. **Negative Case & Contradiction Finder + Participant Role Verification** -> return \`contradictionCards\`:
   - Detect internal contradictions within the same interview (e.g., stating "I don't buy probiotic supplements" while also saying "I buy Yakult every week").
   - Verify whether \`participantProfile.participantRole\` ("Mum" | "Dad" | "Parent (Unspecified Gender)" | "Grandparent" | "Guardian" | "Adult Self-Consumer") matches the transcript dialogue (never confuse a child's gender like "boy" with the speaker's role!).
   - Each card: \`{ id, recordId, kind: "contradiction"|"role_mismatch", title, detail, evidenceQuotes: [...], suggestedRole: valid role or null, suggestedHouseholdContext: string or null, suggestedNote: string or null }\`.
C. **Taxonomy Normalizer** -> return \`tagMergeCards\`:
   - Inspect \`step3Context.duplicateTagCandidates\` and sub-codes across verified interviews for near-duplicates (e.g., \`buying yogurt\` + \`purchase yogurt\` -> \`Yogurt Purchase\`).
   - Return actionable merge cards: \`{ id, dimension, fieldKey, sourceTags: [...], targetTag, affectedRecordIds: [...], affectedCount, reason }\`.`
      : `ACTIVE WORKSPACE MODE: STEP 4 (CROSS-ANALYSIS & SYNTHESIS — R&D INSIGHTS COPILOT)
ACTIVE STEP 4 FILTERED CONTEXT (Respecting active Step 4 slicers, polarity scores, formula weights & 6-section R&D summary):
${JSON.stringify(step4Context || {}, null, 2)}

STEP 4 ACTION CAPABILITIES:
A. **Evidence-Backed Q&A with Verbatim Citations**:
   - Answer strictly from the active slicer-filtered verified interviews (${step4Context?.filteredVerifiedCount ?? verifiedRecords.length} of ${step4Context?.totalVerifiedCount ?? verifiedRecords.length} verified).
   - Cite participants inline using exact bracketed pills: \`[Respondent #04 · Mum · Jaya Grocer]\` (or exact respondent name · role · venue from the verified payload) paired with verbatim quotes and exact counts/percentages.
B. **Natural-Language Formula Builder** -> return \`suggestedFormula\`:
   - When the user asks to create/build a custom scoring model (e.g., "Create a scoring model for parents who buy daily functional snacks for toddlers"), generate a valid weighted ADKOTM formula (\`D + O + T + A\`, etc.) where \`weights\` across \`dimensions\` sum to exactly \`100\`, with \`outputTiers\`, \`tierThresholds\`, and \`evaluationRules\`.
C. **6-Section R&D Brief & Formulation Translator** -> set \`"includeRdBriefCard": true\`:
   - When the user asks for an R&D brief, formulation brief, or product development summary, summarize all 6 canonical R&D Studio sections (\`Parent Pain Points\`, \`Ingredient Guardrails\`, \`Sensory & Flavour Cues\`, \`Format & Occasion Signals\`, \`Storage & Shelf-Life Context\`, \`Target Price Tier\`) in clean Markdown AND set \`"includeRdBriefCard": true\`.`;

    const prompt = `You are a senior qualitative empathy & R&D food-product development analyst for HaruPlate Malaysia (Pealet Sdn. Bhd.).

${stepModeBlock}

VERIFIED STUDY DATASET SNAPSHOT (HUMAN-VERIFIED ONLY — NEVER INVENT NUMBERS OR QUOTES):
${JSON.stringify(effectiveSnapshot, null, 2)}

TOP RETRIEVED VERBATIM TRANSCRIPT & CODE PASSAGES (RAG EVIDENCE):
${JSON.stringify(Array.isArray(ragPassages) ? ragPassages.slice(0, 14) : [], null, 2)}

RECENT CONVERSATION CONTEXT:
${recentHistoryText}

USER REQUEST:
"${message}"

STRICT ZERO-HALLUCINATION & FORMATTING GUARDRAILS:
1. **ZERO HALLUCINATION GUARDRAIL (CRITICAL)**:
   - If the verified dataset contains **0 matching interviews** or insufficient evidence for the user's specific query (for example, asking about "Dads in Penang" when 0 verified interviews match Dad + Penang, or asking about a venue/brand not present in the verified records):
     * You MUST set \`"insufficientEvidence": true\`.
     * Your \`"reply"\` MUST begin with \`Insufficient verified evidence (0 matching interviews)\` and briefly state what verified roles/venues ARE present.
     * NEVER fabricate quotes, counts, percentages, or insights. Set \`chartSpec\`, \`tableSpec\`, \`suggestedFormula\` to \`null\` and action card arrays to \`[]\`.
2. **EXACT MATH & VERBATIM CITATIONS**:
   - Every count, percentage, polarity rate, and score MUST come strictly from the verified payloads above.
   - Cite participants inline using \`[Respondent Name · Role · Venue]\` with verbatim quotes.
   - End grounded data answers with a compact \`### Referenced Evidence\` bullet list.
3. **CHARTS (NO 3D OR PIE CHARTS)**:
   - Only return \`chartSpec\` when visual comparison/breakdown is helpful or requested. Allowed types: \`"horizontal_bar" | "stacked_bar" | "bar"\`. HaruPlate hex colors only: \`#528BCA\`, \`#4FA896\`, \`#E5B822\`, \`#7C8CE0\`, \`#D97A75\`.
4. **ACTION CARDS**:
   - Populate \`missedTagCards\`, \`contradictionCards\`, \`tagMergeCards\`, \`suggestedFormula\`, or \`includeRdBriefCard\` ONLY when relevant to the user's request and backed by real evidence in the payload. Otherwise return \`[]\` / \`null\` / \`false\`.

Return ONLY valid JSON matching this exact structure:
{
  "reply": "Clean Markdown response...",
  "insufficientEvidence": false,
  "chartSpec": null,
  "tableSpec": null,
  "suggestedFormula": null,
  "missedTagCards": [],
  "contradictionCards": [],
  "tagMergeCards": [],
  "includeRdBriefCard": false
}`;

    // Primary: gemini-3.5-flash-lite (MINIMAL thinking), safe model-aware fallbacks including gemini-4-hydrogen (clamped to LOW)
    const candidateModels = [
      'gemini-3.5-flash-lite',
      'gemini-3.1-flash-lite',
      'gemini-4-hydrogen',
    ] as const;

    let responseText = '';
    let modelUsed: string = candidateModels[0];
    let lastError: any = null;

    for (const modelName of candidateModels) {
      if (modelCooldownUntil[modelName] && Date.now() < modelCooldownUntil[modelName]) {
        continue;
      }

      const safeThinkingLevel = resolveThinkingLevelForModel(modelName, ThinkingLevel.MINIMAL);
      try {
        const response = await ai.models.generateContent({
          model: modelName,
          contents: prompt,
          config: {
            responseMimeType: 'application/json',
            maxOutputTokens: 4096,
            thinkingConfig: { thinkingLevel: safeThinkingLevel },
          },
        });
        responseText = response.text || '';
        modelUsed = modelName;
        if (responseText.trim()) break;
      } catch (err: any) {
        lastError = err;
        const errStatus = extractUpstreamErrorStatus(err);
        if (errStatus === 429) {
          modelCooldownUntil[modelName] = Date.now() + parseRetryDelayMs(err);
        }
        console.warn(
          `[AI Copilot] ${modelName} (thinking=${safeThinkingLevel}) failed (${errStatus}), attempting fallback:`,
          err?.message || err
        );
      }
    }

    if (!responseText) {
      throw lastError || new Error('All Gemini Copilot models failed to respond.');
    }

    const parsed = parseJsonResponseText(responseText) || {};
    const rawReply = String(parsed.reply || 'Analysis complete.');
    const insufficientEvidence =
      Boolean(parsed.insufficientEvidence) ||
      /insufficient verified evidence\s*\(0 matching interviews\)/i.test(rawReply);

    // Sanitize action cards cleanly
    const missedTagCards = Array.isArray(parsed.missedTagCards)
      ? parsed.missedTagCards
          .filter((c: any) => c && c.code && c.quote)
          .slice(0, 6)
          .map((c: any, idx: number) => ({
            id: String(c.id || `missed-${Date.now()}-${idx}`),
            recordId: String(c.recordId || step3Context?.selectedRecordId || ''),
            dimension: ['A', 'D', 'K', 'O', 'T', 'M'].includes(c.dimension) ? c.dimension : 'O',
            fieldKey: String(c.fieldKey || 'productsPurchased'),
            label: String(c.label || c.fieldKey || 'ADKOTM Signal'),
            ...(c.postAnalysisCode ? { postAnalysisCode: c.postAnalysisCode } : {}),
            code: String(c.code).trim(),
            quote: String(c.quote).trim(),
            reason: String(c.reason || 'Untagged ADKOTM signal found in transcript.').trim(),
          }))
      : [];

    const contradictionCards = Array.isArray(parsed.contradictionCards)
      ? parsed.contradictionCards
          .filter((c: any) => c && (c.title || c.detail))
          .slice(0, 5)
          .map((c: any, idx: number) => ({
            id: String(c.id || `contra-${Date.now()}-${idx}`),
            recordId: String(c.recordId || step3Context?.selectedRecordId || ''),
            kind: c.kind === 'role_mismatch' ? 'role_mismatch' : 'contradiction',
            title: String(c.title || 'Dialogue Consistency Check').trim(),
            detail: String(c.detail || '').trim(),
            evidenceQuotes: Array.isArray(c.evidenceQuotes)
              ? c.evidenceQuotes.map((q: any) => String(q).trim()).filter(Boolean)
              : [],
            suggestedRole: c.suggestedRole || null,
            suggestedHouseholdContext:
              c.suggestedHouseholdContext !== undefined ? c.suggestedHouseholdContext : null,
            suggestedNote: c.suggestedNote || null,
          }))
      : [];

    const tagMergeCards = Array.isArray(parsed.tagMergeCards)
      ? parsed.tagMergeCards
          .filter(
            (c: any) =>
              c &&
              Array.isArray(c.sourceTags) &&
              c.sourceTags.length >= 2 &&
              typeof c.targetTag === 'string' &&
              c.targetTag.trim()
          )
          .slice(0, 6)
          .map((c: any, idx: number) => ({
            id: String(c.id || `merge-${Date.now()}-${idx}`),
            dimension: ['A', 'D', 'K', 'O', 'T', 'M'].includes(c.dimension) ? c.dimension : 'O',
            fieldKey: c.fieldKey ? String(c.fieldKey) : undefined,
            sourceTags: c.sourceTags.map((t: any) => String(t).trim()).filter(Boolean),
            targetTag: String(c.targetTag).trim(),
            affectedRecordIds: Array.isArray(c.affectedRecordIds)
              ? c.affectedRecordIds.map((id: any) => String(id))
              : [],
            affectedCount: Number(c.affectedCount) || (Array.isArray(c.affectedRecordIds) ? c.affectedRecordIds.length : 0),
            reason: String(c.reason || 'Deduplicate equivalent sub-codes for clean Step 4 aggregation.').trim(),
          }))
      : [];

    const sanitizedFormula = insufficientEvidence
      ? null
      : sanitizeSuggestedFormula(parsed.suggestedFormula);

    return res.json({
      success: true,
      reply: rawReply,
      modelUsed,
      insufficientEvidence,
      chartSpec: insufficientEvidence ? null : parsed.chartSpec || null,
      tableSpec: insufficientEvidence ? null : parsed.tableSpec || null,
      suggestedFormula: sanitizedFormula,
      missedTagCards: insufficientEvidence ? [] : missedTagCards,
      contradictionCards: insufficientEvidence ? [] : contradictionCards,
      tagMergeCards: insufficientEvidence ? [] : tagMergeCards,
      includeRdBriefCard: !insufficientEvidence && Boolean(parsed.includeRdBriefCard),
      timestamp: new Date().toISOString(),
    });
  } catch (err: any) {
    console.error('AI Assistant error:', err);
    return res.status(500).json({
      error: err.message || 'Failed to process AI assistant request',
      reply: 'An error occurred while analyzing the dataset. Please verify your query or try again.',
    });
  }
});
