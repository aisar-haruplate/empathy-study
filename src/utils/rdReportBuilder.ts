import type {
  ADKOTMDimensionKey,
  CrossAnalysisFormula,
  InterviewRecord,
  SentimentPolarity,
  StatementPolarityMap,
} from '../types';
import {
  CrossAnalysisEngine,
  DEFAULT_CROSS_ANALYSIS_FORMULAS,
} from '../domain/adkotm/CrossAnalysisEngine';
import {
  buildDynamicEmpathyProfile,
  groupVerifiedRecordsByDynamicRole,
} from '../lib/cohortAnalytics';
import { isHumanVerifiedRecord, stripRecordingExtension } from '../lib/adkotmCopilot';
import { isAnalysisEligibleRecord } from '../lib/recordEligibility';
import {
  buildHeuristicPolarityMap,
  computeStep4PolarityAnalytics,
  resolveRecordParticipantContext,
  type ResolvedCodedStatement,
} from '../lib/step4Sentiment';

export const EMPTY_RD_SECTION_NOTICE = 'No verified signals detected yet';

export type SensoryRadarAxis = 'Sweet' | 'Bitter' | 'Sour' | 'Herbal' | 'Floral';

export interface RdAttributedQuote {
  respondentId: string;
  participantRole: string;
  householdContext?: string | null;
  polarity?: SentimentPolarity;
  quote: string;
}

export interface FormulaInterviewScoreRow {
  recordId: string;
  respondentId: string;
  participantRole: string;
  householdContext: string | null;
  venue: string | null;
  score: number | null;
  tier: string | null;
}

export interface FormulaLiftDriver {
  dimension: ADKOTMDimensionKey;
  weight: number;
  avgEarned: number;
  avgPctOfWeight: number;
  statedCount: number;
  totalInterviews: number;
  topSignalSummary: string | null;
}

export interface FormulaAnalysisResult {
  formulaId: string;
  formulaName: string;
  formulaCode: string;
  description: string;
  isCustom: boolean;
  isActive: boolean;
  dimensions: ADKOTMDimensionKey[];
  weights: Record<string, number>;
  outputTiers: string[];
  scoredCount: number;
  nullCount: number;
  avgScore: number | null;
  minScore: number | null;
  maxScore: number | null;
  dominantTier: string;
  tierDistribution: Array<{
    tier: string;
    count: number;
    pct: number;
    isNull?: boolean;
  }>;
  topLiftDrivers: FormulaLiftDriver[];
  interviewScores: FormulaInterviewScoreRow[];
}

export interface RdActiveSlicersMeta {
  tier: string;
  FR: string;
  IL: string;
  AW: string;
  PP: string;
  hideNulls: boolean;
  search: string;
  activeFilterCount: number;
  totalVerifiedPoolCount?: number;
  exportedVerifiedCount?: number;
}

export interface PolarityBreakdownSlice {
  key: string;
  label: string;
  subLabel?: string | null;
  dimension?: ADKOTMDimensionKey;
  statements: number;
  interviewCount: number;
  totalInterviews: number;
  positiveCount: number;
  neutralCount: number;
  negativeCount: number;
  positivePct: number;
  neutralPct: number;
  negativePct: number;
  netScore: number;
  topDriverNote?: string | null;
}

export interface EmpathyPersonaBreakdown {
  roleKey: string;
  participantRole: string;
  householdContexts: string[];
  interviewCount: number;
  withAwarenessCount: number;
  withoutAwarenessCount: number;
  awarenessRatePct: number;
  empathyMap: {
    says: string[];
    thinks: string[];
    feels: string[];
    does: string[];
    pains: string[];
    gains: string[];
  };
  withAwarenessBranches: Array<{ label: string; count: number; brands: string[] }>;
  withoutAwarenessBranches: Array<{ label: string; count: number; brands: string[] }>;
}

export interface Step4CompleteBreakdowns {
  sentimentAndPolarity: {
    overall: {
      totalStatements: number;
      positiveCount: number;
      neutralCount: number;
      negativeCount: number;
      positivePct: number;
      neutralPct: number;
      negativePct: number;
      netScore: number;
    };
    byParticipantRole: PolarityBreakdownSlice[];
    byHouseholdContext: PolarityBreakdownSlice[];
    byAdkotmCategory: PolarityBreakdownSlice[];
    bySubCode: PolarityBreakdownSlice[];
    byVenue: PolarityBreakdownSlice[];
    byProductBrand: PolarityBreakdownSlice[];
  };
  crossAnalysisAndMatrix: {
    activeFormulaId: string;
    activeFormulaName: string;
    activeFormulaCode: string;
    activeFormula: FormulaAnalysisResult | null;
    allFormulas: FormulaAnalysisResult[];
    activeSlicers: RdActiveSlicersMeta;
  };
  empathyMapAndAwareness: {
    totalPersonas: number;
    personas: EmpathyPersonaBreakdown[];
  };
}

export interface HaruplateRdReport {
  schemaVersion: 'haruplate-rd-v1';
  generatedAt: string;
  organization: 'Pealet Sdn. Bhd. (HaruPlate Malaysia)';
  activeFormulaId: string;
  activeSlicers: RdActiveSlicersMeta;
  allFormulaAnalyses: FormulaAnalysisResult[];
  step4Breakdowns: Step4CompleteBreakdowns;
  studySummary: {
    verifiedInterviews: number;
    totalVerifiedStatements: number;
    activeFormulaName: string;
    activeFormulaCode: string;
    overallPolarity: {
      positiveCount: number;
      neutralCount: number;
      negativeCount: number;
      positivePct: number;
      neutralPct: number;
      negativePct: number;
      netScore: number;
    };
    participantRoleBreakdown: Array<{
      role: string;
      householdSummary: string | null;
      interviews: number;
      statements: number;
      positivePct: number;
      neutralPct: number;
      negativePct: number;
    }>;
  };
  parentPainPoints: {
    title: string;
    emptyNotice: string | null;
    items: Array<{
      painTheme: string;
      frequency: number;
      interviewReach: number;
      participantRoles: string[];
      householdContexts: string[];
      source: 'negative_statement' | 'empathy_map_pain' | 'both';
      quotes: RdAttributedQuote[];
    }>;
  };
  ingredientGuardrails: {
    title: string;
    emptyNotice: string | null;
    mustHave: Array<{
      constraint: string;
      category: 'Nutrition & Clean Label' | 'Active / Functional' | 'TCM / Thermal';
      mentions: number;
      participantRoles: string[];
      quotes: RdAttributedQuote[];
    }>;
    mustAvoid: Array<{
      constraint: string;
      category: 'Sugar & Sweeteners' | 'Additives & Allergens' | 'TCM / Thermal';
      mentions: number;
      participantRoles: string[];
      quotes: RdAttributedQuote[];
    }>;
  };
  sensoryAndFlavourCues: {
    title: string;
    emptyNotice: string | null;
    radarDimensions: Array<{
      dimension: SensoryRadarAxis;
      likedCount: number;
      dislikedCount: number;
      neutralCount: number;
      netPreference: 'Liked' | 'Disliked' | 'Mixed' | 'Unstated';
      quotes: RdAttributedQuote[];
    }>;
    textureAndAromaCues: Array<{
      cue: string;
      preference: 'Liked' | 'Disliked';
      mentions: number;
      quotes: RdAttributedQuote[];
    }>;
  };
  formatAndOccasionSignals: {
    title: string;
    emptyNotice: string | null;
    recommendedFormats: Array<{
      format: 'Powder Sachet' | 'RTD 100ml' | 'Foil Pouch';
      fitScore: 'High' | 'Medium' | 'Exploratory';
      rationale: string;
      supportingMentions: number;
    }>;
    currentFormats: Array<{
      format: string;
      mentions: number;
      interviewReach: number;
      positivePct: number;
      negativePct: number;
    }>;
    consumptionCadence: Array<{
      cadence: string;
      mentions: number;
      quotes: RdAttributedQuote[];
    }>;
  };
  storageAndShelfLifeContext: {
    title: string;
    emptyNotice: string | null;
    ambientSignals: number;
    chilledSignals: number;
    dominantChannelMode: 'Ambient-First' | 'Chilled-First' | 'Hybrid Ambient & Chilled' | 'Unstated';
    recommendedShelfLifeMonths: 12 | 18 | 24 | null;
    recommendedFillingMethod: string;
    venueBreakdown: Array<{
      venue: string;
      channelType: 'Ambient Retail / Pharmacy' | 'Chilled Grocer / Supermarket' | 'Hybrid Retail';
      interviews: number;
    }>;
    storageBehaviors: Array<{
      behavior: string;
      mode: 'Ambient' | 'Chilled';
      mentions: number;
      quotes: RdAttributedQuote[];
    }>;
  };
  targetPriceTier: {
    title: string;
    emptyNotice: string | null;
    spendingPowerAvgScore: number | null;
    spendingPowerTiers: Array<{
      tier: string;
      count: number;
      pct: number;
    }>;
    brandLoyaltyVsPriceSensitivity: {
      brandLoyalCount: number;
      balancedCount: number;
      priceSensitiveCount: number;
      loyaltyToPriceRatio: string;
    };
    recommendedTargetTier: string;
    cogsGuidance: string;
  };
  polarityByAdkotm: Array<{
    dimension: ADKOTMDimensionKey;
    label: string;
    mentions: number;
    interviewReach: number;
    positivePct: number;
    neutralPct: number;
    negativePct: number;
    netScore: number;
  }>;
  traceableStatements: Array<{
    respondentId: string;
    participantRole: string;
    householdContext: string | null;
    adkotmCode: ADKOTMDimensionKey;
    subCode: string;
    polarity: SentimentPolarity;
    driverNote: string;
    quote: string;
  }>;
}

export interface BuildHaruplateRdReportInput {
  records: readonly InterviewRecord[];
  formulas?: readonly CrossAnalysisFormula[];
  activeFormula?: CrossAnalysisFormula;
  polarityMap?: StatementPolarityMap;
  activeSlicers?: Partial<RdActiveSlicersMeta> | null;
}

const MUST_HAVE_RULES: Array<{
  constraint: string;
  category: 'Nutrition & Clean Label' | 'Active / Functional' | 'TCM / Thermal';
  pattern: RegExp;
}> = [
  {
    constraint: '100% No Sugar Added / Low Sugar',
    category: 'Nutrition & Clean Label',
    pattern: /\b(no added sugar|no sugar|sugar[- ]?free|low sugar|less sugar|zero sugar|unsweetened)\b/i,
  },
  {
    constraint: 'Natural Flavouring & Clean-Label Ingredients',
    category: 'Nutrition & Clean Label',
    pattern: /\b(natural|organic|clean label|whole food|real fruit|fresh ingredient|fresh|no preservative|chemical[- ]?free)\b/i,
  },
  {
    constraint: 'Clinically Trusted Live Probiotics / Prebiotics',
    category: 'Active / Functional',
    pattern: /\b(probiotic|prebiotic|good bacteria|live culture|lactobacillus|biogaia|bifido|digestive enzyme|fiber|fibre)\b/i,
  },
  {
    constraint: 'Pediatric Immunity & Gut Balance Actives',
    category: 'Active / Functional',
    pattern: /\b(immunity|immune|gut health|digestion|bowel|vitamin|mineral|calcium|omega|dha|zinc)\b/i,
  },
  {
    constraint: 'Gentle / Cooling TCM Botanical Support',
    category: 'TCM / Thermal',
    pattern: /\b(gu ling zhi|cooling|herbal tea|liang cha|pear|chrysanthemum|barley|red date|wolfberry|goji|tcm|chinese herb)\b/i,
  },
];

const MUST_AVOID_RULES: Array<{
  constraint: string;
  category: 'Sugar & Sweeteners' | 'Additives & Allergens' | 'TCM / Thermal';
  pattern: RegExp;
}> = [
  {
    constraint: 'Excessive Sugar / High Sweetness',
    category: 'Sugar & Sweeteners',
    pattern: /\b(too sweet|high sugar|too much sugar|lots of sugar|sweetened|avoid sugar|sugar concern|sugary)\b/i,
  },
  {
    constraint: 'Artificial Sweeteners, Colours & Preservatives',
    category: 'Additives & Allergens',
    pattern: /\b(artificial sweetener|artificial|preservative|colouring|coloring|additive|processed|packet food|rubbish|junk)\b/i,
  },
  {
    constraint: 'Dairy / Lactose Intolerance Triggers',
    category: 'Additives & Allergens',
    pattern: /\b(lactose|milk allergy|dairy allergy|allergy|eczema|rash|milk is not good|sensitive to milk)\b/i,
  },
  {
    constraint: 'Heatiness / Overly Strong Medicinal TCM Notes',
    category: 'TCM / Thermal',
    pattern: /\b(heaty|heatiness|sore throat|bitter herb|strong herbal|medicinal smell|too cooling)\b/i,
  },
];

const SENSORY_RADAR_RULES: Array<{ axis: SensoryRadarAxis; pattern: RegExp }> = [
  {
    axis: 'Sweet',
    pattern: /\b(sweet|sugary|fruity|honey|strawberry|berry|mango|apple|orange|vanilla|chocolate|milo|yummy|delicious)\b/i,
  },
  {
    axis: 'Bitter',
    pattern: /\b(bitter|medicinal|medicine taste|aftertaste|unpleasant taste)\b/i,
  },
  {
    axis: 'Sour',
    pattern: /\b(sour|tangy|tart|yogurt|cultured|fermented|yakult|vitagen|buttermilk|kefir|citrus|lemon)\b/i,
  },
  {
    axis: 'Herbal',
    pattern: /\b(herb|herbal|tcm|gu ling zhi|liang cha|traditional|ginseng|ginger|barley|earthy|chinese medicine)\b/i,
  },
  {
    axis: 'Floral',
    pattern: /\b(floral|chrysanthemum|jasmine|rose|osmanthus|fragrant|aroma|light scent)\b/i,
  },
];

const TEXTURE_AROMA_RULES: Array<{ cue: string; pattern: RegExp }> = [
  { cue: 'Smooth / Easy-to-Swallow Liquid or Yogurt', pattern: /\b(smooth|creamy|liquid|drops|drinkable|yogurt|easy to drink|easy to swallow)\b/i },
  { cue: 'Chalky / Gritty / Powdery Mouthfeel', pattern: /\b(chalky|gritty|powdery|lumpy|hard to dissolve|clump|thick)\b/i },
  { cue: 'Soft / Chewable Food Format (Mantou / Gummy / Jelly)', pattern: /\b(mantou|steamed bun|soft|gummy|gummies|jelly|chewable|pouch|puree)\b/i },
  { cue: 'Strong / Off-Putting Aroma', pattern: /\b(smell|smelly|odour|odor|fishy|strong smell|weird smell)\b/i },
];

function dedupeQuotes(quotes: RdAttributedQuote[], limit = 4): RdAttributedQuote[] {
  const seen = new Set<string>();
  const out: RdAttributedQuote[] = [];
  for (const q of quotes) {
    const key = `${q.respondentId}|${q.quote.toLowerCase().trim()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(q);
    if (out.length >= limit) break;
  }
  return out;
}

function toTitleCase(input: string): string {
  return input
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function isValidRetailVenueLabel(raw: string): boolean {
  const clean = String(raw || '').trim();
  if (!clean) return false;
  if (/^(null|unstated|unknown|n\/a|none|meta\s*data|metadata|notes\s+on\s+empathy|interview\s+notes|field\s+notes|session\s+meta\s*data)$/i.test(clean)) {
    return false;
  }
  if (/\bmeta\s*data\b/i.test(clean)) return false;
  return true;
}

/**
 * Splits multi-venue strings cleanly (commas, semicolons, slashes, " & ", " + ", " and "),
 * strips Meta Data / non-venue placeholders, and deduplicates case-insensitively.
 */
export function splitCleanRetailVenues(raw: string | null | undefined): string[] {
  const clean = String(raw || '').trim();
  if (!clean) return [];
  const parts = clean
    .split(/\s*(?:[,;/+]|\s+&\s+|\s+and\s+)\s*/i)
    .map((p) => p.trim())
    .filter(isValidRetailVenueLabel);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of parts) {
    const key = part.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(part);
  }
  return out;
}

/**
 * Normalizes near-duplicate product/brand tags (e.g. "Probiotic"/"Probiotics",
 * "BioGaia"/"Biogaia supplement", "Yogurt"/"Yoghurt") into canonical labels for
 * clean Polarity Breakdown aggregation.
 */
export function normalizeProductBrandTagLabel(raw: string): string {
  const clean = String(raw || '').trim().replace(/\s+/g, ' ');
  if (!clean) return '';
  const low = clean.toLowerCase();

  if (/^biogaia(?:\s+(?:supplement|supplements|probiotic|probiotics|drops|chewable|tablets?))?$/i.test(low)) {
    return 'BioGaia';
  }
  if (/^yakult(?:\s+(?:drink|drinks|ace|light|probiotic|cultured\s+milk))?$/i.test(low)) {
    return 'Yakult';
  }
  if (/^vitagen(?:\s+(?:drink|drinks|less\s+sugar|probiotic|cultured\s+milk))?$/i.test(low)) {
    return 'Vitagen';
  }
  if (/^probiotics?(?:\s+(?:supplement|supplements|powder|drinks?))?$/i.test(low)) {
    return 'Probiotics';
  }
  if (/^prebiotics?(?:\s+(?:supplement|supplements))?$/i.test(low)) {
    return 'Prebiotics';
  }
  if (/^yogh?urts?(?:\s+(?:drinks?|products?))?$/i.test(low)) {
    return 'Yogurt';
  }
  if (/^supplements?$/i.test(low)) {
    return 'Supplements';
  }
  if (/^vitamins?$/i.test(low)) {
    return 'Vitamins';
  }
  if (/^multivitamins?(?:\s+(?:gummies|supplement|supplements))?$/i.test(low)) {
    return 'Multivitamins';
  }
  if (/^fruits?$/i.test(low)) {
    return 'Fruits';
  }
  if (/^vegetables?$|^veggies?$/i.test(low)) {
    return 'Vegetables';
  }
  if (/^cultured\s+milk(?:\s+drinks?)?$/i.test(low)) {
    return 'Cultured Milk';
  }
  // Strip trailing generic "supplement(s)" or "product(s)" when preceded by a specific brand name
  const strippedBrand = clean.replace(/\s+(?:supplement|supplements|product|products)$/i, '').trim();
  if (strippedBrand.length >= 3 && strippedBrand.toLowerCase() !== low) {
    return strippedBrand;
  }
  return clean;
}

function mergeNormalizedProductBrandSlices(
  slices: PolarityBreakdownSlice[],
  totalInterviews: number
): PolarityBreakdownSlice[] {
  const merged = new Map<
    string,
    {
      label: string;
      statements: number;
      interviewCount: number;
      pos: number;
      neu: number;
      neg: number;
      topDriverNote: string | null;
    }
  >();

  for (const s of slices) {
    const canonicalLabel = normalizeProductBrandTagLabel(s.label);
    if (!canonicalLabel) continue;
    const key = canonicalLabel.toLowerCase();
    const existing = merged.get(key);
    if (existing) {
      existing.statements += s.statements;
      existing.interviewCount = Math.min(totalInterviews, existing.interviewCount + s.interviewCount);
      existing.pos += s.positiveCount;
      existing.neu += s.neutralCount;
      existing.neg += s.negativeCount;
      if (!existing.topDriverNote && s.topDriverNote) {
        existing.topDriverNote = s.topDriverNote;
      }
    } else {
      merged.set(key, {
        label: canonicalLabel,
        statements: s.statements,
        interviewCount: Math.min(totalInterviews, s.interviewCount),
        pos: s.positiveCount,
        neu: s.neutralCount,
        neg: s.negativeCount,
        topDriverNote: s.topDriverNote || null,
      });
    }
  }

  return Array.from(merged.entries())
    .map(([key, b]) => {
      const total = b.statements;
      const posPct = total > 0 ? Math.round((b.pos / total) * 100) : 0;
      const negPct = total > 0 ? Math.round((b.neg / total) * 100) : 0;
      const neuPct = total > 0 ? Math.max(0, 100 - posPct - negPct) : 0;
      return {
        key: `pb:${key}`,
        label: b.label,
        statements: total,
        interviewCount: b.interviewCount,
        totalInterviews,
        positiveCount: b.pos,
        neutralCount: b.neu,
        negativeCount: b.neg,
        positivePct: posPct,
        neutralPct: neuPct,
        negativePct: negPct,
        netScore: posPct - negPct,
        topDriverNote: b.topDriverNote,
      };
    })
    .sort((a, b) => b.statements - a.statements || a.label.localeCompare(b.label));
}

function isNonInterviewMetaDataRecord(r: InterviewRecord): boolean {
  if (r.isMetaDataDoc) return true;
  if (!isAnalysisEligibleRecord(r)) return true;
  const cleanName = stripRecordingExtension(r.fileName || '').trim();
  if (/^(?:session\s+)?meta\s*data(?:\b|$)/i.test(cleanName)) return true;
  return false;
}

function classifyVenueChannel(venue: string): 'Ambient Retail / Pharmacy' | 'Chilled Grocer / Supermarket' | 'Hybrid Retail' {
  const low = venue.toLowerCase();
  if (/\b(pharmacy|watson|guardian|caring|big pharmacy|alpro|clinic|online|shopee|lazada|organic shop|health store)\b/i.test(low)) {
    return 'Ambient Retail / Pharmacy';
  }
  if (/\b(grocer|aeon|lotus|nsk|publika|brem|supermarket|hypermarket|mercato|cold storage|village grocer|jaya grocer|ben'?s|mall|market)\b/i.test(low)) {
    return 'Hybrid Retail';
  }
  return 'Chilled Grocer / Supermarket';
}

/**
 * Single canonical Step 4 R&D report builder (`schemaVersion: "haruplate-rd-v1"`).
 * Compiles strictly verified (`ACCEPTED` + `MANUAL`) statements, `participantProfile`,
 * `Sentiment & Polarity`, `Cross-Analysis` scores, and `Empathy Map` signals into the
 * exact 6-section HaruPlate Malaysia R&D specification consumed by JSON, PDF, Word, and Excel exports.
 */
export function buildHaruplateRdReport(input: BuildHaruplateRdReportInput): HaruplateRdReport {
  const verified = input.records.filter(
    (r) => isHumanVerifiedRecord(r) && !isNonInterviewMetaDataRecord(r)
  );
  const formulas =
    input.formulas && input.formulas.length > 0
      ? input.formulas
      : DEFAULT_CROSS_ANALYSIS_FORMULAS;
  const activeFormula = input.activeFormula || formulas[0];
  const resolvedPolarityMap =
    input.polarityMap && Object.keys(input.polarityMap).length > 0
      ? input.polarityMap
      : buildHeuristicPolarityMap(verified);

  const polarityAgg = computeStep4PolarityAnalytics(verified, resolvedPolarityMap);
  const allStatements = polarityAgg.statements;
  const roleGroups = groupVerifiedRecordsByDynamicRole(verified);

  // ── SECTION 1: parentPainPoints ─────────────────────────────────────────────
  interface PainAccum {
    painTheme: string;
    recordIds: Set<string>;
    roles: Set<string>;
    households: Set<string>;
    frequency: number;
    hasNegStmt: boolean;
    hasEmpathyPain: boolean;
    quotes: RdAttributedQuote[];
  }
  const painMap = new Map<string, PainAccum>();

  const registerPain = (
    rawTheme: string,
    recordId: string,
    role: string,
    household: string | null,
    quote: string,
    src: 'negative_statement' | 'empathy_map_pain'
  ) => {
    const theme = toTitleCase(rawTheme);
    const key = theme.toLowerCase();
    const acc = painMap.get(key) || {
      painTheme: theme,
      recordIds: new Set<string>(),
      roles: new Set<string>(),
      households: new Set<string>(),
      frequency: 0,
      hasNegStmt: false,
      hasEmpathyPain: false,
      quotes: [],
    };
    acc.frequency += 1;
    acc.recordIds.add(recordId);
    if (role) acc.roles.add(role);
    if (household) acc.households.add(household);
    if (src === 'negative_statement') acc.hasNegStmt = true;
    else acc.hasEmpathyPain = true;
    acc.quotes.push({
      respondentId: recordId,
      participantRole: role || 'Unspecified',
      householdContext: household,
      polarity: 'Negative',
      quote,
    });
    painMap.set(key, acc);
  };

  for (const s of allStatements) {
    if (s.polarity !== 'Negative') continue;
    registerPain(
      s.driverNote || 'Reported Friction',
      s.respondent,
      s.participantRole || 'Unspecified',
      s.householdContext,
      s.statement,
      'negative_statement'
    );
  }

  for (const group of roleGroups) {
    const empProfile = buildDynamicEmpathyProfile(group.records, 'ALL', 'ALL');
    for (const painBullet of empProfile.empathyMap.pains) {
      const cleanBullet = painBullet.trim();
      if (!cleanBullet) continue;
      registerPain(
        cleanBullet,
        group.records.map((r) => stripRecordingExtension(r.fileName)).slice(0, 2).join(', '),
        group.roleLabel,
        group.householdSummary,
        cleanBullet,
        'empathy_map_pain'
      );
    }
  }

  const painItems = Array.from(painMap.values())
    .map((acc) => ({
      painTheme: acc.painTheme,
      frequency: acc.frequency,
      interviewReach: acc.recordIds.size,
      participantRoles: Array.from(acc.roles),
      householdContexts: Array.from(acc.households).slice(0, 4),
      source: (acc.hasNegStmt && acc.hasEmpathyPain
        ? 'both'
        : acc.hasNegStmt
        ? 'negative_statement'
        : 'empathy_map_pain') as 'negative_statement' | 'empathy_map_pain' | 'both',
      quotes: dedupeQuotes(acc.quotes, 4),
    }))
    .sort((a, b) => b.frequency - a.frequency || b.interviewReach - a.interviewReach)
    .slice(0, 12);

  // ── SECTION 2: ingredientGuardrails (M, K, O) ───────────────────────────────
  const mkoStatements = allStatements.filter(
    (s) => s.dimension === 'M' || s.dimension === 'K' || s.dimension === 'O' || s.dimension === 'A'
  );

  const mustHave = MUST_HAVE_RULES.map((rule) => {
    const matched = mkoStatements.filter(
      (s) => rule.pattern.test(`${s.statement} ${s.subCode} ${s.driverNote}`) && s.polarity !== 'Negative'
    );
    return {
      constraint: rule.constraint,
      category: rule.category,
      mentions: matched.length,
      participantRoles: Array.from(new Set(matched.map((m) => m.participantRole || 'Unspecified'))),
      quotes: dedupeQuotes(
        matched.map((m) => ({
          respondentId: m.respondent,
          participantRole: m.participantRole || 'Unspecified',
          polarity: m.polarity,
          quote: m.statement,
        })),
        3
      ),
    };
  })
    .filter((item) => item.mentions > 0)
    .sort((a, b) => b.mentions - a.mentions);

  const mustAvoid = MUST_AVOID_RULES.map((rule) => {
    const matched = mkoStatements.filter(
      (s) =>
        rule.pattern.test(`${s.statement} ${s.subCode} ${s.driverNote}`) &&
        (s.polarity === 'Negative' || /avoid|concern|allergy|intoleran|too sweet|high sugar|rubbish/i.test(s.statement))
    );
    return {
      constraint: rule.constraint,
      category: rule.category,
      mentions: matched.length,
      participantRoles: Array.from(new Set(matched.map((m) => m.participantRole || 'Unspecified'))),
      quotes: dedupeQuotes(
        matched.map((m) => ({
          respondentId: m.respondent,
          participantRole: m.participantRole || 'Unspecified',
          polarity: m.polarity,
          quote: m.statement,
        })),
        3
      ),
    };
  })
    .filter((item) => item.mentions > 0)
    .sort((a, b) => b.mentions - a.mentions);

  const hasGuardrails = mustHave.length > 0 || mustAvoid.length > 0;

  // ── SECTION 3: sensoryAndFlavourCues (5 Sensory Radar Axes) ─────────────────
  const radarDimensions = SENSORY_RADAR_RULES.map((rule) => {
    const matched = allStatements.filter((s) =>
      rule.pattern.test(`${s.statement} ${s.subCode} ${s.driverNote}`)
    );
    const likedCount = matched.filter((m) => m.polarity === 'Positive').length;
    const dislikedCount = matched.filter((m) => m.polarity === 'Negative').length;
    const neutralCount = matched.length - likedCount - dislikedCount;
    const netPreference: 'Liked' | 'Disliked' | 'Mixed' | 'Unstated' =
      matched.length === 0
        ? 'Unstated'
        : likedCount > dislikedCount
        ? 'Liked'
        : dislikedCount > likedCount
        ? 'Disliked'
        : 'Mixed';

    return {
      dimension: rule.axis,
      likedCount,
      dislikedCount,
      neutralCount,
      netPreference,
      quotes: dedupeQuotes(
        matched.map((m) => ({
          respondentId: m.respondent,
          participantRole: m.participantRole || 'Unspecified',
          polarity: m.polarity,
          quote: m.statement,
        })),
        3
      ),
    };
  });

  const textureAndAromaCues = TEXTURE_AROMA_RULES.map((rule) => {
    const matched = allStatements.filter((s) =>
      rule.pattern.test(`${s.statement} ${s.subCode} ${s.driverNote}`)
    );
    const pos = matched.filter((m) => m.polarity === 'Positive').length;
    const neg = matched.filter((m) => m.polarity === 'Negative').length;
    const preference: 'Liked' | 'Disliked' = neg > pos ? 'Disliked' : 'Liked';
    return {
      cue: rule.cue,
      preference,
      mentions: matched.length,
      quotes: dedupeQuotes(
        matched.map((m) => ({
          respondentId: m.respondent,
          participantRole: m.participantRole || 'Unspecified',
          polarity: m.polarity,
          quote: m.statement,
        })),
        3
      ),
    };
  })
    .filter((item) => item.mentions > 0)
    .sort((a, b) => b.mentions - a.mentions);

  const hasSensorySignals =
    radarDimensions.some((r) => r.likedCount + r.dislikedCount + r.neutralCount > 0) ||
    textureAndAromaCues.length > 0;

  // ── SECTION 4: formatAndOccasionSignals (T + O / PP) ────────────────────────
  const currentFormats = polarityAgg.byProductBrand.slice(0, 10).map((pb) => ({
    format: pb.label,
    mentions: pb.count,
    interviewReach: pb.interviewCount,
    positivePct: pb.positivePct,
    negativePct: pb.negativePct,
  }));

  const timingStatements = allStatements.filter((s) => s.dimension === 'T');
  const cadenceBuckets = new Map<string, { count: number; quotes: RdAttributedQuote[] }>();
  for (const ts of timingStatements) {
    const raw = ts.statement.toLowerCase();
    let bucket = 'Occasional / As-Needed';
    if (/\b(every day|daily|every morning|every night|once a day|twice a day)\b/i.test(raw)) {
      bucket = 'Daily Habit';
    } else if (/\b(every week|weekly|few times a week|2-3 times|twice a week)\b/i.test(raw)) {
      bucket = 'Weekly Routine';
    } else if (/\b(every month|monthly|restock|replenish)\b/i.test(raw)) {
      bucket = 'Monthly Replenishment';
    } else if (/\b(sick|constipat|cough|flu|fever|when needed|trigger)\b/i.test(raw)) {
      bucket = 'Symptom / Trigger-Based';
    } else if (/\b(seldom|rarely|stopped|never)\b/i.test(raw)) {
      bucket = 'Low / Lapsed Frequency';
    }
    const acc = cadenceBuckets.get(bucket) || { count: 0, quotes: [] };
    acc.count += 1;
    acc.quotes.push({
      respondentId: ts.respondent,
      participantRole: ts.participantRole || 'Unspecified',
      polarity: ts.polarity,
      quote: ts.statement,
    });
    cadenceBuckets.set(bucket, acc);
  }
  const consumptionCadence = Array.from(cadenceBuckets.entries())
    .map(([cadence, v]) => ({
      cadence,
      mentions: v.count,
      quotes: dedupeQuotes(v.quotes, 3),
    }))
    .sort((a, b) => b.mentions - a.mentions);

  const combinedFormatText = allStatements.map((s) => `${s.statement} ${s.subCode}`).join(' ');
  const sachetMentions = (combinedFormatText.match(/\b(sachet|powder|supplement|mix|blend|probiotic|drops|biogaia|daily|travel|portable)\b/gi) || []).length;
  const rtdMentions = (combinedFormatText.match(/\b(drink|yakult|vitagen|bottle|rtd|milk|cultured|yogurt drink|ready|grab|chilled)\b/gi) || []).length;
  const pouchMentions = (combinedFormatText.match(/\b(yogurt|puree|pouch|snack|mantou|fruit|soft|school|outing|kid|toddler|picky)\b/gi) || []).length;

  const recommendedFormats: HaruplateRdReport['formatAndOccasionSignals']['recommendedFormats'] =
    allStatements.length === 0
      ? []
      : [
          {
            format: 'Powder Sachet',
            fitScore: sachetMentions >= 4 ? 'High' : sachetMentions >= 1 ? 'Medium' : 'Exploratory',
            rationale:
              sachetMentions > 0
                ? 'Aligns with daily supplement routines, ambient pantry storage, and flexible mixing into familiar child meals.'
                : 'Baseline ambient format option for heat-stable probiotic/nutrient delivery.',
            supportingMentions: sachetMentions,
          },
          {
            format: 'RTD 100ml',
            fitScore: rtdMentions >= 4 ? 'High' : rtdMentions >= 1 ? 'Medium' : 'Exploratory',
            rationale:
              rtdMentions > 0
                ? 'Matches existing cultured-drink acceptance (Yakult/Vitagen behavior) with opportunity to win on lower sugar.'
                : 'Alternative ready-to-drink chilled or retort format for quick child consumption.',
            supportingMentions: rtdMentions,
          },
          {
            format: 'Foil Pouch',
            fitScore: pouchMentions >= 4 ? 'High' : pouchMentions >= 1 ? 'Medium' : 'Exploratory',
            rationale:
              pouchMentions > 0
                ? 'Strong snack/meal-replacement bridge for picky eaters and on-the-go school or outing occasions.'
                : 'Exploratory kid-friendly spout/pouch format for fruit or yogurt-style functional blends.',
            supportingMentions: pouchMentions,
          },
        ];

  const hasFormatSignals = currentFormats.length > 0 || consumptionCadence.length > 0;

  // ── SECTION 5: storageAndShelfLifeContext (Venue [IL] + Activity [A]) ───────
  const venueCounts = new Map<string, number>();
  for (const rec of verified) {
    const il = (
      rec.adkotmDecode?.postAnalysisCodes?.IL ||
      rec.adkotmDecode?.metadata?.interviewLocation ||
      rec.sessionLocation ||
      ''
    ).trim();
    if (!il) continue;
    for (const part of splitCleanRetailVenues(il)) {
      venueCounts.set(part, (venueCounts.get(part) || 0) + 1);
    }
  }
  const venueBreakdown = Array.from(venueCounts.entries())
    .map(([venue, interviews]) => ({
      venue,
      channelType: classifyVenueChannel(venue),
      interviews,
    }))
    .sort((a, b) => b.interviews - a.interviews);

  const activityAndVenueStmts = allStatements.filter(
    (s) => s.dimension === 'A' || s.dimension === 'M' || s.dimension === 'O'
  );
  const ambientPattern =
    /\b(sachet|powder|capsule|tablet|pharmacy|watson|guardian|pantry|room temp|ambient|dry|online|shopee|stock up|monthly|mantou|biscuit|oat|cereal)\b/i;
  const chilledPattern =
    /\b(fridge|refrigerat|chilled|cold|yogurt|yakult|vitagen|fresh milk|buttermilk|kefir|overnight|ice|fresh)\b/i;

  const ambientStmts = activityAndVenueStmts.filter((s) => ambientPattern.test(`${s.statement} ${s.subCode}`));
  const chilledStmts = activityAndVenueStmts.filter((s) => chilledPattern.test(`${s.statement} ${s.subCode}`));

  const ambientSignals = ambientStmts.length;
  const chilledSignals = chilledStmts.length;

  let dominantChannelMode: HaruplateRdReport['storageAndShelfLifeContext']['dominantChannelMode'] = 'Unstated';
  let recommendedShelfLifeMonths: 12 | 18 | 24 | null = null;
  let recommendedFillingMethod = EMPTY_RD_SECTION_NOTICE;

  if (ambientSignals > 0 || chilledSignals > 0 || venueBreakdown.length > 0) {
    if (ambientSignals > chilledSignals * 1.35) {
      dominantChannelMode = 'Ambient-First';
      recommendedShelfLifeMonths = 24;
      recommendedFillingMethod = 'Nitrogen-flushed dry sachet / high-barrier foil sealing (24-month ambient target)';
    } else if (chilledSignals > ambientSignals * 1.35) {
      dominantChannelMode = 'Chilled-First';
      recommendedShelfLifeMonths = 12;
      recommendedFillingMethod = 'Cold-chain aseptic / pasteurized RTD filling (or shelf-stable retort alternative for 12-month ambient retail)';
    } else {
      dominantChannelMode = 'Hybrid Ambient & Chilled';
      recommendedShelfLifeMonths = 18;
      recommendedFillingMethod = 'Ambient-stable high-barrier pouch or dry-fill sachet (18-month shelf life) to bypass cold-chain retail friction';
    }
  }

  const storageBehaviors: HaruplateRdReport['storageAndShelfLifeContext']['storageBehaviors'] = [];
  if (ambientStmts.length > 0) {
    storageBehaviors.push({
      behavior: 'Ambient Pantry / Pharmacy Replenishment',
      mode: 'Ambient',
      mentions: ambientStmts.length,
      quotes: dedupeQuotes(
        ambientStmts.map((m) => ({
          respondentId: m.respondent,
          participantRole: m.participantRole || 'Unspecified',
          quote: m.statement,
        })),
        3
      ),
    });
  }
  if (chilledStmts.length > 0) {
    storageBehaviors.push({
      behavior: 'Chilled Dairy / Fridge-Stored Routine',
      mode: 'Chilled',
      mentions: chilledStmts.length,
      quotes: dedupeQuotes(
        chilledStmts.map((m) => ({
          respondentId: m.respondent,
          participantRole: m.participantRole || 'Unspecified',
          quote: m.statement,
        })),
        3
      ),
    });
  }

  const hasStorageSignals = venueBreakdown.length > 0 || storageBehaviors.length > 0;

  // ── SECTION 6: targetPriceTier + Multi-Formula Evaluation Engine ───────────
  const engine = new CrossAnalysisEngine();

  // Deduplicate and combine all built-in formulas + any user/AI Copilot custom formulas + activeFormula
  const formulaMap = new Map<string, CrossAnalysisFormula>();
  for (const f of DEFAULT_CROSS_ANALYSIS_FORMULAS) {
    formulaMap.set(f.id, f);
  }
  for (const f of formulas) {
    if (f?.id) formulaMap.set(f.id, f);
  }
  if (activeFormula?.id) {
    formulaMap.set(activeFormula.id, activeFormula);
  }
  const allFormulasList = Array.from(formulaMap.values());
  const builtInIds = new Set(DEFAULT_CROSS_ANALYSIS_FORMULAS.map((f) => f.id));

  const allFormulaAnalyses: FormulaAnalysisResult[] = allFormulasList.map((formula) => {
    const evalRows = verified.map((r) => engine.evaluateRecord(r, formula));
    const scoredRows = evalRows.filter((r) => typeof r.evaluation.score === 'number');
    const nullCount = evalRows.filter((r) => r.tier === null).length;
    const scoredValues = scoredRows
      .map((r) => r.evaluation.score)
      .filter((s): s is number => typeof s === 'number' && Number.isFinite(s));
    const avgScore =
      scoredValues.length > 0
        ? Math.round(scoredValues.reduce((sum, s) => sum + s, 0) / scoredValues.length)
        : null;
    const minScore = scoredValues.length > 0 ? Math.round(Math.min(...scoredValues)) : null;
    const maxScore = scoredValues.length > 0 ? Math.round(Math.max(...scoredValues)) : null;

    const tierDistribution: FormulaAnalysisResult['tierDistribution'] = [
      ...formula.outputTiers.map((tier) => {
        const count = evalRows.filter((r) => r.tier === tier).length;
        const pct = evalRows.length > 0 ? Math.round((count / evalRows.length) * 100) : 0;
        return { tier, count, pct, isNull: false };
      }),
      {
        tier: 'Null',
        count: nullCount,
        pct: evalRows.length > 0 ? Math.round((nullCount / evalRows.length) * 100) : 0,
        isNull: true,
      },
    ];

    const topNonNull = [...tierDistribution]
      .filter((t) => !t.isNull && t.count > 0)
      .sort((a, b) => b.count - a.count)[0];
    const dominantTier =
      evalRows.length === 0
        ? 'Unstated'
        : topNonNull
        ? topNonNull.tier
        : 'Null';

    // Top ADKOTM lift drivers across verified interviews
    const driverBuckets = new Map<
      ADKOTMDimensionKey,
      {
        weight: number;
        totalEarned: number;
        statedCount: number;
        summaries: Map<string, number>;
      }
    >();

    for (const dim of formula.dimensions) {
      driverBuckets.set(dim, {
        weight: Number(formula.weights?.[dim]) || Math.round(100 / Math.max(1, formula.dimensions.length)),
        totalEarned: 0,
        statedCount: 0,
        summaries: new Map(),
      });
    }

    for (const row of evalRows) {
      for (const detail of row.dimensionDetails) {
        const bucket = driverBuckets.get(detail.dimension);
        if (!bucket) continue;
        bucket.weight = detail.weight || bucket.weight;
        bucket.totalEarned += detail.earned || 0;
        if (detail.stated) {
          bucket.statedCount += 1;
          if (detail.summary && detail.summary.trim()) {
            const cleanSum = detail.summary.trim();
            bucket.summaries.set(cleanSum, (bucket.summaries.get(cleanSum) || 0) + 1);
          }
        }
      }
    }

    const topLiftDrivers: FormulaLiftDriver[] = Array.from(driverBuckets.entries())
      .map(([dimension, b]) => {
        const avgEarned =
          evalRows.length > 0 ? Math.round((b.totalEarned / evalRows.length) * 10) / 10 : 0;
        const avgPctOfWeight =
          b.weight > 0 ? Math.min(100, Math.round((avgEarned / b.weight) * 100)) : 0;
        const topSummary =
          Array.from(b.summaries.entries()).sort((a, x) => x[1] - a[1])[0]?.[0] || null;
        return {
          dimension,
          weight: b.weight,
          avgEarned,
          avgPctOfWeight,
          statedCount: b.statedCount,
          totalInterviews: evalRows.length,
          topSignalSummary: topSummary,
        };
      })
      .sort((a, b) => b.avgEarned - a.avgEarned);

    const interviewScores: FormulaInterviewScoreRow[] = evalRows.map((row) => {
      const ctx = resolveRecordParticipantContext(row.record);
      const cleanVenues = splitCleanRetailVenues(row.signals.IL || row.record.sessionLocation || '');
      return {
        recordId: row.record.id,
        respondentId: stripRecordingExtension(row.record.fileName),
        participantRole: ctx.participantRole || 'Unspecified Role',
        householdContext: ctx.householdContext,
        venue: cleanVenues.length > 0 ? cleanVenues.join(', ') : null,
        score: typeof row.evaluation.score === 'number' ? Math.round(row.evaluation.score) : null,
        tier: row.tier,
      };
    });

    const resolvedWeights: Record<string, number> = {};
    for (const d of topLiftDrivers) {
      resolvedWeights[d.dimension] = d.weight;
    }

    return {
      formulaId: formula.id,
      formulaName: formula.name,
      formulaCode: formula.code,
      description: formula.description,
      isCustom: Boolean(formula.isCustom) || !builtInIds.has(formula.id),
      isActive: formula.id === activeFormula.id,
      dimensions: [...formula.dimensions],
      weights: resolvedWeights,
      outputTiers: [...formula.outputTiers],
      scoredCount: scoredRows.length,
      nullCount,
      avgScore,
      minScore,
      maxScore,
      dominantTier,
      tierDistribution,
      topLiftDrivers,
      interviewScores,
    };
  });

  const spendingFormula =
    allFormulasList.find((f) => f.id === 'spending_power') || DEFAULT_CROSS_ANALYSIS_FORMULAS[0];
  const loyaltyFormula =
    allFormulasList.find((f) => f.id === 'brand_loyalty') ||
    DEFAULT_CROSS_ANALYSIS_FORMULAS.find((f) => f.id === 'brand_loyalty') ||
    spendingFormula;

  const spRows = verified.map((r) => engine.evaluateRecord(r, spendingFormula));
  const spScored = spRows.filter((r) => typeof r.evaluation.score === 'number');
  const spendingPowerAvgScore =
    spScored.length > 0
      ? Math.round(spScored.reduce((sum, r) => sum + (r.evaluation.score ?? 0), 0) / spScored.length)
      : null;

  const spendingPowerTiers = spendingFormula.outputTiers.map((tier) => {
    const count = spRows.filter((r) => r.tier === tier).length;
    const pct = spRows.length > 0 ? Math.round((count / spRows.length) * 100) : 0;
    return { tier, count, pct };
  });

  const loyaltyRows = verified.map((r) => engine.evaluateRecord(r, loyaltyFormula));
  const brandLoyalCount = loyaltyRows.filter((r) =>
    /loyal|high/i.test(r.tier || '')
  ).length;
  const priceSensitiveCount = loyaltyRows.filter((r) =>
    /price|sensitive|low/i.test(r.tier || '')
  ).length;
  const balancedCount = Math.max(
    0,
    loyaltyRows.filter((r) => r.tier !== null).length - brandLoyalCount - priceSensitiveCount
  );

  const loyaltyToPriceRatio =
    brandLoyalCount === 0 && priceSensitiveCount === 0
      ? 'No verified tier split yet'
      : `${brandLoyalCount} Brand-Loyal : ${priceSensitiveCount} Price-Sensitive (${balancedCount} Balanced)`;

  const topTier = [...spendingPowerTiers].sort((a, b) => b.count - a.count)[0];
  let recommendedTargetTier = EMPTY_RD_SECTION_NOTICE;
  let cogsGuidance = EMPTY_RD_SECTION_NOTICE;

  if (spendingPowerAvgScore !== null) {
    if (spendingPowerAvgScore >= 72) {
      recommendedTargetTier = `Mass-Premium / Specialty Pediatric (${topTier?.tier || 'High'} cohort, avg ${spendingPowerAvgScore}/100)`;
      cogsGuidance = 'Supports clean-label imported actives (e.g., clinically backed probiotics) with premium retail pricing at Jaya Grocer / Publika / specialty pharmacies.';
    } else if (spendingPowerAvgScore >= 52) {
      recommendedTargetTier = `Accessible Premium / Mainstream Urban (${topTier?.tier || 'Medium-High'} cohort, avg ${spendingPowerAvgScore}/100)`;
      cogsGuidance = 'Balance functional efficacy with accessible multi-pack or sachet unit economics suitable for AEON / Lotus / pharmacy channels.';
    } else {
      recommendedTargetTier = `Value-Conscious Daily Staple (${topTier?.tier || 'Medium'} cohort, avg ${spendingPowerAvgScore}/100)`;
      cogsGuidance = 'Prioritize cost-engineered local formulation, smaller entry pack sizes, and promo-ready COGS margin.';
    }
  }

  const hasPriceSignals = spendingPowerAvgScore !== null || verified.length > 0;

  // ── Traceable Verified Statements Appendix ──────────────────────────────────
  const traceableStatements: HaruplateRdReport['traceableStatements'] = allStatements.map((s: ResolvedCodedStatement) => ({
    respondentId: s.respondent,
    participantRole: s.participantRole || 'Unspecified Role',
    householdContext: s.householdContext,
    adkotmCode: s.dimension,
    subCode: s.subCode,
    polarity: s.polarity,
    driverNote: s.driverNote,
    quote: s.statement,
  }));

  // Ensure participantRoleBreakdown reflects verified interviews cleanly
  const roleCountFromVerified = new Map<string, number>();
  for (const r of verified) {
    const ctx = resolveRecordParticipantContext(r);
    const label = ctx.participantRole || 'Unspecified Role';
    roleCountFromVerified.set(label, (roleCountFromVerified.get(label) || 0) + 1);
  }

  // ── COMPLETE STEP 4 BREAKDOWNS (Polarity + Cross-Analysis + Empathy Map) ───
  const buildPolaritySliceList = (
    bucketMap: Map<
      string,
      {
        label: string;
        subLabel?: string | null;
        dimension?: ADKOTMDimensionKey;
        statements: number;
        recordIds: Set<string>;
        pos: number;
        neu: number;
        neg: number;
      }
    >
  ): PolarityBreakdownSlice[] =>
    Array.from(bucketMap.entries())
      .map(([key, b]) => {
        const total = b.statements;
        const posPct = total > 0 ? Math.round((b.pos / total) * 100) : 0;
        const negPct = total > 0 ? Math.round((b.neg / total) * 100) : 0;
        const neuPct = total > 0 ? Math.max(0, 100 - posPct - negPct) : 0;
        return {
          key,
          label: b.label,
          ...(b.subLabel !== undefined ? { subLabel: b.subLabel } : {}),
          ...(b.dimension ? { dimension: b.dimension } : {}),
          statements: total,
          interviewCount: b.recordIds.size,
          totalInterviews: verified.length,
          positiveCount: b.pos,
          neutralCount: b.neu,
          negativeCount: b.neg,
          positivePct: posPct,
          neutralPct: neuPct,
          negativePct: negPct,
          netScore: posPct - negPct,
        };
      })
      .sort((a, b) => b.statements - a.statements);

  const recordVenueById = new Map<string, string>();
  for (const r of verified) {
    const venue =
      r.adkotmDecode?.postAnalysisCodes?.IL ||
      r.adkotmDecode?.metadata?.interviewLocation ||
      r.sessionLocation ||
      '';
    if (venue.trim()) recordVenueById.set(r.id, venue.trim());
  }

  const householdBuckets = new Map<
    string,
    { label: string; statements: number; recordIds: Set<string>; pos: number; neu: number; neg: number }
  >();
  const subCodeBuckets = new Map<
    string,
    {
      label: string;
      dimension: ADKOTMDimensionKey;
      statements: number;
      recordIds: Set<string>;
      pos: number;
      neu: number;
      neg: number;
    }
  >();
  const venuePolarityBuckets = new Map<
    string,
    { label: string; statements: number; recordIds: Set<string>; pos: number; neu: number; neg: number }
  >();

  for (const stmt of allStatements) {
    const bump = (
      bucket: { statements: number; recordIds: Set<string>; pos: number; neu: number; neg: number }
    ) => {
      bucket.statements += 1;
      bucket.recordIds.add(stmt.recordId);
      if (stmt.polarity === 'Positive') bucket.pos += 1;
      else if (stmt.polarity === 'Negative') bucket.neg += 1;
      else bucket.neu += 1;
    };

    // By householdContext
    const hhLabel = stmt.householdContext?.trim() || 'Unspecified Household';
    const hhKey = hhLabel.toLowerCase();
    let hh = householdBuckets.get(hhKey);
    if (!hh) {
      hh = { label: hhLabel, statements: 0, recordIds: new Set(), pos: 0, neu: 0, neg: 0 };
      householdBuckets.set(hhKey, hh);
    }
    bump(hh);

    // By ADKOTM sub-code
    const scLabel = stmt.subCode?.trim() || stmt.code || stmt.dimension;
    const scKey = `${stmt.dimension}::${scLabel.toLowerCase()}`;
    let sc = subCodeBuckets.get(scKey);
    if (!sc) {
      sc = {
        label: scLabel,
        dimension: stmt.dimension,
        statements: 0,
        recordIds: new Set(),
        pos: 0,
        neu: 0,
        neg: 0,
      };
      subCodeBuckets.set(scKey, sc);
    }
    bump(sc);

    // By Venue [IL] (cleanly split multi-venue strings & strictly excluding Meta Data)
    const rawVenue = recordVenueById.get(stmt.recordId);
    if (rawVenue) {
      for (const v of splitCleanRetailVenues(rawVenue)) {
        const vKey = v.toLowerCase();
        let vb = venuePolarityBuckets.get(vKey);
        if (!vb) {
          vb = { label: v, statements: 0, recordIds: new Set(), pos: 0, neu: 0, neg: 0 };
          venuePolarityBuckets.set(vKey, vb);
        }
        bump(vb);
      }
    }
  }

  const byHouseholdContext = buildPolaritySliceList(householdBuckets);
  const bySubCode = buildPolaritySliceList(subCodeBuckets);
  const byVenue = buildPolaritySliceList(venuePolarityBuckets);

  const mapAggToSlice = (item: (typeof polarityAgg.byCategory)[number]): PolarityBreakdownSlice => ({
    key: item.key,
    label: item.label,
    subLabel: item.subLabel || null,
    ...(item.dimension ? { dimension: item.dimension } : {}),
    statements: item.count,
    interviewCount: item.interviewCount,
    totalInterviews: item.totalInterviews || verified.length,
    positiveCount: item.positiveCount,
    neutralCount: item.neutralCount,
    negativeCount: item.negativeCount,
    positivePct: item.positivePct,
    neutralPct: item.neutralPct,
    negativePct: item.negativePct,
    netScore: item.netScore,
    topDriverNote: item.topDriverNote || null,
  });

  // Empathy Map & Awareness Tree Persona Breakdowns — strictly reconciled 1-to-1 with participantProfile & Section 7.1
  const canonicalRoleBuckets = new Map<string, { roleLabel: string; records: InterviewRecord[] }>();
  for (const rec of verified) {
    const ctx = resolveRecordParticipantContext(rec);
    const roleLabel = ctx.participantRole || 'Unspecified Role';
    const roleKey = roleLabel.toLowerCase().replace(/[^a-z0-9]+/g, '_');
    const existing = canonicalRoleBuckets.get(roleKey);
    if (existing) {
      existing.records.push(rec);
    } else {
      canonicalRoleBuckets.set(roleKey, { roleLabel, records: [rec] });
    }
  }

  const empathyPersonas: EmpathyPersonaBreakdown[] = Array.from(canonicalRoleBuckets.entries())
    .sort((a, b) => b[1].records.length - a[1].records.length || a[1].roleLabel.localeCompare(b[1].roleLabel))
    .map(([roleKey, group]) => {
      const profile = buildDynamicEmpathyProfile(group.records, 'ALL', 'ALL');
      const hhSet = new Set<string>();
      for (const r of group.records) {
        const ctx = resolveRecordParticipantContext(r);
        if (ctx.householdContext) hhSet.add(ctx.householdContext);
      }
      const withAw = profile.awarenessTree.withAwarenessCount;
      const withoutAw = profile.awarenessTree.withoutAwarenessCount;
      const totalAw = withAw + withoutAw;
      return {
        roleKey,
        participantRole: group.roleLabel,
        householdContexts: Array.from(hhSet),
        interviewCount: group.records.length,
        withAwarenessCount: withAw,
        withoutAwarenessCount: withoutAw,
        awarenessRatePct: totalAw > 0 ? Math.round((withAw / totalAw) * 100) : 0,
        empathyMap: {
          says: [...profile.empathyMap.says],
          thinks: [...profile.empathyMap.thinks],
          feels: [...profile.empathyMap.feels],
          does: [...profile.empathyMap.does],
          pains: [...profile.empathyMap.pains],
          gains: [...profile.empathyMap.gains],
        },
        withAwarenessBranches: profile.awarenessTree.withAwarenessBranches.map((b) => ({
          label: b.label,
          count: b.count,
          brands: (b.children || []).map((c) => (c.count ? `${c.label} (${c.count})` : c.label)),
        })),
        withoutAwarenessBranches: profile.awarenessTree.withoutAwarenessBranches.map((b) => ({
          label: b.label,
          count: b.count,
          brands: (b.children || []).map((c) => (c.count ? `${c.label} (${c.count})` : c.label)),
        })),
      };
    });

  const activeSlicers: RdActiveSlicersMeta = {
    tier: input.activeSlicers?.tier || 'ALL',
    FR: input.activeSlicers?.FR || 'ALL',
    IL: input.activeSlicers?.IL || 'ALL',
    AW: input.activeSlicers?.AW || 'ALL',
    PP: input.activeSlicers?.PP || 'ALL',
    hideNulls: Boolean(input.activeSlicers?.hideNulls),
    search: input.activeSlicers?.search || '',
    activeFilterCount: Number(input.activeSlicers?.activeFilterCount) || 0,
    totalVerifiedPoolCount: input.activeSlicers?.totalVerifiedPoolCount ?? verified.length,
    exportedVerifiedCount: verified.length,
  };

  const activeFormulaAnalysis =
    allFormulaAnalyses.find((f) => f.formulaId === activeFormula.id) ||
    allFormulaAnalyses[0] ||
    null;

  const step4Breakdowns: Step4CompleteBreakdowns = {
    sentimentAndPolarity: {
      overall: {
        totalStatements: polarityAgg.totalStatements,
        positiveCount: polarityAgg.positiveCount,
        neutralCount: polarityAgg.neutralCount,
        negativeCount: polarityAgg.negativeCount,
        positivePct: polarityAgg.positivePct,
        neutralPct: polarityAgg.neutralPct,
        negativePct: polarityAgg.negativePct,
        netScore: polarityAgg.netScore,
      },
      byParticipantRole: polarityAgg.byParticipantRole.map(mapAggToSlice),
      byHouseholdContext,
      byAdkotmCategory: polarityAgg.byCategory.filter((c) => c.dimension).map(mapAggToSlice),
      bySubCode,
      byVenue,
      byProductBrand: mergeNormalizedProductBrandSlices(
        polarityAgg.byProductBrand.map(mapAggToSlice),
        verified.length
      ),
    },
    crossAnalysisAndMatrix: {
      activeFormulaId: activeFormula.id,
      activeFormulaName: activeFormula.name,
      activeFormulaCode: activeFormula.code,
      activeFormula: activeFormulaAnalysis,
      allFormulas: allFormulaAnalyses,
      activeSlicers,
    },
    empathyMapAndAwareness: {
      totalPersonas: empathyPersonas.length,
      personas: empathyPersonas,
    },
  };

  return {
    schemaVersion: 'haruplate-rd-v1',
    generatedAt: new Date().toISOString(),
    organization: 'Pealet Sdn. Bhd. (HaruPlate Malaysia)',
    activeFormulaId: activeFormula.id,
    activeSlicers,
    allFormulaAnalyses,
    step4Breakdowns,
    studySummary: {
      verifiedInterviews: verified.length,
      totalVerifiedStatements: polarityAgg.totalStatements,
      activeFormulaName: activeFormula.name,
      activeFormulaCode: activeFormula.code,
      overallPolarity: {
        positiveCount: polarityAgg.positiveCount,
        neutralCount: polarityAgg.neutralCount,
        negativeCount: polarityAgg.negativeCount,
        positivePct: polarityAgg.positivePct,
        neutralPct: polarityAgg.neutralPct,
        negativePct: polarityAgg.negativePct,
        netScore: polarityAgg.netScore,
      },
      participantRoleBreakdown: polarityAgg.byParticipantRole.map((r) => ({
        role: r.label,
        householdSummary: r.subLabel || null,
        interviews: r.interviewCount || roleCountFromVerified.get(r.label) || 0,
        statements: r.count,
        positivePct: r.positivePct,
        neutralPct: r.neutralPct,
        negativePct: r.negativePct,
      })),
    },
    parentPainPoints: {
      title: '1. Parent Pain Points (Nutrient Recommendation Input)',
      emptyNotice: painItems.length === 0 ? EMPTY_RD_SECTION_NOTICE : null,
      items: painItems,
    },
    ingredientGuardrails: {
      title: '2. Ingredient Guardrails (Must-Have vs. Must-Avoid)',
      emptyNotice: !hasGuardrails ? EMPTY_RD_SECTION_NOTICE : null,
      mustHave,
      mustAvoid,
    },
    sensoryAndFlavourCues: {
      title: '3. Sensory & Flavour Cues (5-Axis Sensory Radar)',
      emptyNotice: !hasSensorySignals ? EMPTY_RD_SECTION_NOTICE : null,
      radarDimensions,
      textureAndAromaCues,
    },
    formatAndOccasionSignals: {
      title: '4. Format & Occasion Signals (Sachet vs. RTD vs. Pouch)',
      emptyNotice: !hasFormatSignals ? EMPTY_RD_SECTION_NOTICE : null,
      recommendedFormats,
      currentFormats,
      consumptionCadence,
    },
    storageAndShelfLifeContext: {
      title: '5. Storage & Shelf-Life Context (Ambient vs. Chilled)',
      emptyNotice: !hasStorageSignals ? EMPTY_RD_SECTION_NOTICE : null,
      ambientSignals,
      chilledSignals,
      dominantChannelMode,
      recommendedShelfLifeMonths,
      recommendedFillingMethod,
      venueBreakdown,
      storageBehaviors,
    },
    targetPriceTier: {
      title: '6. Target Price Tier (COGS & Margin Simulator Input)',
      emptyNotice: !hasPriceSignals ? EMPTY_RD_SECTION_NOTICE : null,
      spendingPowerAvgScore,
      spendingPowerTiers,
      brandLoyaltyVsPriceSensitivity: {
        brandLoyalCount,
        balancedCount,
        priceSensitiveCount,
        loyaltyToPriceRatio,
      },
      recommendedTargetTier,
      cogsGuidance,
    },
    polarityByAdkotm: polarityAgg.byCategory
      .filter((c) => c.dimension)
      .map((c) => ({
        dimension: c.dimension!,
        label: c.label,
        mentions: c.count,
        interviewReach: c.interviewCount,
        positivePct: c.positivePct,
        neutralPct: c.neutralPct,
        negativePct: c.negativePct,
        netScore: c.netScore,
      })),
    traceableStatements,
  };
}
