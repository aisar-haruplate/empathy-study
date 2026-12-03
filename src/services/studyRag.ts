import type { ADKOTMDimensionKey, CrossAnalysisFormula, InterviewRecord } from '../types';
import {
  ADKOTM_PARAMETER_CATALOG,
  ensureFieldStates,
  isHumanVerifiedRecord,
  isRetailVenueName,
  stripRecordingExtension,
} from '../lib/adkotmCopilot';
import { isAnalysisEligibleRecord } from '../lib/recordEligibility';
import {
  CrossAnalysisEngine,
  DEFAULT_CROSS_ANALYSIS_FORMULAS,
} from '../domain/adkotm/CrossAnalysisEngine';
import {
  computeCohortAwarenessSummaries,
  computeProductBrandTaxonomy,
  resolveDynamicEntityLabel,
} from '../lib/cohortAnalytics';
import { collectRoleEmpathyExportItems } from '../lib/step4Export';

export interface RagEvidenceChunk {
  id: string;
  fileName: string;
  interviewId: string;
  timestamp?: string;
  speaker?: string;
  text: string;
  category?: ADKOTMDimensionKey;
  subCategory?: string;
  normalizedCode?: string;
  quote?: string;
  isVerified: boolean;
}

export interface RetrievedEvidenceItem {
  chunk: RagEvidenceChunk;
  score: number;
  method: 'hybrid' | 'bm25';
}

export interface StudyCodeMetric {
  code: string;
  interviewCount: number;
  percentageOfVerified: number;
  signalSharePercent: number;
  matchingFileNames: string[];
}

export interface StudySubCategoryMetric {
  key: string;
  label: string;
  shortCode?: string;
  dimension: ADKOTMDimensionKey;
  statedInterviews: number;
  statedPercentage: number;
  topCodes: StudyCodeMetric[];
}

export interface StudyInterviewRow {
  interviewId: string;
  participantTag: string;
  fileName: string;
  sessionDate: string | null;
  isVerified: boolean;
  roleEntity: string | null;
  interviewLocation: string | null;
  residentialLocation: string | null;
  familyRole: string | null;
  age: string | null;
  awarenessLevel: string | null;
  productsPurchased: string | null;
  brands: string | null;
  spendingPowerTier: string | null;
  cleanedExcerpt: string | null;
  verifiedCodes: Record<string, string>;
  evidenceQuotes: Record<string, string>;
  step4FormulaScores: Record<string, { tier: string | null; score?: number; breakdown?: string }>;
}

export interface StudyRoleEmpathySummary {
  roleLabel: string;
  interviewCount: number;
  withAwarenessCount: number;
  withoutAwarenessCount: number;
  says: string[];
  thinks: string[];
  feels: string[];
  does: string[];
  pains: string[];
  gains: string[];
  withAwarenessPathways: string[];
  withoutAwarenessPathways: string[];
}

export interface StudyDatasetSnapshot {
  totalEligibleInterviews: number;
  totalVerifiedInterviews: number;
  totalDraftOrUnverifiedInterviews: number;
  totalVerifiedSignals: number;
  dimensionCounts: Record<ADKOTMDimensionKey, { signalCount: number; interviewCount: number; interviewPercentage: number; signalSharePercent: number }>;
  subCategoryMetrics: StudySubCategoryMetric[];
  productTaxonomy: { bucket: string; count: number; pct: number; brands: { brand: string; count: number }[] }[];
  cohortAwareness: { cohort: string; total: number; withAwareness: number; withoutAwareness: number; withAwarenessPct: number }[];
  interviews: StudyInterviewRow[];
  activeFormulaId: string;
  activeFormulas: {
    id: string;
    name: string;
    code: string;
    dimensions: string[];
    outputTiers: string[];
    weights?: Partial<Record<ADKOTMDimensionKey, number>>;
    description: string;
  }[];
  roleEmpathyMaps: StudyRoleEmpathySummary[];
}

const EMBEDDING_CACHE_KEY = 'empathy_rag_embeddings_v1';
const memoryEmbeddingCache = new Map<string, number[]>();

function hashText(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

function loadEmbeddingCache(): Record<string, number[]> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(EMBEDDING_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function persistEmbeddingCache(entries: Record<string, number[]>): void {
  if (typeof window === 'undefined') return;
  try {
    // Keep cache bounded to ~180 most recent chunk embeddings to avoid localStorage quota issues
    const keys = Object.keys(entries);
    const trimmed: Record<string, number[]> = {};
    const startIdx = Math.max(0, keys.length - 180);
    for (let i = startIdx; i < keys.length; i++) {
      trimmed[keys[i]] = entries[keys[i]];
    }
    window.localStorage.setItem(EMBEDDING_CACHE_KEY, JSON.stringify(trimmed));
  } catch {
    // ignore storage quota errors
  }
}

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2);
}

/**
 * Computes a deterministic, exact-math snapshot from the study's Human Verified interviews
 * (clearly separated from unverified Copilot Draft records) so the AI Copilot never hallucinates
 * counts or percentages.
 */
export function buildStudyDatasetSnapshot(
  records: InterviewRecord[],
  activeFormulas: CrossAnalysisFormula[] = [],
  activeFormulaId?: string | null
): StudyDatasetSnapshot {
  const eligible = records.filter(isAnalysisEligibleRecord);
  const verified = eligible.filter(isHumanVerifiedRecord);
  const draftCount = eligible.length - verified.length;

  const effectiveFormulas =
    activeFormulas.length > 0 ? activeFormulas : DEFAULT_CROSS_ANALYSIS_FORMULAS;
  const resolvedActiveFormulaId =
    activeFormulaId && effectiveFormulas.some((f) => f.id === activeFormulaId)
      ? activeFormulaId
      : effectiveFormulas[0]?.id || 'spending_power';
  const engine = new CrossAnalysisEngine();

  const totalVerifiedInterviews = verified.length;
  const dimOrder: ADKOTMDimensionKey[] = ['A', 'D', 'K', 'O', 'T', 'M'];
  const dimSignals: Record<ADKOTMDimensionKey, number> = { A: 0, D: 0, K: 0, O: 0, T: 0, M: 0 };
  const dimInterviews: Record<ADKOTMDimensionKey, Set<string>> = {
    A: new Set(),
    D: new Set(),
    K: new Set(),
    O: new Set(),
    T: new Set(),
    M: new Set(),
  };

  let totalVerifiedSignals = 0;

  // Map: paramKey -> { statedSet, codeMap: normalizedCode -> Set<fileName> }
  const subCatMap = new Map<
    string,
    {
      statedIds: Set<string>;
      codeToFiles: Map<string, Set<string>>;
    }
  >();

  const interviewRows: StudyInterviewRow[] = [];

  for (let idx = 0; idx < verified.length; idx++) {
    const r = verified[idx];
    const cleanName = stripRecordingExtension(r.fileName);
    const states = ensureFieldStates(r.adkotmDecode, 'ACCEPTED');
    const verifiedCodes: Record<string, string> = {};
    const evidenceQuotes: Record<string, string> = {};

    for (const param of ADKOTM_PARAMETER_CATALOG) {
      const item = states[param.key];
      if (!item || item.status === 'REJECTED' || !item.code || !item.code.trim()) continue;
      const codeVal = item.code.trim();
      const fieldKey = param.shortCode || param.key;
      verifiedCodes[fieldKey] = codeVal;
      if (item.evidence_quote && item.evidence_quote.trim()) {
        evidenceQuotes[fieldKey] = item.evidence_quote.trim().slice(0, 160);
      }

      totalVerifiedSignals += 1;
      dimSignals[param.dimension] += 1;
      dimInterviews[param.dimension].add(r.id);

      let entry = subCatMap.get(param.key);
      if (!entry) {
        entry = { statedIds: new Set(), codeToFiles: new Map() };
        subCatMap.set(param.key, entry);
      }
      entry.statedIds.add(r.id);

      // Split comma/semicolon lists for array fields like brands/supplements/foods
      const codeParts = param.isArray || param.key === 'brandPreferences'
        ? codeVal.split(/[,;]+/).map((s) => s.trim()).filter(Boolean)
        : [codeVal];

      for (const part of codeParts) {
        let files = entry.codeToFiles.get(part);
        if (!files) {
          files = new Set<string>();
          entry.codeToFiles.set(part, files);
        }
        files.add(cleanName);
      }
    }

    const step4FormulaScores: Record<string, { tier: string | null; score?: number; breakdown?: string }> = {};
    for (const f of effectiveFormulas) {
      const computed = engine.evaluateRecord(r, f);
      step4FormulaScores[f.id] = {
        tier: computed.tier,
        score: computed.evaluation.score,
        breakdown: computed.breakdownText || undefined,
      };
    }

    const dec = r.adkotmDecode;
    const rawRl =
      verifiedCodes.RL ||
      dec?.demographic?.residentialLocation ||
      dec?.demographic?.residentialDistrict ||
      dec?.postAnalysisCodes?.RL ||
      null;
    const cleanRl = rawRl && !isRetailVenueName(rawRl) ? rawRl : null;
    const cleanedText = (r.cleanedTranscript || r.translatedTranscript || r.transcript || '')
      .replace(/\s+/g, ' ')
      .trim();

    interviewRows.push({
      interviewId: r.id,
      participantTag: `P${idx + 1}`,
      fileName: cleanName,
      sessionDate: r.sessionDate || dec?.metadata?.interviewTime || null,
      isVerified: true,
      roleEntity: resolveDynamicEntityLabel(r) || null,
      interviewLocation:
        verifiedCodes.IL || dec?.metadata?.interviewLocation || dec?.postAnalysisCodes?.IL || null,
      residentialLocation: cleanRl,
      familyRole: verifiedCodes.FR || dec?.demographic?.familyRole || dec?.postAnalysisCodes?.FR || null,
      age: verifiedCodes.ageGroup || dec?.demographic?.age || null,
      awarenessLevel:
        verifiedCodes.awarenessLevel ||
        dec?.knowledge?.awarenessLevel ||
        dec?.knowledge?.awarenessOnGutHealth ||
        null,
      productsPurchased:
        verifiedCodes.PP || dec?.objects?.productsPurchased || dec?.postAnalysisCodes?.PP || null,
      brands: verifiedCodes.PP1 || dec?.objects?.brandPreferences || dec?.postAnalysisCodes?.PP1 || null,
      spendingPowerTier:
        step4FormulaScores.spending_power?.tier || r.spendingPower?.spendingPowerTier || null,
      cleanedExcerpt: cleanedText ? cleanedText.slice(0, 260) : null,
      verifiedCodes,
      evidenceQuotes,
      step4FormulaScores,
    });
  }

  const dimensionCounts = {} as StudyDatasetSnapshot['dimensionCounts'];
  for (const dim of dimOrder) {
    const ic = dimInterviews[dim].size;
    const sc = dimSignals[dim];
    dimensionCounts[dim] = {
      signalCount: sc,
      interviewCount: ic,
      interviewPercentage:
        totalVerifiedInterviews > 0 ? round1((ic / totalVerifiedInterviews) * 100) : 0,
      signalSharePercent: totalVerifiedSignals > 0 ? round1((sc / totalVerifiedSignals) * 100) : 0,
    };
  }

  const subCategoryMetrics: StudySubCategoryMetric[] = [];
  for (const param of ADKOTM_PARAMETER_CATALOG) {
    const entry = subCatMap.get(param.key);
    if (!entry || entry.statedIds.size === 0) continue;

    const topCodes: StudyCodeMetric[] = Array.from(entry.codeToFiles.entries())
      .map(([code, fileSet]) => {
        const files = Array.from(fileSet);
        return {
          code,
          interviewCount: files.length,
          percentageOfVerified:
            totalVerifiedInterviews > 0 ? round1((files.length / totalVerifiedInterviews) * 100) : 0,
          signalSharePercent:
            totalVerifiedSignals > 0 ? round1((files.length / totalVerifiedSignals) * 100) : 0,
          matchingFileNames: files,
        };
      })
      .sort((a, b) => b.interviewCount - a.interviewCount || a.code.localeCompare(b.code))
      .slice(0, 12);

    subCategoryMetrics.push({
      key: param.key,
      label: param.label,
      shortCode: param.shortCode,
      dimension: param.dimension,
      statedInterviews: entry.statedIds.size,
      statedPercentage:
        totalVerifiedInterviews > 0
          ? round1((entry.statedIds.size / totalVerifiedInterviews) * 100)
          : 0,
      topCodes,
    });
  }

  const productTaxonomy = computeProductBrandTaxonomy(verified).map((pb) => ({
    bucket: pb.bucket,
    count: pb.count,
    pct: pb.pct,
    brands: pb.brands.slice(0, 8),
  }));

  const cohortAwareness = computeCohortAwarenessSummaries(verified).map((c) => ({
    cohort: c.cohort,
    total: c.total,
    withAwareness: c.withAwareness,
    withoutAwareness: c.withoutAwareness,
    withAwarenessPct: c.withAwarenessPct,
  }));

  const roleEmpathyMaps: StudyRoleEmpathySummary[] = collectRoleEmpathyExportItems(verified).map(
    (item) => ({
      roleLabel: item.roleLabel,
      interviewCount: item.interviewCount,
      withAwarenessCount: item.withAwarenessCount,
      withoutAwarenessCount: item.withoutAwarenessCount,
      says: item.bullets.says.slice(0, 5),
      thinks: item.bullets.thinks.slice(0, 5),
      feels: item.bullets.feels.slice(0, 5),
      does: item.bullets.does.slice(0, 5),
      pains: item.bullets.pains.slice(0, 5),
      gains: item.bullets.gains.slice(0, 5),
      withAwarenessPathways: item.withAwarenessBranches.map(
        (b) =>
          `${b.label} (${b.count})${
            b.children?.length ? ` -> ${b.children.map((c) => c.label).join(', ')}` : ''
          }`
      ),
      withoutAwarenessPathways: item.withoutAwarenessBranches.map(
        (b) =>
          `${b.label} (${b.count})${
            b.children?.length ? ` -> ${b.children.map((c) => c.label).join(', ')}` : ''
          }`
      ),
    })
  );

  return {
    totalEligibleInterviews: eligible.length,
    totalVerifiedInterviews,
    totalDraftOrUnverifiedInterviews: draftCount,
    totalVerifiedSignals,
    dimensionCounts,
    subCategoryMetrics,
    productTaxonomy,
    cohortAwareness,
    interviews: interviewRows,
    activeFormulaId: resolvedActiveFormulaId,
    activeFormulas: effectiveFormulas.map((f) => ({
      id: f.id,
      name: f.name,
      code: f.code,
      dimensions: f.dimensions,
      outputTiers: f.outputTiers,
      weights: f.weights,
      description: f.description,
    })),
    roleEmpathyMaps,
  };
}

/**
 * Indexes all uploaded raw/cleaned transcripts and ADKOTM decodes into granular RAG evidence chunks.
 */
export function buildRagChunks(records: InterviewRecord[]): RagEvidenceChunk[] {
  const chunks: RagEvidenceChunk[] = [];
  const eligible = records.filter(isAnalysisEligibleRecord);

  for (const r of eligible) {
    const isVerified = isHumanVerifiedRecord(r);
    const cleanName = stripRecordingExtension(r.fileName);

    // 1. Index ADKOTM coded evidence chunks first (high precision)
    if (r.adkotmDecode) {
      const states = ensureFieldStates(r.adkotmDecode, isVerified ? 'ACCEPTED' : 'STAGED');
      for (const param of ADKOTM_PARAMETER_CATALOG) {
        const item = states[param.key];
        if (!item || item.status === 'REJECTED' || !item.code?.trim()) continue;
        const quote = item.evidence_quote?.trim() || '';
        const text = `[${param.dimension} · ${param.label}] ${item.code.trim()}${
          quote ? ` — "${quote}"` : ''
        }`;
        chunks.push({
          id: `code_${r.id}_${param.key}`,
          fileName: cleanName,
          interviewId: r.id,
          timestamp: r.sessionDate,
          text,
          category: param.dimension,
          subCategory: param.shortCode || param.label,
          normalizedCode: item.code.trim(),
          quote: quote || undefined,
          isVerified,
        });
      }
    }

    // 2. Index raw / cleaned transcript passages in sentence windows (~280-360 chars)
    const transcript = (r.cleanedTranscript || r.translatedTranscript || r.transcript || '').trim();
    if (transcript) {
      const sentences = transcript
        .split(/(?<=[.!?])\s+|\n+/)
        .map((s) => s.trim())
        .filter((s) => s.length >= 10);

      let buf = '';
      let chunkIdx = 0;
      const flush = () => {
        if (!buf.trim()) return;
        chunks.push({
          id: `tx_${r.id}_${chunkIdx++}`,
          fileName: cleanName,
          interviewId: r.id,
          timestamp: r.sessionDate,
          text: buf.trim(),
          quote: buf.trim(),
          isVerified,
        });
        buf = '';
      };

      for (const sent of sentences) {
        if ((buf + ' ' + sent).trim().length > 340 && buf.length > 0) {
          flush();
        }
        buf = buf ? `${buf} ${sent}` : sent;
      }
      flush();
    }
  }

  return chunks;
}

function cosineSimilarity(a: number[], b: number[]): number {
  if (!a || !b || a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom > 0 ? dot / denom : 0;
}

/**
 * Deterministic BM25 + ADKOTM metadata boost scorer (works instantly offline or as hybrid blend).
 */
function scoreChunksBm25(query: string, chunks: RagEvidenceChunk[]): number[] {
  if (chunks.length === 0) return [];
  const qTokens = tokenize(query);
  if (qTokens.length === 0) {
    return chunks.map((c) => (c.isVerified ? 1 : 0.4));
  }

  const docs = chunks.map((c) =>
    tokenize(`${c.fileName} ${c.category || ''} ${c.subCategory || ''} ${c.normalizedCode || ''} ${c.text}`)
  );
  const N = docs.length;
  const avgDl = docs.reduce((sum, d) => sum + d.length, 0) / Math.max(1, N);

  const df = new Map<string, number>();
  for (const d of docs) {
    const uniq = new Set(d);
    for (const tok of uniq) {
      df.set(tok, (df.get(tok) || 0) + 1);
    }
  }

  const k1 = 1.4;
  const b = 0.75;

  return docs.map((docTokens, idx) => {
    const tf = new Map<string, number>();
    for (const tok of docTokens) {
      tf.set(tok, (tf.get(tok) || 0) + 1);
    }
    const dl = Math.max(1, docTokens.length);
    let score = 0;
    for (const qt of qTokens) {
      const freq = tf.get(qt) || 0;
      if (freq === 0) continue;
      const docFreq = df.get(qt) || 0;
      const idf = Math.log(1 + (N - docFreq + 0.5) / (docFreq + 0.5));
      score += idf * ((freq * (k1 + 1)) / (freq + k1 * (1 - b + b * (dl / avgDl))));
    }
    // Slight preference for Human Verified chunks over unverified drafts
    if (chunks[idx].isVerified) {
      score = score * 1.25 + 0.15;
    }
    return score;
  });
}

/**
 * Retrieves top-K verbatim transcript passages & coded evidence using Gemini text-embedding-004
 * cosine similarity (cached in memory & localStorage by text hash) blended with BM25 fallback.
 */
export async function retrieveRelevantEvidence(
  query: string,
  chunks: RagEvidenceChunk[],
  safePostJson?: <T = any>(url: string, payload: any) => Promise<T>,
  topK = 10
): Promise<{ items: RetrievedEvidenceItem[]; mode: 'hybrid' | 'bm25' }> {
  if (chunks.length === 0) {
    return { items: [], mode: 'bm25' };
  }

  const bm25Raw = scoreChunksBm25(query, chunks);
  const maxBm25 = Math.max(0.0001, ...bm25Raw);
  const bm25Norm = bm25Raw.map((s) => s / maxBm25);

  // Pre-filter candidate pool to top 32 by BM25 so embedding calls stay fast & cheap
  const candidateIndices = chunks
    .map((_, idx) => idx)
    .sort((a, b) => bm25Norm[b] - bm25Norm[a])
    .slice(0, Math.min(32, chunks.length));

  if (safePostJson) {
    try {
      const persisted = loadEmbeddingCache();
      const queryHash = `q_${hashText(query)}`;
      const missingTexts: { key: string; text: string }[] = [];

      const getCached = (key: string): number[] | undefined =>
        memoryEmbeddingCache.get(key) || persisted[key];

      if (!getCached(queryHash)) {
        missingTexts.push({ key: queryHash, text: query.slice(0, 600) });
      }

      const candKeys = candidateIndices.map((idx) => {
        const c = chunks[idx];
        const key = `c_${hashText(c.text)}`;
        if (!getCached(key)) {
          missingTexts.push({ key, text: c.text.slice(0, 600) });
        }
        return key;
      });

      if (missingTexts.length > 0) {
        const res = await safePostJson<{ success: boolean; embeddings?: number[][] }>(
          '/api/ai-assistant/embed',
          { texts: missingTexts.map((m) => m.text) }
        );
        if (res?.success && Array.isArray(res.embeddings) && res.embeddings.length === missingTexts.length) {
          for (let i = 0; i < missingTexts.length; i++) {
            const vec = res.embeddings[i];
            if (Array.isArray(vec) && vec.length > 0) {
              memoryEmbeddingCache.set(missingTexts[i].key, vec);
              persisted[missingTexts[i].key] = vec;
            }
          }
          persistEmbeddingCache(persisted);
        }
      }

      const queryVec = getCached(queryHash);
      if (queryVec && queryVec.length > 0) {
        const scored: RetrievedEvidenceItem[] = candidateIndices.map((chunkIdx, i) => {
          const chunkVec = getCached(candKeys[i]);
          const cos = chunkVec ? Math.max(0, cosineSimilarity(queryVec, chunkVec)) : 0;
          const blended = 0.65 * cos + 0.35 * bm25Norm[chunkIdx];
          return {
            chunk: chunks[chunkIdx],
            score: blended,
            method: 'hybrid',
          };
        });

        scored.sort((a, b) => b.score - a.score);
        return { items: scored.slice(0, topK), mode: 'hybrid' };
      }
    } catch {
      // Fall back cleanly to instant BM25 retrieval if offline or embedding endpoint unavailable
    }
  }

  const fallbackItems: RetrievedEvidenceItem[] = candidateIndices
    .map((idx) => ({
      chunk: chunks[idx],
      score: bm25Norm[idx],
      method: 'bm25' as const,
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);

  return { items: fallbackItems, mode: 'bm25' };
}
