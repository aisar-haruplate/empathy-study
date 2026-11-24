import React, { useMemo } from 'react';
import { CheckCircle2, Layers, Award, BarChart3 } from 'lucide-react';
import type { ADKOTMDimensionKey } from '../../types';
import type {
  TraceableBreakdownItem,
  TraceableDimensionDataset,
} from '../../lib/decodeAnalytics';
import { AdkotmCategoryChartsGrid } from '../charts/AdkotmCategoryCharts';
import {
  PebbleCalloutCard,
  RoundedBarChart,
  type RoundedBarDatum,
} from '../charts/DashboardPrimitives';
import { ADKOTM_DIMENSION_META } from '../../lib/designSystem';
import { lerpInt, useChartReveal } from '../../hooks/useChartReveal';

interface OverviewBentoTabProps {
  datasetsByDim: Record<ADKOTMDimensionKey, TraceableDimensionDataset>;
  totalRecords: number;
  onSelectTab: (tab: ADKOTMDimensionKey) => void;
  onTraceItem: (item: TraceableBreakdownItem) => void;
  onOpenMap?: () => void;
  activeFilterKey?: string | null;
}

const DIM_LABELS = ADKOTM_DIMENSION_META;

/**
 * Step 3 (Analytics & Summary → OVERVIEW) renders:
 * 1. Top Summary Stats Row (24px rounded icon-left KPI cards with hover-lift micro-interactions)
 * 2. Primary 2/3 + 1/3 Grid (Custom CSS 12px-radius RoundedBarChart + Organic Pebble Insight Callout)
 * 3. Reusable 6-card ADKOTM Category Charts Grid
 */
export const OverviewBentoTab: React.FC<OverviewBentoTabProps> = ({
  datasetsByDim,
  totalRecords,
  onSelectTab,
  onTraceItem,
  onOpenMap,
  activeFilterKey,
}) => {
  const { totalSignals, topDim, topDimStated, avgCoveragePct, barData } = useMemo(() => {
    const dims: ADKOTMDimensionKey[] = ['O', 'A', 'K', 'D', 'T', 'M'];
    let signalsSum = 0;
    let coverageSum = 0;
    let bestDim: ADKOTMDimensionKey = 'O';
    let bestSignals = -1;

    const statedByDim: Record<ADKOTMDimensionKey, number> = { A: 0, D: 0, K: 0, O: 0, T: 0, M: 0 };

    const bars: RoundedBarDatum[] = dims.map((dim) => {
      const ds = datasetsByDim[dim];
      const sigCount = ds?.totalSignals ?? 0;
      const statedIds = new Set<string>();
      for (const g of ds?.groups || []) {
        for (const it of g.items || []) {
          for (const c of it.contributors || []) {
            statedIds.add(c.recordId);
          }
        }
      }
      const stated = statedIds.size;
      statedByDim[dim] = stated;
      const pct = totalRecords > 0 ? Math.round((stated / totalRecords) * 100) : 0;
      signalsSum += sigCount;
      coverageSum += pct;
      if (sigCount > bestSignals) {
        bestSignals = sigCount;
        bestDim = dim;
      }
      return {
        key: dim,
        label: `${DIM_LABELS[dim].full} [${dim}]`,
        shortLabel: DIM_LABELS[dim].short,
        value: sigCount,
        interviewCount: stated,
        percentage: pct,
        color: DIM_LABELS[dim].color,
      };
    });

    return {
      totalSignals: signalsSum,
      topDim: bestDim,
      topDimStated: statedByDim[bestDim],
      avgCoveragePct: Math.round(coverageSum / dims.length),
      barData: bars,
    };
  }, [datasetsByDim, totalRecords]);

  const { ref: kpiRevealRef, progress: kpiProgress } = useChartReveal(
    `overview-${totalRecords}-${totalSignals}-${activeFilterKey || 'all'}`,
    { durationMs: 700 }
  );

  return (
    <div className="space-y-6">
      {/* Top Summary Stats Row — Unified Borderless 24px Rounded Icon-Left KPI Cards */}
      <div ref={kpiRevealRef} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="border-0 bg-white dark:bg-[#1A201D] rounded-3xl p-6 shadow-[0_2px_10px_-2px_rgba(30,36,33,0.06)] dark:shadow-[0_2px_12px_-2px_rgba(0,0,0,0.32)] transition-all duration-300 hover:-translate-y-0.5 hover:shadow-md flex items-center gap-4">
          <div className="w-11 h-11 rounded-2xl bg-[#EEF4FB] text-[#528BCA] flex items-center justify-center shrink-0">
            <CheckCircle2 className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-medium text-[#64748B]">Verified Interviews</p>
            <p className="font-heading text-2xl font-extrabold text-[#1E293B] tabular-nums leading-tight mt-0.5">
              {lerpInt(totalRecords, kpiProgress)}
            </p>
          </div>
        </div>

        <div className="border-0 bg-white dark:bg-[#1A201D] rounded-3xl p-6 shadow-[0_2px_10px_-2px_rgba(30,36,33,0.06)] dark:shadow-[0_2px_12px_-2px_rgba(0,0,0,0.32)] transition-all duration-300 hover:-translate-y-0.5 hover:shadow-md flex items-center gap-4">
          <div className="w-11 h-11 rounded-2xl bg-[#F2FBF8] text-[#4FA896] flex items-center justify-center shrink-0">
            <Layers className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-medium text-[#64748B]">Total Coded Signals</p>
            <p className="font-heading text-2xl font-extrabold text-[#1E293B] tabular-nums leading-tight mt-0.5">
              {lerpInt(totalSignals, kpiProgress)}
            </p>
          </div>
        </div>

        <div className="border-0 bg-white dark:bg-[#1A201D] rounded-3xl p-6 shadow-[0_2px_10px_-2px_rgba(30,36,33,0.06)] dark:shadow-[0_2px_12px_-2px_rgba(0,0,0,0.32)] transition-all duration-300 hover:-translate-y-0.5 hover:shadow-md flex items-center gap-4">
          <div className="w-11 h-11 rounded-2xl bg-[#FEFBEB] text-[#E5B822] flex items-center justify-center shrink-0">
            <Award className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-medium text-[#64748B]">Top ADKOTM Dimension</p>
            <p className="font-heading text-lg font-extrabold text-[#1E293B] truncate leading-tight mt-0.5">
              {DIM_LABELS[topDim].full} [{topDim}]
            </p>
          </div>
        </div>

        <div className="border-0 bg-white dark:bg-[#1A201D] rounded-3xl p-6 shadow-[0_2px_10px_-2px_rgba(30,36,33,0.06)] dark:shadow-[0_2px_12px_-2px_rgba(0,0,0,0.32)] transition-all duration-300 hover:-translate-y-0.5 hover:shadow-md flex items-center gap-4">
          <div className="w-11 h-11 rounded-2xl bg-[#EEF4FB] text-[#528BCA] flex items-center justify-center shrink-0">
            <BarChart3 className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-medium text-[#64748B]">Avg Dimension Coverage</p>
            <p className="font-heading text-2xl font-extrabold text-[#1E293B] tabular-nums leading-tight mt-0.5">
              {lerpInt(avgCoveragePct, kpiProgress)}%
            </p>
          </div>
        </div>
      </div>

      {/* Primary 2/3 Horizontal Bar Chart + 1/3 Thematic Focus Callout Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="lg:col-span-2">
          <RoundedBarChart
            title="Verified ADKOTM Signal Volume by Dimension"
            subtitle="Click any horizontal bar to drill into that dimension's verbatim quotes and sub-category breakdown."
            data={barData}
            valueSuffix=" signals"
            onSelectBar={(key) => {
              if (key !== 'ALL') onSelectTab(key as ADKOTMDimensionKey);
            }}
          />
        </div>
        <PebbleCalloutCard
          badge="Thematic Focus"
          title={`${DIM_LABELS[topDim].full} leads verified evidence`}
          description={`${datasetsByDim[topDim]?.totalSignals ?? 0} verified signals across ${topDimStated} of ${totalRecords} interviews. Explore verbatim family habits and product triggers directly.`}
          ctaLabel={`Explore ${DIM_LABELS[topDim].full} [${topDim}]`}
          onCtaClick={() => onSelectTab(topDim)}
          tone="tonal"
        />
      </div>

      {/* 6-Card ADKOTM Category Breakdown Grid */}
      <AdkotmCategoryChartsGrid
        datasetsByDim={datasetsByDim}
        totalRecords={totalRecords}
        onSelectTab={onSelectTab}
        onSelectItem={onTraceItem}
        onOpenMap={onOpenMap}
        activeFilterKey={activeFilterKey}
      />
    </div>
  );
};
