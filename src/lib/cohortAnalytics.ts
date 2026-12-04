import type {
  AudienceCohort,
  BrandProductLink,
  InterviewRecord,
  ProductTaxonomyBucket,
} from '../types';
import {
  inferAudienceCohort,
  isChildDescriptorNotParticipantRole,
  isHumanVerifiedRecord,
  isRetailVenueName,
  normalizeParticipantRoleToFR,
} from './adkotmCopilot';
import {
  classifyProductBucket,
  linkBrandsToProductCategories,
  PRODUCT_TAXONOMY_BUCKETS,
} from './taxonomyCategories';

export interface CohortAwarenessSummary {
  cohort: AudienceCohort;
  total: number;
  withAwareness: number;
  withoutAwareness: number;
  unstated: number;
  withAwarenessPct: number;
  withoutAwarenessPct: number;
  topResidentialAreas: { label: string; count: number }[];
  topAgeBrackets: { label: string; count: number }[];
  topEducation: { label: string; count: number }[];
  topSpendingTiers: { label: string; count: number }[];
}

export interface ProductBucketBreakdown {
  bucket: ProductTaxonomyBucket;
  count: number;
  pct: number;
  brands: { brand: string; count: number; specificItem?: string }[];
  items: { label: string; count: number }[];
}

export interface CohortEmpathyMapBullets {
  says: string[];
  thinks: string[];
  feels: string[];
  does: string[];
  pains: string[];
  gains: string[];
}

export interface AwarenessBranchItem {
  id: string;
  label: string;
  count: number;
  children?: { label: string; count?: number }[];
}

export interface CohortAwarenessTree {
  withAwarenessCount: number;
  withoutAwarenessCount: number;
  withAwarenessBranches: AwarenessBranchItem[];
  withoutAwarenessBranches: AwarenessBranchItem[];
}

export interface CohortEmpathyProfile {
  cohort: AudienceCohort;
  recordCount: number;
  empathyMap: CohortEmpathyMapBullets;
  awarenessTree: CohortAwarenessTree;
}

export function resolveRecordCohort(record: InterviewRecord): AudienceCohort | null {
  const d = record.adkotmDecode?.demographic;
  if (!d) return null;
  if (d.cohortSegment === 'Mummy with Kids' || d.cohortSegment === 'Elderly') {
    return d.cohortSegment;
  }
  const profileRole = record.adkotmDecode?.participantProfile?.participantRole;
  if (profileRole === 'Mum' || profileRole === 'Parent (Unspecified Gender)') {
    return 'Mummy with Kids';
  }
  if (profileRole === 'Grandparent') {
    return 'Elderly';
  }
  return inferAudienceCohort(
    d.cohortSegment,
    normalizeParticipantRoleToFR(profileRole) || d.familyRole || record.adkotmDecode?.postAnalysisCodes?.FR,
    d.age,
    d.householdComposition
  );
}

export function resolveRecordAwareness(record: InterviewRecord): 'With Awareness' | 'Without Awareness' | null {
  const k = record.adkotmDecode?.knowledge;
  if (!k) return null;
  if (k.awarenessLevel === 'Aware') return 'With Awareness';
  if (k.awarenessLevel === 'Not Aware') return 'Without Awareness';
  const raw = (k.awarenessOnGutHealth || record.adkotmDecode?.postAnalysisCodes?.AW || '').toLowerCase();
  if (!raw) return null;
  if (/\b(not aware|unaware|never heard|don't know|do not know|no idea|none)\b/.test(raw)) {
    return 'Without Awareness';
  }
  return 'With Awareness';
}

function topCounts(values: (string | null | undefined)[], limit = 4): { label: string; count: number }[] {
  const map = new Map<string, { label: string; count: number }>();
  for (const raw of values) {
    const clean = (raw || '').trim();
    if (!clean || clean.toLowerCase() === 'null') continue;
    const key = clean.toLowerCase();
    const existing = map.get(key);
    if (existing) existing.count += 1;
    else map.set(key, { label: clean, count: 1 });
  }
  return Array.from(map.values())
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
    .slice(0, limit);
}

export function computeCohortAwarenessSummaries(records: InterviewRecord[]): CohortAwarenessSummary[] {
  const verified = records.filter(isHumanVerifiedRecord);
  const cohorts: AudienceCohort[] = ['Mummy with Kids', 'Elderly'];

  return cohorts.map((cohort) => {
    const matched = verified.filter((r) => resolveRecordCohort(r) === cohort);
    let withAwareness = 0;
    let withoutAwareness = 0;
    let unstated = 0;

    for (const r of matched) {
      const aw = resolveRecordAwareness(r);
      if (aw === 'With Awareness') withAwareness++;
      else if (aw === 'Without Awareness') withoutAwareness++;
      else unstated++;
    }

    const statedTotal = withAwareness + withoutAwareness;
    return {
      cohort,
      total: matched.length,
      withAwareness,
      withoutAwareness,
      unstated,
      withAwarenessPct: statedTotal > 0 ? Math.round((withAwareness / statedTotal) * 100) : 0,
      withoutAwarenessPct: statedTotal > 0 ? Math.round((withoutAwareness / statedTotal) * 100) : 0,
      topResidentialAreas: topCounts(
        matched.map((r) => {
          const rl = r.adkotmDecode?.demographic?.residentialLocation || r.adkotmDecode?.postAnalysisCodes?.RL;
          return rl && !isRetailVenueName(rl) ? rl : null;
        }),
        4
      ),
      topAgeBrackets: topCounts(matched.map((r) => r.adkotmDecode?.demographic?.age), 3),
      topEducation: topCounts(matched.map((r) => r.adkotmDecode?.demographic?.educationLevel), 3),
      topSpendingTiers: topCounts(
        matched.map((r) => r.spendingPower?.spendingPowerTier || r.crossAnalysisEvaluations?.spending_power?.tier),
        3
      ),
    };
  });
}

export function computeProductBrandTaxonomy(records: InterviewRecord[]): ProductBucketBreakdown[] {
  const verified = records.filter(isHumanVerifiedRecord);
  const bucketRecordIds = new Map<ProductTaxonomyBucket, Set<string>>();
  const bucketBrands = new Map<ProductTaxonomyBucket, Map<string, { brand: string; count: number; specificItem?: string }>>();
  const bucketItems = new Map<ProductTaxonomyBucket, Map<string, { label: string; count: number }>>();

  for (const b of PRODUCT_TAXONOMY_BUCKETS) {
    bucketRecordIds.set(b, new Set());
    bucketBrands.set(b, new Map());
    bucketItems.set(b, new Map());
  }

  for (const r of verified) {
    const o = r.adkotmDecode?.objects;
    if (!o) continue;

    const rawProductTokens: string[] = [];
    if (o.productsPurchased) rawProductTokens.push(...o.productsPurchased.split(/[,;\n]+/));
    if (o.productCategory) rawProductTokens.push(...o.productCategory.split(/[,;\n]+/));
    if (Array.isArray(o.supplementProducts)) rawProductTokens.push(...o.supplementProducts);
    if (Array.isArray(o.foodProducts)) rawProductTokens.push(...o.foodProducts);

    for (const rawTok of rawProductTokens) {
      const clean = rawTok.trim();
      if (!clean || clean.toLowerCase() === 'null') continue;
      const bucket = classifyProductBucket(clean);
      bucketRecordIds.get(bucket)!.add(r.id);
      const itemMap = bucketItems.get(bucket)!;
      const key = clean.toLowerCase();
      const ex = itemMap.get(key);
      if (ex) ex.count += 1;
      else itemMap.set(key, { label: clean, count: 1 });
    }

    const links: BrandProductLink[] =
      o.brandProductLinks && o.brandProductLinks.length > 0
        ? o.brandProductLinks
        : linkBrandsToProductCategories(
            o.brandPreferences || r.adkotmDecode?.postAnalysisCodes?.PP1,
            rawProductTokens.join(', ')
          );

    for (const link of links) {
      bucketRecordIds.get(link.productCategory)!.add(r.id);
      const bMap = bucketBrands.get(link.productCategory)!;
      const bKey = link.brand.toLowerCase();
      const ex = bMap.get(bKey);
      if (ex) ex.count += 1;
      else bMap.set(bKey, { brand: link.brand, count: 1, specificItem: link.specificItem });
    }
  }

  const totalVerified = Math.max(1, verified.length);
  const coreBuckets: ProductTaxonomyBucket[] = ['Supplements', 'Probiotics', 'Yogurt', 'Fruits & Vegetables'];
  const allBuckets: ProductTaxonomyBucket[] =
    (bucketRecordIds.get('Other Food/Beverage')?.size || 0) > 0
      ? [...coreBuckets, 'Other Food/Beverage']
      : coreBuckets;

  return allBuckets.map((bucket) => {
    const count = bucketRecordIds.get(bucket)?.size || 0;
    const brands = Array.from(bucketBrands.get(bucket)?.values() || []).sort(
      (a, b) => b.count - a.count || a.brand.localeCompare(b.brand)
    );
    const items = Array.from(bucketItems.get(bucket)?.values() || [])
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
      .slice(0, 6);
    return {
      bucket,
      count,
      pct: Math.round((count / totalVerified) * 100),
      brands,
      items,
    };
  });
}

export function computeTopGutRemedies(records: InterviewRecord[]): { label: string; count: number }[] {
  const verified = records.filter(isHumanVerifiedRecord);
  const all: string[] = [];
  for (const r of verified) {
    const remedies = r.adkotmDecode?.activities?.gutHealthRemedies || [];
    const actions = r.adkotmDecode?.objects?.actionsToSolve || [];
    for (const item of [...remedies, ...actions]) {
      if (item && item.trim()) all.push(item.trim());
    }
  }
  return topCounts(all, 8);
}

function dedupeBullets(items: string[], max = 5): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    const clean = raw.replace(/\s+/g, ' ').trim();
    if (!clean || clean.length < 3) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= max) break;
  }
  return out;
}

export interface DynamicEmpathySegment {
  id: string;
  label: string;
  count: number;
}

export interface DynamicEmpathyProfile {
  segmentId: string;
  segmentLabel: string;
  participantId: string;
  participantLabel: string | null;
  recordCount: number;
  empathyMap: CohortEmpathyMapBullets;
  awarenessTree: CohortAwarenessTree;
}

/**
 * Resolves a participant's demographic cohort / entity label dynamically from their
 * verified D · Demographics fields without hardcoding only two cohorts.
 */
export function resolveDynamicEntityLabel(record: InterviewRecord): string | null {
  const d = record.adkotmDecode?.demographic;
  if (!d) return null;

  // 1. Prioritize confirmed / detected Participant Profile role so Empathy Map grouping never mixes children into parent roles
  const profileRole = record.adkotmDecode?.participantProfile?.participantRole;
  if (profileRole) {
    if (profileRole === 'Mum') return 'Mummy with Kids';
    if (profileRole === 'Dad') return 'Dad / Father';
    if (profileRole === 'Parent (Unspecified Gender)') return 'Parent';
    if (profileRole === 'Grandparent') return 'Elderly';
    if (profileRole === 'Guardian') return 'Guardian';
    if (profileRole === 'Adult Self-Consumer') return 'Adult Self-Consumer';
  }

  const explicitCohort = (d.cohortSegment || '').trim();
  if (explicitCohort && explicitCohort.toLowerCase() !== 'null') {
    return explicitCohort;
  }

  const rawRoleCandidate = (d.familyRole || record.adkotmDecode?.postAnalysisCodes?.FR || '').trim();
  const rawRole =
    rawRoleCandidate && !isChildDescriptorNotParticipantRole(rawRoleCandidate)
      ? rawRoleCandidate
      : '';
  if (rawRole && rawRole.toLowerCase() !== 'null') {
    const lower = rawRole.toLowerCase();
    if (/^(mum|mums|mom|moms|mother|mama|mummy|mummy with kids)$/.test(lower)) {
      return 'Mummy with Kids';
    }
    if (/^(elderly|senior|seniors|retiree|retired|grandma|grandpa|grandparent)$/.test(lower)) {
      return 'Elderly';
    }
    if (/^(dad|dads|father|fathers)$/.test(lower)) {
      return 'Dad / Father';
    }
    if (/^(parent|parents|parent \(unspecified gender\))$/.test(lower)) {
      return 'Parent';
    }
    // Preserve any custom extracted entity label (e.g. "Young Adults", "Working Parents")
    return rawRole.charAt(0).toUpperCase() + rawRole.slice(1);
  }

  const inferred = inferAudienceCohort(d.cohortSegment, rawRole, d.age, d.householdComposition);
  if (inferred) return inferred;

  const hh = (d.householdComposition || '').trim();
  if (hh && hh.toLowerCase() !== 'null' && !isChildDescriptorNotParticipantRole(hh) && hh.length <= 36) {
    return hh;
  }

  return null;
}

export const UNCATEGORIZED_ROLE_LABEL = 'Uncategorized Participants';

export interface DynamicRoleGroup {
  roleKey: string;
  roleLabel: string;
  householdSummary: string | null;
  records: InterviewRecord[];
}

/**
 * Dynamically groups all Human-Verified interviews strictly by their verified Participant Profile role
 * (never child descriptors like "Boy"). Aggregates householdContext / childProfile as a clean sub-label.
 */
export function groupVerifiedRecordsByDynamicRole(records: InterviewRecord[]): DynamicRoleGroup[] {
  const verified = records.filter(isHumanVerifiedRecord);
  const map = new Map<string, DynamicRoleGroup & { households: Set<string> }>();

  for (const rec of verified) {
    const raw = (resolveDynamicEntityLabel(rec) || '').replace(/\s+/g, ' ').trim();
    const label = raw || UNCATEGORIZED_ROLE_LABEL;
    const key = label.toLowerCase();
    const hh = (
      rec.adkotmDecode?.participantProfile?.householdContext ||
      rec.adkotmDecode?.demographic?.childProfile ||
      ''
    ).trim();

    const existing = map.get(key);
    if (existing) {
      existing.records.push(rec);
      if (hh) existing.households.add(hh);
    } else {
      const households = new Set<string>();
      if (hh) households.add(hh);
      map.set(key, {
        roleKey: key,
        roleLabel: label,
        householdSummary: null,
        records: [rec],
        households,
      });
    }
  }

  return Array.from(map.values())
    .map(({ households, ...rest }) => {
      const hhList = Array.from(households).slice(0, 3);
      return {
        ...rest,
        householdSummary: hhList.length > 0 ? hhList.join(' · ') : null,
      };
    })
    .sort((a, b) => {
      const aUncat = a.roleLabel === UNCATEGORIZED_ROLE_LABEL ? 1 : 0;
      const bUncat = b.roleLabel === UNCATEGORIZED_ROLE_LABEL ? 1 : 0;
      if (aUncat !== bUncat) return aUncat - bUncat;
      return b.records.length - a.records.length || a.roleLabel.localeCompare(b.roleLabel);
    });
}

export function discoverDynamicSegments(records: InterviewRecord[]): DynamicEmpathySegment[] {
  const verified = records.filter(isHumanVerifiedRecord);
  const counts = new Map<string, { label: string; count: number }>();

  for (const r of verified) {
    const label = resolveDynamicEntityLabel(r);
    if (!label) continue;
    const key = label.toLowerCase();
    const ex = counts.get(key);
    if (ex) ex.count += 1;
    else counts.set(key, { label, count: 1 });
  }

  const discovered = Array.from(counts.values())
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
    .map((item) => ({
      id: item.label,
      label: item.label,
      count: item.count,
    }));

  return [
    { id: 'ALL', label: 'All Participants', count: verified.length },
    ...discovered,
  ];
}

export function buildDynamicEmpathyProfile(
  records: InterviewRecord[],
  segmentId: string = 'ALL',
  participantId: string = 'ALL'
): DynamicEmpathyProfile {
  const verified = records.filter(isHumanVerifiedRecord);

  let scoped =
    segmentId === 'ALL'
      ? verified
      : verified.filter(
          (r) => (resolveDynamicEntityLabel(r) || '').toLowerCase() === segmentId.toLowerCase()
        );

  let participantLabel: string | null = null;
  if (participantId && participantId !== 'ALL') {
    const single = scoped.find((r) => r.id === participantId) || verified.find((r) => r.id === participantId);
    scoped = single ? [single] : [];
    participantLabel = single ? single.fileName : null;
  }

  const says: string[] = [];
  const thinks: string[] = [];
  const feels: string[] = [];
  const does: string[] = [];
  const pains: string[] = [];
  const gains: string[] = [];

  for (const r of scoped) {
    const dec = r.adkotmDecode;
    if (!dec) continue;

    // SAYS: Strictly verified (ACCEPTED / MANUAL) verbatim participant quotes (fallback to evidenceQuotes for legacy records)
    const fsEntries = dec.fieldStates ? Object.entries(dec.fieldStates) : [];
    if (fsEntries.length > 0) {
      for (const [, item] of fsEntries) {
        if (!item || (item.status !== 'ACCEPTED' && item.status !== 'MANUAL')) continue;
        const q = (item.evidence_quote || '').trim();
        if (q.length >= 8 && q.length <= 180) {
          says.push(`"${q}"`);
        }
      }
    } else {
      for (const q of dec.evidenceQuotes || []) {
        if (q.quote && q.quote.trim().length >= 8 && q.quote.trim().length <= 180) {
          says.push(`"${q.quote.trim()}"`);
        }
      }
    }

    // THINKS: K · Knowledge beliefs & understanding
    if (dec.knowledge?.understandingSummary) thinks.push(dec.knowledge.understandingSummary);
    if (dec.knowledge?.awarenessOnGutHealth) thinks.push(dec.knowledge.awarenessOnGutHealth);

    // FEELS: Product/format preferences & attitude drivers
    if (dec.objects?.productPreference) feels.push(`Prefers ${dec.objects.productPreference}`);
    if (dec.knowledge?.awarenessLevel === 'Aware') {
      feels.push('Proactive about digestive & gut health');
    } else if (dec.knowledge?.awarenessLevel === 'Not Aware') {
      feels.push('Relies on everyday meals rather than specialized probiotics');
    }

    // DOES: A · Activities & purchasing behaviors
    if (dec.activities?.dailyRoutine) does.push(dec.activities.dailyRoutine);
    if (dec.activities?.foodConsumptionBehaviour) does.push(dec.activities.foodConsumptionBehaviour);
    if (dec.activities?.shoppingBehaviour) does.push(dec.activities.shoppingBehaviour);
    if (dec.activities?.foodPreparation) does.push(dec.activities.foodPreparation);
    for (const rem of dec.activities?.gutHealthRemedies || []) {
      does.push(rem);
    }

    // GAINS: Actions to solve / positive motivations
    for (const act of dec.objects?.actionsToSolve || []) {
      gains.push(act);
    }
    if (dec.objects?.productsPurchased) {
      gains.push(`Purchases ${dec.objects.productsPurchased}`);
    }

    // PAINS: Barriers, symptoms, skepticism, or constraints extracted from real text
    const textBlob = [
      dec.knowledge?.understandingSummary,
      dec.knowledge?.awarenessOnGutHealth,
      dec.activities?.foodConsumptionBehaviour,
      dec.objects?.productPreference,
      ...(dec.evidenceQuotes || []).map((q) => q.quote),
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();

    if (/constipat|bloat|stomach|gastric|diarrh|indigest|acid|reflux/.test(textBlob)) {
      pains.push('Experiences digestive discomfort (constipation, bloating, or gastric issues)');
    }
    if (/picky|selective|refuse|don't like|doesn't like|won't eat/.test(textBlob)) {
      pains.push('Picky or selective eating limits consistent intake');
    }
    if (/sugar|sweet|too sweet/.test(textBlob)) {
      pains.push('Concerned about sugar content in commercial drinks or snacks');
    }
    if (/expensive|price|cost|mahal|budget/.test(textBlob)) {
      pains.push('Price sensitivity on supplements or specialty products');
    }
    if (/forget|forgot|unfinish|stop|inconsistent|hard to/.test(textBlob)) {
      pains.push('Difficulty maintaining a consistent daily routine');
    }
  }

  const empathyMap: CohortEmpathyMapBullets = {
    says: dedupeBullets(says, 5),
    thinks: dedupeBullets(thinks, 5),
    feels: dedupeBullets(feels, 5),
    does: dedupeBullets(does, 5),
    pains: dedupeBullets(pains, 5),
    gains: dedupeBullets(gains, 5),
  };

  // Dynamically build With Awareness & Without Awareness branching trees from real decodes
  const awareRecs = scoped.filter((r) => resolveRecordAwareness(r) === 'With Awareness');
  const unawareRecs = scoped.filter((r) => resolveRecordAwareness(r) === 'Without Awareness');

  // With Awareness branches: dynamically derived from O · Objects buckets + linked PP1 brands + A · Remedies
  const awareBuckets = computeProductBrandTaxonomy(awareRecs).filter((b) => b.count > 0);
  const withAwarenessBranches: AwarenessBranchItem[] = awareBuckets.map((pb) => ({
    id: `aware-${pb.bucket.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
    label: pb.bucket,
    count: pb.count,
    children:
      pb.brands.length > 0
        ? pb.brands.slice(0, 5).map((b) => ({ label: b.brand, count: b.count }))
        : pb.items.slice(0, 4).map((it) => ({ label: it.label, count: it.count })),
  }));

  const awareRemedies = computeTopGutRemedies(awareRecs).slice(0, 4);
  if (awareRemedies.length > 0) {
    withAwarenessBranches.push({
      id: 'aware-remedies',
      label: 'Gut health remedies',
      count: awareRemedies.reduce((s, r) => s + r.count, 0),
      children: awareRemedies.map((r) => ({ label: r.label, count: r.count })),
    });
  }

  // Without Awareness branches: dynamically derived from non-aware records' actual habits, produce, remedies, or products
  const withoutAwarenessBranches: AwarenessBranchItem[] = [];
  if (unawareRecs.length > 0) {
    const unawareBuckets = computeProductBrandTaxonomy(unawareRecs).filter((b) => b.count > 0);
    for (const pb of unawareBuckets) {
      withoutAwarenessBranches.push({
        id: `unaware-${pb.bucket.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
        label: pb.bucket,
        count: pb.count,
        children:
          pb.brands.length > 0
            ? pb.brands.slice(0, 4).map((b) => ({ label: b.brand, count: b.count }))
            : pb.items.slice(0, 4).map((it) => ({ label: it.label, count: it.count })),
      });
    }

    const unawareHabits = topCounts(
      unawareRecs.flatMap((r) => [
        ...(r.adkotmDecode?.activities?.gutHealthRemedies || []),
        ...(r.adkotmDecode?.objects?.actionsToSolve || []),
        r.adkotmDecode?.activities?.foodConsumptionBehaviour,
        r.adkotmDecode?.activities?.dailyRoutine,
      ]),
      4
    );
    for (const habit of unawareHabits) {
      withoutAwarenessBranches.push({
        id: `unaware-habit-${habit.label.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 24)}`,
        label: habit.label,
        count: habit.count,
      });
    }

    if (withoutAwarenessBranches.length === 0) {
      withoutAwarenessBranches.push({
        id: 'unaware-no-probiotic-link',
        label: 'No stated probiotic or gut-health product linkage',
        count: unawareRecs.length,
      });
    }
  }

  return {
    segmentId,
    segmentLabel: segmentId === 'ALL' ? 'All Participants' : segmentId,
    participantId,
    participantLabel,
    recordCount: scoped.length,
    empathyMap,
    awarenessTree: {
      withAwarenessCount: awareRecs.length,
      withoutAwarenessCount: unawareRecs.length,
      withAwarenessBranches,
      withoutAwarenessBranches,
    },
  };
}

export function buildCohortEmpathyProfile(
  records: InterviewRecord[],
  cohort: AudienceCohort
): CohortEmpathyProfile {
  const dyn = buildDynamicEmpathyProfile(records, cohort, 'ALL');
  return {
    cohort,
    recordCount: dyn.recordCount,
    empathyMap: dyn.empathyMap,
    awarenessTree: dyn.awarenessTree,
  };
}
