import React, { useState } from 'react';
import { AlertCircle, CheckCircle2, Download, FileSpreadsheet, FileText, ImageDown, Loader2, Printer } from 'lucide-react';

interface StepExportPillBarProps {
  label: string;
  disabled?: boolean;
  onExportSheets: () => void | Promise<void>;
  onExportWord: () => Promise<void>;
  onExportPdf: () => Promise<void>;
  onExportChartsZip: () => Promise<number>;
}

export const StepExportPillBar: React.FC<StepExportPillBarProps> = ({
  label,
  disabled = false,
  onExportSheets,
  onExportWord,
  onExportPdf,
  onExportChartsZip,
}) => {
  const [busy, setBusy] = useState<'xlsx' | 'docx' | 'pdf' | 'charts' | null>(null);
  const [toast, setToast] = useState<{ kind: 'success' | 'error'; message: string } | null>(null);

  const flash = (kind: 'success' | 'error', message: string) => {
    setToast({ kind, message });
    window.setTimeout(() => setToast(null), kind === 'error' ? 5000 : 3200);
  };

  const runAction = async (
    kind: 'xlsx' | 'docx' | 'pdf' | 'charts',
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
    <div className="flex flex-col items-stretch sm:items-start lg:items-end gap-1.5 w-full sm:w-auto shrink-0">
      <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-1.5 sm:gap-1 rounded-2xl sm:rounded-full border-0 bg-white dark:bg-[#1A201D] p-2 sm:p-1 shadow-[0_2px_10px_-2px_rgba(30,36,33,0.06)] dark:shadow-[0_2px_12px_-2px_rgba(0,0,0,0.32)]">
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold text-[#64748B] whitespace-nowrap">
          <Download className="w-3.5 h-3.5 text-[#528BCA]" />
          {label}:
        </span>
        <div className="flex flex-wrap items-center gap-1.5 sm:gap-1">
        <button
          type="button"
          disabled={disabled || busy !== null}
          onClick={() =>
            runAction('xlsx', async () => {
              await onExportSheets();
              return 'Downloaded Excel workbook (.xlsx)';
            })
          }
          className="inline-flex items-center gap-1 px-3 py-2 sm:py-1.5 min-h-[40px] sm:min-h-[32px] rounded-full text-xs font-semibold border-0 text-[#2F7A6B] hover:bg-[#E8F6F2] dark:text-[#96D6C7]! dark:hover:bg-[#4FA896]/18! disabled:opacity-40 cursor-pointer transition-colors whitespace-nowrap"
        >
          {busy === 'xlsx' ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <FileSpreadsheet className="w-3.5 h-3.5" />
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
          className="inline-flex items-center gap-1 px-3 py-2 sm:py-1.5 min-h-[40px] sm:min-h-[32px] rounded-full text-xs font-semibold border-0 text-[#356399] hover:bg-[#EAF1FA] dark:text-[#7FB3EB]! dark:hover:bg-[#528BCA]/20! disabled:opacity-40 cursor-pointer transition-colors whitespace-nowrap"
        >
          {busy === 'docx' ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <FileText className="w-3.5 h-3.5" />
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
          className="inline-flex items-center gap-1 px-3 py-2 sm:py-1.5 min-h-[40px] sm:min-h-[32px] rounded-full text-xs font-semibold border-0 text-[#8F6D0A] hover:bg-[#FDF7E2] dark:text-[#F7D147]! dark:hover:bg-[#F7D147]/15! disabled:opacity-40 cursor-pointer transition-colors whitespace-nowrap"
        >
          {busy === 'pdf' ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Printer className="w-3.5 h-3.5" />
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
          className="inline-flex items-center gap-1 px-3 py-2 sm:py-1.5 min-h-[40px] sm:min-h-[32px] rounded-full text-xs font-semibold border-0 text-[#528BCA] hover:bg-[#EAF1FA] dark:text-[#7FB3EB]! dark:hover:bg-[#528BCA]/20! disabled:opacity-40 cursor-pointer transition-colors whitespace-nowrap"
        >
          {busy === 'charts' ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <ImageDown className="w-3.5 h-3.5" />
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
