import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import {
  History,
  RotateCcw,
  CheckCircle2,
  X,
} from 'lucide-react';
import { AiVersionHistoryItem } from '../../types';

interface VersionControlModalProps {
  isOpen: boolean;
  onClose: () => void;
  history: AiVersionHistoryItem[];
  onRevert: (versionId: string) => void;
}

export const VersionControlModal: React.FC<VersionControlModalProps> = ({
  isOpen,
  onClose,
  history,
  onRevert,
}) => {
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const activeChanges = history.filter((h) => !h.reverted);
  const revertedChanges = history.filter((h) => h.reverted);

  const formatTime = (ts: number) => {
    const diff = Date.now() - ts;
    if (diff < 60000) return 'Just now';
    if (diff < 3600000) return `${Math.floor(diff / 60000)}m ago`;
    if (diff < 86400000) return `${Math.floor(diff / 3600000)}h ago`;
    return new Date(ts).toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  const modalContent = (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center p-3 sm:p-4 bg-[#2B3440]/20 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white dark:bg-[#14161B]! border border-slate-900/[0.08] dark:border-white/[0.1]! rounded-2xl shadow-2xl w-full max-w-xl max-h-[85vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-900/[0.08] dark:border-white/[0.08]! bg-[#F5F4EF] dark:bg-white/[0.03]! flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-2xl bg-[#EEF4FB] border border-[#528BCA]/35 text-[#528BCA] flex items-center justify-center shadow-2xs shrink-0">
              <History className="w-4 h-4" />
            </div>
            <div>
              <h3 className="font-heading text-lg font-bold text-[#1C1B1F] tracking-[-0.02em] flex items-center gap-2 flex-wrap">
                <span>Version History &amp; Revert</span>
                <span className="text-[13px] font-bold px-2.5 py-0.5 rounded-full bg-[#F2FBF8] text-[#1E4D42] border border-[#96D6C7] tabular-nums">
                  {activeChanges.length} Active
                </span>
              </h3>
              <p className="text-sm leading-relaxed text-[#444846]">
                Audit snapshots and revert formulas or Copilot changes (auto-saves a pre-revert backup)
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close version control modal"
            className="p-2 text-[#444846] hover:text-[#1C1B1F] rounded-full hover:bg-[#E2E6E4]/60 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Content list */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {history.length === 0 ? (
            <div className="py-12 text-center space-y-2">
              <div className="w-12 h-12 rounded-2xl bg-[#F2F5F3] border border-[#E2E6E4] text-[#57534E] flex items-center justify-center mx-auto mb-2">
                <History className="w-6 h-6" />
              </div>
              <p className="font-heading text-lg font-bold text-[#1C1B1F]">No modifications recorded yet</p>
              <p className="text-sm leading-relaxed text-[#444846]">
                Every formula, weight, and Copilot snapshot lands here
              </p>
              <p className="text-sm leading-relaxed text-[#57534E] mt-1 max-w-xs mx-auto">
                When you create or apply a Step 4 formula via Chat or Step 4, timestamped snapshots will be logged here with 1-click revert.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {history.map((item) => {
                const isReverted = !!item.reverted;
                const actionLabel =
                  item.actionType === 'backup_before_revert'
                    ? 'Pre-Revert Backup'
                    : item.actionType === 'edit_formula'
                    ? 'Formula Updated'
                    : item.actionType === 'add_formula'
                    ? 'Step 4 Formula'
                    : 'Dynamic Chart';
                return (
                  <div
                    key={item.id}
                    className={`p-4 rounded-2xl border-0 transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                      isReverted
                        ? 'bg-[#F2F5F3] dark:bg-[#222926] shadow-[0_1px_4px_rgba(30,36,33,0.04)] dark:shadow-[0_1px_6px_rgba(0,0,0,0.24)] opacity-65'
                        : 'bg-white dark:bg-[#1A201D] shadow-[0_2px_10px_-2px_rgba(30,36,33,0.06)] dark:shadow-[0_2px_12px_-2px_rgba(0,0,0,0.32)] ring-1 ring-[#96D6C7]/45'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span
                          className={`text-xs font-bold px-2.5 py-0.5 rounded-full ${
                            isReverted
                              ? 'bg-[#E7ECE9] text-[#57534E]'
                              : item.actionType === 'backup_before_revert'
                              ? 'bg-[#EEF4FB] text-[#234B78] border border-[#528BCA]/35'
                              : 'bg-[#F2FBF8] text-[#1E4D42] border border-[#96D6C7]'
                          }`}
                        >
                          {actionLabel}
                        </span>
                        <span className="font-heading text-sm font-bold text-[#1C1B1F] truncate">
                          {item.title}
                        </span>
                        <span className="text-xs text-[#57534E] tabular-nums">
                          {formatTime(item.timestamp)}
                        </span>
                      </div>

                      <p className="text-sm text-[#444846] mt-1 leading-relaxed">
                        {item.description}
                      </p>

                      {isReverted && item.revertedAt && (
                        <p className="text-xs text-[#57534E] mt-1 flex items-center gap-1 italic tabular-nums">
                          <span>Reverted {formatTime(item.revertedAt)}</span>
                        </p>
                      )}
                    </div>

                    <div className="shrink-0 flex items-center gap-2">
                      {isReverted ? (
                        <span className="px-3 py-1 rounded-full text-xs font-semibold bg-[#F2F5F3] text-[#57534E] border border-[#E2E6E4] flex items-center gap-1 whitespace-nowrap shrink-0">
                          <CheckCircle2 className="w-3.5 h-3.5 text-[#57534E]" />
                          <span>Reverted</span>
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onRevert(item.id)}
                          className="border-0 inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-bold bg-[#FDF4F3] hover:bg-[#F6BEBA]/45 text-[#7A3A36] transition-all cursor-pointer whitespace-nowrap shrink-0 shadow-[0_1px_4px_rgba(30,36,33,0.08)] dark:shadow-[0_1px_5px_rgba(0,0,0,0.28)]"
                          title="Revert to this version (auto-saves a pre-revert backup)"
                        >
                          <RotateCcw className="w-3.5 h-3.5 text-[#D97A75]" />
                          <span>Revert to This Version</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-3.5 border-t border-[#E2E6E4] bg-[#F2F5F3] flex items-center justify-between text-[13px] text-[#444846] shrink-0">
          <span className="tabular-nums">{history.length} total snapshot(s) logged</span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-full text-[13px] font-semibold text-[#1C1B1F] hover:bg-[#E2E6E4]/60 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
};
