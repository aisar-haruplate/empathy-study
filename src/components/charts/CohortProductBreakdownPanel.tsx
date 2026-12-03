import React, { useMemo, useRef, useState } from 'react';
import { ImageDown, Users, Package, Sparkles } from 'lucide-react';
import type { InterviewRecord } from '../../types';
import {
  computeCohortAwarenessSummaries,
  computeProductBrandTaxonomy,
  computeTopGutRemedies,
} from '../../lib/cohortAnalytics';
import { ADKOTM_COLORS } from '../../lib/adkotmColors';
import { ChartExportActions } from '../ui/ExportableChartCard';
import { lerpInt, useChartReveal } from '../../hooks/useChartReveal';

interface CohortProductBreakdownPanelProps {
  records: InterviewRecord[];
}

export const CohortProductBreakdownPanel: React.FC<CohortProductBreakdownPanelProps> = ({
  records,
}) => {
  const cohortCardRef = useRef<HTMLDivElement>(null);
  const productCardRef = useRef<HTMLDivElement>(null);

  const cohortSummaries = useMemo(() => computeCohortAwarenessSummaries(records), [records]);
  const productBuckets = useMemo(() => computeProductBrandTaxonomy(records), [records]);
  const topRemedies = useMemo(() => computeTopGutRemedies(records), [records]);

  const { ref: revealRef, progress } = useChartReveal(
    `cohort-prod-${records.length}-${cohortSummaries.map((c) => c.total).join('-')}`,
    { durationMs: 700 }
  );

  return (
    <div ref={revealRef} className="grid grid-cols-1 xl:grid-cols-2 gap-5">
      {/* Card 1: Cohort Gut Health Awareness (Mummy with Kids vs Elderly) + Demographics */}
      <div
        ref={cohortCardRef}
        data-exportable-chart="true"
        data-export-name="cohort-gut-health-awareness"
        className="border-0 bg-white dark:bg-[#1A201D] rounded-3xl p-6 shadow-[0_2px_10px_-2px_rgba(30,36,33,0.06)] dark:shadow-[0_2px_12px_-2px_rgba(0,0,0,0.32)] flex flex-col gap-4"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <span
                className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] uppercase tracking-[0.08em] font-semibold ${ADKOTM_COLORS.D.badgeClass}`}
              >
                D · COHORTS &amp; K · AWARENESS
              </span>
            </div>
            <h4 className="font-heading text-base font-semibold tracking-tight text-[#1E293B]">
              Gut Health Awareness by Audience Cohort
            </h4>
            <p className="text-xs text-[#64748B]">
              With Awareness vs. Without Awareness separated for Mummy with Kids &amp; Elderly, with strictly separated residential districts [RL].
            </p>
          </div>

          <ChartExportActions
            exportName="cohort-gut-health-awareness"
            compact
            chartSpec={() => ({
              title: 'Gut Health Awareness by Audience Cohort',
              subtitle: 'With Awareness vs. Without Awareness (Mummy with Kids vs. Elderly)',
              type: 'groupedBar',
              labels: cohortSummaries.map((c) => c.cohort),
              datasets: [
                {
                  label: 'With Awareness',
                  data: cohortSummaries.map((c) => c.withAwareness),
                  backgroundColor: '#4FA896',
                },
                {
                  label: 'Without Awareness',
                  data: cohortSummaries.map((c) => c.withoutAwareness),
                  backgroundColor: '#E5B822',
                },
              ],
              yAxisTitle: 'Verified Interviews',
            })}
          />
        </div>

        <div className="space-y-3.5">
          {cohortSummaries.map((c) => {
            const withW = c.withAwarenessPct * progress;
            const withoutW = c.withoutAwarenessPct * progress;
            return (
              <div
                key={c.cohort}
                className="rounded-2xl border-0 bg-[#F2F5F3] dark:bg-[#222926] p-4 space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2">
                    <span className="w-7 h-7 rounded-xl border-0 bg-[#EAF1FA] text-[#528BCA] dark:bg-[#528BCA]/20! dark:text-[#7FB3EB]! flex items-center justify-center shrink-0">
                      <Users className="w-3.5 h-3.5" />
                    </span>
                    <span className="font-heading text-sm font-semibold text-[#1E293B]">
                      {c.cohort}
                    </span>
                  </div>
                  <span className="text-xs tabular-nums font-semibold text-[#64748B]">
                    {lerpInt(c.total, progress)} verified interview{c.total === 1 ? '' : 's'}
                  </span>
                </div>

                {/* Stacked Bar: With Awareness vs Without Awareness */}
                <div className="h-3 w-full rounded-full bg-[#E2E6E4] dark:bg-white/[0.07] overflow-hidden flex">
                  {c.withAwareness > 0 && (
                    <div
                      className="h-full bg-[#4FA896] transition-none"
                      style={{ width: `${withW}%` }}
                      title={`With Awareness: ${c.withAwareness} (${c.withAwarenessPct}%)`}
                    />
                  )}
                  {c.withoutAwareness > 0 && (
                    <div
                      className="h-full bg-[#E5B822] transition-none"
                      style={{ width: `${withoutW}%` }}
                      title={`Without Awareness: ${c.withoutAwareness} (${c.withoutAwarenessPct}%)`}
                    />
                  )}
                </div>

                <div className="flex items-center justify-between gap-2 flex-wrap text-xs tabular-nums">
                  <div className="flex items-center gap-3 flex-wrap">
                    <span className="inline-flex items-center gap-1.5 font-medium text-[#2F7A6B] dark:text-[#96D6C7]!">
                      <span className="w-2 h-2 rounded-full bg-[#4FA896]" />
                      With Awareness: {lerpInt(c.withAwareness, progress)} ({lerpInt(c.withAwarenessPct, progress)}%)
                    </span>
                    <span className="inline-flex items-center gap-1.5 font-medium text-[#8F6D0A] dark:text-[#F7D147]!">
                      <span className="w-2 h-2 rounded-full bg-[#E5B822]" />
                      Without Awareness: {lerpInt(c.withoutAwareness, progress)} ({lerpInt(c.withoutAwarenessPct, progress)}%)
                    </span>
                  </div>
                  {c.unstated > 0 && (
                    <span className="text-[#64748B]">{c.unstated} unstated</span>
                  )}
                </div>

                {/* Residential Districts [RL], Age & Spending Power */}
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {c.topResidentialAreas.map((rl) => (
                    <span
                      key={rl.label}
                      className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-medium ${ADKOTM_COLORS.D.badgeClass}`}
                    >
                      RL: {rl.label} ({rl.count})
                    </span>
                  ))}
                  {c.topAgeBrackets.slice(0, 2).map((a) => (
                    <span
                      key={a.label}
                      className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-medium border-0 bg-white text-[#4E5A54] dark:bg-white/[0.08]! dark:text-[#94A3B8]! dark:border-0! dark:shadow-none! dark:backdrop-blur-none!"
                    >
                      Age: {a.label}
                    </span>
                  ))}
                  {c.topSpendingTiers.slice(0, 2).map((sp) => (
                    <span
                      key={sp.label}
                      className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-medium border-0 bg-[#EAF1FA] text-[#356399] dark:bg-[#528BCA]/20! dark:text-[#7FB3EB]!"
                    >
                      Tier: {sp.label} ({sp.count})
                    </span>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Card 2: Structured 4-Bucket Product Taxonomy & Linked Brands [PP1] + Remedies */}
      <div
        ref={productCardRef}
        data-exportable-chart="true"
        data-export-name="product-taxonomy-brand-pairing"
        className="border-0 bg-white dark:bg-[#1A201D] rounded-3xl p-6 shadow-[0_2px_10px_-2px_rgba(30,36,33,0.06)] dark:shadow-[0_2px_12px_-2px_rgba(0,0,0,0.32)] flex flex-col gap-4"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <span
                className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] uppercase tracking-[0.08em] font-semibold ${ADKOTM_COLORS.O.badgeClass}`}
              >
                O · PRODUCTS &amp; BRANDS [PP1]
              </span>
            </div>
            <h4 className="font-heading text-base font-semibold tracking-tight text-[#1E293B]">
              Product Taxonomy &amp; Nested Brand Pairing
            </h4>
            <p className="text-xs text-[#64748B]">
              Every brand [PP1] is paired directly under its parent category (Supplements, Probiotics, Yogurt, Fruits &amp; Vegetables).
            </p>
          </div>

          <ChartExportActions
            exportName="product-taxonomy-brand-pairing"
            compact
            chartSpec={() => ({
              title: 'Product Taxonomy & Brand Pairing (O · Objects)',
              subtitle: 'Verified interviews by structured product category',
              type: 'bar',
              labels: productBuckets.map((pb) => pb.bucket),
              datasets: [
                {
                  label: 'Interviews',
                  data: productBuckets.map((pb) => pb.count),
                  backgroundColor: productBuckets.map((pb) =>
                    pb.bucket === 'Supplements'
                      ? '#7E8CE0'
                      : pb.bucket === 'Probiotics'
                      ? '#528BCA'
                      : pb.bucket === 'Yogurt'
                      ? '#E5B822'
                      : pb.bucket === 'Fruits & Vegetables'
                      ? '#4FA896'
                      : '#7B8C84'
                  ),
                },
              ],
              yAxisTitle: 'Verified Interviews',
            })}
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {productBuckets.map((pb) => {
            const barColor =
              pb.bucket === 'Supplements'
                ? '#7E8CE0'
                : pb.bucket === 'Probiotics'
                ? '#528BCA'
                : pb.bucket === 'Yogurt'
                ? '#E5B822'
                : pb.bucket === 'Fruits & Vegetables'
                ? '#4FA896'
                : '#7B8C84';

            return (
              <div
                key={pb.bucket}
                className="rounded-2xl border-0 bg-[#F2F5F3] dark:bg-[#222926] p-3.5 space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-heading text-xs font-semibold text-[#1E293B]">
                    <Package className="w-3.5 h-3.5" style={{ color: barColor }} />
                    {pb.bucket}
                  </span>
                  <span className="text-xs font-semibold tabular-nums text-[#64748B]">
                    {lerpInt(pb.count, progress)} ({lerpInt(pb.pct, progress)}%)
                  </span>
                </div>

                <div className="h-2 w-full rounded-full bg-[#E2E6E4] dark:bg-white/[0.07] overflow-hidden">
                  <div
                    className="h-full rounded-full"
                    style={{ width: `${Math.min(100, pb.pct * progress)}%`, backgroundColor: barColor }}
                  />
                </div>

                <div className="flex flex-wrap gap-1 pt-0.5">
                  {pb.brands.length > 0 ? (
                    pb.brands.slice(0, 5).map((b) => (
                      <span
                        key={b.brand}
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium ${ADKOTM_COLORS.O.badgeClass}`}
                      >
                        {b.brand}
                        <span className="opacity-75 tabular-nums">· {b.count}</span>
                      </span>
                    ))
                  ) : pb.items.length > 0 ? (
                    pb.items.slice(0, 4).map((it) => (
                      <span
                        key={it.label}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium border-0 bg-white text-[#4E5A54] dark:bg-white/[0.08]! dark:text-[#94A3B8]! dark:border-0! dark:shadow-none! dark:backdrop-blur-none!"
                      >
                        {it.label} ({it.count})
                      </span>
                    ))
                  ) : (
                    <span className="text-[11px] text-[#64748B]">No brands logged yet</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* Top Digestive / Gut Health Remedies (A · Activities) */}
        {topRemedies.length > 0 && (
          <div className="pt-2 border-t border-[#E2E6E4] dark:border-white/[0.06] space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[#1E293B]">
              <Sparkles className="w-3.5 h-3.5 text-[#4FA896]" />
              <span>Digestive &amp; Gut Health Remedies (A · Activities)</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {topRemedies.map((rem) => (
                <span
                  key={rem.label}
                  className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-medium ${ADKOTM_COLORS.A.badgeClass}`}
                >
                  {rem.label} ({rem.count})
                </span>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
