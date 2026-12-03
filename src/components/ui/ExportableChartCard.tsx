import React, { useRef, useState } from 'react';
import { Check, Copy, Download } from 'lucide-react';
import {
  copyElementImageToClipboard,
  downloadChartAsPng,
} from '../../lib/chartExport';
import {
  copyStandardChartToClipboard,
  downloadStandardChartPng,
  type StandardChartSpec,
} from '../../lib/sheetsChartExport';

interface ChartExportActionsProps {
  getTarget?: () => HTMLElement | null;
  chartSpec?: StandardChartSpec | (() => StandardChartSpec);
  exportName: string;
  compact?: boolean;
}

/**
 * Borderless Copy-to-Clipboard + Download PNG action pair for every chart card.
 * - When `chartSpec` is provided: renders a clean Google Sheets / Excel-style Chart.js 2x PNG
 * - Otherwise (e.g., Empathy Map & Awareness Branching Tree diagram): exports clean DOM/SVG PNG
 */
export const ChartExportActions: React.FC<ChartExportActionsProps> = ({
  getTarget,
  chartSpec,
  exportName,
  compact = false,
}) => {
  const [copyState, setCopyState] = useState<'idle' | 'copying' | 'copied' | 'fallback'>('idle');
  const [savingPng, setSavingPng] = useState(false);

  const resolveSpec = (): StandardChartSpec | null =>
    typeof chartSpec === 'function' ? chartSpec() : chartSpec || null;

  const handleCopy = async () => {
    setCopyState('copying');
    const spec = resolveSpec();
    const result = spec
      ? await copyStandardChartToClipboard(spec, exportName)
      : await copyElementImageToClipboard(getTarget?.() || null, exportName);

    if (result === 'copied') {
      setCopyState('copied');
      window.setTimeout(() => setCopyState('idle'), 2000);
    } else if (result === 'downloaded_fallback') {
      setCopyState('fallback');
      window.setTimeout(() => setCopyState('idle'), 2400);
    } else {
      setCopyState('idle');
    }
  };

  const handleDownload = async () => {
    setSavingPng(true);
    const spec = resolveSpec();
    if (spec) {
      await downloadStandardChartPng(spec, exportName);
    } else {
      await downloadChartAsPng(getTarget?.() || null, exportName);
    }
    setSavingPng(false);
  };

  const isCopied = copyState === 'copied' || copyState === 'fallback';

  return (
    <div className="inline-flex items-center gap-1 shrink-0" data-export-ignore="true">
      <button
        type="button"
        onClick={handleCopy}
        disabled={copyState === 'copying'}
        title={
          copyState === 'copied'
            ? 'Copied!'
            : copyState === 'fallback'
            ? 'Clipboard blocked — saved PNG instead'
            : 'Copy chart image to clipboard'
        }
        aria-label="Copy chart image to clipboard"
        className={`inline-flex items-center justify-center gap-1 rounded-full border-0 cursor-pointer transition-colors shrink-0 h-8 px-2.5 text-xs font-medium ${
          isCopied
            ? 'bg-[#E8F6F2] text-[#2F7A6B] dark:bg-[#4ade80]/15! dark:text-[#4ade80]!'
            : 'bg-[#F2F5F3] text-[#444846] hover:bg-[#EAF1FA] hover:text-[#528BCA] dark:bg-white/[0.06]! dark:text-[#94A3B8]! dark:hover:text-[#7FB3EB]!'
        }`}
      >
        {isCopied ? (
          <>
            <Check className="w-3.5 h-3.5" />
            <span>{copyState === 'fallback' ? 'Saved PNG' : 'Copied'}</span>
          </>
        ) : (
          <>
            <Copy className={`w-3.5 h-3.5 ${copyState === 'copying' ? 'animate-pulse' : ''}`} />
            {!compact && <span>Copy</span>}
          </>
        )}
      </button>

      <button
        type="button"
        onClick={handleDownload}
        disabled={savingPng}
        title="Download PNG image"
        aria-label="Download PNG image"
        className="inline-flex items-center justify-center w-8 h-8 rounded-full border-0 bg-[#F2F5F3] text-[#444846] hover:bg-[#EAF1FA] hover:text-[#528BCA] dark:bg-white/[0.06]! dark:text-[#94A3B8]! dark:hover:text-[#7FB3EB]! cursor-pointer transition-colors shrink-0"
      >
        <Download className={`w-3.5 h-3.5 ${savingPng ? 'animate-pulse' : ''}`} />
      </button>
    </div>
  );
};

interface ChartPngButtonProps {
  onClick?: () => void;
  getTarget?: () => HTMLElement | null;
  chartSpec?: StandardChartSpec | (() => StandardChartSpec);
  exportName?: string;
  saving?: boolean;
  label?: string;
  title?: string;
}

export const ChartPngButton: React.FC<ChartPngButtonProps> = ({
  onClick,
  getTarget,
  chartSpec,
  exportName = 'chart',
  saving = false,
  title = 'Download PNG image',
}) => {
  if (chartSpec || getTarget) {
    return (
      <ChartExportActions
        getTarget={getTarget}
        chartSpec={chartSpec}
        exportName={exportName}
        compact
      />
    );
  }
  return (
    <button
      type="button"
      data-export-ignore="true"
      onClick={onClick}
      title={title}
      aria-label={title}
      className="inline-flex items-center justify-center w-8 h-8 rounded-full border-0 bg-[#F2F5F3] text-[#444846] hover:bg-[#EAF1FA] hover:text-[#528BCA] dark:bg-white/[0.06]! dark:text-[#94A3B8]! dark:hover:text-[#7FB3EB]! cursor-pointer transition-colors shrink-0"
    >
      <Download className={`w-3.5 h-3.5 ${saving ? 'animate-pulse' : ''}`} />
    </button>
  );
};

interface ExportableChartCardProps {
  exportName: string;
  className?: string;
  children: (helpers: {
    exportPng: () => Promise<void>;
    copyPng: () => Promise<'copied' | 'downloaded_fallback' | 'failed'>;
    savingPng: boolean;
  }) => React.ReactNode;
}

export const ExportableChartCard: React.FC<ExportableChartCardProps> = ({
  exportName,
  className = '',
  children,
}) => {
  const ref = useRef<HTMLDivElement>(null);
  const [savingPng, setSavingPng] = useState(false);

  const exportPng = async () => {
    setSavingPng(true);
    await downloadChartAsPng(ref.current, exportName);
    setSavingPng(false);
  };

  const copyPng = () => copyElementImageToClipboard(ref.current, exportName);

  return (
    <div
      ref={ref}
      data-exportable-chart="true"
      data-export-name={exportName}
      className={className}
    >
      {children({ exportPng, copyPng, savingPng })}
    </div>
  );
};
