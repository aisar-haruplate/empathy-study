import type {
  ADKOTMDimensionKey,
  InterviewRecord,
  SentimentPolarity,
  StatementPolarityMap,
  StatementPolarityResult,
  VerifiedCodedStatement,
} from '../types';
import { ADKOTM_COLORS } from './adkotmColors';
import {
  ADKOTM_PARAM_MAP,
  getBaseParamKey,
  isChildDescriptorNotParticipantRole,
  isHumanVerifiedRecord,
  normalizeParticipantRoleToFR,
  stripRecordingExtension,
} from './adkotmCopilot';

export interface PolarityBreakdownItem {
  key: string;
  label: string;
  subLabel?: string | null;
  dimension?: ADKOTMDimensionKey;
  kind?: 'category' | 'product' | 'brand' | 'role';
  count: number; // Total verified statement mentions
  interviewCount: number; // Unique verified interview reach
  totalInterviews: number; // Total verified interviews in active scope
  positiveCount: number;
  neutralCount: number;
  negativeCount: number;
  positivePct: number;
  neutralPct: number;
  negativePct: number;
  netScore: number; // positivePct - negativePct (-100..+100)
  topDriverNote: string | null;
  quoteIds: string[];
  recordIds: string[];
}

export interface RankedDriverSummary {
  driverNote: string;
  polarity: 'Positive' | 'Negative';
  count: number;
  sampleStatement: string;
  quoteIds: string[];
}

export interface ResolvedCodedStatement extends VerifiedCodedStatement {
  polarity: SentimentPolarity;
  driverNote: string;
  source: 'gemini' | 'heuristic' | 'manual';
}

export interface Step4PolarityAnalytics {
  totalStatements: number;
  verifiedInterviewCount: number;
  positiveCount: number;
  neutralCount: number;
  negativeCount: number;
  positivePct: number;
  neutralPct: number;
  negativePct: number;
  netScore: number; // positivePct - negativePct
  topPositiveDriver: RankedDriverSummary | null;
  topNegativeFriction: RankedDriverSummary | null;
  topPositiveDrivers: RankedDriverSummary[];
  topNegativeFrictions: RankedDriverSummary[];
  byCategory: PolarityBreakdownItem[];
  byProductBrand: PolarityBreakdownItem[];
  byParticipantRole: PolarityBreakdownItem[];
  statements: ResolvedCodedStatement[];
}

export interface ProductBriefPolaritySummary {
  overall: {
    verifiedInterviews: number;
    totalStatements: number;
    positiveCount: number;
    neutralCount: number;
    negativeCount: number;
    positivePct: number;
    neutralPct: number;
    negativePct: number;
    netScore: number;
  };
  topPositiveDriver: RankedDriverSummary | null;
  topNegativeFriction: RankedDriverSummary | null;
  byCategory: Array<{
    dimension: ADKOTMDimensionKey;
    label: string;
    count: number;
    interviewCount: number;
    positivePct: number;
    neutralPct: number;
    negativePct: number;
    netScore: number;
  }>;
  byParticipantRole: Array<{
    role: string;
    householdSummary: string | null;
    statements: number;
    interviews: number;
    positivePct: number;
    neutralPct: number;
    negativePct: number;
    netScore: number;
    topDriverNote: string | null;
  }>;
  byProductBrand: Array<{
    name: string;
    kind: 'product' | 'brand';
    mentions: number;
    interviewCount: number;
    positivePct: number;
    neutralPct: number;
    negativePct: number;
    netScore: number;
    topDriverNote: string | null;
  }>;
  topPositiveDrivers: RankedDriverSummary[];
  topNegativeFrictions: RankedDriverSummary[];
  statements: Array<{
    quoteId: string;
    respondent: string;
    participantRole: string | null;
    householdContext: string | null;
    dimension: ADKOTMDimensionKey;
    code: string;
    subCode: string;
    statement: string;
    polarity: SentimentPolarity;
    driverNote: string;
  }>;
}

const ADKOTM_DISPLAY_ORDER: ADKOTMDimensionKey[] = ['D', 'O', 'T', 'M', 'A', 'K'];

function cleanText(val: unknown): string | null {
  if (val === null || val === undefined) return null;
  if (Array.isArray(val)) {
    const joined = val
      .map((item) => (typeof item === 'string' ? item.trim() : ''))
      .filter(Boolean)
      .join(', ');
    return cleanText(joined);
  }
  const s = String(val).trim();
  if (!s || /^(null|none|n\/a|na|unknown|unstated|-|—)$/i.test(s)) return null;
  return s;
}

function splitTokens(val: string | string[] | null | undefined): string[] {
  if (!val) return [];
  const rawList = Array.isArray(val) ? val : String(val).split(/[,;/\n]+/);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of rawList) {
    const cleaned = item.replace(/\s+/g, ' ').trim();
    if (!cleaned || cleaned.length < 2) continue;
    if (/^(null|none|n\/a|na|unknown|unstated|yes|no|-|—)$/i.test(cleaned)) continue;
    const key = cleaned.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(cleaned);
    }
  }
  return out;
}

function hashString(input: string): string {
  let h = 5381;
  for (let i = 0; i < input.length; i++) {
    h = ((h << 5) + h) ^ input.charCodeAt(i);
  }
  return (h >>> 0).toString(36);
}

export function buildStatementQuoteId(
  recordId: string,
  dimension: ADKOTMDimensionKey,
  subCode: string,
  statement: string
): string {
  const norm = `${recordId}|${dimension}|${subCode.toLowerCase().trim()}|${statement
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()}`;
  return `q_${dimension}_${hashString(norm)}`;
}

/**
 * Computes exact integer percentages that ALWAYS sum cleanly to 100% whenever total > 0.
 */
function computeExactPolarityPercentages(
  positive: number,
  neutral: number,
  negative: number
): { positivePct: number; neutralPct: number; negativePct: number } {
  const total = positive + neutral + negative;
  if (total <= 0) return { positivePct: 0, neutralPct: 0, negativePct: 0 };

  const raw = [
    { key: 'pos', val: (positive / total) * 100 },
    { key: 'neu', val: (neutral / total) * 100 },
    { key: 'neg', val: (negative / total) * 100 },
  ];
  const floored = raw.map((r) => ({ ...r, floor: Math.floor(r.val), rem: r.val - Math.floor(r.val) }));
  let remainder = 100 - floored.reduce((s, r) => s + r.floor, 0);
  const byRem = [...floored].sort((a, b) => b.rem - a.rem);
  for (let i = 0; i < remainder; i++) {
    byRem[i % byRem.length].floor += 1;
  }

  return {
    positivePct: floored.find((r) => r.key === 'pos')!.floor,
    neutralPct: floored.find((r) => r.key === 'neu')!.floor,
    negativePct: floored.find((r) => r.key === 'neg')!.floor,
  };
}

/**
 * Resolves the canonical participant role and household context for a record,
 * strictly prioritizing `participantProfile` and rejecting child-only descriptors from FR.
 */
export function resolveRecordParticipantContext(record: InterviewRecord): {
  participantRole: string | null;
  householdContext: string | null;
} {
  const dec = record.adkotmDecode;
  if (!dec) return { participantRole: null, householdContext: null };

  const profileRole = normalizeParticipantRoleToFR(dec.participantProfile?.participantRole);
  const rawFr = cleanText(dec.postAnalysisCodes?.FR) || cleanText(dec.demographic?.familyRole);
  const fallbackRole =
    rawFr && !isChildDescriptorNotParticipantRole(rawFr)
      ? normalizeParticipantRoleToFR(rawFr) || rawFr
      : null;

  const participantRole = profileRole || fallbackRole;
  const householdContext =
    cleanText(dec.participantProfile?.householdContext) ||
    cleanText(dec.demographic?.childProfile) ||
    cleanText(dec.demographic?.householdComposition) ||
    null;

  return { participantRole, householdContext };
}

function inferDimensionFromCodeOrField(
  code?: string | null,
  field?: string | null
): ADKOTMDimensionKey {
  const baseKey = field ? getBaseParamKey(field) : '';
  const catalogDef = baseKey ? ADKOTM_PARAM_MAP.get(baseKey) : undefined;
  if (catalogDef) return catalogDef.dimension;

  const c = String(code || '').trim().toUpperCase();
  const f = String(field || '').trim().toLowerCase();

  if (c === 'D' || /^(fr|rl|age|gender|edu|household|child|demo)/i.test(c) || f.startsWith('demographic.')) {
    return 'D';
  }
  if (c === 'O' || /^(pp|pp1|brand|product|obj|supp|food)/i.test(c) || f.startsWith('objects.')) {
    return 'O';
  }
  if (c === 'K' || /^(aw|know|aware|understand)/i.test(c) || f.startsWith('knowledge.')) {
    return 'K';
  }
  if (c === 'A' || /^(act|routine|habit|prep|eat|shop|remed)/i.test(c) || f.startsWith('activities.')) {
    return 'A';
  }
  if (c === 'T' || /^(time|freq|timing|occasion)/i.test(c) || f.startsWith('time.')) {
    return 'T';
  }
  if (c === 'M' || /^(il|meta|venue|loc|interview|motiv)/i.test(c) || f.startsWith('metadata.')) {
    return 'M';
  }
  if (['A', 'D', 'K', 'O', 'T', 'M'].includes(c)) {
    return c as ADKOTMDimensionKey;
  }
  return 'O';
}

function formatFieldLabel(fieldKey: string): string {
  const baseKey = getBaseParamKey(fieldKey);
  const def = ADKOTM_PARAM_MAP.get(baseKey);
  if (def) return def.label;
  const short = baseKey.includes('.') ? baseKey.split('.').slice(1).join(' ') : baseKey;
  return short
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase())
    .trim();
}

function collectRecordProductAndBrandSignals(record: InterviewRecord): {
  products: string[];
  brands: string[];
} {
  const dec = record.adkotmDecode;
  if (!dec) return { products: [], brands: [] };

  const products = new Map<string, string>();
  const brands = new Map<string, string>();

  const addProduct = (val: string) => {
    const clean = val.trim();
    if (clean.length >= 2) products.set(clean.toLowerCase(), clean);
  };
  const addBrand = (val: string) => {
    const clean = val.trim();
    if (clean.length >= 2) brands.set(clean.toLowerCase(), clean);
  };

  // Prefer verified ACCEPTED/MANUAL fieldStates when present
  const fsEntries = dec.fieldStates ? Object.entries(dec.fieldStates) : [];
  if (fsEntries.length > 0) {
    for (const [k, item] of fsEntries) {
      if (!item || (item.status !== 'ACCEPTED' && item.status !== 'MANUAL')) continue;
      const base = getBaseParamKey(k);
      if (base === 'brandPreferences') {
        for (const t of splitTokens(item.code)) addBrand(t);
      } else if (
        base === 'productsPurchased' ||
        base === 'productCategory' ||
        base === 'foodProducts' ||
        base === 'supplementProducts'
      ) {
        for (const t of splitTokens(item.code)) addProduct(t);
      }
    }
  } else {
    for (const t of splitTokens(dec.postAnalysisCodes?.PP)) addProduct(t);
    for (const t of splitTokens(dec.objects?.productsPurchased)) addProduct(t);
    for (const t of splitTokens(dec.objects?.productCategory)) addProduct(t);
    for (const t of splitTokens(dec.objects?.supplementProducts)) addProduct(t);
    for (const t of splitTokens(dec.objects?.foodProducts)) addProduct(t);

    for (const t of splitTokens(dec.postAnalysisCodes?.PP1)) addBrand(t);
    for (const t of splitTokens(dec.objects?.brandPreferences)) addBrand(t);
  }

  if (Array.isArray(dec.objects?.brandProductLinks)) {
    for (const link of dec.objects.brandProductLinks) {
      if (link.brand) addBrand(link.brand);
      if (link.specificItem) addProduct(link.specificItem);
    }
  }

  return {
    products: Array.from(products.values()),
    brands: Array.from(brands.values()),
  };
}

/**
 * SINGLE SOURCE OF TRUTH:
 * Extracts strictly verified coded statements (`status === 'ACCEPTED' || status === 'MANUAL'`)
 * from a Human-Verified interview across O, A, K, D, T, M.
 * - Never includes `STAGED` drafts or `REJECTED` tags.
 * - Includes manual tags (`+ Add Decode`, text highlight tags) and `participantProfile`-derived
 *   `Family Role [FR]` signals without duplicating existing verified `FR` tags on the same interview.
 * - Falls back cleanly for legacy verified records that predate `fieldStates`.
 */
export function extractRecordVerifiedStatements(
  record: InterviewRecord
): VerifiedCodedStatement[] {
  if (!isHumanVerifiedRecord(record)) return [];
  const dec = record.adkotmDecode;
  if (!dec) return [];

  const respondent = stripRecordingExtension(record.fileName || record.id);
  const { participantRole, householdContext } = resolveRecordParticipantContext(record);
  const { products: recProducts, brands: recBrands } = collectRecordProductAndBrandSignals(record);

  const out: VerifiedCodedStatement[] = [];
  const seenKey = new Set<string>();
  let hasVerifiedFR = false;

  const pushStatement = (
    dimension: ADKOTMDimensionKey,
    code: string,
    subCode: string,
    rawStatement: string | null | undefined,
    fieldKeyHint?: string,
    extraProducts: string[] = [],
    extraBrands: string[] = []
  ) => {
    const statement = cleanText(rawStatement);
    if (!statement || statement.length < 2) return;
    const cleanSub = cleanText(subCode) || ADKOTM_COLORS[dimension].name;
    const cleanCode = cleanText(code) || dimension;
    const baseKey = fieldKeyHint ? getBaseParamKey(fieldKeyHint) : cleanCode.toLowerCase();
    const dedup = `${dimension}|${baseKey}|${statement.toLowerCase().replace(/\s+/g, ' ')}`;
    if (seenKey.has(dedup)) return;
    seenKey.add(dedup);

    const stmtLower = `${statement} ${cleanSub}`.toLowerCase();
    const matchedProducts = new Set<string>(extraProducts);
    const matchedBrands = new Set<string>(extraBrands);

    for (const p of recProducts) {
      if (stmtLower.includes(p.toLowerCase())) matchedProducts.add(p);
    }
    for (const b of recBrands) {
      if (stmtLower.includes(b.toLowerCase())) matchedBrands.add(b);
    }

    if (dimension === 'O' && matchedProducts.size === 0 && matchedBrands.size === 0) {
      if (/brand|pp1/i.test(cleanCode) || /brand/i.test(cleanSub)) {
        recBrands.forEach((b) => matchedBrands.add(b));
      } else {
        recProducts.forEach((p) => matchedProducts.add(p));
      }
    }

    const quoteId = buildStatementQuoteId(record.id, dimension, `${baseKey}:${cleanSub}`, statement);
    out.push({
      quoteId,
      recordId: record.id,
      respondent,
      participantRole,
      householdContext,
      dimension,
      code: cleanCode,
      subCode: cleanSub,
      statement,
      products: Array.from(matchedProducts),
      brands: Array.from(matchedBrands),
    });
  };

  const fsEntries =
    dec.fieldStates && typeof dec.fieldStates === 'object'
      ? Object.entries(dec.fieldStates)
      : [];

  if (fsEntries.length > 0) {
    // 1. Canonical Step 3 Human-in-the-Loop source: strictly ACCEPTED or MANUAL entries ONLY
    for (const [fieldKey, item] of fsEntries) {
      if (!item || (item.status !== 'ACCEPTED' && item.status !== 'MANUAL')) continue;
      const cleanCodeVal = cleanText(item.code);
      if (!cleanCodeVal) continue;

      let baseKey = getBaseParamKey(fieldKey);
      // Enforce FR vs Child Profile separation even on legacy verified records
      if (baseKey === 'familyRole' && isChildDescriptorNotParticipantRole(cleanCodeVal)) {
        baseKey = 'childProfile';
      }

      const paramDef = ADKOTM_PARAM_MAP.get(baseKey);
      const dim = paramDef?.dimension || inferDimensionFromCodeOrField(undefined, baseKey);
      const shortCode = paramDef?.shortCode || dim;
      const baseLabel = paramDef?.label || formatFieldLabel(baseKey);
      const subCode = `${baseLabel}: ${cleanCodeVal}`;
      const stmt = cleanText(item.evidence_quote) || cleanCodeVal;

      if (baseKey === 'familyRole') {
        hasVerifiedFR = true;
      }

      const extraP =
        baseKey === 'productsPurchased' ||
        baseKey === 'productCategory' ||
        baseKey === 'foodProducts' ||
        baseKey === 'supplementProducts'
          ? splitTokens(cleanCodeVal)
          : [];
      const extraB = baseKey === 'brandPreferences' ? splitTokens(cleanCodeVal) : [];

      pushStatement(dim, shortCode, subCode, stmt, fieldKey, extraP, extraB);
    }
  } else {
    // 2. Legacy backward-compatible path (only for pre-Copilot verified records without fieldStates)
    if (Array.isArray(dec.evidenceQuotes) && dec.evidenceQuotes.length > 0) {
      for (const ev of dec.evidenceQuotes) {
        const baseKey = getBaseParamKey(ev.field || ev.code || '');
        const dim = inferDimensionFromCodeOrField(ev.code, ev.field);
        if (baseKey === 'familyRole' || ev.code === 'FR') {
          if (isChildDescriptorNotParticipantRole(ev.quote)) {
            pushStatement('D', 'D', 'Child Profile / Age Group', ev.quote, 'childProfile');
            continue;
          }
          hasVerifiedFR = true;
        }
        pushStatement(dim, ev.code || dim, formatFieldLabel(ev.field || ev.code || dim), ev.quote, baseKey);
      }
    } else {
      const legacyFields: Array<[ADKOTMDimensionKey, string, string, string, unknown]> = [
        ['D', 'FR', 'Family Role [FR]', 'familyRole', participantRole],
        ['D', 'D', 'Child Profile / Age Group', 'childProfile', dec.demographic?.childProfile],
        ['D', 'RL', 'Residential Location [RL]', 'residentialLocation', dec.postAnalysisCodes?.RL || dec.demographic?.residentialLocation],
        ['K', 'AW', 'Gut Health Awareness [AW]', 'awarenessOnGutHealth', dec.postAnalysisCodes?.AW || dec.knowledge?.awarenessOnGutHealth],
        ['O', 'PP', 'Products Purchased [PP]', 'productsPurchased', dec.postAnalysisCodes?.PP || dec.objects?.productsPurchased],
        ['O', 'PP1', 'Brand Preferences [PP1]', 'brandPreferences', dec.postAnalysisCodes?.PP1 || dec.objects?.brandPreferences],
        ['A', 'A', 'Daily Routine', 'dailyRoutine', dec.activities?.dailyRoutine],
        ['A', 'A', 'Food Consumption Behaviour', 'foodConsumptionBehaviour', dec.activities?.foodConsumptionBehaviour],
        ['T', 'T', 'Consumption Frequency', 'consumptionFrequency', dec.time?.consumptionFrequency || dec.time?.purchaseFrequency],
        ['M', 'IL', 'Interview Location [IL]', 'interviewLocation', dec.postAnalysisCodes?.IL || dec.metadata?.interviewLocation],
      ];
      for (const [dim, code, label, fk, rawVal] of legacyFields) {
        const val = cleanText(rawVal);
        if (!val) continue;
        if (fk === 'familyRole') hasVerifiedFR = true;
        pushStatement(dim, code, `${label}: ${val}`, val, fk);
      }
    }
  }

  // Include participantProfile-derived Family Role [FR] ONLY when no verified FR tag already exists on this interview (zero duplication)
  if (!hasVerifiedFR && participantRole) {
    const profileStatement = householdContext
      ? `${participantRole} (${householdContext})`
      : participantRole;
    pushStatement('D', 'FR', `Family Role [FR]: ${participantRole}`, profileStatement, 'familyRole');
  }

  return out;
}

/**
 * Single canonical extractor used by BOTH Step 3 Analytics & Summary and Step 4 Sentiment & Polarity.
 */
export function extractVerifiedStatements(
  records: readonly InterviewRecord[]
): VerifiedCodedStatement[] {
  const verified = records.filter(isHumanVerifiedRecord);
  const all: VerifiedCodedStatement[] = [];
  for (const rec of verified) {
    all.push(...extractRecordVerifiedStatements(rec));
  }
  return all;
}

/**
 * Returns exact per-dimension verified statement totals so Step 3 Analytics & Summary
 * reconciles 1:1 with Step 4 Sentiment & Polarity.
 */
export function computeVerifiedStatementCountsByDimension(
  records: readonly InterviewRecord[]
): { total: number; byDimension: Record<ADKOTMDimensionKey, number> } {
  const statements = extractVerifiedStatements(records);
  const byDimension: Record<ADKOTMDimensionKey, number> = {
    O: 0,
    A: 0,
    K: 0,
    D: 0,
    T: 0,
    M: 0,
  };
  for (const s of statements) {
    byDimension[s.dimension] += 1;
  }
  return { total: statements.length, byDimension };
}

// ─── HaruPlate Pediatric & Functional Food Calibrated Heuristic Baseline ─────

const NEGATIVE_RULES: Array<{ pattern: RegExp; driverNote: string }> = [
  {
    pattern: /\b(too sweet|high sugar|too much sugar|artificial sweetener|sugar concern|less sugar|avoid sugar|preservative|artificial)\b/i,
    driverNote: 'sugar & additive concern',
  },
  {
    pattern: /\b(bitter|herbal taste|sour|weird taste|smell|bad taste|chalky|gritty|texture|too thick|don'?t like the taste|doesn'?t like)\b/i,
    driverNote: 'taste or texture refusal',
  },
  {
    pattern: /\b(picky|fussy|refuse|refuses|won'?t eat|doesn'?t eat|hard to feed|spit out|reject|struggle to eat|not willing)\b/i,
    driverNote: 'picky eating friction',
  },
  {
    pattern: /\b(constipat|diarrh|bloating|stomachache|tummy|digestive issue|bad digestion|weak immunity|fall sick|get sick|cough|flu|allergy|eczema|rash)\b/i,
    driverNote: 'digestive or immunity issue',
  },
  {
    pattern: /\b(expensive|pricey|too costly|budget|overpriced|not worth|cheaper|wait for promo|only buy on sale)\b/i,
    driverNote: 'price sensitivity barrier',
  },
  {
    pattern: /\b(stopped buying|stop taking|seldom|rarely|never buy|not aware|no awareness|don'?t know|unsure|skeptical|worried|concern|troublesome|forget to take)\b/i,
    driverNote: 'low adoption or hesitation',
  },
];

const POSITIVE_RULES: Array<{ pattern: RegExp; driverNote: string }> = [
  {
    pattern: /\b(no added sugar|no artificial|natural|organic|clean label|whole food|no preservative|healthy ingredient|low sugar|sugar[- ]?free)\b/i,
    driverNote: 'clean-label preference',
  },
  {
    pattern: /\b(love|loves|like(?:s)?|enjoy|enjoys|willingly|asks? for|happy to|favourite|favorite|yummy|tasty|kids? like|child likes)\b/i,
    driverNote: 'child enjoys taste',
  },
  {
    pattern: /\b(easy|convenient|sachet|mix with|blend|simple routine|quick|ready[- ]?to[- ]?eat|portable|practical|everyday)\b/i,
    driverNote: 'convenient routine fit',
  },
  {
    pattern: /\b(trust|trusted|recommended by doctor|pediatrician|pharmacist|proven|effective|works? well|visible improvement|better digestion|strong immunity|good for gut|gut health is important|got awareness|aware)\b/i,
    driverNote: 'parent trust & health benefit',
  },
  {
    pattern: /\b(repurchase|loyal|stick to|always buy|every week|every day|daily|regularly|worth it|willing to pay|haruplate|biogaia)\b/i,
    driverNote: 'strong repeat acceptance',
  },
];

export function scoreStatementHeuristic(
  item: VerifiedCodedStatement
): StatementPolarityResult {
  const combined = `${item.statement} ${item.subCode}`.trim();

  for (const rule of NEGATIVE_RULES) {
    if (rule.pattern.test(combined)) {
      return {
        quoteId: item.quoteId,
        polarity: 'Negative',
        driverNote: rule.driverNote,
        source: 'heuristic',
      };
    }
  }

  if (item.dimension === 'D') {
    return {
      quoteId: item.quoteId,
      polarity: 'Neutral',
      driverNote: 'family demographic context',
      source: 'heuristic',
    };
  }
  if (item.dimension === 'M') {
    return {
      quoteId: item.quoteId,
      polarity: 'Neutral',
      driverNote: 'purchase venue context',
      source: 'heuristic',
    };
  }

  for (const rule of POSITIVE_RULES) {
    if (rule.pattern.test(combined)) {
      return {
        quoteId: item.quoteId,
        polarity: 'Positive',
        driverNote: rule.driverNote,
        source: 'heuristic',
      };
    }
  }

  const neutralNote =
    item.dimension === 'T'
      ? 'daily routine timing'
      : item.dimension === 'A'
      ? 'baseline habit context'
      : item.dimension === 'K'
      ? 'factual awareness note'
      : 'factual product context';

  return {
    quoteId: item.quoteId,
    polarity: 'Neutral',
    driverNote: neutralNote,
    source: 'heuristic',
  };
}

export function buildHeuristicPolarityMap(
  records: readonly InterviewRecord[]
): StatementPolarityMap {
  const statements = extractVerifiedStatements(records);
  const map: StatementPolarityMap = {};
  for (const stmt of statements) {
    map[stmt.quoteId] = scoreStatementHeuristic(stmt);
  }
  return map;
}

export function resolveStatementPolarity(
  item: VerifiedCodedStatement,
  polarityMap?: StatementPolarityMap
): StatementPolarityResult {
  const hit = polarityMap?.[item.quoteId];
  if (hit) return hit;
  return scoreStatementHeuristic(item);
}

/**
 * Computes complete Step 4 Sentiment & Polarity analytics for the active filtered verified records.
 * Guarantees: Positive + Neutral + Negative === totalStatements and percentages always sum to 100%.
 */
export function computeStep4PolarityAnalytics(
  records: readonly InterviewRecord[],
  polarityMap?: StatementPolarityMap,
  options?: {
    polarityFilter?: SentimentPolarity | 'ALL';
    categoryFilter?: ADKOTMDimensionKey | 'ALL';
    productBrandFilter?: string | null;
    roleFilter?: string | null;
  }
): Step4PolarityAnalytics {
  const verified = records.filter(isHumanVerifiedRecord);
  const verifiedInterviewCount = verified.length;
  const allRaw = extractVerifiedStatements(verified);

  const allResolved: ResolvedCodedStatement[] = allRaw.map((item) => {
    const scored = resolveStatementPolarity(item, polarityMap);
    return {
      ...item,
      polarity: scored.polarity,
      driverNote: scored.driverNote,
      source: scored.source,
    };
  });

  const totalStatements = allResolved.length;
  let positiveCount = 0;
  let neutralCount = 0;
  let negativeCount = 0;
  for (const s of allResolved) {
    if (s.polarity === 'Positive') positiveCount++;
    else if (s.polarity === 'Negative') negativeCount++;
    else neutralCount++;
  }

  const { positivePct, neutralPct, negativePct } = computeExactPolarityPercentages(
    positiveCount,
    neutralCount,
    negativeCount
  );
  const netScore = positivePct - negativePct;

  const polarityFilter =
    options?.polarityFilter && options.polarityFilter !== 'ALL' ? options.polarityFilter : null;
  const categoryFilter =
    options?.categoryFilter && options.categoryFilter !== 'ALL' ? options.categoryFilter : null;
  const productBrandFilter = options?.productBrandFilter
    ? options.productBrandFilter.toLowerCase()
    : null;
  const roleFilter = options?.roleFilter ? options.roleFilter.toLowerCase() : null;

  const chartBaseStatements = polarityFilter
    ? allResolved.filter((s) => s.polarity === polarityFilter)
    : allResolved;

  const posDriverMap = new Map<string, { count: number; sample: string; quoteIds: string[] }>();
  const negDriverMap = new Map<string, { count: number; sample: string; quoteIds: string[] }>();

  for (const s of allResolved) {
    const note = s.driverNote.trim().toLowerCase();
    if (!note) continue;
    if (s.polarity === 'Positive') {
      const curr = posDriverMap.get(note) || { count: 0, sample: s.statement, quoteIds: [] };
      curr.count++;
      curr.quoteIds.push(s.quoteId);
      posDriverMap.set(note, curr);
    } else if (s.polarity === 'Negative') {
      const curr = negDriverMap.get(note) || { count: 0, sample: s.statement, quoteIds: [] };
      curr.count++;
      curr.quoteIds.push(s.quoteId);
      negDriverMap.set(note, curr);
    }
  }

  const toRanked = (
    src: Map<string, { count: number; sample: string; quoteIds: string[] }>,
    polarity: 'Positive' | 'Negative'
  ): RankedDriverSummary[] =>
    Array.from(src.entries())
      .map(([driverNote, v]) => ({
        driverNote,
        polarity,
        count: v.count,
        sampleStatement: v.sample,
        quoteIds: v.quoteIds,
      }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 6);

  const topPositiveDrivers = toRanked(posDriverMap, 'Positive');
  const topNegativeFrictions = toRanked(negDriverMap, 'Negative');

  // Breakdown 1: By ADKOTM Category (D, O, T, M, A, K)
  const byCategory: PolarityBreakdownItem[] = ADKOTM_DISPLAY_ORDER.map((dim) => {
    const subset = chartBaseStatements.filter((s) => s.dimension === dim);
    const count = subset.length;
    const pCount = subset.filter((s) => s.polarity === 'Positive').length;
    const nCount = subset.filter((s) => s.polarity === 'Negative').length;
    const uCount = count - pCount - nCount;
    const pcts = computeExactPolarityPercentages(pCount, uCount, nCount);
    const recordIds = Array.from(new Set(subset.map((s) => s.recordId)));

    const noteFreq = new Map<string, number>();
    for (const s of subset) {
      if (s.polarity !== 'Neutral' && s.driverNote) {
        noteFreq.set(s.driverNote, (noteFreq.get(s.driverNote) || 0) + 1);
      }
    }
    const topDriverNote =
      Array.from(noteFreq.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] || null;

    return {
      key: dim,
      label: `${dim} · ${ADKOTM_COLORS[dim].name}`,
      dimension: dim,
      kind: 'category' as const,
      count,
      interviewCount: recordIds.length,
      totalInterviews: verifiedInterviewCount,
      positiveCount: pCount,
      neutralCount: uCount,
      negativeCount: nCount,
      positivePct: pcts.positivePct,
      neutralPct: pcts.neutralPct,
      negativePct: pcts.negativePct,
      netScore: pcts.positivePct - pcts.negativePct,
      topDriverNote,
      quoteIds: subset.map((s) => s.quoteId),
      recordIds,
    };
  });

  // Breakdown 2: By Product & Brand (PP / PP1)
  interface PBAccum {
    label: string;
    kind: 'product' | 'brand';
    positive: number;
    neutral: number;
    negative: number;
    notes: Map<string, number>;
    quoteIds: Set<string>;
    recordIds: Set<string>;
  }
  const pbMap = new Map<string, PBAccum>();

  const registerPB = (name: string, kind: 'product' | 'brand', stmt: ResolvedCodedStatement) => {
    const clean = name.trim();
    if (!clean || clean.length < 2) return;
    const key = clean.toLowerCase();
    const existing = pbMap.get(key) || {
      label: clean,
      kind,
      positive: 0,
      neutral: 0,
      negative: 0,
      notes: new Map<string, number>(),
      quoteIds: new Set<string>(),
      recordIds: new Set<string>(),
    };
    if (existing.quoteIds.has(stmt.quoteId)) return;
    existing.quoteIds.add(stmt.quoteId);
    existing.recordIds.add(stmt.recordId);
    if (kind === 'brand') existing.kind = 'brand';
    if (stmt.polarity === 'Positive') existing.positive++;
    else if (stmt.polarity === 'Negative') existing.negative++;
    else existing.neutral++;
    if (stmt.polarity !== 'Neutral' && stmt.driverNote) {
      existing.notes.set(stmt.driverNote, (existing.notes.get(stmt.driverNote) || 0) + 1);
    }
    pbMap.set(key, existing);
  };

  for (const s of chartBaseStatements) {
    for (const b of s.brands) registerPB(b, 'brand', s);
    for (const p of s.products) registerPB(p, 'product', s);
  }

  const byProductBrand: PolarityBreakdownItem[] = Array.from(pbMap.entries())
    .map(([key, acc]) => {
      const count = acc.positive + acc.neutral + acc.negative;
      const pcts = computeExactPolarityPercentages(acc.positive, acc.neutral, acc.negative);
      const topDriverNote =
        Array.from(acc.notes.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] || null;
      return {
        key,
        label: acc.label,
        kind: acc.kind,
        count,
        interviewCount: acc.recordIds.size,
        totalInterviews: verifiedInterviewCount,
        positiveCount: acc.positive,
        neutralCount: acc.neutral,
        negativeCount: acc.negative,
        positivePct: pcts.positivePct,
        neutralPct: pcts.neutralPct,
        negativePct: pcts.negativePct,
        netScore: pcts.positivePct - pcts.negativePct,
        topDriverNote,
        quoteIds: Array.from(acc.quoteIds),
        recordIds: Array.from(acc.recordIds),
      };
    })
    .sort((a, b) => b.count - a.count || b.netScore - a.netScore);

  // Breakdown 3: By Participant Role (derived strictly from participantProfile.participantRole / verified FR)
  interface RoleAccum {
    label: string;
    households: Set<string>;
    positive: number;
    neutral: number;
    negative: number;
    notes: Map<string, number>;
    quoteIds: string[];
    recordIds: Set<string>;
  }
  const roleMap = new Map<string, RoleAccum>();

  for (const s of chartBaseStatements) {
    const roleLabel = s.participantRole || 'Unspecified Role';
    const key = roleLabel.toLowerCase();
    const acc = roleMap.get(key) || {
      label: roleLabel,
      households: new Set<string>(),
      positive: 0,
      neutral: 0,
      negative: 0,
      notes: new Map<string, number>(),
      quoteIds: [],
      recordIds: new Set<string>(),
    };
    if (s.householdContext) acc.households.add(s.householdContext);
    acc.quoteIds.push(s.quoteId);
    acc.recordIds.add(s.recordId);
    if (s.polarity === 'Positive') acc.positive++;
    else if (s.polarity === 'Negative') acc.negative++;
    else acc.neutral++;
    if (s.polarity !== 'Neutral' && s.driverNote) {
      acc.notes.set(s.driverNote, (acc.notes.get(s.driverNote) || 0) + 1);
    }
    roleMap.set(key, acc);
  }

  const byParticipantRole: PolarityBreakdownItem[] = Array.from(roleMap.entries())
    .map(([key, acc]) => {
      const count = acc.positive + acc.neutral + acc.negative;
      const pcts = computeExactPolarityPercentages(acc.positive, acc.neutral, acc.negative);
      const topDriverNote =
        Array.from(acc.notes.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] || null;
      const hhList = Array.from(acc.households).slice(0, 3);
      return {
        key,
        label: acc.label,
        subLabel: hhList.length > 0 ? hhList.join(' · ') : null,
        kind: 'role' as const,
        count,
        interviewCount: acc.recordIds.size,
        totalInterviews: verifiedInterviewCount,
        positiveCount: acc.positive,
        neutralCount: acc.neutral,
        negativeCount: acc.negative,
        positivePct: pcts.positivePct,
        neutralPct: pcts.neutralPct,
        negativePct: pcts.negativePct,
        netScore: pcts.positivePct - pcts.negativePct,
        topDriverNote,
        quoteIds: acc.quoteIds,
        recordIds: Array.from(acc.recordIds),
      };
    })
    .sort((a, b) => {
      const aUn = a.label === 'Unspecified Role' ? 1 : 0;
      const bUn = b.label === 'Unspecified Role' ? 1 : 0;
      if (aUn !== bUn) return aUn - bUn;
      return b.count - a.count || b.netScore - a.netScore;
    });

  // Final filtered statements list for Traceable Coded Statements Table
  let tableStatements = chartBaseStatements;
  if (categoryFilter) {
    tableStatements = tableStatements.filter((s) => s.dimension === categoryFilter);
  }
  if (productBrandFilter) {
    tableStatements = tableStatements.filter(
      (s) =>
        s.products.some((p) => p.toLowerCase() === productBrandFilter) ||
        s.brands.some((b) => b.toLowerCase() === productBrandFilter) ||
        s.statement.toLowerCase().includes(productBrandFilter)
    );
  }
  if (roleFilter) {
    tableStatements = tableStatements.filter(
      (s) => (s.participantRole || 'Unspecified Role').toLowerCase() === roleFilter
    );
  }

  return {
    totalStatements,
    verifiedInterviewCount,
    positiveCount,
    neutralCount,
    negativeCount,
    positivePct,
    neutralPct,
    negativePct,
    netScore,
    topPositiveDriver: topPositiveDrivers[0] || null,
    topNegativeFriction: topNegativeFrictions[0] || null,
    topPositiveDrivers,
    topNegativeFrictions,
    byCategory,
    byProductBrand,
    byParticipantRole,
    statements: tableStatements,
  };
}

export function buildProductBriefPolaritySummary(
  records: readonly InterviewRecord[],
  polarityMap?: StatementPolarityMap
): ProductBriefPolaritySummary {
  const agg = computeStep4PolarityAnalytics(records, polarityMap);

  return {
    overall: {
      verifiedInterviews: agg.verifiedInterviewCount,
      totalStatements: agg.totalStatements,
      positiveCount: agg.positiveCount,
      neutralCount: agg.neutralCount,
      negativeCount: agg.negativeCount,
      positivePct: agg.positivePct,
      neutralPct: agg.neutralPct,
      negativePct: agg.negativePct,
      netScore: agg.netScore,
    },
    topPositiveDriver: agg.topPositiveDriver,
    topNegativeFriction: agg.topNegativeFriction,
    byCategory: agg.byCategory
      .filter((c) => c.dimension)
      .map((c) => ({
        dimension: c.dimension!,
        label: c.label,
        count: c.count,
        interviewCount: c.interviewCount,
        positivePct: c.positivePct,
        neutralPct: c.neutralPct,
        negativePct: c.negativePct,
        netScore: c.netScore,
      })),
    byParticipantRole: agg.byParticipantRole.map((r) => ({
      role: r.label,
      householdSummary: r.subLabel || null,
      statements: r.count,
      interviews: r.interviewCount,
      positivePct: r.positivePct,
      neutralPct: r.neutralPct,
      negativePct: r.negativePct,
      netScore: r.netScore,
      topDriverNote: r.topDriverNote,
    })),
    byProductBrand: agg.byProductBrand.slice(0, 20).map((pb) => ({
      name: pb.label,
      kind: pb.kind === 'brand' ? 'brand' : 'product',
      mentions: pb.count,
      interviewCount: pb.interviewCount,
      positivePct: pb.positivePct,
      neutralPct: pb.neutralPct,
      negativePct: pb.negativePct,
      netScore: pb.netScore,
      topDriverNote: pb.topDriverNote,
    })),
    topPositiveDrivers: agg.topPositiveDrivers,
    topNegativeFrictions: agg.topNegativeFrictions,
    statements: agg.statements.map((s) => ({
      quoteId: s.quoteId,
      respondent: s.respondent,
      participantRole: s.participantRole,
      householdContext: s.householdContext,
      dimension: s.dimension,
      code: s.code,
      subCode: s.subCode,
      statement: s.statement,
      polarity: s.polarity,
      driverNote: s.driverNote,
    })),
  };
}
