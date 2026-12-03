import type { ADKOTMDimensionKey, InterviewRecord } from '../../types';
import { isAnalysisEligibleRecord } from '../../lib/recordEligibility';
import { isHumanVerifiedRecord } from '../../lib/adkotmCopilot';
import {
  computeExecutiveCoverageRows,
  computeTraceableDimensionDataset,
  type ExecutiveCoverageRow,
  type TraceableDimensionDataset,
} from '../../lib/decodeAnalytics';
import { computeVerifiedStatementCountsByDimension } from '../../lib/step4Sentiment';
import { ADKOTM_DIMENSION_ORDER } from './AdkotmTaxonomy';

export interface InterviewCoverageMetric {
  readonly stated: number;
  readonly total: number;
  readonly ratioText: string;
  readonly percent: number;
}

export interface ConsolidatedAnalyticsSnapshot {
  readonly eligibleRecordCount: number;
  readonly totalSignals: number;
  readonly verifiedStatementCount: number;
  readonly verifiedStatementsByDimension: Record<ADKOTMDimensionKey, number>;
  readonly byDimension: Record<ADKOTMDimensionKey, TraceableDimensionDataset>;
  readonly coverageRows: ExecutiveCoverageRow[];
  readonly dimensionCoverage: Record<ADKOTMDimensionKey, InterviewCoverageMetric>;
}

/**
 * Domain analytics engine encapsulating strictly human-verified eligible-record filtering,
 * canonical verified statement counts (matching Step 4 Sentiment & Polarity 1:1),
 * and per-dimension interview reach (e.g., X/10 interviews).
 */
export class AdkotmAnalyticsEngine {
  private readonly eligibleRecords: readonly InterviewRecord[];

  constructor(records: readonly InterviewRecord[]) {
    this.eligibleRecords = records.filter(
      (r) => isAnalysisEligibleRecord(r) && isHumanVerifiedRecord(r)
    );
  }

  getEligibleRecords(): readonly InterviewRecord[] {
    return this.eligibleRecords;
  }

  computeDimensionDataset(dimension: ADKOTMDimensionKey): TraceableDimensionDataset {
    return computeTraceableDimensionDataset([...this.eligibleRecords], dimension);
  }

  computeSnapshot(): ConsolidatedAnalyticsSnapshot {
    const recordsArray = [...this.eligibleRecords];
    const total = recordsArray.length;

    const byDimension = {} as Record<ADKOTMDimensionKey, TraceableDimensionDataset>;
    const dimensionCoverage = {} as Record<ADKOTMDimensionKey, InterviewCoverageMetric>;
    const canonicalCounts = computeVerifiedStatementCountsByDimension(recordsArray);

    for (const dim of ADKOTM_DIMENSION_ORDER) {
      const dataset = computeTraceableDimensionDataset(recordsArray, dim);
      byDimension[dim] = {
        ...dataset,
        totalSignals: canonicalCounts.byDimension[dim],
      };
    }

    const totalSignals = canonicalCounts.total;
    const coverageRows = computeExecutiveCoverageRows(byDimension, total);
    for (const dim of ADKOTM_DIMENSION_ORDER) {
      const row = coverageRows.find((r) => r.dimension === dim);
      const stated = row?.statedCount ?? 0;
      const percent = total > 0 ? Math.round((stated / total) * 100) : 0;
      dimensionCoverage[dim] = {
        stated,
        total,
        ratioText: `${stated}/${total}`,
        percent,
      };
    }

    return {
      eligibleRecordCount: total,
      totalSignals,
      verifiedStatementCount: canonicalCounts.total,
      verifiedStatementsByDimension: canonicalCounts.byDimension,
      byDimension,
      coverageRows,
      dimensionCoverage,
    };
  }
}
