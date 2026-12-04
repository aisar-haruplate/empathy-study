import React, { useState } from 'react';
import { Download, FileSpreadsheet, FileText, ImageDown, Printer } from 'lucide-react';
import type { InterviewRecord } from '../../types';
import {
  exportAllStudyChartsZip,
  exportCompleteStudyToSheets,
  exportCompleteStudyToWordDocx,
  openCompleteStudyPdfReport,
} from '../../lib/unifiedExport';
import { isHumanVerifiedRecord } from '../../lib/adkotmCopilot';

interface GlobalExportStudyBarProps {
  records: InterviewRecord[];
}

export const GlobalExportStudyBar: React.FC<GlobalExportStudyBarProps> = ({ records }) => {
  const [busyFormat, setBusyFormat] = useState<'docx' | 'pdf' | 'charts' | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const verifiedCount = records.filter(isHumanVerifiedRecord).length;
  const hasAnyRecords = records.length > 0;

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 3200);
  };

  const handleSheets = () => {
    try {
      exportCompleteStudyToSheets(records);
      showToast('Downloaded complete 6-tab Study Workbook (.xlsx)');
    } catch (err: any) {
      showToast(`Export error: ${err?.message || 'Failed to build Excel workbook'}`);
    }
  };

  const handleWord = async () => {
    setBusyFormat('docx');
    try {
      await exportCompleteStudyToWordDocx(records);
      showToast('Downloaded complete Study Report (.docx)');
    } catch (err: any) {
      showToast(`Export error: ${err?.message || 'Failed to build Word report'}`);
    } finally {
      setBusyFormat(null);
    }
  };

  const handlePdf = async () => {
    setBusyFormat('pdf');
    try {
      await openCompleteStudyPdfReport(records);
    } catch (err: any) {
      showToast(`Export error: ${err?.message || 'Failed to open PDF report'}`);
    } finally {
      setBusyFormat(null);
    }
  };

  const handleChartsZip = async () => {
    setBusyFormat('charts');
    try {
      const count = await exportAllStudyChartsZip(records);
      showToast(
        count > 0
          ? `Downloaded ${count} charts (.zip)`
          : 'Verify at least one interview in Step 3 to export study charts'
      );
    } catch (err: any) {
      showToast(`Export error: ${err?.message || 'Failed to zip charts'}`);
    } finally {
      setBusyFormat(null);
    }
  };

  return (
    <div className="mb-5 flex flex-wrap items-center justify-between gap-2.5">
      {toast ? (
        <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full border-0 bg-[#E8F6F2] text-[#2F7A6B] dark:bg-[#4ade80]/15! dark:text-[#4ade80]! text-xs font-semibold">
          {toast}
        </div>
      ) : (
        <div className="text-xs font-medium text-[#64748B] tabular-nums">
          Complete Study Package · {records.length} interview{records.length === 1 ? '' : 's'} ({verifiedCount} verified)
        </div>
      )}

      <div className="inline-flex flex-wrap items-center gap-1 rounded-full border-0 bg-white dark:bg-[#1A201D] p-1 shadow-[0_2px_10px_-2px_rgba(30,36,33,0.06)] dark:shadow-[0_2px_12px_-2px_rgba(0,0,0,0.32)] ml-auto">
        <span className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-semibold text-[#64748B] whitespace-nowrap">
          <Download className="w-3.5 h-3.5 text-[#528BCA]" />
          Export Study:
        </span>
        <button
          type="button"
          disabled={!hasAnyRecords || busyFormat !== null}
          onClick={handleSheets}
          title="Download one complete 6-tab Master Workbook (.xlsx) across Steps 1–4 & Empathy Maps"
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border-0 text-[#2F7A6B] hover:bg-[#E8F6F2] dark:text-[#96D6C7]! dark:hover:bg-[#4FA896]/18! disabled:opacity-40 cursor-pointer transition-colors whitespace-nowrap"
        >
          <FileSpreadsheet className="w-3.5 h-3.5" />
          Sheets (.xlsx)
        </button>
        <button
          type="button"
          disabled={!hasAnyRecords || busyFormat !== null}
          onClick={handleWord}
          title="Download one complete Executive Research Report (.docx) with embedded charts & transcripts"
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border-0 text-[#356399] hover:bg-[#EAF1FA] dark:text-[#7FB3EB]! dark:hover:bg-[#528BCA]/20! disabled:opacity-40 cursor-pointer transition-colors whitespace-nowrap"
        >
          <FileText className="w-3.5 h-3.5" />
          {busyFormat === 'docx' ? 'Building...' : 'Word (.docx)'}
        </button>
        <button
          type="button"
          disabled={!hasAnyRecords || busyFormat !== null}
          onClick={handlePdf}
          title="Open one complete print-ready Executive Research Report (PDF)"
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border-0 text-[#8F6D0A] hover:bg-[#FDF7E2] dark:text-[#F7D147]! dark:hover:bg-[#F7D147]/15! disabled:opacity-40 cursor-pointer transition-colors whitespace-nowrap"
        >
          <Printer className="w-3.5 h-3.5" />
          {busyFormat === 'pdf' ? 'Preparing...' : 'PDF'}
        </button>
        <button
          type="button"
          disabled={verifiedCount === 0 || busyFormat !== null}
          onClick={handleChartsZip}
          title="Download all Google Sheets-style study chart PNGs bundled in one .zip archive"
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border-0 text-[#528BCA] hover:bg-[#EAF1FA] dark:text-[#7FB3EB]! dark:hover:bg-[#528BCA]/20! disabled:opacity-40 cursor-pointer transition-colors whitespace-nowrap"
        >
          <ImageDown className="w-3.5 h-3.5" />
          {busyFormat === 'charts' ? 'Zipping...' : 'Charts (.png)'}
        </button>
      </div>
    </div>
  );
};
