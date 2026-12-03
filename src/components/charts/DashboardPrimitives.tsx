import React, { useMemo, useRef, useState } from 'react';
import { Button } from '../ui/Button';
import { ChartPngButton } from '../ui/ExportableChartCard';
import { exportElementAsPng } from '../../lib/chartExport';
import { lerpInt, useChartReveal } from '../../hooks/useChartReveal';

export interface RoundedBarDatum {
  key: string;
  label: string;
  shortLabel?: string;
  value: number;
  interviewCount?: number;
  percentage?: number;
  color?: string;
  subtitle?: string;
}

interface RoundedBarChartProps {
  title: string;
  subtitle?: string;
  data: RoundedBarDatum[];
  activeKey?: string | null;
  onSelectBar?: (key: string) => void;
  valueSuffix?: string;
  emptyMessage?: string;
  revealKey?: string;
  disableAnimation?: boolean;
}

const HARUPLATE_SERIES_COLORS = ['#528BCA', '#4FA896', '#E5B822', '#7C8CE0', '#D97A75', '#96D6C7'];

/**
 * Clean Horizontal Rounded-Bar Chart (HaruPlate 4-pebble palette):
 * - Sorted descending by value
 * - 12px (rounded-xl) bar ends with smooth empty-to-value opening animation
 * - Direct right-aligned labels (e.g., "21 signals · 90%")
 * - Click-to-drill-down / cross-filter support
 */
export const RoundedBarChart: React.FC<RoundedBarChartProps> = ({
  title,
  subtitle,
  data,
  activeKey,
  onSelectBar,
  valueSuffix = '',
  emptyMessage = 'No verified data available yet.',
  revealKey,
  disableAnimation = false,
}) => {
  const sortedData = useMemo(
    () => [...data].sort((a, b) => b.value - a.value),
    [data]
  );
  const maxVal = Math.max(1, ...sortedData.map((d) => d.value));
  const autoKey = useMemo(
    () => revealKey ?? `${title}-${sortedData.map((d) => `${d.key}:${d.value}`).join('|')}`,
    [revealKey, title, sortedData]
  );
  const { ref: revealRef, rowProgress } = useChartReveal(autoKey, {
    durationMs: 700,
    staggerTailMs: 240,
    disableAnimation,
  });

  const cardRef = useRef<HTMLDivElement | null>(null);
  const [savingPng, setSavingPng] = useState(false);

  const setCombinedRef = (node: HTMLDivElement | null) => {
    cardRef.current = node;
    revealRef(node);
  };

  const handleExportPng = async () => {
    setSavingPng(true);
    await exportElementAsPng(cardRef.current, title);
    setSavingPng(false);
  };

  return (
    <div
      ref={setCombinedRef}
      data-exportable-chart="true"
      data-export-name={title}
      className="border-0 bg-white dark:bg-[#1A201D] rounded-3xl p-6 sm:p-7 shadow-[0_2px_10px_-2px_rgba(30,36,33,0.06)] dark:shadow-[0_2px_12px_-2px_rgba(0,0,0,0.32)] transition-all duration-300 hover:-translate-y-0.5 hover:shadow-md flex flex-col justify-between gap-5"
    >
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="min-w-0">
          <h3 className="font-heading text-base sm:text-lg font-semibold text-[#1E293B] tracking-tight">
            {title}
          </h3>
          {subtitle && (
            <p className="text-[13px] font-normal text-[#64748B] mt-1 leading-relaxed">
              {subtitle}
            </p>
          )}
        </div>
        <div className="flex items-center gap-2 shrink-0" data-export-ignore="true">
          <ChartPngButton
            exportName={title}
            chartSpec={() => ({
              title,
              subtitle,
              type: 'horizontalBar',
              labels: sortedData.map((d) => d.label),
              datasets: [
                {
                  label: title,
                  data: sortedData.map((d) => d.value),
                  backgroundColor: sortedData.map(
                    (d, i) => d.color || HARUPLATE_SERIES_COLORS[i % HARUPLATE_SERIES_COLORS.length]
                  ),
                },
              ],
              xAxisTitle: valueSuffix ? valueSuffix.trim() : 'Count',
              valueSuffix,
            })}
          />
          {activeKey && activeKey !== 'ALL' && onSelectBar && (
            <Button variant="primary" size="sm" onClick={() => onSelectBar('ALL')}>
              Clear Filter
            </Button>
          )}
        </div>
      </div>

      {sortedData.length === 0 ? (
        <div className="py-10 text-center text-sm text-[#64748B]">{emptyMessage}</div>
      ) : (
        <div className="space-y-3">
          {sortedData.map((item, idx) => {
            const p = rowProgress(idx);
            const widthPct = item.value > 0 ? Math.max(6, Math.round((item.value / maxVal) * 100)) : 0;
            const barColor = item.color || HARUPLATE_SERIES_COLORS[idx % HARUPLATE_SERIES_COLORS.length];
            const isSelected = activeKey === item.key;

            return (
              <button
                key={item.key}
                type="button"
                onClick={() => onSelectBar?.(isSelected ? 'ALL' : item.key)}
                className={`w-full text-left p-2.5 rounded-2xl transition-all duration-200 cursor-pointer border-0 ${
                  isSelected
                    ? 'bg-[#EEF4FB] ring-2 ring-[#528BCA]/40 shadow-[0_1px_4px_rgba(30,36,33,0.04)] dark:shadow-[0_1px_6px_rgba(0,0,0,0.24)]'
                    : 'bg-[#F2F5F3] dark:bg-[#222926] shadow-[0_1px_4px_rgba(30,36,33,0.04)] dark:shadow-[0_1px_6px_rgba(0,0,0,0.24)] hover:bg-[#E7ECE9] dark:hover:bg-[#2A332F]'
                }`}
              >
                <div className="flex items-center justify-between gap-3 mb-1.5">
                  <span className="font-heading text-sm font-semibold text-[#1E293B] truncate">
                    {item.label}
                  </span>
                  <span className="text-xs font-semibold text-[#1E293B] tabular-nums whitespace-nowrap shrink-0">
                    {lerpInt(item.value, p)}
                    {valueSuffix}
                    {typeof item.percentage === 'number' ? (
                      <span className="text-[#64748B] font-medium">
                        {' '}
                        · {lerpInt(item.percentage, p)}%
                      </span>
                    ) : null}
                  </span>
                </div>
                <div className="h-3 w-full rounded-xl bg-[#E2E6E4] overflow-hidden">
                  <div
                    className="h-full rounded-xl origin-left"
                    style={{
                      width: `${widthPct * p}%`,
                      backgroundColor: barColor,
                    }}
                  />
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};

interface PebbleCalloutCardProps {
  badge: string;
  title: string;
  description: string;
  inputPlaceholder?: string;
  inputValue?: string;
  onInputChange?: (value: string) => void;
  ctaLabel: string;
  onCtaClick: () => void;
  tone?: 'warm' | 'tonal';
}

/**
 * 24px-radius Thematic Insight / Quick-Action Callout Card (strictly Light Mode)
 * on a soft #F2F5F3 surface with a subtle #96D6C7/20 organic pebble SVG backdrop
 * and a solid Cornflower Blue (#528BCA) CTA button.
 */
export const PebbleCalloutCard: React.FC<PebbleCalloutCardProps> = ({
  badge,
  title,
  description,
  inputPlaceholder,
  inputValue,
  onInputChange,
  ctaLabel,
  onCtaClick,
}) => {
  return (
    <div className="relative overflow-hidden rounded-3xl border-0 bg-[#F2F5F3] dark:bg-[#222926] p-6 sm:p-7 shadow-[0_1px_4px_rgba(30,36,33,0.04)] dark:shadow-[0_1px_6px_rgba(0,0,0,0.24)] transition-all duration-300 hover:-translate-y-0.5 hover:shadow-md flex flex-col justify-between gap-4">
      {/* Subtle Low-Opacity Organic Pebble SVG Backdrop (#96D6C7 at 20% opacity) */}
      <svg
        aria-hidden="true"
        viewBox="0 0 220 220"
        className="pointer-events-none absolute -right-10 -top-10 w-44 h-44 opacity-20"
      >
        <path
          fill="#96D6C7"
          d="M158.2,29.1C186.4,50.8,204.7,91.1,196.4,127.6C188.1,164.1,153.2,196.8,113.1,203.7C73,210.6,27.8,191.6,11.2,155.8C-5.4,120,6.6,67.3,36.8,37.8C67,8.3,130,7.4,158.2,29.1Z"
        />
      </svg>
      <svg
        aria-hidden="true"
        viewBox="0 0 180 180"
        className="pointer-events-none absolute -left-8 -bottom-10 w-32 h-32 opacity-[0.14]"
      >
        <path
          fill="#528BCA"
          d="M126.5,24.4C151.1,41.8,166.3,76.7,157.8,108.4C149.3,140.1,117.1,168.5,81.4,171.2C45.7,173.9,6.5,150.8,2.1,117.2C-2.3,83.6,28.2,39.5,61.6,21.4C95,3.3,101.9,7,126.5,24.4Z"
        />
      </svg>

      <div className="relative z-10 space-y-2">
        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-[#FFFFFF] text-[#234B78] border border-[#528BCA]/30 shadow-2xs">
          {badge}
        </span>
        <h3 className="font-heading text-base sm:text-lg font-semibold tracking-tight text-[#1E293B] leading-snug">
          {title}
        </h3>
        <p className="text-[13px] font-normal text-[#64748B] leading-relaxed">
          {description}
        </p>
      </div>

      <div className="relative z-10 pt-1">
        {onInputChange ? (
          <div className="flex items-center gap-2 p-1.5 rounded-full border-0 bg-white dark:bg-[#1A201D] shadow-[0_1px_4px_rgba(30,36,33,0.08)] dark:shadow-[0_1px_5px_rgba(0,0,0,0.28)]">
            <input
              type="text"
              value={inputValue || ''}
              onChange={(e) => onInputChange(e.target.value)}
              placeholder={inputPlaceholder || 'Filter interviews...'}
              className="flex-1 min-w-0 px-3 py-1.5 text-sm bg-transparent border-0 focus:outline-none text-[#1E293B] placeholder:text-[#64748B]"
            />
            <Button variant="primary" size="sm" onClick={onCtaClick} className="shrink-0">
              {ctaLabel}
            </Button>
          </div>
        ) : (
          <Button variant="primary" size="md" onClick={onCtaClick} className="w-full">
            {ctaLabel}
          </Button>
        )}
      </div>
    </div>
  );
};
