import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { ArrowUpRight, Calculator, FileAudio, Filter, Quote, X } from 'lucide-react';
import type { TraceableBreakdownItem } from '../../lib/decodeAnalytics';
import { ADKOTM_COLORS } from '../../lib/adkotmColors';

interface TraceabilityDrawerProps {
  item: TraceableBreakdownItem | null;
  onClose: () => void;
  onOpenCard?: (recordId: string) => void;
  isFilterActive?: boolean;
  onToggleOverviewFilter?: (item: TraceableBreakdownItem) => void;
}

const DIM_BADGE: Record<string, string> = {
  O: ADKOTM_COLORS.O.badgeClass,
  A: ADKOTM_COLORS.A.badgeClass,
  K: ADKOTM_COLORS.K.badgeClass,
  D: ADKOTM_COLORS.D.badgeClass,
  T: ADKOTM_COLORS.T.badgeClass,
  M: ADKOTM_COLORS.M.badgeClass,
};

const stripExtension = (name: string): string => name.replace(/\.[^/.]+$/, '');

export const TraceabilityDrawer: React.FC<TraceabilityDrawerProps> = ({
  item,
  onClose,
  onOpenCard,
  isFilterActive = false,
  onToggleOverviewFilter,
}) => {
  useEffect(() => {
    if (!item) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [item, onClose]);

  if (!item) return null;

  const uniqueMatchedCount = new Set(item.contributors.map((c) => c.recordId)).size;

  const drawerNode = (
    <div
      className="fixed inset-0 z-50 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-label={`Traceability Audit: ${item.label}`}
    >
      {/* Backdrop */}
      <button
        type="button"
        aria-label="Close traceability drawer"
        onClick={onClose}
        className="fixed inset-0 bg-slate-950/25 dark:bg-black/55 backdrop-blur-[2px] transition-opacity cursor-pointer"
      />

      {/* Right Slide-Over Panel */}
      <aside
        style={{ contain: 'layout style' }}
        className="relative z-10 w-full max-w-xl bg-[#FDFCF8] dark:bg-[#0a0a0c]! border-l border-slate-900/[0.08] dark:border-white/[0.08]! sm:rounded-l-2xl shadow-2xl flex flex-col h-dvh overflow-hidden overscroll-contain"
      >
        {/* Header */}
        <div className="bg-white dark:bg-[#14161B]! border-b border-slate-900/[0.08] dark:border-white/[0.08]! px-5 py-4 space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span
                  className={`px-2.5 py-0.5 rounded-full border text-[13px] font-mono font-bold shrink-0 ${
                    DIM_BADGE[item.dimension] || DIM_BADGE.O
                  }`}
                >
                  {item.dimension}
                </span>
                <span className="text-[13px] font-medium text-[#78716C]">
                  {item.fieldLabel}
                </span>
              </div>
              <h3 className="font-heading text-lg sm:text-xl font-bold text-[#292524] tracking-[-0.02em] mt-1 break-words">
                {item.label}
              </h3>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="border-0 p-1.5 rounded-full bg-white hover:bg-[#F7F5F0] text-[#78716C] hover:text-[#292524] transition-colors cursor-pointer shrink-0 shadow-[0_1px_4px_rgba(30,36,33,0.08)] dark:shadow-[0_1px_5px_rgba(0,0,0,0.28)]"
              aria-label="Close traceability drawer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Exact Reconciled Math Formula Readout */}
          <div className="rounded-2xl border-0 bg-[#FEFBEB] shadow-[0_1px_4px_rgba(30,36,33,0.04)] dark:shadow-[0_1px_6px_rgba(0,0,0,0.24)] px-3.5 py-3 space-y-1">
            <div className="flex items-center gap-1.5 text-[13px] font-bold text-[#6B5306] font-mono tabular-nums">
              <Calculator className="w-4 h-4 text-[#6B5306] shrink-0" />
              <span>{item.formulaText}</span>
            </div>
            <div className="text-[13px] text-[#6B5306]/85 font-mono tabular-nums">
              {item.totalContextText}
            </div>
          </div>

          {onToggleOverviewFilter && uniqueMatchedCount > 0 && (
            <div className="flex items-center justify-between gap-2 pt-0.5">
              <button
                type="button"
                onClick={() => {
                  onToggleOverviewFilter(item);
                  onClose();
                }}
                className={`border-0 inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-[13px] font-semibold transition-colors cursor-pointer whitespace-nowrap shadow-[0_1px_4px_rgba(30,36,33,0.08)] dark:shadow-[0_1px_5px_rgba(0,0,0,0.28)] ${
                  isFilterActive
                    ? 'border-0 bg-[#EEF4FB] text-[#234B78] hover:bg-[#DCE8F7] shadow-[0_1px_4px_rgba(30,36,33,0.08)] dark:shadow-[0_1px_5px_rgba(0,0,0,0.28)]'
                    : 'border-0 bg-[#F2F5F3] text-[#1C1B1F] hover:bg-[#EEF4FB] hover:text-[#234B78] shadow-[0_1px_4px_rgba(30,36,33,0.08)] dark:shadow-[0_1px_5px_rgba(0,0,0,0.28)]'
                }`}
              >
                {isFilterActive ? (
                  <>
                    <X className="w-3.5 h-3.5 text-[#528BCA]" />
                    <span>Remove Overview Filter</span>
                  </>
                ) : (
                  <>
                    <Filter className="w-3.5 h-3.5 text-[#528BCA]" />
                    <span>
                      Filter Overview by This Signal ({uniqueMatchedCount})
                    </span>
                  </>
                )}
              </button>
              <span className="text-[13px] text-[#78716C]">
                {isFilterActive ? 'Active on Overview' : 'Cross-filters all 6 cards'}
              </span>
            </div>
          )}
        </div>

        {/* Contributing Interviews + Exact Verbatim Evidence Quotes */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          <div className="flex items-center justify-between text-[13px] font-semibold text-[#78716C] px-1">
            <span>
              Contributing Interview Record{item.contributors.length === 1 ? '' : 's'}
            </span>
            <span className="font-mono tabular-nums">{item.contributors.length} matched</span>
          </div>

          {item.contributors.length === 0 ? (
            <div className="border-0 bg-white dark:bg-[#1A201D] rounded-2xl shadow-[0_2px_10px_-2px_rgba(30,36,33,0.06)] dark:shadow-[0_2px_12px_-2px_rgba(0,0,0,0.32)] p-8 text-center">
              <p className="text-lg font-medium text-[#78716C]">
                No contributing interview records matched this entry.
              </p>
            </div>
          ) : (
            item.contributors.map((contrib) => (
              <article
                key={`${contrib.recordId}-${contrib.fieldKey}`}
                className="border-0 bg-white dark:bg-[#1A201D] rounded-2xl p-4 space-y-2.5 shadow-[0_2px_10px_-2px_rgba(30,36,33,0.06)] dark:shadow-[0_2px_12px_-2px_rgba(0,0,0,0.32)]"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 font-heading text-base font-bold text-[#292524]">
                      <FileAudio className="w-4 h-4 text-[#528BCA] shrink-0" />
                      <span className="truncate">{stripExtension(contrib.fileName)}</span>
                    </div>
                    <div className="flex items-center gap-2 mt-0.5 text-[13px] text-[#78716C]">
                      <span>Code: {contrib.code}</span>
                      {contrib.folderName && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{contrib.folderName}</span>
                        </>
                      )}
                    </div>
                  </div>

                  {onOpenCard && (
                    <button
                      type="button"
                      onClick={() => {
                        onOpenCard(contrib.recordId);
                        onClose();
                      }}
                      className="border-0 inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-[#EEF4FB] hover:bg-[#DCE8F7] text-[13px] font-semibold text-[#234B78] transition-colors cursor-pointer shrink-0 whitespace-nowrap shadow-[0_1px_4px_rgba(30,36,33,0.08)] dark:shadow-[0_1px_5px_rgba(0,0,0,0.28)]"
                    >
                      <span>Open Review</span>
                      <ArrowUpRight className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                {contrib.quote ? (
                  <blockquote className="rounded-xl border-0 bg-[#F2F5F3] dark:bg-[#222926] shadow-[0_1px_4px_rgba(30,36,33,0.04)] dark:shadow-[0_1px_6px_rgba(0,0,0,0.24)] px-4 py-3 text-base text-[#1C1B1F] leading-[1.65] flex items-start gap-2.5">
                    <Quote className="w-4 h-4 text-[#528BCA] shrink-0 mt-1" />
                    <span>&ldquo;{contrib.quote}&rdquo;</span>
                  </blockquote>
                ) : (
                  <div className="rounded-xl border-0 bg-[#F2F5F3] dark:bg-[#222926] shadow-[0_1px_4px_rgba(30,36,33,0.04)] dark:shadow-[0_1px_6px_rgba(0,0,0,0.24)] px-3.5 py-2.5 text-[13px] leading-[1.65] text-[#78716C]">
                    Coded from structured/filename metadata without an inline transcript quote span.
                  </div>
                )}
              </article>
            ))
          )}
        </div>
      </aside>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(drawerNode, document.body) : drawerNode;
};
