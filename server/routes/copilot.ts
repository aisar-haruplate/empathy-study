import { Router, Request, Response } from 'express';
import { ThinkingLevel, Type } from '@google/genai';
import { ai, extractUpstreamErrorStatus, parseJsonResponseText } from '../lib/geminiClient';
import {
  isHumanVerifiedRecord,
  stripRecordingExtension,
} from '../../src/lib/adkotmCopilot';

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
 * AI Assistant Chat & Product-Development RAG Analyst
 * Uses gemini-3-flash-preview with automatic fallback to gemini-2.5-flash on 404/429/error.
 */
router.post('/api/ai-assistant/chat', async (req: Request, res: Response) => {
  try {
    const {
      message,
      records = [],
      history = [],
      datasetSnapshot = null,
      ragPassages = [],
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

    // Fallback condensed snapshot if client did not send one
    const effectiveSnapshot =
      datasetSnapshot || {
        totalEligibleInterviews: totalEligible,
        totalVerifiedInterviews: verifiedRecords.length,
        totalDraftOrUnverifiedInterviews: Math.max(0, totalEligible - verifiedRecords.length),
        interviews: verifiedRecords.map((r: any, idx: number) => ({
          interviewId: r.id || `P${idx + 1}`,
          fileName: r.fileName,
          familyRole: r.adkotmDecode?.demographic?.familyRole || r.adkotmDecode?.postAnalysisCodes?.FR || null,
          residentialLocation: r.adkotmDecode?.demographic?.residentialLocation || r.adkotmDecode?.postAnalysisCodes?.RL || null,
          awarenessLevel: r.adkotmDecode?.knowledge?.awarenessLevel || null,
          productsPurchased: r.adkotmDecode?.objects?.productsPurchased || r.adkotmDecode?.postAnalysisCodes?.PP || null,
          brands: r.adkotmDecode?.objects?.brandPreferences || r.adkotmDecode?.postAnalysisCodes?.PP1 || null,
          spendingPowerTier: r.spendingPower?.spendingPowerTier || null,
        })),
      };

    const recentHistoryText = Array.isArray(history) && history.length > 0
      ? history
          .slice(-6)
          .map((h: any) => `${h.sender === 'user' ? 'User' : 'Analyst'}: ${String(h.text || '').slice(0, 320)}`)
          .join('\n')
      : 'None';

    const prompt = `You are a senior qualitative empathy & food-product development analyst for HaruPlate Malaysia (Pealet Sdn. Bhd.).
You synthesize verified Malaysian family eating habits, gut-health awareness, pain points, brand/product preferences, Step 4 Cross-Analysis decision matrix scores, and Role-Grouped Empathy Maps into actionable product concepts, positioning, and Step 4 decision-matrix formulas.

FULL MULTI-STEP STUDY REFERENCE PAYLOAD (STEPS 1-4 · HUMAN VERIFIED ONLY — DO NOT HALLUCINATE OR INVENT NUMBERS):
${JSON.stringify(effectiveSnapshot, null, 2)}

TOP RETRIEVED VERBATIM TRANSCRIPT & CODE PASSAGES (RAG EVIDENCE):
${JSON.stringify(Array.isArray(ragPassages) ? ragPassages.slice(0, 14) : [], null, 2)}

RECENT CONVERSATION CONTEXT:
${recentHistoryText}

USER REQUEST:
"${message}"

STRICT ANALYTICAL, CITATION & FORMATTING RULES:
1. **EXACT PERCENTAGES & ZERO HALLUCINATION**:
   - Every count, percentage, tier score, and brand count MUST come strictly from the FULL MULTI-STEP STUDY REFERENCE PAYLOAD above (covering Interview Registry, Verified ADKOTM Decodes, Product Taxonomy + PP1 Brands, Step 4 Decision Matrix Scores, and Role-Grouped Empathy Maps & Awareness Trees).
   - Always show exact verifiable math in your reply (e.g., "7 of 10 verified interviews = 70.0%").
   - Clearly distinguish "Human Verified" interviews (${effectiveSnapshot.totalVerifiedInterviews}) from unverified "Copilot Draft" interviews (${effectiveSnapshot.totalDraftOrUnverifiedInterviews || 0}). Never fabricate unseen data.
2. **EXPLICIT INLINE EVIDENCE CITATIONS & REFERENCED EVIDENCE SECTION**:
   - Every inference, insight, or product recommendation MUST cite concrete participant evidence inline using bracketed tags like \`[P1 · Mummy with Kids, AEON Shah Alam]\` paired with a verbatim quote or exact metric from the payload.
   - Always end your "reply" with a compact \`### Referenced Evidence\` bullet list naming the exact interviews, roles, venues (\`[IL]\` vs. \`[RL]\`), and key decoded signals backing your answer.
3. **CLEAN RICH MARKDOWN FORMATTING**:
   - Format "reply" using clean Markdown: \`###\` / \`####\` section headings, \`**bold**\` callouts, bulleted/numbered lists, blockquotes (\`>\`) for standout verbatim quotes, and Markdown tables when comparing segments, brands, or Step 4 tiers.
4. **CHARTS (NO 3D OR PIE CHARTS)**:
   - If the user asks for a chart, visual comparison, distribution, or breakdown, return "chartSpec" using ONLY:
     * type: "horizontal_bar" | "stacked_bar" | "bar" (NEVER "pie" or 3D)
     * title, description, xAxisLabel, yAxisLabel
     * data: array of { label, value, secondaryValue?, percentage?, color?, matchingFiles? } computed strictly from the verified snapshot!
     * Use HaruPlate 4-pebble hex accents only: "#528BCA" (cornflower blue), "#4FA896" (mint green), "#E5B822" (sunburst yellow), "#7C8CE0" (indigo), "#D97A75" (coral).
5. **TRACEABLE TABLES**:
   - When comparing habits, brands, or segments across interviews, you may return "tableSpec": { "title": "...", "description": "...", "columns": ["..."], "rows": [["..."]] } with exact verified counts/percentages and filenames.
6. **STEP 4 FORMULAS**:
   - If the user asks to create, build, or add a Step 4 formula / decision-matrix index (e.g., product-fit, health proactivity, spending power):
     * Return "suggestedFormula": {
         "id": "unique_slug",
         "name": "Formula Name",
         "code": "K + O + A",
         "analysisCodes": "AW + PP + Routine",
         "dimensions": ["K", "O", "A"],
         "description": "Clear product-development rationale...",
         "outputTiers": ["High Fit", "Moderate Fit", "Low Fit"],
         "weights": { "K": 40, "O": 35, "A": 25 },
         "tierThresholds": [75, 45, 0],
         "evaluationRules": "Exact scoring rubric...",
         "isCustom": true
       }
     * Weights across chosen dimensions MUST sum to 100.
7. Set chartSpec, tableSpec, and suggestedFormula to null if not requested.

Return ONLY valid JSON:
{
  "reply": "Well-structured Markdown response with ### headings, **bold** takeaways, inline [P# · Role, Venue] citations, verbatim quotes, and a compact ### Referenced Evidence section...",
  "chartSpec": null,
  "tableSpec": null,
  "suggestedFormula": null
}`;

    const candidateModels = ['gemini-3-flash-preview', 'gemini-2.5-flash'];
    let responseText = '';
    let modelUsed = candidateModels[0];
    let lastError: any = null;

    for (const modelName of candidateModels) {
      try {
        const response = await ai.models.generateContent({
          model: modelName,
          contents: prompt,
          config: {
            responseMimeType: 'application/json',
          },
        });
        responseText = response.text || '';
        modelUsed = modelName;
        break;
      } catch (err: any) {
        lastError = err;
        const errStatus = extractUpstreamErrorStatus(err);
        console.warn(`[AI Copilot] ${modelName} failed (${errStatus}), attempting fallback:`, err?.message || err);
      }
    }

    if (!responseText) {
      throw lastError || new Error('All Gemini Copilot models failed to respond.');
    }

    const parsed = parseJsonResponseText(responseText) || {};

    return res.json({
      success: true,
      reply: parsed.reply || 'Analysis complete.',
      modelUsed,
      chartSpec: parsed.chartSpec || null,
      tableSpec: parsed.tableSpec || null,
      suggestedFormula: parsed.suggestedFormula || null,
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

