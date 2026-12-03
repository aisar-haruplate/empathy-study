import React, { useMemo, useState } from 'react';
import {
  Activity,
  ChevronDown,
  ChevronUp,
  Layers,
  Loader2,
  Package,
  RotateCcw,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  Users,
  X,
} from 'lucide-react';
import type {
  ADKOTMDimensionKey,
  InterviewRecord,
  SentimentPolarity,
  StatementPolarityMap,
} from '../../types';
import { ADKOTM_COLORS } from '../../lib/adkotmColors';
import {
  computeStep4PolarityAnalytics,
  type PolarityBreakdownItem,
} from '../../lib/step4Sentiment';

interface Step4SentimentTabProps {
  records: InterviewRecord[];
  polarityMap: StatementPolarityMap;
  isScoringAi: boolean;
  aiScoredCount: number;
  manualOverrideCount: number;
  onOverridePolarity: (quoteId: string, nextPolarity: SentimentPolarity, currentDriverNote: string) => void;
  onResetManualOverrides: () => void;
}

const POLARITY_STYLES: Record<
  SentimentPolarity,
  {
    dot: string;
    bar: string;
    pillBg: string;
    pillText: string;
    ring: string;
    activeBg: string;
    symbol: string;
    subtitle: string;
  }
> = {
  Positive: {
    dot: '#4FA896',
    bar: '#4FA896',
    pillBg: 'bg-[#E8F6F2] dark:bg-[#4FA896]/20!',
    pillText: 'text-[#2F7A6B] dark:text-[#6EE7B7]!',
    ring: 'ring-2 ring-[#4FA896]/60',
    activeBg: 'bg-[#E8F6F2]/70 dark:bg-[#4FA896]/15!',
    symbol: '+',
    subtitle: 'Motivators, trust & acceptance',
  },
  Neutral: {
    dot: '#94A3B8',
    bar: '#CBD5E1',
    pillBg: 'bg-[#F1F5F9] dark:bg-[#334155]/60!',
    pillText: 'text-[#475569] dark:text-[#CBD5E1]!',
    ring: 'ring-2 ring-[#528BCA]/50',
    activeBg: 'bg-[#EEF2F6]/85 dark:bg-[#2A3330]!',
    symbol: '=',
    subtitle: 'Factual habits, timing & context',
  },
  Negative: {
    dot: '#ED5353',
    bar: '#ED5353',
    pillBg: 'bg-[#FDECEC] dark:bg-[#ED5353]/20!',
    pillText: 'text-[#B93838] dark:text-[#FCA5A5]!',
    ring: 'ring-2 ring-[#ED5353]/55',
    activeBg: 'bg-[#FDECEC]/75 dark:bg-[#ED5353]/15!',
    symbol: '-',
    subtitle: 'Friction, refusal & pain points',
  },
};

function StackedPolarityBar({
  positivePct,
  neutralPct,
  negativePct,
  heightClass = 'h-3.5',
}: {
  positivePct: number;
  neutralPct: number;
  negativePct: number;
  heightClass?: string;
}) {
  return (
    <div
      className={`w-full ${heightClass} rounded-[12px] overflow-hidden bg-[#ECEFED] dark:bg-[#2A312E] flex`}
      role="img"
      aria-label={`${positivePct}% Positive, ${neutralPct}% Neutral, ${negativePct}% Negative`}
    >
      {positivePct > 0 && (
        <div
          className="h-full bg-[#4FA896] transition-all duration-500"
          style={{ width: `${positivePct}%` }}
          title={`Positive: ${positivePct}%`}
        />
      )}
      {neutralPct > 0 && (
        <div
          className="h-full bg-[#CBD5E1] dark:bg-[#64748B] transition-all duration-500"
          style={{ width: `${neutralPct}%` }}
          title={`Neutral: ${neutralPct}%`}
        />
      )}
      {negativePct > 0 && (
        <div
          className="h-full bg-[#ED5353] transition-all duration-500"
          style={{ width: `${negativePct}%` }}
          title={`Negative: ${negativePct}%`}
        />
      )}
    </div>
  );
}

export const Step4SentimentTab: React.FC<Step4SentimentTabProps> = ({
  records,
  polarityMap,
  isScoringAi,
  aiScoredCount,
  manualOverrideCount,
  onOverridePolarity,
  onResetManualOverrides,
}) => {
  const [selectedPolarity, setSelectedPolarity] = useState<SentimentPolarity | 'ALL'>('ALL');
  const [selectedCategory, setSelectedCategory] = useState<ADKOTMDimensionKey | 'ALL'>('ALL');
  const [selectedProductBrand, setSelectedProductBrand] = useState<string | null>(null);
  const [selectedRole, setSelectedRole] = useState<string | null>(null);
  const [isTableExpanded, setIsTableExpanded] = useState(true);
  const [showAllProducts, setShowAllProducts] = useState(false);

  const analytics = useMemo(
    () =>
      computeStep4PolarityAnalytics(records, polarityMap, {
        polarityFilter: selectedPolarity,
        categoryFilter: selectedCategory,
        productBrandFilter: selectedProductBrand,
        roleFilter: selectedRole,
      }),
    [records, polarityMap, selectedPolarity, selectedCategory, selectedProductBrand, selectedRole]
  );

  const hasLocalFilter =
    selectedPolarity !== 'ALL' ||
    selectedCategory !== 'ALL' ||
    selectedProductBrand !== null ||
    selectedRole !== null;

  const resetLocalFilters = () => {
    setSelectedPolarity('ALL');
    setSelectedCategory('ALL');
    setSelectedProductBrand(null);
    setSelectedRole(null);
  };

  const kpiCards: Array<{
    polarity: SentimentPolarity;
    pct: number;
    count: number;
  }> = [
    { polarity: 'Positive', pct: analytics.positivePct, count: analytics.positiveCount },
    { polarity: 'Neutral', pct: analytics.neutralPct, count: analytics.neutralCount },
    { polarity: 'Negative', pct: analytics.negativePct, count: analytics.negativeCount },
  ];

  const visibleProducts = showAllProducts
    ? analytics.byProductBrand
    : analytics.byProductBrand.slice(0, 8);

  const renderBreakdownRow = (
    item: PolarityBreakdownItem,
    isSelected: boolean,
    onToggle: () => void,
    badgeEl?: React.ReactNode
  ) => (
    <button
      key={item.key}
      type="button"
      onClick={onToggle}
      className={`w-full text-left p-3.5 rounded-2xl border-0 transition-all duration-200 cursor-pointer ${
        isSelected
          ? 'bg-[#EAF1FA] dark:bg-[#528BCA]/20! ring-2 ring-[#528BCA]/45'
          : 'bg-[#F8FAF9] dark:bg-[#222926] hover:bg-[#EFF4F2] dark:hover:bg-[#28312D]'
      }`}
    >
      <div className="flex items-start justify-between gap-2 mb-2">
        <div className="flex items-center gap-2 min-w-0">
          {badgeEl}
          <div className="min-w-0">
            <div className="text-xs font-semibold text-[#1B2420] dark:text-[#F1F5F9] truncate">
              {item.label}
            </div>
            {item.subLabel && (
              <div className="text-[10.5px] text-[#64748B] dark:text-[#94A3B8] truncate">
                {item.subLabel}
              </div>
            )}
          </div>
        </div>
        <div className="flex flex-col items-end shrink-0 tabular-nums leading-tight">
          <span className="text-[11px] font-semibold text-[#1E293B] dark:text-[#E2E8F0]">
            {item.count} {item.count === 1 ? 'mention' : 'mentions'}
          </span>
          <span className="text-[10px] text-[#64748B] dark:text-[#94A3B8]">
            {item.interviewCount}/{item.totalInterviews} interviews
          </span>
        </div>
      </div>

      <StackedPolarityBar
        positivePct={item.positivePct}
        neutralPct={item.neutralPct}
        negativePct={item.negativePct}
        heightClass="h-3"
      />

      <div className="mt-2 flex items-center justify-between gap-2 flex-wrap text-[11px] tabular-nums">
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="px-2 py-0.5 rounded-full font-semibold bg-[#E8F6F2] text-[#2F7A6B] dark:bg-[#4FA896]/20! dark:text-[#6EE7B7]!">
            +{item.positivePct}%
          </span>
          <span className="px-2 py-0.5 rounded-full font-semibold bg-[#F1F5F9] text-[#475569] dark:bg-[#334155]/70! dark:text-[#CBD5E1]!">
            ={item.neutralPct}%
          </span>
          <span className="px-2 py-0.5 rounded-full font-semibold bg-[#FDECEC] text-[#B93838] dark:bg-[#ED5353]/20! dark:text-[#FCA5A5]!">
            -{item.negativePct}%
          </span>
        </div>
        {item.topDriverNote && (
          <span className="text-[11px] text-[#64748B] dark:text-[#94A3B8] truncate max-w-[175px]">
            {item.topDriverNote}
          </span>
        )}
      </div>
    </button>
  );

  return (
    <div className="space-y-5 animate-in fade-in duration-300">
      {/* 1. Overall Polarity KPI Summary Row (3 Glassmorphic Clickable Cards) */}
      <div className="space-y-2.5">
        {hasLocalFilter && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-1">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-semibold text-[#4F5E57] dark:text-[#94A3B8]">
                Active Polarity Drill-Down:
              </span>
              {selectedPolarity !== 'ALL' && (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-semibold bg-[#EAF1FA] text-[#356399] dark:bg-[#528BCA]/20! dark:text-[#7FB3EB]!">
                  Polarity: {selectedPolarity}
                  <button
                    type="button"
                    onClick={() => setSelectedPolarity('ALL')}
                    className="cursor-pointer hover:opacity-75"
                    aria-label="Clear polarity filter"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              )}
              {selectedCategory !== 'ALL' && (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-semibold bg-[#EAF1FA] text-[#356399] dark:bg-[#528BCA]/20! dark:text-[#7FB3EB]!">
                  Category: {selectedCategory} · {ADKOTM_COLORS[selectedCategory].name}
                  <button
                    type="button"
                    onClick={() => setSelectedCategory('ALL')}
                    className="cursor-pointer hover:opacity-75"
                    aria-label="Clear category filter"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              )}
              {selectedProductBrand && (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-semibold bg-[#EAF1FA] text-[#356399] dark:bg-[#528BCA]/20! dark:text-[#7FB3EB]!">
                  Product / Brand: {selectedProductBrand}
                  <button
                    type="button"
                    onClick={() => setSelectedProductBrand(null)}
                    className="cursor-pointer hover:opacity-75"
                    aria-label="Clear product or brand filter"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              )}
              {selectedRole && (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-semibold bg-[#EEF0FC] text-[#4956A8] dark:bg-[#7E8CE0]/20! dark:text-[#A5B4FC]!">
                  Participant Role: {selectedRole}
                  <button
                    type="button"
                    onClick={() => setSelectedRole(null)}
                    className="cursor-pointer hover:opacity-75"
                    aria-label="Clear participant role filter"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={resetLocalFilters}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold bg-[#FDF3C7] text-[#735907] dark:bg-[#E5B822]/20! dark:text-[#F7D147]! hover:opacity-90 cursor-pointer transition-opacity"
            >
              <RotateCcw className="w-3 h-3" />
              Reset Filter
            </button>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          {kpiCards.map(({ polarity, pct, count }) => {
            const cfg = POLARITY_STYLES[polarity];
            const isSelected = selectedPolarity === polarity;
            return (
              <button
                key={polarity}
                type="button"
                onClick={() =>
                  setSelectedPolarity((prev) => (prev === polarity ? 'ALL' : polarity))
                }
                className={`text-left p-5 rounded-3xl border-0 shadow-[0_2px_10px_-2px_rgba(30,36,33,0.06)] dark:shadow-[0_2px_12px_-2px_rgba(0,0,0,0.34)] transition-all duration-300 hover:-translate-y-0.5 hover:shadow-md cursor-pointer ${
                  isSelected
                    ? `${cfg.activeBg} ${cfg.ring}`
                    : 'bg-white/95 dark:bg-[#1A201D]/95 backdrop-blur-sm'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span
                      className="inline-block w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: cfg.dot }}
                    />
                    <span className="font-heading text-sm font-semibold text-[#1B2420] dark:text-[#F1F5F9]">
                      {polarity} ({cfg.symbol})
                    </span>
                  </div>
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold tabular-nums ${cfg.pillBg} ${cfg.pillText}`}
                  >
                    {count} {count === 1 ? 'statement' : 'statements'}
                  </span>
                </div>

                <div className="mt-3 flex items-baseline gap-2.5">
                  <span className="font-heading text-3xl font-bold tracking-tight text-[#1B2420] dark:text-[#F8FAFC] tabular-nums">
                    {pct}%
                  </span>
                  <span className="text-xs text-[#64748B] dark:text-[#94A3B8] tabular-nums">
                    of {analytics.totalStatements} verified
                  </span>
                </div>

                <p className="mt-1.5 text-xs text-[#4F5E57] dark:text-[#94A3B8]">
                  {cfg.subtitle}
                </p>
              </button>
            );
          })}
        </div>
      </div>

      {/* 2. Polarity Distribution Overview Card (2/3) + Net Sentiment Pulse (1/3) */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Left 2/3: Overall Polarity Distribution Card (Matching Tier Distribution Style) */}
        <div className="lg:col-span-2 bg-white dark:bg-[#1A201D] rounded-3xl border-0 shadow-[0_2px_10px_-2px_rgba(30,36,33,0.06)] dark:shadow-[0_2px_12px_-2px_rgba(0,0,0,0.34)] p-6 flex flex-col justify-between gap-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="font-heading text-base font-semibold tracking-tight text-[#1E293B] dark:text-[#F8FAFC]">
                Polarity Distribution Overview
              </h3>
              <p className="text-xs text-[#64748B] dark:text-[#94A3B8] mt-0.5">
                Verified ADKOTM statement polarity split across {analytics.verifiedInterviewCount} filtered{' '}
                {analytics.verifiedInterviewCount === 1 ? 'interview' : 'interviews'}. Click any KPI card above to drill down.
              </p>
            </div>

            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-semibold border-0 bg-[#EAF1FA] text-[#356399] dark:bg-[#22d3ee]/15! dark:text-[#22d3ee]! shrink-0">
              {isScoringAi ? (
                <>
                  <Loader2 className="w-3 h-3 animate-spin" />
                  Scoring with Gemini 3.5 Flash-Lite…
                </>
              ) : aiScoredCount > 0 ? (
                <>
                  <Sparkles className="w-3 h-3" />
                  Gemini 3.5 Flash-Lite · {analytics.totalStatements} statements
                </>
              ) : (
                <>
                  <Activity className="w-3 h-3" />
                  HaruPlate Baseline · {analytics.totalStatements} statements
                </>
              )}
            </span>
          </div>

          <div className="space-y-3.5">
            <StackedPolarityBar
              positivePct={analytics.positivePct}
              neutralPct={analytics.neutralPct}
              negativePct={analytics.negativePct}
              heightClass="h-6"
            />

            <div className="grid grid-cols-3 gap-3 pt-1">
              <div className="p-3 rounded-2xl bg-[#F4FAF8] dark:bg-[#4FA896]/12!">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[#2F7A6B] dark:text-[#6EE7B7]!">
                  <span className="w-2 h-2 rounded-full bg-[#4FA896]" />
                  Positive (+)
                </div>
                <div className="mt-1 font-heading text-lg font-bold text-[#1B2420] dark:text-[#F8FAFC] tabular-nums">
                  {analytics.positivePct}%{' '}
                  <span className="text-xs font-normal text-[#64748B] dark:text-[#94A3B8]">
                    ({analytics.positiveCount})
                  </span>
                </div>
              </div>

              <div className="p-3 rounded-2xl bg-[#F4F6F8] dark:bg-[#334155]/35!">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[#475569] dark:text-[#CBD5E1]!">
                  <span className="w-2 h-2 rounded-full bg-[#94A3B8]" />
                  Neutral (=)
                </div>
                <div className="mt-1 font-heading text-lg font-bold text-[#1B2420] dark:text-[#F8FAFC] tabular-nums">
                  {analytics.neutralPct}%{' '}
                  <span className="text-xs font-normal text-[#64748B] dark:text-[#94A3B8]">
                    ({analytics.neutralCount})
                  </span>
                </div>
              </div>

              <div className="p-3 rounded-2xl bg-[#FDF4F4] dark:bg-[#ED5353]/12!">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[#B93838] dark:text-[#FCA5A5]!">
                  <span className="w-2 h-2 rounded-full bg-[#ED5353]" />
                  Negative (-)
                </div>
                <div className="mt-1 font-heading text-lg font-bold text-[#1B2420] dark:text-[#F8FAFC] tabular-nums">
                  {analytics.negativePct}%{' '}
                  <span className="text-xs font-normal text-[#64748B] dark:text-[#94A3B8]">
                    ({analytics.negativeCount})
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Right 1/3: Compact Net Sentiment Pulse Card */}
        <div className="bg-[#F2F5F3] dark:bg-[#1E2522] rounded-3xl border-0 shadow-[0_2px_10px_-2px_rgba(30,36,33,0.06)] dark:shadow-[0_2px_12px_-2px_rgba(0,0,0,0.34)] p-6 flex flex-col justify-between gap-4">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-semibold bg-[#EAF1FA] text-[#356399] dark:bg-[#22d3ee]/15! dark:text-[#22d3ee]!">
              <Activity className="w-3.5 h-3.5" />
              Net Sentiment Pulse
            </span>
            <span
              className={`font-heading text-lg font-bold tabular-nums ${
                analytics.netScore > 0
                  ? 'text-[#2F7A6B] dark:text-[#6EE7B7]!'
                  : analytics.netScore < 0
                  ? 'text-[#B93838] dark:text-[#FCA5A5]!'
                  : 'text-[#475569] dark:text-[#CBD5E1]!'
              }`}
            >
              {analytics.netScore > 0 ? `+${analytics.netScore}%` : `${analytics.netScore}%`}
            </span>
          </div>

          <div className="space-y-2.5">
            {/* Top Positive Driver */}
            <button
              type="button"
              onClick={() =>
                setSelectedPolarity((prev) => (prev === 'Positive' ? 'ALL' : 'Positive'))
              }
              className="w-full text-left p-3.5 rounded-2xl bg-white dark:bg-[#151A18] hover:shadow-sm transition-all cursor-pointer"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#2F7A6B] dark:text-[#6EE7B7]!">
                  <ThumbsUp className="w-3.5 h-3.5" />
                  Top Positive Driver
                </span>
                {analytics.topPositiveDriver && (
                  <span className="text-[11px] font-semibold text-[#64748B] dark:text-[#94A3B8] tabular-nums">
                    {analytics.topPositiveDriver.count}×
                  </span>
                )}
              </div>
              <div className="mt-1 text-sm font-semibold text-[#1B2420] dark:text-[#F8FAFC] capitalize">
                {analytics.topPositiveDriver?.driverNote || 'No positive drivers yet'}
              </div>
              {analytics.topPositiveDriver?.sampleStatement && (
                <p className="mt-1 text-[11px] text-[#64748B] dark:text-[#94A3B8] line-clamp-2">
                  “{analytics.topPositiveDriver.sampleStatement}”
                </p>
              )}
            </button>

            {/* Top Negative Friction Trigger */}
            <button
              type="button"
              onClick={() =>
                setSelectedPolarity((prev) => (prev === 'Negative' ? 'ALL' : 'Negative'))
              }
              className="w-full text-left p-3.5 rounded-2xl bg-white dark:bg-[#151A18] hover:shadow-sm transition-all cursor-pointer"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#B93838] dark:text-[#FCA5A5]!">
                  <ThumbsDown className="w-3.5 h-3.5" />
                  Top Negative Friction
                </span>
                {analytics.topNegativeFriction && (
                  <span className="text-[11px] font-semibold text-[#64748B] dark:text-[#94A3B8] tabular-nums">
                    {analytics.topNegativeFriction.count}×
                  </span>
                )}
              </div>
              <div className="mt-1 text-sm font-semibold text-[#1B2420] dark:text-[#F8FAFC] capitalize">
                {analytics.topNegativeFriction?.driverNote || 'No negative friction triggers yet'}
              </div>
              {analytics.topNegativeFriction?.sampleStatement && (
                <p className="mt-1 text-[11px] text-[#64748B] dark:text-[#94A3B8] line-clamp-2">
                  “{analytics.topNegativeFriction.sampleStatement}”
                </p>
              )}
            </button>
          </div>
        </div>
      </div>

      {/* 3. Breakdown of Polarity by ADKOTM Category & Products/Brands (2-Column Grid) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Left Column — Polarity by ADKOTM Category (D, O, T, M, A, K) */}
        <div className="bg-white dark:bg-[#1A201D] rounded-3xl border-0 shadow-[0_2px_10px_-2px_rgba(30,36,33,0.06)] dark:shadow-[0_2px_12px_-2px_rgba(0,0,0,0.34)] p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-2xl border-0 bg-[#EAF1FA] text-[#528BCA] dark:bg-[#22d3ee]/12! dark:text-[#22d3ee]! flex items-center justify-center shrink-0">
                <Layers className="w-4 h-4" />
              </div>
              <div>
                <h3 className="font-heading text-sm font-semibold tracking-tight text-[#1E293B] dark:text-[#F8FAFC]">
                  Polarity by ADKOTM Category
                </h3>
                <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
                  D, O, T, M, A, K statement split — click to filter table below
                </p>
              </div>
            </div>
            {selectedCategory !== 'ALL' && (
              <button
                type="button"
                onClick={() => setSelectedCategory('ALL')}
                className="text-xs font-semibold text-[#528BCA] dark:text-[#22d3ee]! hover:underline cursor-pointer"
              >
                All
              </button>
            )}
          </div>

          <div className="space-y-2.5">
            {analytics.byCategory.map((cat) => {
              const dim = cat.dimension!;
              const token = ADKOTM_COLORS[dim];
              const isSelected = selectedCategory === dim;
              return renderBreakdownRow(
                cat,
                isSelected,
                () => setSelectedCategory((prev) => (prev === dim ? 'ALL' : dim)),
                <span
                  className={`inline-flex items-center justify-center w-6 h-6 rounded-lg text-[11px] font-bold shrink-0 ${token.badgeClass}`}
                >
                  {dim}
                </span>
              );
            })}
          </div>
        </div>

        {/* Right Column — Polarity by Product & Brand (PP / PP1) */}
        <div className="bg-white dark:bg-[#1A201D] rounded-3xl border-0 shadow-[0_2px_10px_-2px_rgba(30,36,33,0.06)] dark:shadow-[0_2px_12px_-2px_rgba(0,0,0,0.34)] p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-2xl border-0 bg-[#FDF7E2] text-[#8F6D0A] dark:bg-[#F7D147]/15! dark:text-[#F7D147]! flex items-center justify-center shrink-0">
                <Package className="w-4 h-4" />
              </div>
              <div>
                <h3 className="font-heading text-sm font-semibold tracking-tight text-[#1E293B] dark:text-[#F8FAFC]">
                  Polarity by Product &amp; Brand (PP / PP1)
                </h3>
                <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
                  R&amp;D approval vs. friction per detected product &amp; brand
                </p>
              </div>
            </div>
            {selectedProductBrand && (
              <button
                type="button"
                onClick={() => setSelectedProductBrand(null)}
                className="text-xs font-semibold text-[#528BCA] dark:text-[#22d3ee]! hover:underline cursor-pointer"
              >
                All
              </button>
            )}
          </div>

          {visibleProducts.length === 0 ? (
            <div className="p-8 rounded-2xl bg-[#F8FAF9] dark:bg-[#222926] text-center text-xs text-[#64748B] dark:text-[#94A3B8]">
              No PP / PP1 product or brand mentions found in the current filtered slice.
            </div>
          ) : (
            <div className="space-y-2.5">
              {visibleProducts.map((pb) => {
                const isSelected =
                  selectedProductBrand !== null &&
                  selectedProductBrand.toLowerCase() === pb.label.toLowerCase();
                return renderBreakdownRow(
                  pb,
                  isSelected,
                  () =>
                    setSelectedProductBrand((prev) =>
                      prev && prev.toLowerCase() === pb.label.toLowerCase() ? null : pb.label
                    ),
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wide shrink-0 ${
                      pb.kind === 'brand'
                        ? 'bg-[#EAF1FA] text-[#356399] dark:bg-[#528BCA]/20! dark:text-[#7FB3EB]!'
                        : 'bg-[#FDF7E2] text-[#8F6D0A] dark:bg-[#F7D147]/15! dark:text-[#F7D147]!'
                    }`}
                  >
                    {pb.kind === 'brand' ? 'PP1' : 'PP'}
                  </span>
                );
              })}

              {analytics.byProductBrand.length > 8 && (
                <button
                  type="button"
                  onClick={() => setShowAllProducts((v) => !v)}
                  className="w-full py-2 rounded-xl text-xs font-semibold text-[#528BCA] dark:text-[#22d3ee]! bg-[#F2F5F3] dark:bg-[#222926] hover:opacity-85 cursor-pointer transition-opacity"
                >
                  {showAllProducts
                    ? 'Show top 8 products & brands'
                    : `Show all ${analytics.byProductBrand.length} products & brands`}
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* 3b. Polarity by Participant Role (Synced with Step 3 Participant Profile) */}
      {analytics.byParticipantRole.length > 0 && (
        <div className="bg-white dark:bg-[#1A201D] rounded-3xl border-0 shadow-[0_2px_10px_-2px_rgba(30,36,33,0.06)] dark:shadow-[0_2px_12px_-2px_rgba(0,0,0,0.34)] p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-2xl border-0 bg-[#EEF0FC] text-[#4956A8] dark:bg-[#7E8CE0]/20! dark:text-[#A5B4FC]! flex items-center justify-center shrink-0">
                <Users className="w-4 h-4" />
              </div>
              <div>
                <h3 className="font-heading text-sm font-semibold tracking-tight text-[#1E293B] dark:text-[#F8FAFC]">
                  Polarity by Participant Role
                </h3>
                <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
                  Synced with Step 3 Participant Profile (verified statement mentions vs. interview reach)
                </p>
              </div>
            </div>
            {selectedRole && (
              <button
                type="button"
                onClick={() => setSelectedRole(null)}
                className="text-xs font-semibold text-[#528BCA] dark:text-[#22d3ee]! hover:underline cursor-pointer"
              >
                All Roles
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {analytics.byParticipantRole.map((roleItem) => {
              const isSelected =
                selectedRole !== null &&
                selectedRole.toLowerCase() === roleItem.label.toLowerCase();
              return renderBreakdownRow(
                roleItem,
                isSelected,
                () =>
                  setSelectedRole((prev) =>
                    prev && prev.toLowerCase() === roleItem.label.toLowerCase()
                      ? null
                      : roleItem.label
                  ),
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wide shrink-0 bg-[#EEF0FC] text-[#4956A8] dark:bg-[#7E8CE0]/20! dark:text-[#A5B4FC]!">
                  FR
                </span>
              );
            })}
          </div>
        </div>
      )}

      {/* 4. Traceable Coded Statements Table (Collapsible / Bottom Section) */}
      <div className="bg-white dark:bg-[#1A201D] rounded-3xl border-0 shadow-[0_2px_10px_-2px_rgba(30,36,33,0.06)] dark:shadow-[0_2px_12px_-2px_rgba(0,0,0,0.34)] overflow-hidden">
        <div className="px-6 py-4 flex flex-wrap items-center justify-between gap-3 bg-[#F8FAF9] dark:bg-[#222926]">
          <button
            type="button"
            onClick={() => setIsTableExpanded((v) => !v)}
            className="flex items-center gap-2.5 text-left cursor-pointer"
          >
            {isTableExpanded ? (
              <ChevronUp className="w-4 h-4 text-[#528BCA] dark:text-[#22d3ee]!" />
            ) : (
              <ChevronDown className="w-4 h-4 text-[#528BCA] dark:text-[#22d3ee]!" />
            )}
            <h3 className="font-heading text-sm font-semibold tracking-tight text-[#1E293B] dark:text-[#F8FAFC]">
              Traceable Coded Statements
            </h3>
            <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-[#EAF1FA] text-[#356399] dark:bg-[#528BCA]/20! dark:text-[#7FB3EB]! tabular-nums">
              {analytics.statements.length}
            </span>
          </button>

          <div className="flex items-center gap-2.5">
            {manualOverrideCount > 0 && (
              <button
                type="button"
                onClick={onResetManualOverrides}
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-[#FDF7E2] text-[#8F6D0A] dark:bg-[#E5B822]/20! dark:text-[#F7D147]! hover:opacity-90 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                Reset {manualOverrideCount} Manual {manualOverrideCount === 1 ? 'Edit' : 'Edits'}
              </button>
            )}
            <span className="text-[11px] text-[#64748B] dark:text-[#94A3B8] hidden sm:inline">
              Click any Polarity pill to override edge cases
            </span>
          </div>
        </div>

        {isTableExpanded && (
          <div className="overflow-x-auto">
            {analytics.statements.length === 0 ? (
              <div className="p-10 text-center text-xs text-[#64748B] dark:text-[#94A3B8]">
                No coded statements match the current slicer and polarity filters.
              </div>
            ) : (
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#E6ECE9] dark:border-[#2B3330] text-[11px] font-semibold uppercase tracking-wider text-[#64748B] dark:text-[#94A3B8]">
                    <th className="py-3 px-5 whitespace-nowrap">Respondent</th>
                    <th className="py-3 px-4 whitespace-nowrap">Participant Role</th>
                    <th className="py-3 px-4">Extracted Statement</th>
                    <th className="py-3 px-4 whitespace-nowrap">ADKOTM Code</th>
                    <th className="py-3 px-4 whitespace-nowrap">Sub-Code / Signal</th>
                    <th className="py-3 px-5 whitespace-nowrap text-right">Polarity</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EEF2F0] dark:divide-[#262E2B] text-xs">
                  {analytics.statements.map((row) => {
                    const adkotmToken = ADKOTM_COLORS[row.dimension];
                    const polStyle = POLARITY_STYLES[row.polarity];
                    return (
                      <tr
                        key={row.quoteId}
                        className="hover:bg-[#F8FAF9] dark:hover:bg-[#222926]/65 transition-colors"
                      >
                        <td className="py-3 px-5 font-medium text-[#1B2420] dark:text-[#F1F5F9] whitespace-nowrap align-top">
                          {row.respondent}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap align-top">
                          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[#EEF0FC] text-[#4956A8] dark:bg-[#7E8CE0]/20! dark:text-[#A5B4FC]!">
                            {row.participantRole || 'Unspecified'}
                          </span>
                          {row.householdContext && (
                            <div className="text-[10.5px] text-[#64748B] dark:text-[#94A3B8] mt-0.5 max-w-[160px] truncate" title={row.householdContext}>
                              {row.householdContext}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 text-[#1E293B] dark:text-[#E2E8F0] max-w-md align-top leading-relaxed">
                          “{row.statement}”
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap align-top">
                          <span
                            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold ${adkotmToken.badgeClass}`}
                          >
                            {row.dimension} · {adkotmToken.name}
                          </span>
                        </td>
                        <td className="py-3 px-4 align-top">
                          <div className="font-medium text-[#1E293B] dark:text-[#E2E8F0]">
                            {row.subCode}
                          </div>
                          <div className="text-[11px] text-[#64748B] dark:text-[#94A3B8] mt-0.5 capitalize">
                            {row.driverNote}
                          </div>
                        </td>
                        <td className="py-3 px-5 whitespace-nowrap text-right align-top">
                          <div className="inline-flex items-center gap-1.5 justify-end">
                            {row.source === 'manual' && (
                              <span
                                className="text-[10px] font-semibold uppercase tracking-wide text-[#528BCA] dark:text-[#22d3ee]!"
                                title="Manually adjusted by researcher"
                              >
                                Edited
                              </span>
                            )}
                            <select
                              aria-label={`Adjust polarity for ${row.respondent}`}
                              value={row.polarity}
                              onChange={(e) =>
                                onOverridePolarity(
                                  row.quoteId,
                                  e.target.value as SentimentPolarity,
                                  row.driverNote
                                )
                              }
                              className={`px-3 py-1 rounded-full text-xs font-semibold border-0 cursor-pointer focus:outline-none focus:ring-2 focus:ring-[#528BCA]/45 transition-colors ${polStyle.pillBg} ${polStyle.pillText}`}
                            >
                              <option value="Positive" className="bg-white text-[#1E293B]">
                                Positive (+)
                              </option>
                              <option value="Neutral" className="bg-white text-[#1E293B]">
                                Neutral (=)
                              </option>
                              <option value="Negative" className="bg-white text-[#1E293B]">
                                Negative (-)
                              </option>
                            </select>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
