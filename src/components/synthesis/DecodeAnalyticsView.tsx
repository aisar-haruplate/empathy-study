import React, { useMemo, useState } from 'react';
import {
  Activity,
  BookOpen,
  CheckCircle2,
  Clock,
  Filter,
  FolderKanban,
  GitMerge,
  LayoutGrid,
  MapPin,
  Package,
  Plus,
  Users,
  X,
} from 'lucide-react';
import type {
  ADKOTMDimensionKey,
  CustomTaxonomyCategory,
  InterviewRecord,
} from '../../types';
import { isAnalysisEligibleRecord } from '../../lib/recordEligibility';
import {
  computeActivityCooccurrenceMatrix,
  computeFolderTabSignalCounts,
  computeTraceableDimensionDataset,
  TraceableBreakdownItem,
  TraceableDimensionDataset,
} from '../../lib/decodeAnalytics';
import {
  assignCustomCategoryToRecords,
  deleteCodeOrCategoryAcrossRecords,
  loadCustomTaxonomy,
  mergeCodesAcrossRecords,
  renameCodeOrCategoryAcrossRecords,
  saveCustomTaxonomy,
} from '../../lib/taxonomyCrud';
import { OverviewBentoTab } from '../bento/OverviewBentoTab';
import { CohortProductBreakdownPanel } from '../charts/CohortProductBreakdownPanel';
import { DimensionBreakdownSection } from '../bento/DimensionBreakdownSection';
import { TraceabilityDrawer } from '../bento/TraceabilityDrawer';
import { ManageCategoriesModal } from '../bento/ManageCategoriesModal';
import { Button } from '../ui/Button';
import { useSlidingTabIndicator } from '../ui/useSlidingTabIndicator';

export type AnalyticsFolderTabId = 'overview' | ADKOTMDimensionKey;

interface DecodeAnalyticsViewProps {
  records: InterviewRecord[];
  allRecords?: InterviewRecord[];
  onOpenCard?: (recordId: string) => void;
  onOpenMap?: () => void;
  onBatchUpdateRecords?: (updated: InterviewRecord[]) => void;
  embedded?: boolean;
}

interface ActiveOverviewFilter {
  filterKey: string;
  dimension: ADKOTMDimensionKey;
  label: string;
  recordIds: string[];
}

const FOLDER_TABS: {
  id: AnalyticsFolderTabId;
  label: string;
  shortLabel: string;
  icon: React.ComponentType<{ className?: string }>;
  activeAccentClass: string;
  activeBarColor: string;
  badgeActiveClass: string;
}[] = [
  {
    id: 'overview',
    label: 'Overview',
    shortLabel: 'Overview',
    icon: LayoutGrid,
    activeAccentClass: 'text-[#528BCA]',
    activeBarColor: '#528BCA',
    badgeActiveClass: 'bg-[#DCE8F7] text-[#132B47] border-[#528BCA]/40',
  },
  {
    id: 'O',
    label: 'O • Objects',
    shortLabel: 'O • Objects',
    icon: Package,
    activeAccentClass: 'text-[#B8920A]',
    activeBarColor: '#E5B822',
    badgeActiveClass: 'bg-[#FDF3C7] text-[#3B2E00] border-[#F7D147]',
  },
  {
    id: 'A',
    label: 'A • Activities',
    shortLabel: 'A • Activities',
    icon: Activity,
    activeAccentClass: 'text-[#4FA896]',
    activeBarColor: '#4FA896',
    badgeActiveClass: 'bg-[#DDF3ED] text-[#133830] border-[#96D6C7]',
  },
  {
    id: 'K',
    label: 'K • Knowledge',
    shortLabel: 'K • Knowledge',
    icon: BookOpen,
    activeAccentClass: 'text-[#528BCA]',
    activeBarColor: '#528BCA',
    badgeActiveClass: 'bg-[#DCE8F7] text-[#132B47] border-[#528BCA]/45',
  },
  {
    id: 'D',
    label: 'D • Demographics',
    shortLabel: 'D • Demographics',
    icon: Users,
    activeAccentClass: 'text-[#6E8FDB]',
    activeBarColor: '#6E8FDB',
    badgeActiveClass: 'bg-[#F3F5FD] text-[#33418A] border-[#6E8FDB]/50',
  },
  {
    id: 'T',
    label: 'T • Timing',
    shortLabel: 'T • Timing',
    icon: Clock,
    activeAccentClass: 'text-[#D97A75]',
    activeBarColor: '#D97A75',
    badgeActiveClass: 'bg-[#FBEAE9] text-[#7A3A36] border-[#D97A75]/45',
  },
  {
    id: 'M',
    label: 'M • Metadata',
    shortLabel: 'M • Metadata',
    icon: MapPin,
    activeAccentClass: 'text-[#4FA896]',
    activeBarColor: '#4FA896',
    badgeActiveClass: 'bg-[#DDF3ED] text-[#133830] border-[#8EC3B5]',
  },
];

export const DecodeAnalyticsView: React.FC<DecodeAnalyticsViewProps> = ({
  records,
  allRecords,
  onOpenCard,
  onOpenMap,
  onBatchUpdateRecords,
  embedded = false,
}) => {
  const [activeTab, setActiveTab] = useState<AnalyticsFolderTabId>('overview');
  const {
    containerRef: subTabsRef,
    setTabRef: setSubTabRef,
    rect: subTabIndicator,
    animated: subTabAnimated,
  } = useSlidingTabIndicator<AnalyticsFolderTabId>(activeTab, FOLDER_TABS.length);
  const activeSubTabMeta = FOLDER_TABS.find((t) => t.id === activeTab) || FOLDER_TABS[0];
  const [customCategories, setCustomCategories] = useState<CustomTaxonomyCategory[]>(() =>
    loadCustomTaxonomy()
  );
  const [traceItem, setTraceItem] = useState<TraceableBreakdownItem | null>(null);
  const [activeOverviewFilter, setActiveOverviewFilter] =
    useState<ActiveOverviewFilter | null>(null);
  const [isManageModalOpen, setIsManageModalOpen] = useState(false);
  const [manageInitialTab, setManageInitialTab] = useState<'inspect' | 'create' | 'merge'>(
    'inspect'
  );
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  // Single Source of Truth for analytics visuals: Human-Verified records passed in `records`
  const verifiedDecodedRecords = useMemo(
    () => records.filter((r) => isAnalysisEligibleRecord(r) && Boolean(r.adkotmDecode)),
    [records]
  );

  // Scope for CRUD taxonomy mutations: all decoded records (verified + staged drafts)
  const allDecodedRecords = useMemo(
    () =>
      (allRecords || records).filter(
        (r) => isAnalysisEligibleRecord(r) && Boolean(r.adkotmDecode)
      ),
    [allRecords, records]
  );

  const scopedVerifiedRecords = useMemo(() => {
    if (!activeOverviewFilter) return verifiedDecodedRecords;
    const allowed = new Set(activeOverviewFilter.recordIds);
    return verifiedDecodedRecords.filter((r) => allowed.has(r.id));
  }, [verifiedDecodedRecords, activeOverviewFilter]);

  const datasetsByDim = useMemo<Record<ADKOTMDimensionKey, TraceableDimensionDataset>>(
    () => ({
      O: computeTraceableDimensionDataset(scopedVerifiedRecords, 'O', customCategories),
      A: computeTraceableDimensionDataset(scopedVerifiedRecords, 'A', customCategories),
      K: computeTraceableDimensionDataset(scopedVerifiedRecords, 'K', customCategories),
      D: computeTraceableDimensionDataset(scopedVerifiedRecords, 'D', customCategories),
      T: computeTraceableDimensionDataset(scopedVerifiedRecords, 'T', customCategories),
      M: computeTraceableDimensionDataset(scopedVerifiedRecords, 'M', customCategories),
    }),
    [scopedVerifiedRecords, customCategories]
  );

  const activityCooccurrence = useMemo(
    () => computeActivityCooccurrenceMatrix(scopedVerifiedRecords, 7),
    [scopedVerifiedRecords]
  );

  const tabCounts = useMemo(
    () => computeFolderTabSignalCounts(scopedVerifiedRecords, customCategories),
    [scopedVerifiedRecords, customCategories]
  );

  const getItemFilterKey = (item: TraceableBreakdownItem) =>
    `${item.dimension}::${item.fieldKey}::${item.key}`;

  const handleToggleOverviewFilter = (item: TraceableBreakdownItem) => {
    const key = getItemFilterKey(item);
    if (activeOverviewFilter?.filterKey === key) {
      setActiveOverviewFilter(null);
      return;
    }
    const uniqueIds = Array.from(new Set(item.contributors.map((c) => c.recordId)));
    if (uniqueIds.length === 0) return;
    setActiveOverviewFilter({
      filterKey: key,
      dimension: item.dimension,
      label: item.label,
      recordIds: uniqueIds,
    });
  };

  const showNotice = (msg: string) => {
    setActionNotice(msg);
  };

  const handleCreateCategory = (params: {
    category: CustomTaxonomyCategory;
    assignRecordIds: string[];
    assignValue: string;
  }) => {
    const nextCategories = [...customCategories, params.category];
    setCustomCategories(nextCategories);
    saveCustomTaxonomy(nextCategories);

    if (params.assignRecordIds.length > 0 && onBatchUpdateRecords) {
      const { updatedRecords, affectedCount } = assignCustomCategoryToRecords(
        allDecodedRecords,
        {
          category: params.category,
          recordIds: params.assignRecordIds,
          value: params.assignValue,
        }
      );
      if (affectedCount > 0) {
        onBatchUpdateRecords(updatedRecords);
        showNotice(
          `Added "${params.category.name}" under [${params.category.dimension}] and updated ${affectedCount} interview${affectedCount === 1 ? '' : 's'}.`
        );
        return;
      }
    }

    showNotice(
      `Added category "${params.category.name}" under [${params.category.dimension}].`
    );
  };

  const handleRenameCode = (params: {
    dimension: ADKOTMDimensionKey;
    fieldKey?: string;
    oldLabel: string;
    newLabel: string;
    customCategoryId?: string;
  }) => {
    const cleanNew = params.newLabel.trim();
    if (!cleanNew) return;

    if (params.customCategoryId) {
      const nextCategories = customCategories.map((c) =>
        c.id === params.customCategoryId ? { ...c, name: cleanNew } : c
      );
      setCustomCategories(nextCategories);
      saveCustomTaxonomy(nextCategories);
    }

    let affected = 0;
    if (onBatchUpdateRecords) {
      const res = renameCodeOrCategoryAcrossRecords(allDecodedRecords, {
        dimension: params.dimension,
        fieldKey: params.fieldKey,
        oldLabel: params.oldLabel,
        newLabel: cleanNew,
      });
      affected = res.affectedCount;
      if (affected > 0) {
        onBatchUpdateRecords(res.updatedRecords);
      }
    }

    showNotice(
      `Renamed "${params.oldLabel}" to "${cleanNew}" across ${affected} interview${affected === 1 ? '' : 's'} (verbatim quotes preserved).`
    );
  };

  const handleMergeCodes = (params: {
    dimension: ADKOTMDimensionKey;
    fieldKey?: string;
    sourceLabels: string[];
    targetLabel: string;
  }) => {
    if (!onBatchUpdateRecords) return;
    const { updatedRecords, affectedCount } = mergeCodesAcrossRecords(
      allDecodedRecords,
      params
    );
    if (affectedCount > 0) {
      onBatchUpdateRecords(updatedRecords);
    }
    showNotice(
      `Merged ${params.sourceLabels.length} labels into "${params.targetLabel}" across ${affectedCount} interview${affectedCount === 1 ? '' : 's'} (verbatim quotes preserved).`
    );
  };

  const handleDeleteCode = (params: {
    dimension: ADKOTMDimensionKey;
    fieldKey?: string;
    targetLabel?: string;
    mode: 'null' | 'reassign';
    reassignToLabel?: string;
    customCategoryId?: string;
    removeCustomParameterKey?: string;
  }) => {
    if (params.customCategoryId) {
      const nextCategories = customCategories.filter(
        (c) => c.id !== params.customCategoryId
      );
      setCustomCategories(nextCategories);
      saveCustomTaxonomy(nextCategories);
    }

    let affected = 0;
    if (onBatchUpdateRecords) {
      const res = deleteCodeOrCategoryAcrossRecords(allDecodedRecords, {
        dimension: params.dimension,
        fieldKey: params.fieldKey,
        targetLabel: params.targetLabel,
        mode: params.mode,
        reassignToLabel: params.reassignToLabel,
        removeCustomParameterKey: params.removeCustomParameterKey,
      });
      affected = res.affectedCount;
      if (affected > 0) {
        onBatchUpdateRecords(res.updatedRecords);
      }
    }

    if (params.mode === 'reassign' && params.reassignToLabel) {
      showNotice(
        `Reassigned "${params.targetLabel}" to "${params.reassignToLabel}" across ${affected} interview${affected === 1 ? '' : 's'}.`
      );
    } else {
      showNotice(
        `Removed "${params.targetLabel}" (${affected} interview${affected === 1 ? '' : 's'} set back to null).`
      );
    }
  };

  const openManageModal = (tab: 'inspect' | 'create' | 'merge') => {
    setManageInitialTab(tab);
    setIsManageModalOpen(true);
  };

  return (
    <div className={embedded ? 'p-5 sm:p-6 space-y-4' : 'space-y-4'}>
      {/* Top Toolbar */}
      <div
        className={
          embedded
            ? 'pb-4 border-b border-[#EAE6DF] flex flex-col sm:flex-row sm:items-center justify-between gap-3'
            : 'border-0 bg-white dark:bg-[#1A201D] rounded-3xl shadow-[0_2px_10px_-2px_rgba(30,36,33,0.06)] dark:shadow-[0_2px_12px_-2px_rgba(0,0,0,0.32)] px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3'
        }
      >
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h3 className="font-heading text-lg sm:text-xl font-bold text-[#292524] tracking-[-0.02em]">Theme Insights</h3>
            <span className="text-[#EAE6DF]">·</span>
            <span className="text-[13px] font-mono font-semibold text-[#57534E] tabular-nums">
              {verifiedDecodedRecords.length} Human-Verified interview
              {verifiedDecodedRecords.length === 1 ? '' : 's'}
            </span>
            {customCategories.length > 0 && (
              <span className="px-3 py-0.5 rounded-full bg-[#FEFBEB] border border-[#F7D147] text-[13px] font-semibold text-[#6B5306] tabular-nums">
                {customCategories.length} custom taxonomy rule
                {customCategories.length === 1 ? '' : 's'}
              </span>
            )}
          </div>
          <p className="text-base leading-[1.65] text-[#57534E] mt-1">
            100% live-computed from verified decodes. Click any chart bar, segment, or table count to audit source transcripts and verbatim quotes.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap shrink-0">
          <button
            type="button"
            onClick={() => openManageModal('merge')}
            className="border-0 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-white hover:bg-[#F7F5F0] text-[#292524] text-[13px] font-semibold transition-colors cursor-pointer whitespace-nowrap shadow-[0_1px_4px_rgba(30,36,33,0.08)] dark:shadow-[0_1px_5px_rgba(0,0,0,0.28)]"
          >
            <GitMerge className="w-4 h-4 text-[#528BCA]" />
            <span>Merge Codes</span>
          </button>

          <button
            type="button"
            onClick={() => openManageModal('inspect')}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#528BCA] hover:bg-[#3F78B5] text-white text-[13px] font-semibold shadow-xs transition-colors cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>Manage Categories</span>
          </button>
        </div>
      </div>

      {/* Transient Action Feedback Banner */}
      {actionNotice && (
        <div className="border-0 bg-[#F2FBF8] shadow-[0_1px_4px_rgba(30,36,33,0.04)] dark:shadow-[0_1px_6px_rgba(0,0,0,0.24)] rounded-2xl px-4 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-base leading-[1.65] text-[#1E4D42] font-medium">
            <CheckCircle2 className="w-4 h-4 text-[#1E4D42] shrink-0" />
            <span>{actionNotice}</span>
          </div>
          <button
            type="button"
            onClick={() => setActionNotice(null)}
            className="text-[13px] font-semibold text-[#1E4D42] hover:underline cursor-pointer shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Active Cross-Filter Banner */}
      {activeOverviewFilter && (
        <div className="border-0 bg-[#EEF4FB] shadow-[0_1px_4px_rgba(30,36,33,0.04)] dark:shadow-[0_1px_6px_rgba(0,0,0,0.24)] rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 text-base text-[#1C1B1F] flex-wrap">
            <Filter className="w-4 h-4 text-[#528BCA] shrink-0" />
            <span className="font-semibold">Cross-Filtered by [{activeOverviewFilter.dimension}]:</span>
            <span className="px-3 py-0.5 rounded-full bg-white border border-[#D5DDD8] font-bold text-[13px] text-[#1C1B1F]">
              {activeOverviewFilter.label}
            </span>
            <span className="font-mono text-[13px] text-[#234B78] tabular-nums">
              Showing {scopedVerifiedRecords.length} of {verifiedDecodedRecords.length} verified interviews
            </span>
          </div>
          <button
            type="button"
            onClick={() => setActiveOverviewFilter(null)}
            className="border-0 inline-flex items-center gap-1 px-3 py-1 rounded-full bg-white hover:bg-[#DCE8F7] text-[13px] font-semibold text-[#234B78] cursor-pointer shrink-0 shadow-[0_1px_4px_rgba(30,36,33,0.08)] dark:shadow-[0_1px_5px_rgba(0,0,0,0.28)]"
          >
            <X className="w-3.5 h-3.5" />
            <span>Clear Filter</span>
          </button>
        </div>
      )}

      {/* Flush Top Connected Rectangular Sub-Tab Strip (with Gliding Active Surface Block) */}
      <div className="space-y-2">
        <div
          ref={subTabsRef}
          role="tablist"
          aria-label="ADKOTM Decode Analytics Dimensions"
          className="relative flex w-full items-stretch rounded-xl border-0 bg-[#F2F5F3] dark:bg-white/[0.04] dark:border dark:border-white/[0.05] overflow-x-auto no-scrollbar divide-x divide-[#E2E6E4]/60 dark:divide-white/[0.06] shadow-[0_1px_4px_rgba(30,36,33,0.04)] dark:shadow-[0_4px_20px_rgba(0,0,0,0.3)]"
        >
          {/* Single Gliding Elevated Active Tab Block + Bottom Accent */}
          {subTabIndicator.ready && subTabIndicator.width > 0 && (
            <span
              aria-hidden="true"
              style={{
                transform: `translate3d(${subTabIndicator.left}px, 0, 0)`,
                width: `${subTabIndicator.width}px`,
              }}
              className={`pointer-events-none absolute inset-y-0 left-0 z-0 bg-white dark:bg-white/[0.08] shadow-sm will-change-[transform,width] ${
                activeTab === FOLDER_TABS[0].id
                  ? 'rounded-l-xl'
                  : activeTab === FOLDER_TABS[FOLDER_TABS.length - 1].id
                  ? 'rounded-r-xl'
                  : 'rounded-none'
              } ${
                subTabAnimated
                  ? 'transition-[transform,width] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]'
                  : 'transition-none'
              }`}
            >
              <span
                style={{ backgroundColor: activeSubTabMeta.activeBarColor }}
                className="absolute inset-x-0 bottom-0 h-[2.5px]"
              />
            </span>
          )}

          {FOLDER_TABS.map((tab, idx) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            const count = tabCounts[tab.id] ?? 0;

            return (
              <button
                key={tab.id}
                ref={setSubTabRef(tab.id)}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setActiveTab(tab.id)}
                className={`group relative z-10 flex-auto shrink-0 min-h-[46px] inline-flex items-center justify-center gap-1.5 px-2 xl:px-3 py-2.5 text-[11.5px] xl:text-[12px] whitespace-nowrap border-0 !bg-transparent !shadow-none transition-colors duration-200 cursor-pointer ${
                  idx === 0
                    ? 'rounded-l-xl'
                    : idx === FOLDER_TABS.length - 1
                    ? 'rounded-r-xl'
                    : 'rounded-none'
                } ${
                  isActive
                    ? 'text-[#1E2421] dark:text-[#F3F6F4] font-semibold'
                    : 'text-[#444846] dark:text-[#A3B0AA] font-medium hover:text-[#1E2421] dark:hover:text-[#F3F6F4]'
                }`}
              >
                <Icon
                  className={`w-3.5 h-3.5 shrink-0 transition-colors ${
                    isActive
                      ? tab.activeAccentClass
                      : 'text-[#727975] dark:text-[#8E9C96] group-hover:text-[#1E2421] dark:group-hover:text-[#F3F6F4]'
                  }`}
                />
                <span className="font-heading uppercase tracking-[0.06em] text-[11px] font-semibold">
                  {tab.label}
                </span>
                <span
                  className={`px-1.5 py-0.5 rounded-full text-[11px] font-semibold tabular-nums leading-none shrink-0 ${
                    isActive
                      ? tab.badgeActiveClass
                      : 'bg-[#E7ECE9] dark:bg-[#2A332F] text-[#444846] dark:text-[#C4D0CA]'
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        {/* Flattened Main Canvas Body (Single Card Depth) */}
        <div
          role="tabpanel"
          aria-label={`Analytics content for ${activeTab}`}
          className="pt-3"
        >
          {activeTab === 'overview' ? (
            <div className="space-y-6">
              <OverviewBentoTab
                datasetsByDim={datasetsByDim}
                totalRecords={scopedVerifiedRecords.length}
                onSelectTab={(dim) => setActiveTab(dim)}
                onTraceItem={(item) => setTraceItem(item)}
                onOpenMap={onOpenMap}
                activeFilterKey={activeOverviewFilter?.filterKey || null}
              />
              <CohortProductBreakdownPanel records={scopedVerifiedRecords} />
            </div>
          ) : (
            <div className="space-y-6">
              {/* Dimension Sub-Header Directly on Main Canvas */}
              <div className="px-1 pt-2 pb-1 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 flex-wrap">
                  <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] uppercase tracking-[0.08em] font-semibold bg-[#EEF4FB] text-[#234B78] border border-[#528BCA]/35">
                    {FOLDER_TABS.find((t) => t.id === activeTab)?.label || activeTab}
                  </span>
                  <span className="text-[13px] font-normal text-[#64748B] tabular-nums">
                    {datasetsByDim[activeTab].totalSignals} coded signals across{' '}
                    {datasetsByDim[activeTab].groups.length} parameter group
                    {datasetsByDim[activeTab].groups.length === 1 ? '' : 's'}
                  </span>
                </div>

                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => openManageModal('create')}
                  className="self-start sm:self-auto"
                >
                  <FolderKanban className="w-4 h-4 text-[#528BCA]" />
                  <span>+ Add {activeTab} Category / Parameter</span>
                </Button>
              </div>

              <DimensionBreakdownSection
                dataset={datasetsByDim[activeTab]}
                activityCooccurrence={activeTab === 'A' ? activityCooccurrence : undefined}
                onTraceItem={(item) => setTraceItem(item)}
                onRenameCode={handleRenameCode}
                onDeleteCode={handleDeleteCode}
              />
            </div>
          )}
        </div>
      </div>

      {/* Right-Side Traceability Audit Drawer */}
      <TraceabilityDrawer
        item={traceItem}
        onClose={() => setTraceItem(null)}
        onOpenCard={onOpenCard}
        isFilterActive={Boolean(
          traceItem && activeOverviewFilter?.filterKey === getItemFilterKey(traceItem)
        )}
        onToggleOverviewFilter={handleToggleOverviewFilter}
      />

      {/* Dedicated Manage Categories CRUD Modal */}
      {isManageModalOpen && (
        <ManageCategoriesModal
          isOpen={isManageModalOpen}
          allDecodedRecords={allDecodedRecords}
          customCategories={customCategories}
          initialTab={manageInitialTab}
          initialDimension={activeTab === 'overview' ? 'ALL' : activeTab}
          onClose={() => setIsManageModalOpen(false)}
          onCreateCategory={handleCreateCategory}
          onRenameCode={handleRenameCode}
          onMergeCodes={handleMergeCodes}
          onDeleteCode={handleDeleteCode}
        />
      )}
    </div>
  );
};
