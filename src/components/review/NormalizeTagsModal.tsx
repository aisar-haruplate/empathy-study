import React, { useMemo, useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { X, Tags, ArrowRight, CheckCircle2 } from 'lucide-react';
import { AssistantIcon } from '../AssistantIcon';
import type { InterviewRecord } from '../../types';
import {
  applyTaxonomyNormalizations,
  proposeTaxonomyNormalizations,
} from '../../lib/adkotmCopilot';

interface NormalizeTagsModalProps {
  isOpen: boolean;
  onClose: () => void;
  records: InterviewRecord[];
  onApplyNormalizedRecords: (updatedRecords: InterviewRecord[]) => void;
}

export const NormalizeTagsModal: React.FC<NormalizeTagsModalProps> = ({
  isOpen,
  onClose,
  records,
  onApplyNormalizedRecords,
}) => {
  const proposals = useMemo(() => proposeTaxonomyNormalizations(records), [records]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  useEffect(() => {
    if (isOpen) {
      setSelectedIds(proposals.map((p) => p.id));
    }
  }, [isOpen, proposals]);

  if (!isOpen) return null;

  const toggleProposal = (id: string) => {
    setSelectedIds((prev) => {
      if (prev.includes(id)) {
        return prev.filter((item) => item !== id);
      }
      // Enforce mutual exclusion if two proposals ever reference the same recordId
      const target = proposals.find((p) => p.id === id);
      if (!target) return [...prev, id];
      const targetRecordSet = new Set(target.affectedRecordIds);
      const nonConflicting = prev.filter((existingId) => {
        const existing = proposals.find((p) => p.id === existingId);
        if (!existing) return true;
        return !existing.affectedRecordIds.some((rid) => targetRecordSet.has(rid));
      });
      return [...nonConflicting, id];
    });
  };

  const handleApply = () => {
    if (selectedIds.length === 0) return;
    const updated = applyTaxonomyNormalizations(records, proposals, selectedIds);
    onApplyNormalizedRecords(updated);
    onClose();
  };

  const modalContent = (
    <div
      className="fixed inset-0 z-[100] bg-[#2B3440]/20 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="normalize-tags-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="border-0 bg-white dark:bg-[#1A201D] rounded-3xl shadow-[0_2px_10px_-2px_rgba(30,36,33,0.06)] dark:shadow-[0_2px_12px_-2px_rgba(0,0,0,0.32)] w-full max-w-2xl overflow-hidden flex flex-col max-h-[85vh]">
        <div className="px-6 py-4 border-b border-[#E2E6E4] bg-[#F2F5F3] flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-2xl bg-[#EBF3FB] text-[#528BCA] border border-[#528BCA]/30 flex items-center justify-center shrink-0">
              <Tags className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 id="normalize-tags-title" className="font-heading text-lg font-bold text-[#1C1B1F] tracking-[-0.02em]">
                Normalize Cross-Interview Tags
              </h3>
              <p className="text-sm leading-relaxed text-[#444846]">
                Standardize fragmented Product [PP] labels across records while preserving granular Brands [PP1].
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close normalize tags modal"
            className="p-2 rounded-full text-[#444846] hover:text-[#1C1B1F] hover:bg-[#E2E6E4]/60 cursor-pointer transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-3 flex-1 bg-[#FDFCF8]">
          {proposals.length === 0 ? (
            <div className="py-10 text-center space-y-2">
              <div className="w-12 h-12 rounded-2xl bg-[#F2FBF8] border border-[#96D6C7] text-[#1E4D42] flex items-center justify-center mx-auto">
                <CheckCircle2 className="w-6 h-6" />
              </div>
              <p className="font-heading text-lg font-bold text-[#1C1B1F]">
                All Product [PP] tags are already standardized
              </p>
              <p className="text-sm leading-relaxed text-[#444846]">
                No fragmented brand-in-category labels waiting to merge
              </p>
              <p className="text-sm leading-relaxed text-[#57534E] max-w-sm mx-auto">
                No fragmented brand-in-category labels (such as Vitagen or Yakult inside PP) were detected across your decoded interviews.
              </p>
            </div>
          ) : (
            proposals.map((prop) => {
              const checked = selectedIds.includes(prop.id);
              const sampleBrands = Object.values(prop.preservedBrands).slice(0, 3);
              return (
                <label
                  key={prop.id}
                  className={`block p-4 rounded-2xl border-0 cursor-pointer transition-all ${
                    checked
                      ? 'bg-[#F2F7FC] dark:bg-[#222926] ring-2 ring-[#528BCA]/45 shadow-[0_1px_4px_rgba(30,36,33,0.04)] dark:shadow-[0_1px_6px_rgba(0,0,0,0.24)]'
                      : 'bg-[#F2F5F3] dark:bg-[#222926] shadow-[0_1px_4px_rgba(30,36,33,0.04)] dark:shadow-[0_1px_6px_rgba(0,0,0,0.24)] hover:bg-[#E7ECE9] dark:hover:bg-[#2A332F]'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleProposal(prop.id)}
                      className="mt-1 h-4 w-4 rounded border-[#C7CECA] accent-[#528BCA] focus:ring-[#528BCA] cursor-pointer"
                    />
                    <div className="flex-1 min-w-0 space-y-2">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-heading text-[13px] font-bold px-2.5 py-0.5 rounded-full bg-[#EBF3FB] text-[#234B78] border border-[#528BCA]/35">
                            {prop.field} Standardization
                          </span>
                          <span className="text-[13px] font-semibold text-[#444846] tabular-nums">
                            {prop.affectedRecordIds.length} interview{prop.affectedRecordIds.length > 1 ? 's' : ''}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 flex-wrap text-[13px]">
                        <div className="flex flex-wrap gap-1.5">
                          {prop.originalValues.map((orig) => (
                            <span
                              key={orig}
                              className="px-2.5 py-0.5 rounded-full bg-[#F2F5F3] text-[#444846] line-through border border-[#E2E6E4]"
                            >
                              {orig}
                            </span>
                          ))}
                        </div>
                        <ArrowRight className="w-3.5 h-3.5 text-[#528BCA] shrink-0" />
                        <span className="px-2.5 py-0.5 rounded-full bg-[#F2FBF8] text-[#1E4D42] font-bold border border-[#96D6C7]">
                          PP: {prop.normalizedValue}
                        </span>
                      </div>

                      {sampleBrands.length > 0 && (
                        <p className="text-sm leading-relaxed text-[#444846]">
                          Preserved in <span className="font-semibold text-[#1C1B1F]">PP1 (Brands)</span>: {sampleBrands.join(' · ')}
                        </p>
                      )}

                      <p className="text-[13px] leading-relaxed text-[#57534E]">
                        Affected: {prop.affectedFileNames.slice(0, 4).join(', ')}
                        {prop.affectedFileNames.length > 4 ? ` +${prop.affectedFileNames.length - 4} more` : ''}
                      </p>
                    </div>
                  </div>
                </label>
              );
            })
          )}
        </div>

        <div className="px-6 py-3.5 border-t border-[#E2E6E4] bg-[#F2F5F3] flex items-center justify-between gap-3">
          <span className="text-[13px] text-[#444846] tabular-nums">
            {proposals.length > 0
              ? `${selectedIds.length} of ${proposals.length} merge${proposals.length > 1 ? 's' : ''} selected`
              : 'Up to date'}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-full text-[13px] font-semibold text-[#444846] hover:bg-[#E2E6E4]/60 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
            >
              Cancel
            </button>
            {proposals.length > 0 && (
              <button
                type="button"
                disabled={selectedIds.length === 0}
                onClick={handleApply}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full font-heading text-sm font-bold bg-[#528BCA] hover:bg-[#3F78B5] disabled:opacity-50 text-white shadow-xs cursor-pointer whitespace-nowrap shrink-0 tabular-nums transition-colors"
              >
                <AssistantIcon className="w-4 h-4" />
                Apply Selected ({selectedIds.length})
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
};
