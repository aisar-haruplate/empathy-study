import type {
  ADKOTMDimensionKey,
  ADKOTMFieldItem,
  AiChatSourceRef,
  CopilotContradictionCard,
  CopilotMissedTagCard,
  CopilotRdBriefCard,
  CopilotStep4Context,
  CopilotTagMergeCard,
  CrossAnalysisFormula,
  InterviewRecord,
  ParticipantRoleValue,
  PostAnalysisCodeKey,
  StatementPolarityMap,
} from '../types';
import {
  ADKOTM_PARAM_MAP,
  ADKOTM_PARAMETER_CATALOG,
  ensureFieldStates,
  getBaseParamKey,
  isHumanVerifiedRecord,
  proposeTaxonomyNormalizations,
  stripRecordingExtension,
  syncFlatDecodeFromFieldStates,
} from './adkotmCopilot';
import { createEmptyDecode } from './adkotmUtils';
import {
  buildHeuristicPolarityMap,
  computeStep4PolarityAnalytics,
  resolveRecordParticipantContext,
} from './step4Sentiment';
import {
  buildHaruplateRdReport,
  EMPTY_RD_SECTION_NOTICE,
  type HaruplateRdReport,
} from '../utils/rdReportBuilder';
import { DEFAULT_CROSS_ANALYSIS_FORMULAS } from '../domain/adkotm/CrossAnalysisEngine';

const VALID_ROLES = new Set<ParticipantRoleValue>([
  'Mum',
  'Dad',
  'Parent (Unspecified Gender)',
  'Grandparent',
  'Guardian',
  'Adult Self-Consumer',
]);

const DEFAULT_FIELD_BY_DIMENSION: Record<ADKOTMDimensionKey, string> = {
  A: 'dailyRoutine',
  D: 'familyRole',
  K: 'awarenessOnGutHealth',
  O: 'productsPurchased',
  T: 'consumptionFrequency',
  M: 'interviewLocation',
};

const STOP_WORDS = new Set([
  'the',
  'a',
  'an',
  'and',
  'or',
  'of',
  'for',
  'to',
  'in',
  'at',
  'on',
  'with',
  'from',
  'my',
  'our',
  'their',
  'kids',
  'kid',
  'child',
  'children',
]);

const SYNONYM_STEMS: Record<string, string> = {
  buying: 'buy',
  bought: 'buy',
  buys: 'buy',
  purchase: 'buy',
  purchasing: 'buy',
  purchased: 'buy',
  purchases: 'buy',
  shopping: 'buy',
  shop: 'buy',
  drinking: 'drink',
  drinks: 'drink',
  drank: 'drink',
  consume: 'drink',
  consuming: 'drink',
  consumption: 'drink',
  eating: 'eat',
  eats: 'eat',
  ate: 'eat',
  probiotics: 'probiotic',
  supplements: 'supplement',
  vitamins: 'vitamin',
  yogurts: 'yogurt',
  yoghurt: 'yogurt',
  yoghurts: 'yogurt',
  sachets: 'sachet',
  powders: 'powder',
  bottles: 'bottle',
  pouches: 'pouch',
  daily: 'everyday',
  everyday: 'everyday',
  mummies: 'mum',
  mummy: 'mum',
  mother: 'mum',
  mothers: 'mum',
  moms: 'mum',
  mom: 'mum',
  daddies: 'dad',
  daddy: 'dad',
  father: 'dad',
  fathers: 'dad',
};

function normalizeTagSignature(raw: string): string {
  const tokens = raw
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 1 && !STOP_WORDS.has(w))
    .map((w) => SYNONYM_STEMS[w] || (w.length > 4 && w.endsWith('s') ? w.slice(0, -1) : w));
  const uniqueSorted = Array.from(new Set(tokens)).sort();
  return uniqueSorted.join(' ');
}

function toTitleCase(input: string): string {
  return input
    .trim()
    .split(/\s+/)
    .map((word) => (word.length > 0 ? word[0].toUpperCase() + word.slice(1) : ''))
    .join(' ');
}

/**
 * Scans accepted/manual ADKOTM sub-codes across records (preferring human-verified records)
 * to detect near-duplicate tags such as "buying yogurt" + "purchase yogurt" -> "Yogurt Purchase".
 */
export function findDuplicateTagCandidates(records: InterviewRecord[]): CopilotTagMergeCard[] {
  const verified = records.filter(isHumanVerifiedRecord);
  const scope = verified.length > 0 ? verified : records.filter((r) => Boolean(r.adkotmDecode));
  const cards: CopilotTagMergeCard[] = [];
  const seenClusterKeys = new Set<string>();

  // 1. Include deterministic PP / PP1 taxonomy normalization proposals
  const ppProposals = proposeTaxonomyNormalizations(scope);
  for (const prop of ppProposals) {
    if (!prop.originalValues || prop.originalValues.length < 2) continue;
    const key = `O:${prop.normalizedValue.toLowerCase()}`;
    if (seenClusterKeys.has(key)) continue;
    seenClusterKeys.add(key);
    cards.push({
      id: `merge-pp-${prop.id}`,
      dimension: 'O',
      fieldKey: prop.field === 'PP' ? 'productsPurchased' : 'brandPreferences',
      sourceTags: prop.originalValues,
      targetTag: prop.normalizedValue,
      affectedRecordIds: prop.affectedRecordIds,
      affectedCount: prop.affectedRecordIds.length,
      reason: prop.reason || 'Standardize equivalent product/brand tags for clean Step 4 counts.',
    });
  }

  // 2. General near-duplicate sub-code scan across all ADKOTM dimensions
  const clusters = new Map<
    string,
    {
      dimension: ADKOTMDimensionKey;
      fieldKey: string;
      variants: Map<string, number>;
      recordIds: Set<string>;
    }
  >();

  for (const rec of scope) {
    if (!rec.adkotmDecode) continue;
    const states = ensureFieldStates(rec.adkotmDecode, 'STAGED');
    for (const [fieldKey, item] of Object.entries(states)) {
      if (!item || (item.status !== 'ACCEPTED' && item.status !== 'MANUAL')) continue;
      if (!item.code || !item.code.trim()) continue;
      const baseKey = getBaseParamKey(fieldKey);
      const param = ADKOTM_PARAM_MAP.get(baseKey);
      const dimension: ADKOTMDimensionKey = param?.dimension || 'O';

      const parts = item.code
        .split(/[,;\n]+/)
        .map((s) => s.trim())
        .filter((s) => s.length >= 3 && s.length <= 64);

      for (const rawTag of parts) {
        const sig = normalizeTagSignature(rawTag);
        if (!sig || sig.length < 3) continue;
        const clusterKey = `${dimension}::${sig}`;
        let entry = clusters.get(clusterKey);
        if (!entry) {
          entry = {
            dimension,
            fieldKey: baseKey,
            variants: new Map(),
            recordIds: new Set(),
          };
          clusters.set(clusterKey, entry);
        }
        entry.variants.set(rawTag, (entry.variants.get(rawTag) || 0) + 1);
        entry.recordIds.add(rec.id);
      }
    }
  }

  let idx = 1;
  for (const [clusterKey, entry] of clusters.entries()) {
    const distinctLower = new Set(Array.from(entry.variants.keys()).map((v) => v.toLowerCase().trim()));
    if (distinctLower.size < 2) continue;

    const sortedVariants = Array.from(entry.variants.entries()).sort((a, b) => {
      if (b[1] !== a[1]) return b[1] - a[1];
      return a[0].length - b[0].length;
    });
    const sourceTags = sortedVariants.map(([tag]) => tag);
    const canonical = toTitleCase(sourceTags[0]);
    const dedupKey = `${entry.dimension}:${canonical.toLowerCase()}`;
    if (seenClusterKeys.has(dedupKey)) continue;
    seenClusterKeys.add(dedupKey);

    cards.push({
      id: `merge-dup-${idx++}-${clusterKey.replace(/[^a-z0-9]/gi, '').slice(0, 12)}`,
      dimension: entry.dimension,
      fieldKey: entry.fieldKey,
      sourceTags,
      targetTag: canonical,
      affectedRecordIds: Array.from(entry.recordIds),
      affectedCount: entry.recordIds.size,
      reason: `Near-duplicate ${entry.dimension} tags detected across ${entry.recordIds.size} interview(s). Merging prevents split counts in Step 4.`,
    });
  }

  return cards.slice(0, 8);
}

export interface Step3CopilotContextPayload {
  selectedRecordId: string;
  fileName: string;
  respondentLabel: string;
  venue: string | null;
  reviewStatus: string;
  cleanedTranscript: string;
  participantProfile: {
    participantRole: string | null;
    householdContext: string | null;
    detectionConfidence: string | null;
  };
  existingTags: {
    accepted: Array<{ fieldKey: string; dimension: ADKOTMDimensionKey; label: string; code: string; quote: string | null }>;
    manual: Array<{ fieldKey: string; dimension: ADKOTMDimensionKey; label: string; code: string; quote: string | null }>;
    draft: Array<{ fieldKey: string; dimension: ADKOTMDimensionKey; label: string; code: string; quote: string | null }>;
  };
  adkotmTaxonomy: Array<{
    fieldKey: string;
    dimension: ADKOTMDimensionKey;
    label: string;
    shortCode?: string;
  }>;
  duplicateTagCandidates: CopilotTagMergeCard[];
}

export function buildStep3CopilotContext(
  activeRecord: InterviewRecord | null,
  allRecords: InterviewRecord[]
): Step3CopilotContextPayload | null {
  if (!activeRecord) return null;

  const states = activeRecord.adkotmDecode
    ? ensureFieldStates(activeRecord.adkotmDecode, 'STAGED')
    : {};

  const accepted: Step3CopilotContextPayload['existingTags']['accepted'] = [];
  const manual: Step3CopilotContextPayload['existingTags']['manual'] = [];
  const draft: Step3CopilotContextPayload['existingTags']['draft'] = [];

  for (const [fieldKey, item] of Object.entries(states)) {
    if (!item || !item.code || !item.code.trim()) continue;
    const baseKey = getBaseParamKey(fieldKey);
    const param = ADKOTM_PARAM_MAP.get(baseKey);
    const entry = {
      fieldKey,
      dimension: (param?.dimension || 'O') as ADKOTMDimensionKey,
      label: param?.label || baseKey,
      code: item.code.trim(),
      quote: item.evidence_quote?.trim() || null,
    };
    if (item.status === 'ACCEPTED') accepted.push(entry);
    else if (item.status === 'MANUAL') manual.push(entry);
    else if (item.status === 'STAGED') draft.push(entry);
  }

  const profile = resolveRecordParticipantContext(activeRecord);
  const rawTranscript = (
    activeRecord.cleanedTranscript ||
    activeRecord.translatedTranscript ||
    activeRecord.transcript ||
    ''
  ).trim();

  return {
    selectedRecordId: activeRecord.id,
    fileName: activeRecord.fileName,
    respondentLabel: stripRecordingExtension(activeRecord.fileName),
    venue:
      activeRecord.adkotmDecode?.postAnalysisCodes?.IL ||
      activeRecord.adkotmDecode?.metadata?.interviewLocation ||
      activeRecord.sessionLocation ||
      null,
    reviewStatus: activeRecord.reviewStatus || 'unprocessed',
    cleanedTranscript: rawTranscript.slice(0, 7500),
    participantProfile: {
      participantRole: profile.participantRole,
      householdContext: profile.householdContext,
      detectionConfidence: activeRecord.adkotmDecode?.participantProfile?.detectionConfidence || null,
    },
    existingTags: { accepted, manual, draft },
    adkotmTaxonomy: ADKOTM_PARAMETER_CATALOG.map((p) => ({
      fieldKey: p.key,
      dimension: p.dimension,
      label: p.label,
      ...(p.shortCode ? { shortCode: p.shortCode } : {}),
    })),
    duplicateTagCandidates: findDuplicateTagCandidates(allRecords),
  };
}

export function formatRdBriefMarkdown(report: HaruplateRdReport): string {
  const ov = report.studySummary.overallPolarity;
  const lines: string[] = [
    `# HaruPlate Malaysia · 6-Section R&D Formulation Brief`,
    `_Verified Base: ${report.studySummary.verifiedInterviews} interviews · ${report.studySummary.totalVerifiedStatements} verified statements · Polarity: ${ov.positivePct}% Positive / ${ov.neutralPct}% Neutral / ${ov.negativePct}% Negative_`,
    '',
    `## ${report.parentPainPoints.title}`,
    ...(report.parentPainPoints.emptyNotice
      ? [`- ${report.parentPainPoints.emptyNotice}`]
      : report.parentPainPoints.items.slice(0, 5).map((item) => {
          const quote = item.quotes[0]
            ? ` — "${item.quotes[0].quote}" (${item.quotes[0].respondentId} · ${item.quotes[0].participantRole})`
            : '';
          return `- **${item.painTheme}** (${item.frequency} mentions, ${item.interviewReach} interviews)${quote}`;
        })),
    '',
    `## ${report.ingredientGuardrails.title}`,
    ...(report.ingredientGuardrails.emptyNotice
      ? [`- ${report.ingredientGuardrails.emptyNotice}`]
      : [
          ...report.ingredientGuardrails.mustHave
            .slice(0, 4)
            .map((g) => `- **Must-Have (+):** ${g.constraint} [${g.category}, ${g.mentions} mentions]`),
          ...report.ingredientGuardrails.mustAvoid
            .slice(0, 4)
            .map((g) => `- **Must-Avoid (-):** ${g.constraint} [${g.category}, ${g.mentions} mentions]`),
        ]),
    '',
    `## ${report.sensoryAndFlavourCues.title}`,
    ...(report.sensoryAndFlavourCues.emptyNotice
      ? [`- ${report.sensoryAndFlavourCues.emptyNotice}`]
      : report.sensoryAndFlavourCues.radarDimensions.map(
          (d) =>
            `- **${d.dimension}:** ${d.netPreference} (+${d.likedCount} / -${d.dislikedCount})`
        )),
    '',
    `## ${report.formatAndOccasionSignals.title}`,
    ...(report.formatAndOccasionSignals.emptyNotice
      ? [`- ${report.formatAndOccasionSignals.emptyNotice}`]
      : report.formatAndOccasionSignals.recommendedFormats.map(
          (f) => `- **${f.format}** (${f.fitScore} fit): ${f.rationale}`
        )),
    '',
    `## ${report.storageAndShelfLifeContext.title}`,
    ...(report.storageAndShelfLifeContext.emptyNotice
      ? [`- ${report.storageAndShelfLifeContext.emptyNotice}`]
      : [
          `- **Channel Mode:** ${report.storageAndShelfLifeContext.dominantChannelMode} (Ambient: ${report.storageAndShelfLifeContext.ambientSignals}, Chilled: ${report.storageAndShelfLifeContext.chilledSignals})`,
          `- **Target Shelf Life:** ${report.storageAndShelfLifeContext.recommendedShelfLifeMonths ?? 'TBD'} months`,
          `- **Filling Method:** ${report.storageAndShelfLifeContext.recommendedFillingMethod}`,
        ]),
    '',
    `## ${report.targetPriceTier.title}`,
    ...(report.targetPriceTier.emptyNotice
      ? [`- ${report.targetPriceTier.emptyNotice}`]
      : [
          `- **Target Tier:** ${report.targetPriceTier.recommendedTargetTier}`,
          `- **Loyalty vs Price Sensitivity:** ${report.targetPriceTier.brandLoyaltyVsPriceSensitivity.loyaltyToPriceRatio}`,
          `- **COGS Guidance:** ${report.targetPriceTier.cogsGuidance}`,
        ]),
  ];

  return lines.join('\n');
}

export function buildCopilotRdBriefCard(report: HaruplateRdReport): CopilotRdBriefCard {
  const sections: CopilotRdBriefCard['sections'] = [
    {
      key: 'parentPainPoints',
      title: '1. Parent Pain Points',
      summary: report.parentPainPoints.emptyNotice
        ? EMPTY_RD_SECTION_NOTICE
        : `${report.parentPainPoints.items.length} ranked pain theme(s) from verified interviews`,
      bullets: report.parentPainPoints.emptyNotice
        ? [EMPTY_RD_SECTION_NOTICE]
        : report.parentPainPoints.items
            .slice(0, 3)
            .map((p) => `${p.painTheme} (${p.frequency}× · ${p.participantRoles.join(', ') || 'Parent'})`),
    },
    {
      key: 'ingredientGuardrails',
      title: '2. Ingredient Guardrails',
      summary: report.ingredientGuardrails.emptyNotice
        ? EMPTY_RD_SECTION_NOTICE
        : `${report.ingredientGuardrails.mustHave.length} Must-Have · ${report.ingredientGuardrails.mustAvoid.length} Must-Avoid`,
      bullets: report.ingredientGuardrails.emptyNotice
        ? [EMPTY_RD_SECTION_NOTICE]
        : [
            ...report.ingredientGuardrails.mustHave.slice(0, 2).map((g) => `✓ Must-Have: ${g.constraint}`),
            ...report.ingredientGuardrails.mustAvoid.slice(0, 2).map((g) => `✕ Must-Avoid: ${g.constraint}`),
          ],
    },
    {
      key: 'sensoryAndFlavourCues',
      title: '3. Sensory & Flavour Cues',
      summary: report.sensoryAndFlavourCues.emptyNotice
        ? EMPTY_RD_SECTION_NOTICE
        : '5-Axis Sensory Radar (Sweet · Bitter · Sour · Herbal · Floral)',
      bullets: report.sensoryAndFlavourCues.emptyNotice
        ? [EMPTY_RD_SECTION_NOTICE]
        : report.sensoryAndFlavourCues.radarDimensions
            .filter((d) => d.netPreference !== 'Unstated')
            .slice(0, 5)
            .map((d) => `${d.dimension}: ${d.netPreference} (+${d.likedCount}/-${d.dislikedCount})`),
    },
    {
      key: 'formatAndOccasionSignals',
      title: '4. Format & Occasion Signals',
      summary: report.formatAndOccasionSignals.emptyNotice
        ? EMPTY_RD_SECTION_NOTICE
        : `Lead format: ${report.formatAndOccasionSignals.recommendedFormats[0]?.format || 'Powder Sachet'}`,
      bullets: report.formatAndOccasionSignals.emptyNotice
        ? [EMPTY_RD_SECTION_NOTICE]
        : report.formatAndOccasionSignals.recommendedFormats
            .slice(0, 3)
            .map((f) => `${f.format} (${f.fitScore}) — ${f.rationale}`),
    },
    {
      key: 'storageAndShelfLifeContext',
      title: '5. Storage & Shelf-Life Context',
      summary: report.storageAndShelfLifeContext.emptyNotice
        ? EMPTY_RD_SECTION_NOTICE
        : `${report.storageAndShelfLifeContext.dominantChannelMode} · ${report.storageAndShelfLifeContext.recommendedShelfLifeMonths ?? '—'} mo target`,
      bullets: report.storageAndShelfLifeContext.emptyNotice
        ? [EMPTY_RD_SECTION_NOTICE]
        : [
            `Ambient signals: ${report.storageAndShelfLifeContext.ambientSignals} · Chilled signals: ${report.storageAndShelfLifeContext.chilledSignals}`,
            `Filling: ${report.storageAndShelfLifeContext.recommendedFillingMethod}`,
          ],
    },
    {
      key: 'targetPriceTier',
      title: '6. Target Price Tier',
      summary: report.targetPriceTier.emptyNotice
        ? EMPTY_RD_SECTION_NOTICE
        : report.targetPriceTier.recommendedTargetTier,
      bullets: report.targetPriceTier.emptyNotice
        ? [EMPTY_RD_SECTION_NOTICE]
        : [
            `Loyalty vs Price Ratio: ${report.targetPriceTier.brandLoyaltyVsPriceSensitivity.loyaltyToPriceRatio}`,
            report.targetPriceTier.cogsGuidance,
          ],
    },
  ];

  return {
    title: '6-Section R&D Formulation Brief',
    subtitle: `${report.studySummary.verifiedInterviews} verified interviews · ${report.studySummary.totalVerifiedStatements} verified statements`,
    verifiedInterviews: report.studySummary.verifiedInterviews,
    totalVerifiedStatements: report.studySummary.totalVerifiedStatements,
    sections,
    markdown: formatRdBriefMarkdown(report),
  };
}

export interface Step4CopilotContextResult {
  filteredVerifiedRecords: InterviewRecord[];
  rdReport: HaruplateRdReport;
  rdBriefCard: CopilotRdBriefCard;
  payload: {
    activeTab: 'sentiment' | 'matrix' | 'empathy_map';
    slicers: CopilotStep4Context['slicers'];
    filteredVerifiedCount: number;
    totalVerifiedCount: number;
    activeFormula: {
      id: string;
      name: string;
      code: string;
      dimensions: ADKOTMDimensionKey[];
      weights?: Record<string, number>;
      outputTiers: string[];
    } | null;
    polaritySummary: {
      totalStatements: number;
      positiveCount: number;
      neutralCount: number;
      negativeCount: number;
      positivePct: number;
      neutralPct: number;
      negativePct: number;
    };
    rdReportSummary: {
      parentPainPoints: Array<{ theme: string; frequency: number; roles: string[]; sampleQuote: string | null }>;
      mustHave: string[];
      mustAvoid: string[];
      sensoryRadar: Array<{ dimension: string; netPreference: string; liked: number; disliked: number }>;
      recommendedFormats: Array<{ format: string; fitScore: string; rationale: string }>;
      storageMode: string;
      shelfLifeMonths: number | null;
      targetPriceTier: string;
      loyaltyRatio: string;
    };
  };
}

export function buildStep4CopilotContext(
  allRecords: InterviewRecord[],
  step4Context?: CopilotStep4Context | null,
  formulas: CrossAnalysisFormula[] = DEFAULT_CROSS_ANALYSIS_FORMULAS
): Step4CopilotContextResult {
  const allVerified = allRecords.filter(isHumanVerifiedRecord);
  const hasFilterIds = Array.isArray(step4Context?.filteredRecordIds);
  const allowedIds = hasFilterIds ? new Set(step4Context!.filteredRecordIds) : null;
  const filteredVerifiedRecords = allowedIds
    ? allVerified.filter((r) => allowedIds.has(r.id))
    : allVerified;

  const activeFormula =
    step4Context?.activeFormula || formulas[0] || DEFAULT_CROSS_ANALYSIS_FORMULAS[0];

  const polarityMap: StatementPolarityMap =
    step4Context?.polarityMap && Object.keys(step4Context.polarityMap).length > 0
      ? step4Context.polarityMap
      : buildHeuristicPolarityMap(filteredVerifiedRecords);

  const polarityAgg = computeStep4PolarityAnalytics(filteredVerifiedRecords, polarityMap);
  const rdReport = buildHaruplateRdReport({
    records: filteredVerifiedRecords,
    formulas,
    activeFormula,
    polarityMap,
  });

  return {
    filteredVerifiedRecords,
    rdReport,
    rdBriefCard: buildCopilotRdBriefCard(rdReport),
    payload: {
      activeTab: step4Context?.activeTab || 'sentiment',
      slicers: step4Context?.slicers || {
        tier: 'ALL',
        FR: 'ALL',
        IL: 'ALL',
        AW: 'ALL',
        PP: 'ALL',
        search: '',
      },
      filteredVerifiedCount: filteredVerifiedRecords.length,
      totalVerifiedCount: allVerified.length,
      activeFormula: activeFormula
        ? {
            id: activeFormula.id,
            name: activeFormula.name,
            code: activeFormula.code,
            dimensions: activeFormula.dimensions,
            weights: activeFormula.weights,
            outputTiers: activeFormula.outputTiers,
          }
        : null,
      polaritySummary: {
        totalStatements: polarityAgg.totalStatements,
        positiveCount: polarityAgg.positiveCount,
        neutralCount: polarityAgg.neutralCount,
        negativeCount: polarityAgg.negativeCount,
        positivePct: polarityAgg.positivePct,
        neutralPct: polarityAgg.neutralPct,
        negativePct: polarityAgg.negativePct,
      },
      rdReportSummary: {
        parentPainPoints: rdReport.parentPainPoints.items.slice(0, 6).map((p) => ({
          theme: p.painTheme,
          frequency: p.frequency,
          roles: p.participantRoles,
          sampleQuote: p.quotes[0]?.quote || null,
        })),
        mustHave: rdReport.ingredientGuardrails.mustHave.slice(0, 6).map((g) => g.constraint),
        mustAvoid: rdReport.ingredientGuardrails.mustAvoid.slice(0, 6).map((g) => g.constraint),
        sensoryRadar: rdReport.sensoryAndFlavourCues.radarDimensions.map((d) => ({
          dimension: d.dimension,
          netPreference: d.netPreference,
          liked: d.likedCount,
          disliked: d.dislikedCount,
        })),
        recommendedFormats: rdReport.formatAndOccasionSignals.recommendedFormats.map((f) => ({
          format: f.format,
          fitScore: f.fitScore,
          rationale: f.rationale,
        })),
        storageMode: rdReport.storageAndShelfLifeContext.dominantChannelMode,
        shelfLifeMonths: rdReport.storageAndShelfLifeContext.recommendedShelfLifeMonths,
        targetPriceTier: rdReport.targetPriceTier.recommendedTargetTier,
        loyaltyRatio: rdReport.targetPriceTier.brandLoyaltyVsPriceSensitivity.loyaltyToPriceRatio,
      },
    },
  };
}

/**
 * Enriches RAG source references with Participant Role & Venue so Step 4 citation pills
 * render cleanly as `[Respondent #04 · Mum · Jaya Grocer]`.
 */
export function enrichSourceRefsWithRecordMeta(
  sources: AiChatSourceRef[],
  records: InterviewRecord[]
): AiChatSourceRef[] {
  const byId = new Map<string, InterviewRecord>();
  records.forEach((r) => byId.set(r.id, r));

  return sources.map((src) => {
    const rec = byId.get(src.interviewId);
    if (!rec) return src;
    const profile = resolveRecordParticipantContext(rec);
    const venue =
      rec.adkotmDecode?.postAnalysisCodes?.IL ||
      rec.adkotmDecode?.metadata?.interviewLocation ||
      rec.sessionLocation ||
      null;
    const cleanName = stripRecordingExtension(rec.fileName);
    return {
      ...src,
      respondentLabel: cleanName,
      participantRole: profile.participantRole,
      venue,
    };
  });
}

/**
 * Inserts a Copilot missed-signal tag directly into the record's Step 3 Copilot Coding Sheet
 * (`fieldStates`) and syncs flat ADKOTM structures. Returns previous snapshot for Undo.
 */
export function applyMissedTagCardToRecord(
  record: InterviewRecord,
  card: CopilotMissedTagCard
): { updatedRecord: InterviewRecord; previousRecord: InterviewRecord; insertedKey: string } {
  const previousRecord: InterviewRecord = JSON.parse(JSON.stringify(record));
  const baseDecode = record.adkotmDecode ? JSON.parse(JSON.stringify(record.adkotmDecode)) : createEmptyDecode();
  const nextStates: Record<string, ADKOTMFieldItem> = ensureFieldStates(baseDecode, 'STAGED');

  const requestedBase = getBaseParamKey(card.fieldKey || '');
  const resolvedBaseKey = ADKOTM_PARAM_MAP.has(requestedBase)
    ? requestedBase
    : DEFAULT_FIELD_BY_DIMENSION[card.dimension] || 'productsPurchased';

  let targetKey = resolvedBaseKey;
  if (nextStates[resolvedBaseKey]?.code && nextStates[resolvedBaseKey]?.status !== 'REJECTED') {
    let suffix = 2;
    while (
      nextStates[`${resolvedBaseKey}__${suffix}`]?.code &&
      nextStates[`${resolvedBaseKey}__${suffix}`]?.status !== 'REJECTED'
    ) {
      suffix++;
    }
    targetKey = `${resolvedBaseKey}__${suffix}`;
  }

  nextStates[targetKey] = {
    code: card.code.trim(),
    evidence_quote: card.quote.trim() || null,
    confidence: 'HIGH',
    status: 'MANUAL',
    reasoning: card.reason || 'Accepted from AI Copilot Missed-Signal Scanner',
    source: 'manual',
  };

  const syncedDecode = syncFlatDecodeFromFieldStates(nextStates, baseDecode);
  syncedDecode.decodedAt = new Date().toISOString();

  const updatedRecord: InterviewRecord = {
    ...record,
    decodeStatus: 'decoded',
    adkotmDecode: syncedDecode,
  };

  return { updatedRecord, previousRecord, insertedKey: targetKey };
}

/**
 * Applies a 1-click Participant Role fix and/or Contradiction verification note to a Step 3 record.
 * Returns full previous snapshot for Undo.
 */
export function applyContradictionFixToRecord(
  record: InterviewRecord,
  card: CopilotContradictionCard
): { updatedRecord: InterviewRecord; previousRecord: InterviewRecord } {
  const previousRecord: InterviewRecord = JSON.parse(JSON.stringify(record));
  const baseDecode = record.adkotmDecode ? JSON.parse(JSON.stringify(record.adkotmDecode)) : createEmptyDecode();
  const nextStates: Record<string, ADKOTMFieldItem> = ensureFieldStates(baseDecode, 'STAGED');

  if (card.suggestedRole && VALID_ROLES.has(card.suggestedRole)) {
    const nextHousehold =
      card.suggestedHouseholdContext !== undefined
        ? card.suggestedHouseholdContext
        : baseDecode.participantProfile?.householdContext ?? null;

    baseDecode.participantProfile = {
      participantRole: card.suggestedRole,
      householdContext: nextHousehold,
      detectionConfidence: 'Manual',
    };
    baseDecode.demographic.familyRole = card.suggestedRole;
    baseDecode.postAnalysisCodes.FR = card.suggestedRole;
    nextStates.familyRole = {
      code: card.suggestedRole,
      evidence_quote: card.evidenceQuotes[0] || nextStates.familyRole?.evidence_quote || null,
      confidence: 'HIGH',
      status: 'MANUAL',
      reasoning: card.detail || 'Role verified via AI Copilot Contradiction Check',
      source: 'manual',
    };
  }

  const noteText = (card.suggestedNote || (card.kind === 'contradiction' ? `${card.title}: ${card.detail}` : '')).trim();
  if (noteText) {
    let targetKey = 'understandingSummary';
    if (nextStates[targetKey]?.code && nextStates[targetKey]?.status !== 'REJECTED') {
      let suffix = 2;
      while (
        nextStates[`${targetKey}__${suffix}`]?.code &&
        nextStates[`${targetKey}__${suffix}`]?.status !== 'REJECTED'
      ) {
        suffix++;
      }
      targetKey = `${targetKey}__${suffix}`;
    }
    nextStates[targetKey] = {
      code: noteText.slice(0, 180),
      evidence_quote: card.evidenceQuotes.join(' / ').slice(0, 320) || null,
      confidence: 'HIGH',
      status: 'MANUAL',
      reasoning: `Copilot ${card.kind === 'contradiction' ? 'Contradiction' : 'Role'} Note`,
      source: 'manual',
    };
  }

  const syncedDecode = syncFlatDecodeFromFieldStates(nextStates, baseDecode);
  if (baseDecode.participantProfile) {
    syncedDecode.participantProfile = baseDecode.participantProfile;
  }
  syncedDecode.decodedAt = new Date().toISOString();

  return {
    updatedRecord: {
      ...record,
      decodeStatus: 'decoded',
      adkotmDecode: syncedDecode,
    },
    previousRecord,
  };
}

/**
 * Merges duplicate sourceTags into targetTag across all affected records so Step 4 counts
 * remain deduplicated. Returns previous snapshots for 1-click Undo.
 */
export function applyTagMergeAcrossRecords(
  allRecords: InterviewRecord[],
  card: CopilotTagMergeCard
): { updatedRecords: InterviewRecord[]; previousRecords: InterviewRecord[] } {
  const sourceLowerSet = new Set(card.sourceTags.map((t) => t.toLowerCase().trim()).filter(Boolean));
  const target = card.targetTag.trim();
  const affectedIdSet = new Set(card.affectedRecordIds);
  const updatedRecords: InterviewRecord[] = [];
  const previousRecords: InterviewRecord[] = [];

  if (!target || sourceLowerSet.size === 0) {
    return { updatedRecords, previousRecords };
  }

  for (const rec of allRecords) {
    if (!rec.adkotmDecode) continue;
    if (affectedIdSet.size > 0 && !affectedIdSet.has(rec.id)) continue;

    const states = ensureFieldStates(rec.adkotmDecode, 'STAGED');
    let changed = false;
    const nextStates: Record<string, ADKOTMFieldItem> = { ...states };

    for (const [fieldKey, item] of Object.entries(states)) {
      if (!item?.code) continue;
      const baseKey = getBaseParamKey(fieldKey);
      const param = ADKOTM_PARAM_MAP.get(baseKey);
      if (card.dimension && param && param.dimension !== card.dimension) continue;

      const tokens = item.code
        .split(/([,;\n]+)/)
        .map((part) => {
          const trimmed = part.trim();
          if (!trimmed || /^[,;\n]+$/.test(part)) return part;
          if (sourceLowerSet.has(trimmed.toLowerCase())) {
            changed = true;
            return target;
          }
          return part;
        });

      if (changed) {
        // Deduplicate merged comma-separated tokens cleanly
        const joined = tokens.join('');
        const dedupedParts: string[] = [];
        const seen = new Set<string>();
        for (const t of joined.split(/[,;\n]+/).map((s) => s.trim()).filter(Boolean)) {
          const low = t.toLowerCase();
          if (!seen.has(low)) {
            seen.add(low);
            dedupedParts.push(t);
          }
        }
        nextStates[fieldKey] = {
          ...item,
          code: dedupedParts.join(', '),
          status: item.status === 'ACCEPTED' || item.status === 'MANUAL' ? item.status : 'MANUAL',
        };
      }
    }

    if (changed) {
      previousRecords.push(JSON.parse(JSON.stringify(rec)));
      const synced = syncFlatDecodeFromFieldStates(nextStates, rec.adkotmDecode);
      synced.decodedAt = new Date().toISOString();
      updatedRecords.push({
        ...rec,
        adkotmDecode: synced,
      });
    }
  }

  return { updatedRecords, previousRecords };
}

/**
 * Ensures any AI-suggested Step 4 formula has valid ADKOTM dimensions, output tiers,
 * and weights summing strictly to 100.
 */
export function sanitizeSuggestedFormula(raw: any): CrossAnalysisFormula | null {
  if (!raw || typeof raw !== 'object' || !raw.name) return null;
  const validDims: ADKOTMDimensionKey[] = ['A', 'D', 'K', 'O', 'T', 'M'];
  const dims: ADKOTMDimensionKey[] = Array.isArray(raw.dimensions)
    ? raw.dimensions.filter((d: any): d is ADKOTMDimensionKey => validDims.includes(d))
    : ['D', 'O', 'T', 'A'];
  const finalDims: ADKOTMDimensionKey[] = dims.length > 0 ? dims : ['D', 'O', 'T', 'A'];

  const rawWeights: Record<string, number> = raw.weights && typeof raw.weights === 'object' ? raw.weights : {};
  const numericEntries = finalDims.map((d) => {
    const val = Number(rawWeights[d]);
    return [d, Number.isFinite(val) && val > 0 ? Math.round(val) : 0] as const;
  });

  const totalRaw = numericEntries.reduce((sum, [, v]) => sum + v, 0);
  const weights: Record<string, number> = {};
  if (totalRaw <= 0) {
    const base = Math.floor(100 / finalDims.length);
    let remainder = 100 - base * finalDims.length;
    for (const d of finalDims) {
      weights[d] = base + (remainder > 0 ? 1 : 0);
      if (remainder > 0) remainder--;
    }
  } else {
    let running = 0;
    numericEntries.forEach(([d, val], idx) => {
      if (idx === numericEntries.length - 1) {
        weights[d] = Math.max(1, 100 - running);
      } else {
        const scaled = Math.max(1, Math.round((val / totalRaw) * 100));
        weights[d] = scaled;
        running += scaled;
      }
    });
  }

  const outputTiers =
    Array.isArray(raw.outputTiers) && raw.outputTiers.length >= 2
      ? raw.outputTiers.map((t: any) => String(t).trim()).filter(Boolean)
      : ['High Fit', 'Moderate Fit', 'Low Fit'];

  const safeSlug = String(raw.id || raw.name)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');

  return {
    id: safeSlug || `custom_formula_${Date.now()}`,
    name: String(raw.name).trim(),
    code: String(raw.code || finalDims.join(' + ')).trim(),
    analysisCodes: String(raw.analysisCodes || finalDims.join(' + ')).trim(),
    dimensions: finalDims,
    description: String(raw.description || 'Custom Step 4 weighted ADKOTM scoring formula.').trim(),
    outputTiers,
    weights,
    tierThresholds:
      Array.isArray(raw.tierThresholds) && raw.tierThresholds.length === outputTiers.length
        ? raw.tierThresholds.map((n: any) => Number(n) || 0)
        : outputTiers.length === 4
        ? [80, 60, 40, 0]
        : [75, 45, 0],
    evaluationRules: String(raw.evaluationRules || 'Weighted ADKOTM composite score normalized to 0–100.').trim(),
    isCustom: true,
  };
}
