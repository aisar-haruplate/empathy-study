import React, { useState, useMemo, useEffect } from 'react';
import { AnimatePresence } from 'framer-motion';
import {
  Sparkles,
  CheckCircle2,
  Table as TableIcon,
  PieChart as PieIcon,
  Info,
  MapPin,
  BarChart3,
  Edit3,
  Download,
  Trash2,
  ArrowRight,
  Search,
  LayoutPanelLeft,
  AlertTriangle,
  X,
} from 'lucide-react';
import type { InterviewRecord, ADKOTMDecode, InterviewReviewStatus } from '../../types';
import { DecodeCrudModal } from '../review/DecodeCrudModal';
import { KlangValleyMap } from './KlangValleyMap';
import { AdkotmDistributionView } from './AdkotmDistributionView';
import { DecodeAnalyticsView } from './DecodeAnalyticsView';
import { Step3ReviewWorkspace } from '../review/Step3ReviewWorkspace';
import { NormalizeTagsModal } from '../review/NormalizeTagsModal';
import { exportStep3ChartsZip } from '../../lib/unifiedExport';
import { exportStep3ExcelWithCharts } from '../../lib/step3Export';
import { exportStep3DocxReport, exportStep3PdfReport } from '../../lib/documentExports';
import { StepExportPillBar } from '../ui/StepExportPillBar';
import { SlidingPillTabs } from '../ui/SlidingPillTabs';
import { useSlidingTabIndicator } from '../ui/useSlidingTabIndicator';
import { BentoTabPanel, GlassShimmerCard } from '../ui/BentoMotion';
import { loadCustomCodingRules } from '../../lib/adkotmUtils';
import { isAnalysisEligibleRecord } from '../../lib/recordEligibility';
import { segmentTranscriptParticipants } from '../../lib/participantSegmentation';
import {
  computeReviewProgress,
  isHumanVerifiedRecord,
  proposeTaxonomyNormalizations,
  stripRecordingExtension,
} from '../../lib/adkotmCopilot';

const ThemeInsightsIcon: React.FC<{ className?: string }> = ({ className = 'w-[18px] h-[18px]' }) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={1.75}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
  >
    {/* Radiating light rays */}
    <path d="M12 1.75v1.75" />
    <path d="M4.75 4.75l1.25 1.25" />
    <path d="M19.25 4.75l-1.25 1.25" />
    <path d="M2.25 11.5h1.75" />
    <path d="M20 11.5h1.75" />
    {/* Lightbulb outline & base */}
    <path d="M8.75 17.25c-.55-.85-2.5-2.3-2.5-5.75a5.75 5.75 0 1 1 11.5 0c0 3.45-1.95 4.9-2.5 5.75" />
    <path d="M9.5 19.75h5" />
    <path d="M10.25 22h3.5" />
    {/* Magnifying glass ring & handle inside bulb */}
    <circle cx="11.5" cy="11.25" r="2.75" />
    <path d="M13.5 13.25l1.75 1.75" />
    {/* Person silhouette centered inside magnifying glass */}
    <circle cx="11.5" cy="10.45" r="0.8" />
    <path d="M10.1 12.65a1.55 1.55 0 0 1 2.8 0" />
  </svg>
);

interface Module3DecodeAnalysisProps {
  records: InterviewRecord[];
  onUpdateRecord: (updated: InterviewRecord) => void;
  onBatchUpdateRecords?: (records: InterviewRecord[]) => void;
  onAddRecord?: (newRecord: InterviewRecord) => void;
  onDeleteRecord?: (id: string) => void;
  safePostJson: <T = any>(url: string, payload: any, options?: { timeoutMs?: number }) => Promise<T>;
  onProceedToNext?: () => void;
  onOpenAiAssistant?: () => void;
  onSelectedRecordChange?: (recordId: string | null) => void;
}

export const Module3DecodeAnalysis: React.FC<Module3DecodeAnalysisProps> = ({
  records,
  onUpdateRecord,
  onBatchUpdateRecords,
  onAddRecord,
  onDeleteRecord,
  safePostJson,
  onProceedToNext,
  onSelectedRecordChange,
}) => {
  // Primary Step 3 mode switch: Review Workspace (default) vs Analytics & Summary
  const [workspaceMode, setWorkspaceMode] = useState<'review' | 'analytics'>('review');
  const [analyticsTab, setAnalyticsTab] = useState<'distribution' | 'analytics' | 'table' | 'map'>('distribution');
  const {
    containerRef: folderTabsRef,
    setTabRef: setFolderTabRef,
    rect: folderIndicator,
    animated: folderAnimated,
  } = useSlidingTabIndicator<'distribution' | 'analytics' | 'table' | 'map'>(analyticsTab, 4);

  const [decodingId, setDecodingId] = useState<string | null>(null);
  const [isBatchDecoding, setIsBatchDecoding] = useState(false);
  const [decodeError, setDecodeError] = useState<string | null>(null);
  const [tableSearch, setTableSearch] = useState('');
  const [tableSort, setTableSort] = useState<{
    column: 'participant' | 'FR' | 'AW' | 'PP';
    dir: 'asc' | 'desc';
  } | null>(null);

  const toggleTableSort = (column: 'participant' | 'FR' | 'AW' | 'PP') => {
    setTableSort((prev) => {
      if (!prev || prev.column !== column) return { column, dir: 'asc' };
      if (prev.dir === 'asc') return { column, dir: 'desc' };
      return null;
    });
  };

  // Modals
  const [isCrudModalOpen, setIsCrudModalOpen] = useState(false);
  const [crudRecordToEdit, setCrudRecordToEdit] = useState<InterviewRecord | null>(null);
  const [isNormalizeModalOpen, setIsNormalizeModalOpen] = useState(false);

  // Study participants (excluding metadata-only docs)
  const eligibleRecords = useMemo(
    () => records.filter(isAnalysisEligibleRecord),
    [records]
  );

  // Strictly Human Verified records feed Analytics, Summary Tables, Exports, and Step 4
  const verifiedRecords = useMemo(
    () => eligibleRecords.filter(isHumanVerifiedRecord),
    [eligibleRecords]
  );

  const pendingReviewCount = useMemo(
    () =>
      eligibleRecords.filter((r) => computeReviewProgress(r).status === 'needs_review').length,
    [eligibleRecords]
  );

  const normalizationProposalsCount = useMemo(
    () => proposeTaxonomyNormalizations(eligibleRecords).length,
    [eligibleRecords]
  );

  const [selectedRecordId, setSelectedRecordId] = useState<string | null>(
    eligibleRecords[0]?.id || null
  );

  useEffect(() => {
    if (eligibleRecords.length === 0) {
      if (selectedRecordId !== null) setSelectedRecordId(null);
      return;
    }
    if (!selectedRecordId || !eligibleRecords.some((r) => r.id === selectedRecordId)) {
      setSelectedRecordId(eligibleRecords[0].id);
    }
  }, [eligibleRecords, selectedRecordId]);

  useEffect(() => {
    onSelectedRecordChange?.(selectedRecordId);
  }, [selectedRecordId, onSelectedRecordChange]);

  const filteredTableRecords = useMemo(() => {
    const filtered = verifiedRecords.filter((r) => {
      if (!tableSearch.trim()) return true;
      const term = tableSearch.toLowerCase();
      const nameMatch = r.fileName.toLowerCase().includes(term);
      const folderMatch = r.folderName ? r.folderName.toLowerCase().includes(term) : false;
      const codes = r.adkotmDecode?.postAnalysisCodes;
      const codeMatch = Boolean(
        (codes?.FR && String(codes.FR).toLowerCase().includes(term)) ||
        (codes?.RL && String(codes.RL).toLowerCase().includes(term)) ||
        (codes?.AW && String(codes.AW).toLowerCase().includes(term)) ||
        (codes?.PP && String(codes.PP).toLowerCase().includes(term)) ||
        (codes?.PP1 && String(codes.PP1).toLowerCase().includes(term)) ||
        (codes?.IL && String(codes.IL).toLowerCase().includes(term))
      );
      return nameMatch || folderMatch || codeMatch;
    });

    if (!tableSort) return filtered;
    const getSortVal = (r: InterviewRecord): string => {
      if (tableSort.column === 'participant') {
        return stripRecordingExtension(r.fileName).toLowerCase();
      }
      const raw = r.adkotmDecode?.postAnalysisCodes?.[tableSort.column];
      const str = raw ? String(raw).trim() : '';
      return !str || str.toLowerCase() === 'null' || str.toLowerCase() === 'unstated'
        ? ''
        : str.toLowerCase();
    };

    return [...filtered].sort((a, b) => {
      const av = getSortVal(a);
      const bv = getSortVal(b);
      if (!av && !bv) return 0;
      if (!av) return 1;
      if (!bv) return -1;
      const cmp = av.localeCompare(bv, undefined, { numeric: true });
      return tableSort.dir === 'asc' ? cmp : -cmp;
    });
  }, [verifiedRecords, tableSearch, tableSort]);

  const renderValue = (val: any) => {
    if (val === null || val === undefined) {
      return (
        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[13px] font-mono bg-[#F7F5F0] text-[#78716C] border border-[#EAE6DF]">
          null
        </span>
      );
    }
    const strVal = Array.isArray(val) ? val.join(', ') : String(val);
    const lower = strVal.trim().toLowerCase();
    if (!strVal || lower === 'null' || lower === 'unstated') {
      return (
        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[13px] font-mono bg-[#F7F5F0] text-[#78716C] border border-[#EAE6DF]">
          null
        </span>
      );
    }
    const isActiveFilter = tableSearch.trim().toLowerCase() === lower;
    return (
      <button
        type="button"
        onClick={() => setTableSearch(isActiveFilter ? '' : strVal.trim())}
        title={isActiveFilter ? 'Click to clear filter' : `Filter table by "${strVal.trim()}"`}
        className={`text-left text-[15px] font-normal break-words leading-relaxed rounded-full px-1.5 py-0.5 -mx-1.5 transition-colors cursor-pointer ${
          isActiveFilter
            ? 'bg-[#DCE8F7] text-[#132B47]'
            : 'text-[#292524] hover:text-[#528BCA] hover:bg-[#DCE8F7]/45'
        }`}
      >
        {strVal}
      </button>
    );
  };

  // Stage an AI Draft (never locks directly as Human Verified)
  const handleDecodeSingle = async (record: InterviewRecord) => {
    const textToDecode = record.cleanedTranscript || record.transcript;
    if (!textToDecode) return;

    setDecodingId(record.id);
    setDecodeError(null);
    try {
      const customRules = loadCustomCodingRules();
      const res = await safePostJson<{
        success: boolean;
        fileName: string;
        decode: ADKOTMDecode;
        reviewStatus?: InterviewReviewStatus;
        decodedAt: string;
      }>(
        '/api/decode/adkotm',
        {
          transcript: textToDecode,
          rawDialogueContext: record.translatedTranscript || record.transcript || undefined,
          fileName: record.fileName,
          metadataHint: {
            location: record.sessionLocation,
            date: record.sessionDate,
          },
          customRules,
        },
        { timeoutMs: 18_000 }
      );

      setDecodingId((curr) => (curr === record.id ? null : curr));

      if (res.success && res.decode) {
        const updated: InterviewRecord = {
          ...record,
          decodeStatus: 'decoded',
          reviewStatus: 'needs_review',
          adkotmDecode: {
            ...res.decode,
            decodedAt: res.decodedAt,
          },
        };
        onUpdateRecord(updated);
        setSelectedRecordId(record.id);
      }
    } catch (err: any) {
      console.error(`Failed to decode ${record.fileName}:`, err);
      setDecodeError(
        `AI Decode failed for "${stripRecordingExtension(record.fileName)}": ${err?.message || 'Unexpected server error.'}`
      );
    } finally {
      setDecodingId((curr) => (curr === record.id ? null : curr));
    }
  };

  // Batch stage AI Drafts across eligible records
  const handleDecodeAll = async () => {
    if (eligibleRecords.length === 0) return;
    setIsBatchDecoding(true);
    setDecodeError(null);
    const customRules = loadCustomCodingRules();
    const failures: string[] = [];

    try {
      const updatedList: InterviewRecord[] = [];
      for (const record of eligibleRecords) {
        const textToDecode = record.cleanedTranscript || record.transcript;
        if (!textToDecode) continue;

        setDecodingId(record.id);
        try {
          // Conditional multi-respondent routing: use block-by-block P1..Pn extraction ONLY when > 1 respondent block is detected
          const segmentation = segmentTranscriptParticipants(textToDecode);
          const isMultiRespondent =
            segmentation.mode === 'multi_respondent' && segmentation.blocks.length > 1;

          const res = await safePostJson<{
            success: boolean;
            fileName: string;
            decode: ADKOTMDecode;
            decodedAt: string;
          }>(
            '/api/decode/adkotm',
            {
              transcript: textToDecode,
              rawDialogueContext: record.translatedTranscript || record.transcript || undefined,
              fileName: record.fileName,
              metadataHint: {
                location: record.sessionLocation,
                date: record.sessionDate,
              },
              customRules,
              ...(isMultiRespondent
                ? {
                    multiRespondentMode: true,
                    participantBlocks: segmentation.blocks,
                  }
                : {}),
            },
            { timeoutMs: isMultiRespondent ? 22_000 : 18_000 }
          );

          if (res.success && res.decode) {
            const updated: InterviewRecord = {
              ...record,
              decodeStatus: 'decoded',
              reviewStatus: 'needs_review',
              adkotmDecode: {
                ...res.decode,
                decodedAt: res.decodedAt,
              },
            };
            updatedList.push(updated);
            onUpdateRecord(updated);
          }
        } catch (err: any) {
          console.error(`Error batch decoding ${record.fileName}:`, err);
          failures.push(`${stripRecordingExtension(record.fileName)} (${err?.message || 'error'})`);
        } finally {
          setDecodingId((curr) => (curr === record.id ? null : curr));
        }
      }

      if (onBatchUpdateRecords && updatedList.length > 0) {
        onBatchUpdateRecords(updatedList);
      }
      if (failures.length > 0) {
        setDecodeError(
          `AI Decode encountered errors on ${failures.length} interview(s): ${failures[0]}`
        );
      }
    } finally {
      setDecodingId(null);
      setIsBatchDecoding(false);
    }
  };

  const handleApplyNormalizedRecords = (updatedRecords: InterviewRecord[]) => {
    if (onBatchUpdateRecords) {
      onBatchUpdateRecords(updatedRecords);
    } else {
      updatedRecords.forEach((r) => onUpdateRecord(r));
    }
  };

  return (
    <div className="space-y-6">
      {/* Step 3 Top Instruction Card */}
      <div className="glass-bento-card rounded-2xl p-5 sm:p-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-4">
            <div className="w-11 h-11 rounded-xl bg-[#EAF1FA] text-[#528BCA] dark:bg-[#528BCA]/20! dark:text-[#22d3ee]! flex items-center justify-center shrink-0">
              <PieIcon className="w-5 h-5" aria-hidden="true" />
            </div>
            <div>
              <div className="flex items-center gap-3 flex-wrap">
                <h2 className="font-heading text-2xl sm:text-[28px] leading-tight font-semibold text-[#0F172A] dark:text-[#F8FAFC]! tracking-[-0.02em]">
                  Step 3: Decode Themes
                </h2>
                <span className="px-3 py-1 rounded-full text-xs font-semibold text-[#065F46] bg-[#DDF3ED] dark:bg-[#10B981]/15! dark:text-[#6EE7B7]! tabular-nums whitespace-nowrap">
                  {verifiedRecords.length} of {eligibleRecords.length} Human Verified
                </span>
                {pendingReviewCount > 0 && (
                  <span className="px-3 py-1 rounded-full text-xs font-semibold tabular-nums bg-[#FDF3C7] dark:bg-[#FACC15]/15! text-[#735907] dark:text-[#FDE047]! whitespace-nowrap">
                    {pendingReviewCount} Needs Review
                  </span>
                )}
              </div>
              <p className="text-sm sm:text-base text-[#64748B] dark:text-[#94A3B8]! mt-1.5 max-w-2xl leading-relaxed">
                AI stages ADKOTM drafts with verbatim quotes for your review. Only Human Verified interviews feed into Analytics &amp; Step 4 Cross-Analysis.
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Dismissible AI Decode Error Banner */}
      {decodeError && (
        <div
          role="alert"
          className="border-0 bg-[#FDF4F3] shadow-[0_1px_4px_rgba(30,36,33,0.04)] dark:shadow-[0_1px_6px_rgba(0,0,0,0.24)] rounded-2xl px-4 py-3 flex items-center justify-between gap-3 text-base text-[#7A3A36]"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <AlertTriangle className="w-4 h-4 text-[#D97A75] shrink-0" />
            <span className="truncate sm:whitespace-normal">{decodeError}</span>
          </div>
          <button
            type="button"
            onClick={() => setDecodeError(null)}
            aria-label="Dismiss decode error"
            className="p-1.5 rounded-full text-[#7A3A36] hover:bg-[#F6BEBA]/50 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Step 3 Completion Status Card */}
      {eligibleRecords.length > 0 && verifiedRecords.length === eligibleRecords.length && !isBatchDecoding && (
        <div className="bg-[#DDF3ED] dark:bg-[#10B981]/14! border border-[#10B981]/25 rounded-2xl p-5 sm:p-6 flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="w-10 h-10 rounded-xl bg-[#10B981] text-white flex items-center justify-center shrink-0">
              <CheckCircle2 className="w-5 h-5" aria-hidden="true" />
            </div>
            <div>
              <div className="text-lg font-heading font-semibold text-[#065F46] dark:text-[#6EE7B7]! flex items-center gap-2 flex-wrap">
                <span>Step 3 Complete</span>
                <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-white/60 dark:bg-[#10B981]/20! text-[#065F46] dark:text-[#A7F3D0]! tabular-nums whitespace-nowrap">
                  All {verifiedRecords.length} Interviews Human Verified
                </span>
              </div>
              <p className="text-sm text-[#065F46]/90 dark:text-[#94A3B8]! mt-1 leading-relaxed">
                Every interview has been verified and synced into Analytics &amp; Step 4 Cross-Analysis.
              </p>
            </div>
          </div>

          {onProceedToNext && (
            <button
              type="button"
              onClick={onProceedToNext}
              className="md3-btn-primary inline-flex items-center gap-2 px-6 py-2.5 cursor-pointer shrink-0 whitespace-nowrap"
            >
              <span>Proceed to Step 4: Cross-Analysis</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          )}
        </div>
      )}

      {/* Centered Mode Switcher Below Step 3 Completion / Header */}
      <div className="flex justify-center">
        <SlidingPillTabs
          ariaLabel="Step 3 workspace mode"
          size="md"
          value={workspaceMode}
          onChange={setWorkspaceMode}
          items={[
            {
              value: 'review',
              label: (
                <>
                  <LayoutPanelLeft className="w-4 h-4" />
                  <span>Review Workspace</span>
                </>
              ),
            },
            {
              value: 'analytics',
              label: (
                <>
                  <BarChart3 className="w-4 h-4" />
                  <span>Analytics &amp; Summary</span>
                </>
              ),
            },
          ]}
        />
      </div>

      {/* Glassmorphic Shimmer Status Banner during Gemini Theme Decoding */}
      <AnimatePresence>
        {(isBatchDecoding || Boolean(decodingId)) && (
          <GlassShimmerCard
            compact
            rows={2}
            title={
              isBatchDecoding
                ? 'Decoding ADKOTM themes across interviews with Gemini 3.5 Flash-Lite...'
                : 'Decoding interview themes & participant profile with Gemini 3.5 Flash-Lite...'
            }
            subtitle="Extracting grounded verbatim quotes for A, D, K, O, T, M & Post-Analysis Codes"
          />
        )}
      </AnimatePresence>

      {/* VIEW 1 & 2: SMOOTH TRANSITION BETWEEN REVIEW WORKSPACE & ANALYTICS */}
      <AnimatePresence mode="wait">
        {workspaceMode === 'review' ? (
          <BentoTabPanel panelKey="step3-review">
            <Step3ReviewWorkspace
              records={eligibleRecords}
              selectedRecordId={selectedRecordId}
              onSelectRecord={setSelectedRecordId}
              onUpdateRecord={onUpdateRecord}
              onDecodeSingle={handleDecodeSingle}
              onDecodeAll={handleDecodeAll}
              isBatchDecoding={isBatchDecoding}
              decodingId={decodingId}
              safePostJson={safePostJson}
              onOpenAnalytics={() => setWorkspaceMode('analytics')}
              onOpenNormalizeTags={() => setIsNormalizeModalOpen(true)}
              normalizationProposalsCount={normalizationProposalsCount}
              onOpenAddDecode={() => {
                setCrudRecordToEdit(null);
                setIsCrudModalOpen(true);
              }}
            />
          </BentoTabPanel>
        ) : (
          <BentoTabPanel panelKey="step3-analytics" className="space-y-3">
          {/* Slim Action Bar Above Unified Synthesis Card */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 px-0.5">
            {verifiedRecords.length < eligibleRecords.length ? (
              <div className="flex items-center gap-2 text-sm text-[#6B5306] bg-[#FEFBEB] border border-[#F7D147] rounded-full px-4 py-1.5">
                <AlertTriangle className="w-4 h-4 text-[#6B5306] shrink-0" />
                <span>
                  Showing <strong className="tabular-nums">{verifiedRecords.length}</strong> of{' '}
                  <strong className="tabular-nums">{eligibleRecords.length}</strong> Human Verified interviews.
                </span>
                <button
                  type="button"
                  onClick={() => setWorkspaceMode('review')}
                  className="font-bold text-[#528BCA] hover:underline cursor-pointer whitespace-nowrap ml-1"
                >
                  Open Review Workspace →
                </button>
              </div>
            ) : (
              <div className="text-base font-medium text-[#57534E]">
                Synthesizing <span className="font-semibold text-[#292524] tabular-nums">{verifiedRecords.length}</span> Human Verified interview{verifiedRecords.length === 1 ? '' : 's'}
              </div>
            )}

            <StepExportPillBar
              label="Export Step 3"
              disabled={verifiedRecords.length === 0}
              onExportSheets={() => exportStep3ExcelWithCharts(verifiedRecords)}
              onExportWord={() => exportStep3DocxReport(verifiedRecords)}
              onExportPdf={() => exportStep3PdfReport(verifiedRecords)}
              onExportChartsZip={() => exportStep3ChartsZip(verifiedRecords)}
            />
          </div>

          {/* Unified Synthesis Card Shell with Flush Attached 4-Tab Stacked Header */}
          <div className="glass-bento-card rounded-2xl overflow-hidden">
            {/* Attached Connected Rectangular Folder-Tab Bar with Gliding Bottom Underline */}
            <div
              ref={folderTabsRef}
              role="tablist"
              aria-label="Synthesis and analytics views"
              className="relative bg-[#F5F4EF] dark:bg-white/[0.03]! border-b border-slate-900/[0.08] dark:border-white/[0.08]! rounded-t-2xl flex items-stretch overflow-x-auto no-scrollbar"
            >
              {folderIndicator.ready && folderIndicator.width > 0 && (
                <span
                  aria-hidden="true"
                  style={{
                    transform: `translate3d(${folderIndicator.left}px, 0, 0)`,
                    width: `${folderIndicator.width}px`,
                  }}
                  className={`pointer-events-none absolute bottom-0 left-0 z-20 h-[2.5px] bg-[#528BCA] dark:bg-[#22d3ee]! will-change-[transform,width] ${
                    folderAnimated
                      ? 'transition-[transform,width] duration-250 ease-[cubic-bezier(0.22,1,0.36,1)]'
                      : 'transition-none'
                  }`}
                />
              )}
              {(
                [
                  { id: 'distribution', label: 'ADKOTM Breakdown', icon: BarChart3 },
                  { id: 'analytics', label: 'Theme Insights', icon: ThemeInsightsIcon },
                  { id: 'table', label: 'Summary Table', icon: TableIcon },
                  { id: 'map', label: 'Fieldwork Map', icon: MapPin },
                ] as const
              ).map((tab, idx) => {
                const Icon = tab.icon;
                const isActive = analyticsTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    ref={setFolderTabRef(tab.id)}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    onClick={() => setAnalyticsTab(tab.id)}
                    className={`group relative z-10 flex flex-col items-center justify-center gap-1.5 px-5 sm:px-7 py-3.5 min-w-[140px] flex-1 sm:flex-none whitespace-nowrap border-0 transition-colors duration-150 cursor-pointer ${
                      idx === 0 ? 'rounded-tl-2xl' : 'rounded-none'
                    } ${
                      isActive
                        ? 'bg-white dark:bg-[#14161B]! text-[#0F172A] dark:text-[#F8FAFC]! font-semibold'
                        : 'bg-transparent text-[#64748B] dark:text-[#94A3B8]! font-medium hover:text-[#0F172A] dark:hover:text-[#F8FAFC]! hover:bg-white/60 dark:hover:bg-white/[0.04]!'
                    }`}
                  >
                    <Icon
                      className={`w-[18px] h-[18px] shrink-0 transition-colors ${
                        isActive
                          ? 'text-[#528BCA] dark:text-[#22d3ee]!'
                          : 'text-[#64748B] dark:text-[#94A3B8]! group-hover:text-[#0F172A] dark:group-hover:text-[#F8FAFC]!'
                      }`}
                    />
                    <span className="font-heading text-[13px] sm:text-sm leading-none">{tab.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Unified Card Body */}
            <div role="tabpanel" aria-label={`Active synthesis view: ${analyticsTab}`}>
              {verifiedRecords.length === 0 ? (
                <div className="p-12 text-center space-y-4">
                  <Info className="w-8 h-8 text-[#528BCA] mx-auto" />
                  <h3 className="text-xl font-bold text-[#292524] tracking-[-0.02em]">
                    No Human Verified interviews yet
                  </h3>
                  <p className="text-lg text-[#57534E] max-w-lg mx-auto leading-relaxed">
                    Verify at least one interview draft to unlock charts, tables &amp; maps. Copilot drafts remain staged until you verify them in the Review Workspace.
                  </p>
                  <button
                    type="button"
                    onClick={() => setWorkspaceMode('review')}
                    className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-full text-sm font-semibold bg-[#528BCA] hover:bg-[#3F78B5] text-white cursor-pointer transition-colors shadow-xs"
                  >
                    <LayoutPanelLeft className="w-4 h-4" /> Go to Review Workspace
                  </button>
                </div>
              ) : (
                <AnimatePresence mode="wait">
                  <BentoTabPanel panelKey={`step3-tab-${analyticsTab}`}>
                    {analyticsTab === 'distribution' && (
                    <AdkotmDistributionView
                      embedded
                      records={verifiedRecords}
                      onProceedToAnalytics={() => setAnalyticsTab('analytics')}
                      onSelectRecord={(recId) => {
                        setSelectedRecordId(recId);
                        setWorkspaceMode('review');
                      }}
                    />
                  )}

                  {analyticsTab === 'analytics' && (
                    <DecodeAnalyticsView
                      embedded
                      records={verifiedRecords}
                      allRecords={eligibleRecords}
                      onOpenMap={() => setAnalyticsTab('map')}
                      onBatchUpdateRecords={handleApplyNormalizedRecords}
                      onOpenCard={(recId) => {
                        setSelectedRecordId(recId);
                        setWorkspaceMode('review');
                      }}
                    />
                  )}

                  {analyticsTab === 'map' && <KlangValleyMap embedded records={verifiedRecords} />}

                  {analyticsTab === 'table' && (
                    <div>
                      <div className="p-6 sm:p-7 border-b border-[#E2E6E4] flex flex-col md:flex-row md:items-center justify-between gap-4">
                        <div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <h3 className="text-lg sm:text-xl font-bold text-[#1C1B1F] tracking-[-0.02em]">
                              Verified Summary Table (Post-Analysis Codes)
                            </h3>
                            <span className="px-3 py-0.5 rounded-full text-[13px] font-bold bg-[#96D6C7] text-[#1E4D42] tabular-nums">
                              {verifiedRecords.length} Human Verified
                            </span>
                          </div>
                          <p className="text-base text-[#57534E] mt-1 leading-relaxed">
                            FR (Family Role), RL (Residential Location), AW (Gut Awareness), PP (Products), PP1 (Brands), IL (Venue).
                          </p>
                        </div>

                        <div className="flex items-center gap-2 min-w-[260px]">
                          <div className="relative flex-1">
                            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[#78716C]" />
                            <input
                              type="text"
                              value={tableSearch}
                              onChange={(e) => setTableSearch(e.target.value)}
                              placeholder="Filter by name, place, brand..."
                              className="w-full pl-9 pr-8 py-2 text-[15px] rounded-full border border-[#E2E6E4] bg-[#F2F5F3] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#528BCA]/25 focus:border-[#528BCA] text-[#1C1B1F]"
                            />
                            {tableSearch && (
                              <button
                                type="button"
                                onClick={() => setTableSearch('')}
                                aria-label="Clear table filter"
                                title="Clear filter"
                                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs font-bold text-[#78716C] hover:text-[#292524] px-1 cursor-pointer"
                              >
                                ×
                              </button>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="overflow-x-auto w-full">
                        <table className="w-full text-base text-left min-w-[740px] tabular-nums">
                          <thead className="bg-[#F2F5F3] text-[#64748B] font-heading font-semibold text-xs border-b border-[#E2E6E4]">
                            <tr>
                              <th className="py-3.5 px-4">
                                <button
                                  type="button"
                                  onClick={() => toggleTableSort('participant')}
                                  className="inline-flex items-center gap-1 hover:text-[#1E293B] cursor-pointer"
                                >
                                  <span>Participant</span>
                                  <span className="text-[11px] text-[#528BCA]">
                                    {tableSort?.column === 'participant'
                                      ? tableSort.dir === 'asc'
                                        ? '↑'
                                        : '↓'
                                      : '↕'}
                                  </span>
                                </button>
                              </th>
                              <th className="py-3.5 px-3">
                                <button
                                  type="button"
                                  onClick={() => toggleTableSort('FR')}
                                  className="inline-flex items-center gap-1 hover:text-[#1E293B] cursor-pointer"
                                >
                                  <span>FR</span>
                                  <span className="text-[11px] text-[#528BCA]">
                                    {tableSort?.column === 'FR'
                                      ? tableSort.dir === 'asc'
                                        ? '↑'
                                        : '↓'
                                      : '↕'}
                                  </span>
                                </button>
                              </th>
                              <th className="py-3.5 px-3">RL</th>
                              <th className="py-3.5 px-3">
                                <button
                                  type="button"
                                  onClick={() => toggleTableSort('AW')}
                                  className="inline-flex items-center gap-1 hover:text-[#1E293B] cursor-pointer"
                                >
                                  <span>AW</span>
                                  <span className="text-[11px] text-[#528BCA]">
                                    {tableSort?.column === 'AW'
                                      ? tableSort.dir === 'asc'
                                        ? '↑'
                                        : '↓'
                                      : '↕'}
                                  </span>
                                </button>
                              </th>
                              <th className="py-3.5 px-3">
                                <button
                                  type="button"
                                  onClick={() => toggleTableSort('PP')}
                                  className="inline-flex items-center gap-1 hover:text-[#1E293B] cursor-pointer"
                                >
                                  <span>PP</span>
                                  <span className="text-[11px] text-[#528BCA]">
                                    {tableSort?.column === 'PP'
                                      ? tableSort.dir === 'asc'
                                        ? '↑'
                                        : '↓'
                                      : '↕'}
                                  </span>
                                </button>
                              </th>
                              <th className="py-3.5 px-3">PP1</th>
                              <th className="py-3.5 px-3">IL</th>
                              <th className="py-3.5 px-4 text-right">Actions</th>
                            </tr>
                          </thead>
                      <tbody className="divide-y divide-[#E2E6E4]">
                        {filteredTableRecords.map((r) => {
                          const dec = r.adkotmDecode;
                          return (
                            <tr key={r.id} className="hover:bg-[#F2F5F3]/65 transition-colors align-top">
                              <td className="py-3.5 px-4 min-w-[230px] max-w-[290px]">
                                <div className="font-semibold text-[#1C1B1F] break-words leading-snug" title={r.fileName}>
                                  {stripRecordingExtension(r.fileName)}
                                </div>
                                <div className="font-normal text-xs text-[#78716C] mt-0.5">
                                  {r.folderName || r.sessionDate || 'Session'}
                                </div>
                              </td>
                              <td className="py-3.5 px-3">{renderValue(dec?.postAnalysisCodes?.FR)}</td>
                              <td className="py-3.5 px-3">{renderValue(dec?.postAnalysisCodes?.RL)}</td>
                              <td className="py-3.5 px-3">{renderValue(dec?.postAnalysisCodes?.AW)}</td>
                              <td className="py-3.5 px-3">{renderValue(dec?.postAnalysisCodes?.PP)}</td>
                              <td className="py-3.5 px-3">{renderValue(dec?.postAnalysisCodes?.PP1)}</td>
                              <td className="py-3.5 px-3">{renderValue(dec?.postAnalysisCodes?.IL)}</td>
                              <td className="py-3.5 px-4 text-right">
                                <div className="flex items-center justify-end gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setSelectedRecordId(r.id);
                                      setWorkspaceMode('review');
                                    }}
                                    className="text-[13px] font-semibold text-[#528BCA] hover:underline cursor-pointer px-2 py-1"
                                  >
                                    Inspect
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setCrudRecordToEdit(r);
                                      setIsCrudModalOpen(true);
                                    }}
                                    className="text-[13px] font-semibold text-[#292524] bg-[#F7F5F0] hover:bg-[#EAE6DF]/70 px-3 py-1 rounded-full cursor-pointer inline-flex items-center gap-1"
                                  >
                                    <Edit3 className="w-3.5 h-3.5 text-[#78716C]" />
                                    Edit
                                  </button>
                                  {onDeleteRecord && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        if (confirm(`Delete decode record for "${r.fileName}"?`)) {
                                          onDeleteRecord(r.id);
                                        }
                                      }}
                                      aria-label={`Delete ${r.fileName}`}
                                      className="text-[#78716C] hover:text-[#7A3A36] p-1.5 rounded-full hover:bg-[#FDF4F3] cursor-pointer"
                                    >
                                      <Trash2 className="w-4 h-4" />
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                      </div>
                    </div>
                  )}
                  </BentoTabPanel>
                </AnimatePresence>
              )}
            </div>
          </div>
          </BentoTabPanel>
        )}
      </AnimatePresence>

      {/* Normalize Cross-Interview Tags Modal */}
      <NormalizeTagsModal
        isOpen={isNormalizeModalOpen}
        onClose={() => setIsNormalizeModalOpen(false)}
        records={eligibleRecords}
        onApplyNormalizedRecords={handleApplyNormalizedRecords}
      />

      {/* Full Qualitative Decode CRUD Modal */}
      <DecodeCrudModal
        isOpen={isCrudModalOpen}
        onClose={() => setIsCrudModalOpen(false)}
        recordToEdit={crudRecordToEdit}
        onSaveRecord={(savedRecord) => {
          if (crudRecordToEdit) {
            onUpdateRecord(savedRecord);
          } else if (onAddRecord) {
            onAddRecord(savedRecord);
          } else {
            onUpdateRecord(savedRecord);
          }
        }}
        onDeleteRecord={onDeleteRecord}
      />
    </div>
  );
};
