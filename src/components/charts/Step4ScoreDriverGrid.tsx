import React, { useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, TrendingUp } from 'lucide-react';
import { ChartPngButton } from '../ui/ExportableChartCard';
import { exportElementAsPng } from '../../lib/chartExport';
import type { ADKOTMDimensionKey, CrossAnalysisFormula, InterviewRecord } from '../../types';
import {
  computeTraceableDimensionDataset,
  type TraceableBreakdownItem,
} from '../../lib/decodeAnalytics';
import {
  NULL_SENTINEL,
  type CrossAnalysisComputedRow,
} from '../../domain/adkotm/CrossAnalysisEngine';
import {
  ADKOTM_DIMENSION_META as DIM_META,
  TIER_PALETTE,
  splitVenueLocations,
} from '../../lib/designSystem';
import { lerpInt, lerpSignedInt, useChartReveal } from '../../hooks/useChartReveal';

interface Step4ScoreDriverGridProps {
  allComputedRows: CrossAnalysisComputedRow[];
  filteredRows: CrossAnalysisComputedRow[];
  filteredRecords: InterviewRecord[];
  activeFormula: CrossAnalysisFormula;
  dimensions: readonly ADKOTMDimensionKey[];
  selectedTier: string;
  onSelectItem: (item: TraceableBreakdownItem) => void;
  disableAnimation?: boolean;
}

interface TierBucketCount {
  tier: string;
  count: number;
  color: string;
}

interface DriverRowModel {
  item: TraceableBreakdownItem;
  dimension: ADKOTMDimensionKey;
  shortCode: string;
  interviewCount: number;
  avgScore: number;
  scoreLift: number;
  weightedPoints: number;
  tierCounts: TierBucketCount[];
  tooltipText: string;
}

const TIER_SEGMENT_COLORS = TIER_PALETTE.map((t) => t.bar);

function getTierColor(tier: string, outputTiers: string[]): string {
  const lower = tier.toLowerCase();
  if (lower === 'high') return '#4FA896';
  if (lower === 'medium-high') return '#528BCA';
  if (lower === 'medium') return '#E5B822';
  if (lower === 'low') return '#7E8CE0';
  const idx = outputTiers.indexOf(tier);
  return TIER_SEGMENT_COLORS[(idx >= 0 ? idx : 3) % TIER_SEGMENT_COLORS.length];
}

function getFormulaDimensionWeight(formula: CrossAnalysisFormula, dim: ADKOTMDimensionKey): number {
  if (formula.weights && typeof formula.weights[dim] === 'number') {
    return Math.round(formula.weights[dim]!);
  }
  if (!formula.dimensions.includes(dim)) return 0;
  return Math.round(100 / Math.max(1, formula.dimensions.length));
}

function shortFieldTag(fieldKey: string, dim: ADKOTMDimensionKey): string {
  switch (fieldKey) {
    case 'familyRole':
      return 'FR';
    case 'residentialLocation':
      return 'RL';
    case 'awarenessLevel':
    case 'awarenessOnGutHealth':
      return 'AW';
    case 'productsPurchased':
      return 'PP';
    case 'brandPreferences':
      return 'PP1';
    case 'interviewLocation':
      return 'IL';
    default:
      return dim;
  }
}

interface ScoreDriverCardProps {
  dimension: ADKOTMDimensionKey;
  weightPct: number;
  drivers: DriverRowModel[];
  topDriver: DriverRowModel | null;
  maxCount: number;
  isExpanded: boolean;
  onToggleExpand: () => void;
  hoveredRowKey: string | null;
  onHoverRow: (key: string | null) => void;
  onSelectItem: (item: TraceableBreakdownItem) => void;
  resetKey: string;
  disableAnimation: boolean;
}

const ScoreDriverCard: React.FC<ScoreDriverCardProps> = ({
  dimension,
  weightPct,
  drivers,
  topDriver,
  maxCount,
  isExpanded,
  onToggleExpand,
  hoveredRowKey,
  onHoverRow,
  onSelectItem,
  resetKey,
  disableAnimation,
}) => {
  const meta = DIM_META[dimension];
  const visibleDrivers = isExpanded ? drivers : drivers.slice(0, 4);
  const hiddenCount = Math.max(0, drivers.length - 4);
  const { ref: cardRevealRef, rowProgress } = useChartReveal(
    `${resetKey}-${dimension}-${isExpanded ? 'exp' : 'col'}`,
    { durationMs: 700, staggerTailMs: 260, disableAnimation }
  );

  const cardElRef = useRef<HTMLDivElement | null>(null);
  const [savingPng, setSavingPng] = useState(false);

  const setCombinedRef = (node: HTMLDivElement | null) => {
    cardElRef.current = node;
    cardRevealRef(node);
  };

  const handleExportPng = async () => {
    setSavingPng(true);
    await exportElementAsPng(cardElRef.current, `step4-driver-${dimension}-${meta.title}`);
    setSavingPng(false);
  };

  return (
    <div
      ref={setCombinedRef}
      data-exportable-chart="true"
      data-export-name={`step4-driver-${dimension}-${meta.title}`}
      className="border-0 bg-white dark:bg-[#1A201D] rounded-3xl p-6 shadow-[0_2px_10px_-2px_rgba(30,36,33,0.06)] dark:shadow-[0_2px_12px_-2px_rgba(0,0,0,0.32)] transition-all duration-300 hover:-translate-y-0.5 hover:shadow-md flex flex-col gap-4"
    >
      {/* Card Header */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <span
            className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] uppercase tracking-[0.08em] font-semibold ${meta.badgeClass}`}
          >
            {meta.badge}
          </span>
          <div className="flex items-center gap-1.5">
            <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold tabular-nums border-0 bg-[#F2F5F3] text-[#1E293B] dark:bg-white/[0.08]! dark:text-[#F8FAFC]!">
              Formula Weight: {weightPct}%
            </span>
            <ChartPngButton
              exportName={`step4-driver-${dimension}-${meta.title}`}
              chartSpec={() => {
                const topDrivers = drivers.slice(0, 8);
                const tierNames = Array.from(
                  new Set(topDrivers.flatMap((d) => d.tierCounts.map((tc) => tc.tier)))
                );
                return {
                  title: `${meta.badge} — ${meta.title}`,
                  subtitle: `Formula Weight: ${weightPct}% · Stacked by Tier`,
                  type: 'stackedBar',
                  labels: topDrivers.map((d) => d.item.label),
                  datasets: tierNames.map((tName) => ({
                    label: tName,
                    data: topDrivers.map(
                      (d) => d.tierCounts.find((tc) => tc.tier === tName)?.count || 0
                    ),
                    backgroundColor:
                      topDrivers
                        .flatMap((d) => d.tierCounts)
                        .find((tc) => tc.tier === tName)?.color || '#528BCA',
                  })),
                  xAxisTitle: 'Interviews',
                };
              }}
            />
          </div>
        </div>

        <h4 className="font-heading text-base font-semibold tracking-tight text-[#1E293B]">
          {meta.title}
        </h4>

        <p className="text-[13px] font-normal text-[#64748B] tabular-nums">
          {topDriver ? (
            <>
              Top lift:{' '}
              <span className="font-semibold text-[#1E293B]">{topDriver.item.label}</span>{' '}
              <span
                className={
                  topDriver.scoreLift > 0
                    ? 'font-semibold text-[#4FA896]'
                    : 'text-[#64748B]'
                }
              >
                ({topDriver.scoreLift >= 0 ? `+${topDriver.scoreLift}` : topDriver.scoreLift} pts)
              </span>
            </>
          ) : (
            'No stated signals in current filter scope'
          )}
        </p>
      </div>

      {/* Ranked Score-Driver Rows */}
      {visibleDrivers.length === 0 ? (
        <div className="py-6 text-center rounded-2xl border-0 bg-[#F2F5F3] dark:bg-[#222926] shadow-[0_1px_4px_rgba(30,36,33,0.04)] dark:shadow-[0_1px_6px_rgba(0,0,0,0.24)] text-xs text-[#64748B]">
          No stated {meta.title.toLowerCase()} signals match the current filter.
        </div>
      ) : (
        <div className="space-y-2.5">
          {visibleDrivers.map((d, idx) => {
            const p = rowProgress(idx);
            const rowId = `${dimension}::${d.item.key}`;
            const isHovered = hoveredRowKey === rowId;
            const totalBarWidthPct = Math.max(
              12,
              Math.round((d.interviewCount / maxCount) * 100)
            );
            const isPositiveLift = d.scoreLift > 0;
            const animLift = lerpSignedInt(d.scoreLift, p);

            return (
              <div
                key={rowId}
                className="relative"
                onMouseEnter={() => onHoverRow(rowId)}
                onMouseLeave={() => onHoverRow(null)}
              >
                {/* Clean Dark Slate Hover Tooltip with Exact Tier Split */}
                {isHovered && (
                  <div
                    role="tooltip"
                    className="absolute -top-10 right-2 z-20 px-3 py-1.5 rounded-full bg-[#1E293B] text-white text-xs shadow-lg whitespace-nowrap pointer-events-none"
                  >
                    {d.tooltipText}
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => onSelectItem(d.item)}
                  className="w-full text-left p-3 rounded-2xl border-0 bg-[#F2F5F3] dark:bg-[#222926] shadow-[0_1px_4px_rgba(30,36,33,0.04)] dark:shadow-[0_1px_6px_rgba(0,0,0,0.24)] hover:bg-[#EEF4FB]/65 dark:hover:bg-[#2A332F] transition-colors duration-200 cursor-pointer space-y-2"
                >
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="inline-flex items-center gap-1.5 min-w-0">
                      {d.shortCode !== dimension && (
                        <span className="px-1.5 py-0.5 rounded-md text-[10px] font-heading font-semibold border-0 bg-white text-[#528BCA] dark:bg-[#528BCA]/20! dark:text-[#7FB3EB]! dark:border-0! dark:shadow-none! dark:backdrop-blur-none! shrink-0 leading-none">
                          {d.shortCode}
                        </span>
                      )}
                      <span className="font-heading text-sm font-semibold text-[#1E293B] break-words min-w-0">
                        {d.item.label}
                      </span>
                    </span>

                    <div className="flex items-center gap-2 shrink-0 tabular-nums">
                      <span
                        className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold border-0 ${
                          isPositiveLift
                            ? 'bg-[#EAF1FA] text-[#356399] dark:bg-[#4ade80]/15! dark:text-[#4ade80]!'
                            : 'bg-white text-[#64748B] dark:bg-white/[0.08]! dark:text-[#94A3B8]! dark:border-0! dark:shadow-none! dark:backdrop-blur-none!'
                        }`}
                      >
                        {animLift >= 0 ? `+${animLift}` : animLift} pts lift · {lerpInt(d.avgScore, p)} avg
                      </span>
                      <span className="text-xs font-heading font-bold text-[#1E293B]">
                        {lerpInt(d.interviewCount, p)}
                      </span>
                    </div>
                  </div>

                  {/* Tier-Stacked Segmented Horizontal Attribution Bar */}
                  <div className="h-3 w-full rounded-xl bg-[#E2E6E4] overflow-hidden">
                    <div
                      className="h-full rounded-xl overflow-hidden flex origin-left"
                      style={{ width: `${totalBarWidthPct * p}%` }}
                    >
                      {d.tierCounts.map((tc) => {
                        const segPct = (tc.count / d.interviewCount) * 100;
                        return (
                          <div
                            key={tc.tier}
                            style={{
                              width: `${segPct}%`,
                              backgroundColor: tc.color,
                            }}
                            className="h-full border-r border-white/40 last:border-r-0"
                          />
                        );
                      })}
                    </div>
                  </div>
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* Compact +N More Expand Button */}
      {hiddenCount > 0 && (
        <button
          type="button"
          onClick={onToggleExpand}
          className="border-0 self-start inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-xs font-semibold text-[#528BCA] bg-[#EEF4FB]/70 hover:bg-[#EEF4FB] cursor-pointer transition-colors shadow-[0_1px_4px_rgba(30,36,33,0.08)] dark:shadow-[0_1px_5px_rgba(0,0,0,0.28)]"
        >
          {isExpanded ? (
            <>
              <ChevronUp className="w-3.5 h-3.5" />
              <span>Show top 4</span>
            </>
          ) : (
            <>
              <ChevronDown className="w-3.5 h-3.5" />
              <span>+{hiddenCount} more drivers</span>
            </>
          )}
        </button>
      )}
    </div>
  );
};

export const Step4ScoreDriverGrid: React.FC<Step4ScoreDriverGridProps> = ({
  allComputedRows,
  filteredRows,
  filteredRecords,
  activeFormula,
  dimensions,
  selectedTier,
  onSelectItem,
  disableAnimation = false,
}) => {
  const [expandedDims, setExpandedDims] = useState<Record<string, boolean>>({});
  const [hoveredRowKey, setHoveredRowKey] = useState<string | null>(null);
  const baseResetKey = `step4-drivers-${activeFormula.id}-${selectedTier}-${filteredRows.length}-${dimensions.join(',')}`;

  const { baselineAvgScore, cardsData, topSelectedTierDrivers } = useMemo(() => {
    const scoredAll = allComputedRows.filter((r) => typeof r.evaluation.score === 'number');
    const baseline =
      scoredAll.length > 0
        ? scoredAll.reduce((sum, r) => sum + (r.evaluation.score ?? 0), 0) / scoredAll.length
        : 0;

    const rowByRecordId = new Map<string, CrossAnalysisComputedRow>();
    for (const r of filteredRows) {
      rowByRecordId.set(r.record.id, r);
    }

    const allDriversFlat: DriverRowModel[] = [];

    const cards = dimensions.map((dim) => {
      const ds = computeTraceableDimensionDataset(filteredRecords, dim);
      const weightPct = getFormulaDimensionWeight(activeFormula, dim);

      // Accumulate unique contributor recordIds per (label, shortCode), splitting multi-venue
      // comma/semicolon strings in M · METADATA into individual venue rows.
      const bucketMap = new Map<
        string,
        {
          label: string;
          shortCode: string;
          representativeItem: TraceableBreakdownItem;
          recordIds: Set<string>;
        }
      >();

      for (const group of ds.groups) {
        for (const item of group.items) {
          if (item.key === '__null__' || item.count === 0) continue;

          const subCode = shortFieldTag(item.fieldKey, dim);
          const rawLabels = dim === 'M' ? splitVenueLocations(item.label) : [item.label.trim()];

          for (const singleLabel of rawLabels) {
            if (!singleLabel) continue;
            const dedupeKey = `${dim}::${subCode}::${singleLabel.toLowerCase()}`;
            let bucket = bucketMap.get(dedupeKey);
            if (!bucket) {
              bucket = {
                label: singleLabel,
                shortCode: subCode,
                representativeItem:
                  singleLabel === item.label ? item : { ...item, label: singleLabel, key: `${item.key}::${singleLabel}` },
                recordIds: new Set<string>(),
              };
              bucketMap.set(dedupeKey, bucket);
            }
            for (const c of item.contributors) {
              bucket.recordIds.add(c.recordId);
            }
          }
        }
      }

      const ranked: DriverRowModel[] = [];
      for (const bucket of bucketMap.values()) {
        const matchedRows = Array.from(bucket.recordIds)
          .map((id) => rowByRecordId.get(id))
          .filter((r): r is CrossAnalysisComputedRow => Boolean(r));

        if (matchedRows.length === 0) continue;

        const scoredMatched = matchedRows.filter((r) => typeof r.evaluation.score === 'number');
        const avgScore =
          scoredMatched.length > 0
            ? Math.round(
                scoredMatched.reduce((s, r) => s + (r.evaluation.score ?? 0), 0) /
                  scoredMatched.length
              )
            : 0;
        const scoreLift = Math.round(avgScore - baseline);

        const earnedVals = matchedRows
          .map((r) => r.evaluation.dimensionScores?.[dim]?.earned)
          .filter((v): v is number => typeof v === 'number');
        const weightedPoints =
          earnedVals.length > 0
            ? Math.round(earnedVals.reduce((s, v) => s + v, 0) / earnedVals.length)
            : 0;

        const tierMap = new Map<string, number>();
        for (const mr of matchedRows) {
          const t = mr.tier || 'Unscored';
          tierMap.set(t, (tierMap.get(t) || 0) + 1);
        }

        const orderedTiers = [...activeFormula.outputTiers, 'Unscored'];
        const tierCounts: TierBucketCount[] = orderedTiers
          .filter((t) => (tierMap.get(t) || 0) > 0)
          .map((t) => ({
            tier: t,
            count: tierMap.get(t) || 0,
            color: t === 'Unscored' ? '#CBD5E1' : getTierColor(t, activeFormula.outputTiers),
          }));

        const splitSummary = tierCounts.map((tc) => `${tc.count} ${tc.tier}`).join(', ');
        const tooltipText = `${matchedRows.length} interview${
          matchedRows.length === 1 ? '' : 's'
        }: ${splitSummary} · Avg ${avgScore} pts`;

        ranked.push({
          item: bucket.representativeItem,
          dimension: dim,
          shortCode: bucket.shortCode,
          interviewCount: matchedRows.length,
          avgScore,
          scoreLift,
          weightedPoints,
          tierCounts,
          tooltipText,
        });
      }

      ranked.sort(
        (a, b) =>
          b.scoreLift - a.scoreLift ||
          b.weightedPoints - a.weightedPoints ||
          b.interviewCount - a.interviewCount
      );

      allDriversFlat.push(...ranked);

      return {
        dimension: dim,
        weightPct,
        drivers: ranked,
        topDriver: ranked[0] || null,
        maxCount: Math.max(1, ...ranked.map((d) => d.interviewCount)),
      };
    });

    const topTierDrivers = [...allDriversFlat]
      .sort(
        (a, b) =>
          b.scoreLift - a.scoreLift ||
          b.weightedPoints - a.weightedPoints ||
          b.interviewCount - a.interviewCount
      )
      .slice(0, 3);

    return {
      baselineAvgScore: Math.round(baseline),
      cardsData: cards,
      topSelectedTierDrivers: topTierDrivers,
    };
  }, [allComputedRows, filteredRows, filteredRecords, activeFormula, dimensions]);

  const showTierSummaryStrip =
    selectedTier !== 'ALL' && selectedTier !== NULL_SENTINEL && topSelectedTierDrivers.length > 0;

  return (
    <div className="space-y-4">
      {/* Compact Tier Driver Summary Strip when a specific tier is selected */}
      {showTierSummaryStrip && (
        <div className="px-4 py-2.5 rounded-2xl border-0 bg-[#EEF4FB] shadow-[0_1px_4px_rgba(30,36,33,0.04)] dark:shadow-[0_1px_6px_rgba(0,0,0,0.24)] flex flex-wrap items-center gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 font-heading font-semibold text-[#234B78] shrink-0">
            <TrendingUp className="w-3.5 h-3.5 text-[#528BCA]" />
            <span>Top {selectedTier} drivers:</span>
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            {topSelectedTierDrivers.map((d, idx) => (
              <React.Fragment key={`${d.dimension}-${d.item.key}`}>
                {idx > 0 && <span className="text-[#94A3B8]">·</span>}
                <button
                  type="button"
                  onClick={() => onSelectItem(d.item)}
                  className="border-0 inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#FFFFFF] text-[#1E293B] dark:bg-white/[0.08]! dark:text-[#F8FAFC]! dark:border-0! font-medium cursor-pointer transition-colors shadow-[0_1px_4px_rgba(30,36,33,0.08)] dark:shadow-[0_1px_5px_rgba(0,0,0,0.28)]"
                >
                  <span className="font-semibold">{d.item.label}</span>
                  <span className="text-[#64748B]">[{d.shortCode}]</span>
                  <span
                    className={`font-heading font-bold tabular-nums ${
                      d.scoreLift > 0 ? 'text-[#4FA896]' : 'text-[#64748B]'
                    }`}
                  >
                    ({d.scoreLift >= 0 ? `+${d.scoreLift}` : d.scoreLift} pts)
                  </span>
                </button>
              </React.Fragment>
            ))}
          </div>
        </div>
      )}

      {/* Compact Tier Color Legend */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-[#64748B]">
        <div className="flex flex-wrap items-center gap-3">
          <span className="font-medium text-[#1E293B]">Tier Bar Key:</span>
          {activeFormula.outputTiers.map((tier) => (
            <span key={tier} className="inline-flex items-center gap-1.5">
              <span
                className="w-2.5 h-2.5 rounded-full inline-block"
                style={{ backgroundColor: getTierColor(tier, activeFormula.outputTiers) }}
              />
              <span>{tier}</span>
            </span>
          ))}
        </div>
        <span className="tabular-nums">Baseline Avg: {baselineAvgScore} / 100</span>
      </div>

      {/* Score-Driver Attribution Card Grid (items-start prevents sibling card stretch on expand) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 items-start gap-5">
        {cardsData.map(({ dimension, weightPct, drivers, topDriver, maxCount }) => (
          <ScoreDriverCard
            key={dimension}
            dimension={dimension}
            weightPct={weightPct}
            drivers={drivers}
            topDriver={topDriver}
            maxCount={maxCount}
            isExpanded={Boolean(expandedDims[dimension])}
            onToggleExpand={() =>
              setExpandedDims((prev) => ({ ...prev, [dimension]: !prev[dimension] }))
            }
            hoveredRowKey={hoveredRowKey}
            onHoverRow={setHoveredRowKey}
            onSelectItem={onSelectItem}
            resetKey={baseResetKey}
            disableAnimation={disableAnimation}
          />
        ))}
      </div>
    </div>
  );
};
