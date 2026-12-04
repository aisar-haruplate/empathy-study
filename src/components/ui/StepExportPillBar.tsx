import React, { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  ImageDown,
  Loader2,
  Printer,
  Send,
} from 'lucide-react';

interface StepExportPillBarProps {
  label: string;
  disabled?: boolean;
  onExportRdStudio?: () => Promise<string | void>;
  onExportSheets: () => void | Promise<void>;
  onExportWord: () => Promise<void>;
  onExportPdf: () => Promise<void>;
  onExportChartsZip: () => Promise<number>;
}

export const StepExportPillBar: React.FC<StepExportPillBarProps> = ({
  label,
  disabled = false,
  onExportRdStudio,
  onExportSheets,
  onExportWord,
  onExportPdf,
  onExportChartsZip,
}) => {
  const [busy, setBusy] = useState<'rd' | 'xlsx' | 'docx' | 'pdf' | 'charts' | null>(null);
  const [toast, setToast] = useState<{ kind: 'success' | 'error'; message: string } | null>(null);

  const flash = (kind: 'success' | 'error', message: string) => {
    setToast({ kind, message });
    window.setTimeout(() => setToast(null), kind === 'error' ? 5000 : 3600);
  };

  const runAction = async (
    kind: 'rd' | 'xlsx' | 'docx' | 'pdf' | 'charts',
    fn: () => Promise<string>
  ) => {
    setBusy(kind);
    try {
      const msg = await fn();
      flash('success', msg);
    } catch (err: any) {
      console.error(`[${label} Export Error] (${kind}):`, err);
      flash('error', err?.message || `Failed to export ${kind.toUpperCase()}. Please retry.`);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="flex flex-col items-start gap-1.5 max-w-full">
      <div className="flex flex-wrap items-center gap-2 rounded-2xl xl:rounded-full glass-bento-card px-2.5 py-1.5">
        <span className="inline-flex items-center gap-1.5 px-2 py-1 text-xs font-semibold text-[#64748B] dark:text-[#94A3B8]! whitespace-nowrap shrink-0">
          <Download className="w-3.5 h-3.5 text-[#528BCA] shrink-0" />
          {label}:
        </span>
        <div className="flex flex-wrap items-center gap-1.5">
        {onExportRdStudio && (
          <button
            type="button"
            disabled={disabled || busy !== null}
            onClick={() =>
              runAction('rd', async () => {
                const customMsg = await onExportRdStudio();
                return customMsg || 'Downloaded haruplate-rd-study.json';
              })
            }
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 min-h-[34px] rounded-full text-xs font-semibold border-0 bg-[#528BCA] hover:bg-[#3F78B5] text-white dark:bg-[#22d3ee]! dark:text-[#0a0a0c]! dark:hover:opacity-90 disabled:opacity-40 cursor-pointer transition-colors whitespace-nowrap shrink-0 shadow-xs"
          >
            {busy === 'rd' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
            ) : (
              <Send className="w-3.5 h-3.5 shrink-0" />
            )}
            {busy === 'rd' ? 'Sending...' : 'Send to R&D Studio'}
          </button>
        )}
        <button
          type="button"
          disabled={disabled || busy !== null}
          onClick={() =>
            runAction('xlsx', async () => {
              await onExportSheets();
              return 'Downloaded Excel workbook (.xlsx)';
            })
          }
          className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] rounded-full text-xs font-semibold border-0 text-[#047857] hover:bg-[#ECFDF5] dark:text-[#34D399]! dark:hover:bg-[#10B981]/15! disabled:opacity-40 cursor-pointer transition-colors whitespace-nowrap shrink-0"
        >
          {busy === 'xlsx' ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
          ) : (
            <FileSpreadsheet className="w-3.5 h-3.5 shrink-0" />
          )}
          {busy === 'xlsx' ? 'Building...' : 'Sheets (.xlsx)'}
        </button>
        <button
          type="button"
          disabled={disabled || busy !== null}
          onClick={() =>
            runAction('docx', async () => {
              await onExportWord();
              return 'Downloaded Word report (.docx)';
            })
          }
          className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] rounded-full text-xs font-semibold border-0 text-[#356399] hover:bg-[#EAF1FA] dark:text-[#7FB3EB]! dark:hover:bg-[#528BCA]/20! disabled:opacity-40 cursor-pointer transition-colors whitespace-nowrap shrink-0"
        >
          {busy === 'docx' ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
          ) : (
            <FileText className="w-3.5 h-3.5 shrink-0" />
          )}
          {busy === 'docx' ? 'Exporting...' : 'Word (.docx)'}
        </button>
        <button
          type="button"
          disabled={disabled || busy !== null}
          onClick={() =>
            runAction('pdf', async () => {
              await onExportPdf();
              return 'Downloaded PDF report (.pdf)';
            })
          }
          className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] rounded-full text-xs font-semibold border-0 text-[#8F6D0A] hover:bg-[#FDF7E2] dark:text-[#F7D147]! dark:hover:bg-[#F7D147]/15! disabled:opacity-40 cursor-pointer transition-colors whitespace-nowrap shrink-0"
        >
          {busy === 'pdf' ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
          ) : (
            <Printer className="w-3.5 h-3.5 shrink-0" />
          )}
          {busy === 'pdf' ? 'Exporting...' : 'PDF'}
        </button>
        <button
          type="button"
          disabled={disabled || busy !== null}
          onClick={() =>
            runAction('charts', async () => {
              const count = await onExportChartsZip();
              return count > 0 ? `Downloaded ${count} charts (.zip)` : 'No charts ready to export';
            })
          }
          className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] rounded-full text-xs font-semibold border-0 text-[#528BCA] hover:bg-[#EAF1FA] dark:text-[#7FB3EB]! dark:hover:bg-[#528BCA]/20! disabled:opacity-40 cursor-pointer transition-colors whitespace-nowrap shrink-0"
        >
          {busy === 'charts' ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
          ) : (
            <ImageDown className="w-3.5 h-3.5 shrink-0" />
          )}
          {busy === 'charts' ? 'Zipping...' : 'Charts (.png)'}
        </button>
        </div>
      </div>
      {toast && (
        <span
          className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full border-0 text-[11px] font-semibold ${
            toast.kind === 'error'
              ? 'bg-[#FBECEB] text-[#A64B46] dark:bg-[#ef4444]/15! dark:text-[#f87171]!'
              : 'bg-[#E8F6F2] text-[#2F7A6B] dark:bg-[#4ade80]/15! dark:text-[#4ade80]!'
          }`}
        >
          {toast.kind === 'error' ? (
            <AlertCircle className="w-3.5 h-3.5" />
          ) : (
            <CheckCircle2 className="w-3.5 h-3.5" />
          )}
          {toast.message}
        </span>
      )}
    </div>
  );
};
