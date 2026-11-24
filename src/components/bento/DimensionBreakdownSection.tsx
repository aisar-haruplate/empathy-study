import React, { useRef, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  Check,
  Edit3,
  FileSpreadsheet,
  Filter,
  Image as ImageIcon,
  Info,
  MapPin,
  MoreHorizontal,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type { ADKOTMDimensionKey } from '../../types';
import { lerpInt, useChartReveal } from '../../hooks/useChartReveal';
import type {
  ActivityCooccurrenceMatrix,
  TraceableBreakdownItem,
  TraceableDimensionDataset,
  TraceableGroup,
} from '../../lib/decodeAnalytics';
import { exportBentoCardAsPng, exportCardDataAsCsv } from '../../lib/cardExport';
import { stripRecordingExtension } from '../../lib/adkotmCopilot';

interface DimensionBreakdownSectionProps {
  dataset: TraceableDimensionDataset;
  activityCooccurrence?: ActivityCooccurrenceMatrix;
  onTraceItem: (item: TraceableBreakdownItem) => void;
  onRenameCode: (params: {
    dimension: ADKOTMDimensionKey;
    fieldKey?: string;
    oldLabel: string;
    newLabel: string;
    customCategoryId?: string;
  }) => void;
  onDeleteCode: (params: {
    dimension: ADKOTMDimensionKey;
    fieldKey?: string;
    targetLabel?: string;
    mode: 'null' | 'reassign';
    reassignToLabel?: string;
    customCategoryId?: string;
    removeCustomParameterKey?: string;
  }) => void;
}

const MD3_BAR_PALETTE = [
  '#528BCA', // Cornflower Blue
  '#4FA896', // Mint Green
  '#F7D147', // Sunburst Yellow
  '#96D6C7', // Soft Mint
  '#E5B822', // Deep Sunburst
  '#7CA9DB', // Soft Cornflower
];

function buildDetailDonutArcPath(
  cx: number,
  cy: number,
  outerR: number,
  innerR: number,
  startDeg: number,
  endDeg: number
): string {
  const toRad = (deg: number) => ((deg - 90) * Math.PI) / 180;
  const largeArc = endDeg - startDeg > 180 ? 1 : 0;
  const x1 = cx + outerR * Math.cos(toRad(startDeg));
  const y1 = cy + outerR * Math.sin(toRad(startDeg));
  const x2 = cx + outerR * Math.cos(toRad(endDeg));
  const y2 = cy + outerR * Math.sin(toRad(endDeg));
  const x3 = cx + innerR * Math.cos(toRad(endDeg));
  const y3 = cy + innerR * Math.sin(toRad(endDeg));
  const x4 = cx + innerR * Math.cos(toRad(startDeg));
  const y4 = cy + innerR * Math.sin(toRad(startDeg));

  return [
    `M ${x1.toFixed(2)} ${y1.toFixed(2)}`,
    `A ${outerR} ${outerR} 0 ${largeArc} 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`,
    `L ${x3.toFixed(2)} ${y3.toFixed(2)}`,
    `A ${innerR} ${innerR} 0 ${largeArc} 0 ${x4.toFixed(2)} ${y4.toFixed(2)}`,
    'Z',
  ].join(' ');
}

function wrapLabelLines(label: string, maxCharsPerLine = 26): string[] {
  const words = label.trim().split(/\s+/);
  if (words.length <= 1 || label.length <= maxCharsPerLine) return [label];

  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxCharsPerLine || !current) {
      current = candidate;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);

  if (lines.length <= 2) return lines;
  return [lines[0], lines.slice(1).join(' ')];
}

const WrappedYAxisTick: React.FC<{
  x?: number;
  y?: number;
  payload?: { value?: string };
}> = ({ x = 0, y = 0, payload }) => {
  const raw = String(payload?.value || '');
  const lines = wrapLabelLines(raw, 28);
  const startDy = lines.length === 2 ? -4 : 4;

  return (
    <g transform={`translate(${x},${y})`}>
      <text
        x={-6}
        y={0}
        textAnchor="end"
        fill="#1C1B1F"
        fontSize={13}
        fontWeight={500}
        fontFamily="Roboto, Inter, sans-serif"
      >
        {lines.map((line, idx) => (
          <tspan key={idx} x={-6} dy={idx === 0 ? startDy : 15}>
            {line}
          </tspan>
        ))}
      </text>
    </g>
  );
};

interface GroupCardProps {
  group: TraceableGroup;
  onTraceItem: (item: TraceableBreakdownItem) => void;
  onRenameCode: DimensionBreakdownSectionProps['onRenameCode'];
  onDeleteCode: DimensionBreakdownSectionProps['onDeleteCode'];
}

const TraceableGroupCard: React.FC<GroupCardProps> = ({
  group,
  onTraceItem,
  onRenameCode,
  onDeleteCode,
}) => {
  const cardRef = useRef<HTMLDivElement>(null);
  const [infoOpen, setInfoOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  // Inline row Edit / Delete state
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [deletingItem, setDeletingItem] = useState<TraceableBreakdownItem | null>(null);
  const [deleteMode, setDeleteMode] = useState<'null' | 'reassign'>('null');
  const [reassignTo, setReassignTo] = useState('');

  // Quick search & recording filter (especially useful for A Â· Activities routines)
  const [searchQuery, setSearchQuery] = useState('');
  const [recordingFilter, setRecordingFilter] = useState<string>('all');
  const [showAllChartBars, setShowAllChartBars] = useState(false);
  const [expandedRecRowKeys, setExpandedRecRowKeys] = useState<Record<string, boolean>>({});
  const [hoveredItemKey, setHoveredItemKey] = useState<string | null>(null);
  const [includeNullInDonut, setIncludeNullInDonut] = useState(true);

  const statedItems = group.items.filter((item) => item.key !== '__null__');

  const recordingOptions = Array.from(
    new Set(
      statedItems.flatMap((item) =>
        (item.contributors || []).map((c) => stripRecordingExtension(c.fileName))
      )
    )
  ).sort((a, b) => a.localeCompare(b));

  const showFilterBar = group.dimension === 'A' || statedItems.length > 8;

  const filteredStatedItems = statedItems.filter((item) => {
    if (recordingFilter !== 'all') {
      const hasRec = (item.contributors || []).some(
        (c) => stripRecordingExtension(c.fileName) === recordingFilter
      );
      if (!hasRec) return false;
    }
    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      const matchesLabel = item.label.toLowerCase().includes(q);
      const matchesRec = (item.contributors || []).some((c) =>
        stripRecordingExtension(c.fileName).toLowerCase().includes(q)
      );
      if (!matchesLabel && !matchesRec) return false;
    }
    return true;
  });

  const CHART_CAP = 8;
  const visibleChartSource =
    showAllChartBars || searchQuery.trim() || recordingFilter !== 'all'
      ? filteredStatedItems
      : filteredStatedItems.slice(0, CHART_CAP);

  const chartItems = visibleChartSource.map((item, idx) => ({
    ...item,
    barColor: MD3_BAR_PALETTE[idx % MD3_BAR_PALETTE.length],
  }));

  const stackedRow =
    group.chartKind === 'stacked_100'
      ? [
          Object.fromEntries([
            ['name', group.title],
            ...group.items.map((item) => [item.label, item.totalPct]),
          ]),
        ]
      : [];

  const reassignOptions = statedItems
    .filter((i) => i.key !== deletingItem?.key)
    .map((i) => i.label);

  const handleExportCsv = () => {
    setMenuOpen(false);
    exportCardDataAsCsv(
      group.title,
      group.items.map((i) => ({
        label: i.label,
        count: i.count,
        percentage: i.key === '__null__' ? `${i.totalPct}% of total` : `${i.validPct}% of stated`,
        notes: `${i.totalContextText} | Recordings: ${i.contributors
          .map((c) => stripRecordingExtension(c.fileName))
          .join('; ')}`,
      })),
      {
        statedCount: group.statedCount,
        unstatedCount: group.unstatedCount,
        totalRecords: group.totalRecords,
      }
    );
  };

  const handleExportPng = async () => {
    setMenuOpen(false);
    await exportBentoCardAsPng({
      containerEl: cardRef.current,
      title: group.title,
      code: group.dimension,
      subtitle: group.subtitle,
      fallbackData: statedItems.map((i) => ({
        label: i.label,
        count: i.count,
        color: i.color,
      })),
      fallbackTotal: group.statedCount,
    });
  };

  const HARUPLATE_BAR_COLORS = ['#528BCA', '#4FA896', '#E5B822', '#7C8CE0', '#D97A75', '#96D6C7'];
  const maxStatedPct = Math.max(1, ...filteredStatedItems.map((i) => i.validPct || 0));
  const { ref: revealRef, progress: chartProgress, rowProgress } = useChartReveal(
    `${group.id}-${group.dimension}-${group.statedCount}-${filteredStatedItems.length}`,
    { durationMs: 700, staggerTailMs: 240 }
  );

  return (
    <div
      ref={(el) => {
        cardRef.current = el;
        revealRef(el);
      }}
      className="rounded-3xl border-0 bg-white dark:bg-[#1A201D] shadow-[0_2px_10px_-2px_rgba(30,36,33,0.06)] dark:shadow-[0_2px_12px_-2px_rgba(0,0,0,0.32)] overflow-hidden transition-all duration-300 hover:shadow-md"
    >
      {/* Streamlined Parameter Card Header with Inline Metadata Badge Strip */}
      <div className="px-6 pt-6 pb-4 space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h4 className="font-heading text-base sm:text-lg font-semibold text-[#1E293B] tracking-tight">
                {group.title}
              </h4>
              {group.infoTooltipBody && (
                <div className="relative inline-flex">
                  <button
                    type="button"
                    onClick={() => setInfoOpen((prev) => !prev)}
                    aria-label={group.infoTooltipTitle || 'Architecture distinction'}
                    className="p-1 rounded-full text-[#64748B] hover:text-[#1E293B] hover:bg-[#F2F5F3] cursor-pointer"
                    title="Click for RL vs IL separation details"
                  >
                    <Info className="w-4 h-4" />
                  </button>
                  {infoOpen && (
                    <div
                      role="tooltip"
                      className="absolute left-0 top-full mt-1.5 z-30 w-72 rounded-2xl border-0 bg-white dark:bg-[#1A201D] p-3.5 shadow-[0_2px_10px_-2px_rgba(30,36,33,0.06)] dark:shadow-[0_2px_12px_-2px_rgba(0,0,0,0.32)] text-left"
                    >
                      {group.infoTooltipTitle && (
                        <div className="font-heading text-[13px] font-semibold text-[#1E293B] mb-1">
                          {group.infoTooltipTitle}
                        </div>
                      )}
                      <p className="text-[13px] text-[#64748B] leading-relaxed">
                        {group.infoTooltipBody}
                      </p>
                    </div>
                  )}
                </div>
              )}
            </div>
            <p className="text-[13px] font-normal text-[#64748B] mt-1 leading-relaxed">
              {group.subtitle}
            </p>
          </div>

          <div className="relative shrink-0">
            <button
              type="button"
              onClick={() => setMenuOpen((prev) => !prev)}
              className="border-0 p-2 rounded-full bg-[#FFFFFF] hover:bg-[#F2F5F3] text-[#64748B] hover:text-[#1E293B] cursor-pointer transition-colors shadow-[0_1px_4px_rgba(30,36,33,0.08)] dark:shadow-[0_1px_5px_rgba(0,0,0,0.28)]"
              aria-label={`Export options for ${group.title}`}
            >
              <MoreHorizontal className="w-4 h-4" />
            </button>
            {menuOpen && (
              <div
                role="menu"
                className="absolute right-0 top-full mt-1.5 z-30 w-48 rounded-2xl border-0 bg-white dark:bg-[#1A201D] py-1.5 shadow-[0_2px_10px_-2px_rgba(30,36,33,0.06)] dark:shadow-[0_2px_12px_-2px_rgba(0,0,0,0.32)]"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={handleExportCsv}
                  className="w-full px-3.5 py-2 text-left text-[13px] font-medium text-[#1E293B] hover:bg-[#F2F5F3] flex items-center gap-2 cursor-pointer"
                >
                  <FileSpreadsheet className="w-4 h-4 text-[#4FA896]" />
                  <span>Export Table CSV</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={handleExportPng}
                  className="w-full px-3.5 py-2 text-left text-[13px] font-medium text-[#1E293B] hover:bg-[#F2F5F3] flex items-center gap-2 cursor-pointer"
                >
                  <ImageIcon className="w-4 h-4 text-[#528BCA]" />
                  <span>Export Chart PNG</span>
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Compact Inline Metadata Badge Strip (No Extra Horizontal Divider Rule) */}
        <div className="flex flex-wrap items-center gap-2 text-xs tabular-nums">
          <span className="inline-flex items-center px-2.5 py-1 rounded-full bg-[#F2F5F3] text-[#1E293B] font-semibold">
            Stated: {group.statedCount}
          </span>
          <span className="inline-flex items-center px-2.5 py-1 rounded-full bg-[#F2F5F3] text-[#64748B] font-normal">
            Unstated (null): {group.unstatedCount}
          </span>
          <span className="inline-flex items-center px-2.5 py-1 rounded-full bg-[#F2F5F3] text-[#64748B] font-normal">
            Total Active: {group.totalRecords}
          </span>
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#EEF4FB] text-[#234B78] font-medium border border-[#528BCA]/25">
            <span>Valid % over {group.statedCount} stated</span>
          </span>
        </div>

        {/* Compact Quick Filter Bar for Activities & Large Lists */}
        {showFilterBar && statedItems.length > 0 && (
          <div className="flex flex-col sm:flex-row sm:items-center gap-2 pt-1">
            <div className="relative flex-1 min-w-0">
              <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter by keyword or source recording..."
                aria-label={`Filter ${group.title}`}
                className="min-h-[38px] w-full pl-9 pr-3 py-1.5 text-sm rounded-full border border-[#E2E6E4] bg-[#F2F5F3]/70 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#528BCA]/25 focus:border-[#528BCA] text-[#1E293B] placeholder:text-[#64748B]"
              />
            </div>

            {recordingOptions.length > 0 && (
              <div className="min-h-[38px] inline-flex items-center gap-1.5 bg-[#F2F5F3] border border-[#E2E6E4] rounded-full px-3 py-1 shrink-0">
                <Filter className="w-3.5 h-3.5 text-[#528BCA] shrink-0" />
                <select
                  aria-label={`Filter ${group.title} by recording`}
                  value={recordingFilter}
                  onChange={(e) => setRecordingFilter(e.target.value)}
                  className="text-xs font-medium text-[#1E293B] bg-transparent border-none focus:outline-none cursor-pointer max-w-[200px]"
                >
                  <option value="all">All Recordings ({recordingOptions.length})</option>
                  {recordingOptions.map((recName) => (
                    <option key={recName} value={recName}>
                      {recName}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {(searchQuery.trim() || recordingFilter !== 'all') && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setRecordingFilter('all');
                }}
                className="min-h-[38px] inline-flex items-center gap-1 px-3 py-1 rounded-full bg-[#FBEAE9] hover:bg-[#D97A75]/25 text-xs font-medium text-[#7A3A36] cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
                <span>Clear</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Inline Safe Delete Banner */}
      {deletingItem && (
        <div className="mx-6 mb-4 rounded-2xl border-0 bg-[#FDF4F3] shadow-[0_1px_4px_rgba(30,36,33,0.04)] dark:shadow-[0_1px_6px_rgba(0,0,0,0.24)] p-4 space-y-3">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-[#D97A75] shrink-0 mt-1" />
            <div>
              <div className="font-heading text-sm font-semibold text-[#7A3A36]">
                Remove &ldquo;{deletingItem.label}&rdquo;
              </div>
              <p className="text-[13px] leading-relaxed text-[#7A3A36]/90 mt-0.5">
                Affects <strong className="tabular-nums">{deletingItem.count}</strong> Human-Verified record{deletingItem.count === 1 ? '' : 's'} (and matching drafts). Choose action:
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pl-6">
            <label className="flex items-start gap-2 rounded-xl border border-[#D97A75]/35 bg-white p-3 text-sm cursor-pointer">
              <input
                type="radio"
                name={`row-del-${group.id}`}
                checked={deleteMode === 'null'}
                onChange={() => setDeleteMode('null')}
                className="mt-1"
              />
              <div>
                <div className="font-semibold text-[#1E293B]">Set fields back to null</div>
                <div className="text-xs text-[#64748B]">Preserves quotes; clears label</div>
              </div>
            </label>

            <label className="flex items-start gap-2 rounded-xl border border-[#D97A75]/35 bg-white p-3 text-sm cursor-pointer">
              <input
                type="radio"
                name={`row-del-${group.id}`}
                checked={deleteMode === 'reassign'}
                onChange={() => setDeleteMode('reassign')}
                className="mt-1"
              />
              <div className="flex-1 min-w-0">
                <div className="font-semibold text-[#1E293B]">Reassign to category</div>
                {deleteMode === 'reassign' && (
                  <div className="mt-2">
                    <input
                      type="text"
                      list={`row-reassign-${group.id}`}
                      value={reassignTo}
                      onChange={(e) => setReassignTo(e.target.value)}
                      placeholder="Target category..."
                      className="w-full px-3 py-1.5 text-sm rounded-full border border-[#E2E6E4] focus:outline-none focus:ring-2 focus:ring-[#528BCA]/40"
                    />
                    <datalist id={`row-reassign-${group.id}`}>
                      {reassignOptions.map((opt) => (
                        <option key={opt} value={opt} />
                      ))}
                    </datalist>
                  </div>
                )}
              </div>
            </label>
          </div>

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setDeletingItem(null)}
              className="border-0 px-4 py-1.5 rounded-full bg-white text-xs font-semibold text-[#64748B] hover:bg-[#F2F5F3] cursor-pointer shadow-[0_1px_4px_rgba(30,36,33,0.08)] dark:shadow-[0_1px_5px_rgba(0,0,0,0.28)]"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={deleteMode === 'reassign' && !reassignTo.trim()}
              onClick={() => {
                onDeleteCode({
                  dimension: deletingItem.dimension,
                  fieldKey: deletingItem.fieldKey,
                  targetLabel: deletingItem.label,
                  mode: deleteMode,
                  reassignToLabel: deleteMode === 'reassign' ? reassignTo.trim() : undefined,
                  customCategoryId: deletingItem.customCategoryId,
                });
                setDeletingItem(null);
                setReassignTo('');
              }}
              className="px-4 py-1.5 rounded-full bg-[#D97A75] hover:bg-[#C66661] text-white text-xs font-semibold cursor-pointer disabled:opacity-40"
            >
              Apply Removal
            </button>
          </div>
        </div>
      )}

      {/* Two-Part Parameter Visualization: Top Donut + Rounded Pill Bar Stack, Bottom Traceable Summary Table */}
      {statedItems.length === 0 ? (
        <div className="mx-6 mb-6 py-8 text-center rounded-2xl border-0 bg-[#F2F5F3] dark:bg-[#222926] shadow-[0_1px_4px_rgba(30,36,33,0.04)] dark:shadow-[0_1px_6px_rgba(0,0,0,0.24)]">
          <p className="font-heading text-base font-semibold text-[#1E293B]">
            No stated records for {group.title} yet
          </p>
          <p className="text-[13px] text-[#64748B] mt-1">
            {group.unstatedCount} of {group.totalRecords} Human-Verified records currently have null for this field.
          </p>
        </div>
      ) : filteredStatedItems.length === 0 ? (
        <div className="mx-6 mb-6 py-8 text-center rounded-2xl border-0 bg-[#F2F5F3] dark:bg-[#222926] shadow-[0_1px_4px_rgba(30,36,33,0.04)] dark:shadow-[0_1px_6px_rgba(0,0,0,0.24)]">
          <p className="font-heading text-sm font-semibold text-[#1E293B]">
            No categories match your current filter.
          </p>
        </div>
      ) : (
        <>
          {/* Dimension-Specific Top Visualization:
              - O & D: 2D Stated / Mentions Donut Ring + Rounded Horizontal Bar Pills
              - A & T: Clean Horizontal Bar Chart (12px rounded-xl bars)
              - K: Segmented Stacked Bar Chart + Inline Legend
              - M: Location Totals Summary Cards (No Chart) */}
          {(() => {
            const coloredItems = filteredStatedItems.map((item, idx) => ({
              ...item,
              seriesColor:
                group.dimension === 'A'
                  ? idx === 0
                    ? '#4FA896'
                    : '#96D6C7'
                  : group.dimension === 'T'
                  ? idx === 0
                    ? '#D97A75'
                    : HARUPLATE_BAR_COLORS[idx % HARUPLATE_BAR_COLORS.length]
                  : HARUPLATE_BAR_COLORS[idx % HARUPLATE_BAR_COLORS.length],
            }));
            const totalMentions = coloredItems.reduce((sum, i) => sum + i.count, 0);
            const maxItemCount = Math.max(1, ...coloredItems.map((i) => i.count));

            // 1. O · OBJECTS & D · DEMOGRAPHICS → Donut Chart + Rounded Pill Bar Stack
            if (group.dimension === 'O' || group.dimension === 'D') {
              const cx = 96;
              const cy = 96;
              const outerR = 78;
              const innerR = 48;

              let runningAngle = 0;
              const arcs = coloredItems.map((item) => {
                const sweep = totalMentions > 0 ? (item.count / totalMentions) * 360 : 0;
                const startAngle = runningAngle;
                const endAngle = runningAngle + sweep;
                runningAngle = endAngle;
                return { item, startAngle, endAngle };
              });

              return (
                <div className="px-6 pb-6 flex flex-col lg:flex-row items-center gap-6">
                  {/* Left: Clean 2D Stated / Mentions Donut Ring */}
                  <div className="relative shrink-0">
                    <svg
                      viewBox="0 0 192 192"
                      className="w-[184px] h-[184px] overflow-visible"
                      role="img"
                      aria-label={`${group.title} stated distribution`}
                    >
                      {coloredItems.length === 1 ? (
                        (() => {
                          const r = (outerR + innerR) / 2;
                          const circ = 2 * Math.PI * r;
                          return (
                            <circle
                              cx={cx}
                              cy={cy}
                              r={r}
                              fill="none"
                              stroke={coloredItems[0].seriesColor}
                              strokeWidth={outerR - innerR}
                              strokeDasharray={`${circ * chartProgress} ${circ}`}
                              transform={`rotate(-90 ${cx} ${cy})`}
                              className="cursor-pointer transition-opacity duration-200"
                              onMouseEnter={() => setHoveredItemKey(coloredItems[0].key)}
                              onMouseLeave={() => setHoveredItemKey(null)}
                              onClick={() => onTraceItem(coloredItems[0])}
                            />
                          );
                        })()
                      ) : (
                        arcs.map(({ item, startAngle, endAngle }) => {
                          const isHovered = hoveredItemKey === item.key;
                          const animStart = startAngle * chartProgress;
                          const animEnd = endAngle * chartProgress;
                          if (animEnd - animStart < 0.25) return null;
                          return (
                            <path
                              key={item.key}
                              d={buildDetailDonutArcPath(cx, cy, outerR, innerR, animStart, animEnd)}
                              fill={item.seriesColor}
                              stroke="#FFFFFF"
                              strokeWidth={2.5}
                              className="cursor-pointer transition-opacity duration-200"
                              style={{
                                opacity: hoveredItemKey && !isHovered ? 0.4 : 1,
                                transform: isHovered ? 'scale(1.03)' : 'scale(1)',
                                transformOrigin: `${cx}px ${cy}px`,
                              }}
                              onMouseEnter={() => setHoveredItemKey(item.key)}
                              onMouseLeave={() => setHoveredItemKey(null)}
                              onClick={() => onTraceItem(item)}
                            >
                              <title>
                                {item.label}: {item.count} ({item.validPct}% stated)
                              </title>
                            </path>
                          );
                        })
                      )}

                      <text
                        x={cx}
                        y={cy - 4}
                        textAnchor="middle"
                        fill="#1E293B"
                        fontSize="22"
                        fontWeight="700"
                      >
                        {lerpInt(group.statedCount, chartProgress)}
                      </text>
                      <text
                        x={cx}
                        y={cy + 13}
                        textAnchor="middle"
                        fill="#64748B"
                        fontSize="11"
                        fontWeight="500"
                      >
                        Stated
                      </text>
                      <text
                        x={cx}
                        y={cy + 27}
                        textAnchor="middle"
                        fill="#64748B"
                        fontSize="10"
                      >
                        {lerpInt(totalMentions, chartProgress)} mention{totalMentions === 1 ? '' : 's'}
                      </text>
                    </svg>
                  </div>

                  {/* Right: Stack of Full-Width Rounded Horizontal Bar Pills */}
                  <div className="flex-1 w-full grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {coloredItems.map((item, idx) => {
                      const isHovered = hoveredItemKey === item.key;
                      const p = rowProgress(idx);
                      const barPct = Math.max(8, Math.round((item.count / maxItemCount) * 100));
                      return (
                        <button
                          key={item.key}
                          type="button"
                          onMouseEnter={() => setHoveredItemKey(item.key)}
                          onMouseLeave={() => setHoveredItemKey(null)}
                          onClick={() => onTraceItem(item)}
                          className={`text-left p-3.5 rounded-2xl border-0 shadow-[0_1px_4px_rgba(30,36,33,0.04)] dark:shadow-[0_1px_6px_rgba(0,0,0,0.24)] transition-all duration-200 cursor-pointer ${
                            isHovered
                              ? 'bg-[#EEF4FB]/70 ring-1 ring-[#528BCA]/45'
                              : 'bg-[#F2F5F3] dark:bg-[#222926] hover:bg-[#E7ECE9] dark:hover:bg-[#2A332F]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 mb-2">
                            <span className="inline-flex items-center gap-2 min-w-0">
                              <span
                                className="w-2.5 h-2.5 rounded-full shrink-0"
                                style={{ backgroundColor: item.seriesColor }}
                              />
                              <span className="font-heading text-sm font-semibold text-[#1E293B] truncate">
                                {item.label}
                              </span>
                            </span>
                            <span className="font-heading text-xs font-bold text-[#1E293B] tabular-nums shrink-0 whitespace-nowrap">
                              {lerpInt(item.count, p)}{' '}
                              <span className="font-normal text-[#64748B]">({lerpInt(item.validPct, p)}%)</span>
                            </span>
                          </div>
                          <div className="w-full h-2 rounded-full bg-[#F2F5F3] overflow-hidden">
                            <div
                              className="h-full rounded-full origin-left"
                              style={{ width: `${barPct * p}%`, backgroundColor: item.seriesColor }}
                            />
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            }

            // 2. K · KNOWLEDGE → Segmented Stacked Bar Chart + Inline Legend
            if (group.dimension === 'K') {
              return (
                <div className="px-6 pb-6 space-y-3.5">
                  <div className="w-full h-11 rounded-2xl overflow-hidden flex border-0 bg-[#F2F5F3] dark:bg-[#222926] shadow-[0_1px_4px_rgba(30,36,33,0.04)] dark:shadow-[0_1px_6px_rgba(0,0,0,0.24)]">
                    {coloredItems.map((item) => {
                      const sharePct =
                        totalMentions > 0 ? Math.max(8, (item.count / totalMentions) * 100) : 0;
                      const isHovered = hoveredItemKey === item.key;
                      return (
                        <button
                          key={item.key}
                          type="button"
                          onClick={() => onTraceItem(item)}
                          onMouseEnter={() => setHoveredItemKey(item.key)}
                          onMouseLeave={() => setHoveredItemKey(null)}
                          style={{
                            width: `${sharePct * chartProgress}%`,
                            backgroundColor: item.seriesColor,
                          }}
                          className={`h-full flex items-center justify-center px-2.5 text-xs font-heading font-bold text-white transition-opacity duration-200 cursor-pointer overflow-hidden ${
                            isHovered ? 'brightness-95 ring-2 ring-inset ring-white/80' : ''
                          }`}
                          title={`${item.label}: ${item.count} (${item.validPct}% of stated)`}
                        >
                          <span className="truncate">
                            {item.label} ({lerpInt(item.validPct, chartProgress)}%)
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {coloredItems.map((item) => {
                      const isHovered = hoveredItemKey === item.key;
                      return (
                        <button
                          key={item.key}
                          type="button"
                          onMouseEnter={() => setHoveredItemKey(item.key)}
                          onMouseLeave={() => setHoveredItemKey(null)}
                          onClick={() => onTraceItem(item)}
                          className={`border-0 inline-flex items-center gap-2 px-3 py-1.5 rounded-full text-xs transition-colors cursor-pointer shadow-[0_1px_4px_rgba(30,36,33,0.08)] dark:shadow-[0_1px_5px_rgba(0,0,0,0.28)] ${
                            isHovered
                              ? 'border-0 bg-[#EEF4FB] text-[#1E293B] shadow-[0_1px_4px_rgba(30,36,33,0.08)] dark:shadow-[0_1px_5px_rgba(0,0,0,0.28)]'
                              : 'border-0 bg-[#FFFFFF] text-[#1E293B] shadow-[0_1px_4px_rgba(30,36,33,0.08)] dark:shadow-[0_1px_5px_rgba(0,0,0,0.28)]'
                          }`}
                        >
                          <span
                            className="w-2.5 h-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: item.seriesColor }}
                          />
                          <span className="font-heading font-semibold">{item.label}</span>
                          <span className="font-heading font-bold tabular-nums text-[#1E293B]">
                            {item.count}{' '}
                            <span className="font-normal text-[#64748B]">({item.validPct}%)</span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            }

            // 3. M · METADATA → Location Totals Summary Cards (No Chart)
            if (group.dimension === 'M') {
              return (
                <div className="px-6 pb-6 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {coloredItems.map((item, idx) => {
                    const isHovered = hoveredItemKey === item.key;
                    const p = rowProgress(idx);
                    return (
                      <button
                        key={item.key}
                        type="button"
                        onMouseEnter={() => setHoveredItemKey(item.key)}
                        onMouseLeave={() => setHoveredItemKey(null)}
                        onClick={() => onTraceItem(item)}
                        style={{
                          opacity: p,
                          transform: `translate3d(0, ${(1 - p) * 6}px, 0)`,
                        }}
                        className={`text-left p-4 rounded-2xl border-0 shadow-[0_1px_4px_rgba(30,36,33,0.04)] dark:shadow-[0_1px_6px_rgba(0,0,0,0.24)] transition-colors duration-200 cursor-pointer flex items-center justify-between gap-3 ${
                          isHovered
                            ? 'bg-[#EEF4FB]/70 ring-1 ring-[#528BCA]/45'
                            : 'bg-[#F2F5F3] dark:bg-[#222926] hover:bg-[#E7ECE9] dark:hover:bg-[#2A332F]'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="w-8 h-8 rounded-xl border-0 bg-white dark:bg-[#1A201D] shadow-[0_1px_4px_rgba(30,36,33,0.04)] text-[#528BCA] flex items-center justify-center shrink-0">
                            <MapPin className="w-4 h-4" />
                          </div>
                          <div className="min-w-0">
                            <div className="font-heading text-sm font-semibold text-[#1E293B] truncate">
                              {item.label}
                            </div>
                            <div className="text-xs text-[#64748B] tabular-nums">
                              {lerpInt(item.validPct, p)}% of stated
                            </div>
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <div className="font-heading text-lg font-bold text-[#1E293B] tabular-nums leading-none">
                            {lerpInt(item.count, p)}
                          </div>
                          <div className="text-[11px] text-[#64748B] mt-0.5">
                            interview{item.count === 1 ? '' : 's'}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              );
            }

            // 4. A · ACTIVITIES & T · TIMING → Clean Horizontal Bar Chart
            return (
              <div className="px-6 pb-6 space-y-2.5">
                {coloredItems.map((item, idx) => {
                  const isHovered = hoveredItemKey === item.key;
                  const p = rowProgress(idx);
                  const barPct = Math.max(6, Math.round((item.count / maxItemCount) * 100));
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onMouseEnter={() => setHoveredItemKey(item.key)}
                      onMouseLeave={() => setHoveredItemKey(null)}
                      onClick={() => onTraceItem(item)}
                      className={`w-full text-left p-3 rounded-2xl border-0 shadow-[0_1px_4px_rgba(30,36,33,0.04)] dark:shadow-[0_1px_6px_rgba(0,0,0,0.24)] transition-colors duration-200 cursor-pointer ${
                        isHovered
                          ? 'bg-[#EEF4FB]/70 ring-1 ring-[#528BCA]/45'
                          : 'bg-[#F2F5F3] dark:bg-[#222926] hover:bg-[#E7ECE9] dark:hover:bg-[#2A332F]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-3 mb-1.5">
                        <span className="font-heading text-sm font-semibold text-[#1E293B] break-words">
                          {item.label}
                        </span>
                        <span className="font-heading text-xs font-bold text-[#1E293B] tabular-nums whitespace-nowrap shrink-0">
                          {lerpInt(item.count, p)}{' '}
                          <span className="font-normal text-[#64748B]">({lerpInt(item.validPct, p)}%)</span>
                        </span>
                      </div>
                      <div className="h-3 w-full rounded-xl bg-[#E2E6E4] overflow-hidden">
                        <div
                          className="h-full rounded-xl origin-left"
                          style={{ width: `${barPct * p}%`, backgroundColor: item.seriesColor }}
                        />
                      </div>
                    </button>
                  );
                })}
              </div>
            );
          })()}

          {/* Bottom Traceable Summary Table */}
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead className="bg-[#F2F5F3]/75 border-y border-[#E2E6E4] font-heading text-xs font-semibold text-[#64748B]">
                <tr>
                  <th className="py-3 px-6 min-w-[200px]">Category Name</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Count</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">% of Stated</th>
                  <th className="py-3 px-4 min-w-[220px]">Source Recordings</th>
                  <th className="py-3 px-6 text-right whitespace-nowrap">Edit / Delete</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E6E4]/75 text-sm">
                {filteredStatedItems.map((item) => {
                  const isEditing = editingKey === item.key;
                  const isRecExpanded = Boolean(expandedRecRowKeys[item.key]);
                  const uniqueContributors = Array.from(
                    new Map(item.contributors.map((c) => [c.recordId, c])).values()
                  );
                  const visibleContributors = isRecExpanded
                    ? uniqueContributors
                    : uniqueContributors.slice(0, 2);
                  const extraCount = Math.max(0, uniqueContributors.length - 2);

                  return (
                    <tr
                      key={item.key}
                      onMouseEnter={() => setHoveredItemKey(item.key)}
                      onMouseLeave={() => setHoveredItemKey(null)}
                      className={`transition-colors ${
                        hoveredItemKey === item.key ? 'bg-[#EEF4FB]/45' : 'hover:bg-[#FDFCF8]'
                      }`}
                    >
                      {/* 1. Category Name */}
                      <td className="py-3.5 px-6 font-heading font-semibold text-[#1E293B] align-middle">
                        {isEditing ? (
                          <div className="flex items-center gap-1.5">
                            <input
                              type="text"
                              value={editDraft}
                              onChange={(e) => setEditDraft(e.target.value)}
                              className="px-3 py-1.5 text-sm rounded-full border border-[#528BCA] focus:outline-none focus:ring-2 focus:ring-[#528BCA]/30 w-48"
                              autoFocus
                            />
                            <button
                              type="button"
                              onClick={() => {
                                if (editDraft.trim()) {
                                  onRenameCode({
                                    dimension: item.dimension,
                                    fieldKey: item.fieldKey,
                                    oldLabel: item.label,
                                    newLabel: editDraft.trim(),
                                    customCategoryId: item.customCategoryId,
                                  });
                                }
                                setEditingKey(null);
                              }}
                              className="p-1.5 rounded-full bg-[#96D6C7] text-[#1E4D42] hover:bg-[#82C9B8] cursor-pointer"
                              title="Save rename"
                            >
                              <Check className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingKey(null)}
                              className="border-0 p-1.5 rounded-full bg-white text-[#64748B] cursor-pointer shadow-[0_1px_4px_rgba(30,36,33,0.08)] dark:shadow-[0_1px_5px_rgba(0,0,0,0.28)]"
                              title="Cancel"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => onTraceItem(item)}
                            className="text-left inline-flex items-center gap-2 hover:text-[#528BCA] cursor-pointer transition-colors"
                            title="Click to inspect verbatim quotes"
                          >
                            <span className="break-words">{item.label}</span>
                            {item.isCustom && (
                              <span className="text-[11px] font-semibold text-[#6B5306] bg-[#FEFBEB] border border-[#F7D147]/60 px-2 py-0.5 rounded-full">
                                Custom
                              </span>
                            )}
                          </button>
                        )}
                      </td>

                      {/* 2. Count */}
                      <td className="py-3.5 px-4 text-right align-middle whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => onTraceItem(item)}
                          className="border-0 inline-flex items-center px-2.5 py-0.5 rounded-full bg-[#FEFBEB] hover:bg-[#F7D147]/35 font-heading font-bold text-xs text-[#6B5306] tabular-nums cursor-pointer transition-colors shadow-[0_1px_4px_rgba(30,36,33,0.08)] dark:shadow-[0_1px_5px_rgba(0,0,0,0.28)]"
                          title={`Trace ${item.count} interview${item.count === 1 ? '' : 's'}`}
                        >
                          {item.count}
                        </button>
                      </td>

                      {/* 3. % of Stated */}
                      <td className="py-3.5 px-4 text-right align-middle whitespace-nowrap font-heading font-semibold text-sm text-[#64748B] tabular-nums">
                        {item.validPct}%
                      </td>

                    {/* 4. Source Recording Chips */}
                    <td className="py-3.5 px-4 align-middle">
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {visibleContributors.map((c) => (
                            <button
                              key={c.recordId}
                              type="button"
                              onClick={() => onTraceItem(item)}
                              className="border-0 px-2.5 py-0.5 rounded-full text-xs font-medium bg-[#F2F5F3] hover:bg-[#EEF4FB] text-[#444846] hover:text-[#234B78] cursor-pointer transition-colors truncate max-w-[180px] shadow-[0_1px_4px_rgba(30,36,33,0.08)] dark:shadow-[0_1px_5px_rgba(0,0,0,0.28)]"
                              title={stripRecordingExtension(c.fileName)}
                            >
                              {stripRecordingExtension(c.fileName)}
                            </button>
                          ))}
                          {extraCount > 0 && (
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedRecRowKeys((prev) => ({
                                  ...prev,
                                  [item.key]: !prev[item.key],
                                }))
                              }
                              className="px-2 py-0.5 rounded-full text-xs font-semibold bg-[#EEF4FB] hover:bg-[#DCE8F7] text-[#234B78] cursor-pointer whitespace-nowrap transition-colors"
                              aria-expanded={isRecExpanded}
                            >
                              {isRecExpanded ? 'Show less' : `+${extraCount} more`}
                            </button>
                          )}
                        </div>

                        {isRecExpanded && uniqueContributors.length > 0 && (
                          <div className="space-y-1.5 pt-1">
                            {uniqueContributors.map((c) => (
                              <div
                                key={`${c.recordId}-q`}
                                className="rounded-xl bg-[#F2F5F3] px-3 py-2 text-xs space-y-0.5"
                              >
                                <div className="font-semibold text-[#1E293B]">
                                  {stripRecordingExtension(c.fileName)}
                                </div>
                                {c.quote && (
                                  <p className="transcript-surface text-xs text-[#444846] italic">
                                    &ldquo;{c.quote}&rdquo;
                                  </p>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </td>

                    {/* 5. Subtle Edit / Delete Actions */}
                    <td className="py-3.5 px-6 text-right align-middle">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingKey(item.key);
                            setEditDraft(item.label);
                          }}
                          className="p-1.5 rounded-full text-[#64748B] hover:text-[#528BCA] hover:bg-[#EEF4FB] cursor-pointer transition-colors"
                          title="Inline rename across dataset"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setDeletingItem(item);
                            setDeleteMode('null');
                            setReassignTo(reassignOptions[0] || '');
                          }}
                          className="p-1.5 rounded-full text-[#64748B] hover:text-[#ED5353] hover:bg-[#FDF4F3] cursor-pointer transition-colors"
                          title="Delete or reassign category"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
};

const getHeatmapCellStyle = (
  count: number,
  maxCooccurrence: number,
  isDiagonal: boolean
): { bgClass: string; textClass: string } => {
  if (isDiagonal) {
    return {
      bgClass: 'bg-[#FDF3C7] border-[#F7D147]',
      textClass: 'text-[#3B2E00] font-bold',
    };
  }
  if (count === 0) {
    return {
      bgClass: 'bg-[#F2F5F3]/80 border-[#D5DDD8]',
      textClass: 'text-[#727975]/60',
    };
  }
  const ratio = maxCooccurrence > 0 ? count / maxCooccurrence : 1;
  if (ratio >= 0.75) {
    return {
      bgClass: 'bg-[#528BCA] border-[#3F76B4] hover:bg-[#4178B6]',
      textClass: 'text-white font-bold',
    };
  }
  if (ratio >= 0.4) {
    return {
      bgClass: 'bg-[#4FA896] border-[#3D8B7B] hover:bg-[#3F9382]',
      textClass: 'text-white font-bold',
    };
  }
  return {
    bgClass: 'bg-[#DDF3ED] border-[#96D6C7] hover:bg-[#C6ECE1]',
    textClass: 'text-[#133830] font-semibold',
  };
};

export const DimensionBreakdownSection: React.FC<DimensionBreakdownSectionProps> = ({
  dataset,
  activityCooccurrence,
  onTraceItem,
  onRenameCode,
  onDeleteCode,
}) => {
  const showHeatmap =
    dataset.dimension === 'A' &&
    activityCooccurrence &&
    activityCooccurrence.habits.length >= 2;

  return (
    <div className="space-y-6">
      {dataset.groups.map((group) => (
        <TraceableGroupCard
          key={group.id}
          group={group}
          onTraceItem={onTraceItem}
          onRenameCode={onRenameCode}
          onDeleteCode={onDeleteCode}
        />
      ))}

      {showHeatmap && activityCooccurrence && (
        <div className="rounded-3xl border-0 bg-white dark:bg-[#1A201D] shadow-[0_2px_10px_-2px_rgba(30,36,33,0.06)] dark:shadow-[0_2px_12px_-2px_rgba(0,0,0,0.32)] overflow-hidden">
          <div className="p-5 border-b border-[#EAE6DF] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-2.5 flex-wrap">
                <h4 className="font-heading text-base sm:text-lg font-bold text-[#292524] tracking-[-0.02em]">
                  Routine Co-Occurrence Matrix (Heatmap)
                </h4>
                <span className="px-3 py-0.5 rounded-full border border-[#96D6C7] bg-[#F2FBF8] text-[13px] font-mono font-bold text-[#1E4D42]">
                  Top {activityCooccurrence.habits.length} Habits
                </span>
              </div>
              <p className="text-base leading-[1.65] text-[#57534E] mt-1">
                Shows how frequently top specific routines appear together inside the same interview across {activityCooccurrence.totalRecords} verified interviews. Click any shaded cell to inspect shared transcripts and quotes.
              </p>
            </div>

            <div className="flex items-center gap-2 text-xs font-mono text-[#444846] shrink-0 flex-wrap">
              <span className="inline-flex items-center gap-1 mr-1.5">
                <span className="w-3.5 h-3.5 rounded bg-[#FDF3C7] border border-[#F7D147]" />
                <span>Self</span>
              </span>
              <span>Low</span>
              <span className="w-3.5 h-3.5 rounded bg-[#F2F5F3] border border-[#D5DDD8]" />
              <span className="w-3.5 h-3.5 rounded bg-[#DDF3ED] border border-[#96D6C7]" />
              <span className="w-3.5 h-3.5 rounded bg-[#4FA896] border border-[#3D8B7B]" />
              <span className="w-3.5 h-3.5 rounded bg-[#528BCA] border border-[#3F76B4]" />
              <span>High</span>
            </div>
          </div>

          <div className="p-5 overflow-x-auto">
            <table className="w-full border-collapse text-[13px] min-w-[640px]">
              <thead>
                <tr>
                  <th className="p-2 text-left text-[13px] font-semibold text-[#78716C] w-56">
                    Routine / Habit
                  </th>
                  {activityCooccurrence.habits.map((colHabit, colIdx) => (
                    <th
                      key={colHabit.key}
                      className="p-1.5 text-center align-bottom font-medium text-[#57534E] max-w-[110px]"
                      title={`${colHabit.label} (${colHabit.fieldLabel})`}
                    >
                      <div className="text-[13px] font-mono text-[#2B7A67] font-bold mb-0.5">
                        H{colIdx + 1}
                      </div>
                      <div className="text-[13px] leading-tight line-clamp-2 break-words font-normal text-[#57534E]">
                        {colHabit.shortLabel}
                      </div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {activityCooccurrence.habits.map((rowHabit, rowIdx) => (
                  <tr key={rowHabit.key} className="border-t border-[#EAE6DF]/70">
                    <th
                      scope="row"
                      className="py-2 pr-3 text-left font-medium text-[#292524] align-middle"
                      title={`${rowHabit.label} (${rowHabit.fieldLabel})`}
                    >
                      <button
                        type="button"
                        onClick={() => onTraceItem(rowHabit.item)}
                        className="text-left hover:text-[#1E4D42] cursor-pointer flex items-start gap-1.5"
                      >
                        <span className="text-[13px] font-mono font-bold text-[#2B7A67] mt-0.5 shrink-0">
                          H{rowIdx + 1}
                        </span>
                        <span className="text-[13px] sm:text-sm leading-snug line-clamp-2 break-words">
                          {rowHabit.label}
                        </span>
                      </button>
                    </th>

                    {activityCooccurrence.cells[rowIdx].map((cell) => {
                      const isDiagonal = cell.rowIndex === cell.colIndex;
                      const style = getHeatmapCellStyle(
                        cell.count,
                        activityCooccurrence.maxCooccurrence,
                        isDiagonal
                      );
                      const clickable = cell.count > 0;
                      return (
                        <td key={`${cell.rowIndex}-${cell.colIndex}`} className="p-1 text-center">
                          <button
                            type="button"
                            disabled={!clickable}
                            onClick={() => clickable && onTraceItem(cell.traceItem)}
                            title={
                              isDiagonal
                                ? `${rowHabit.label}: ${cell.count} interview${cell.count === 1 ? '' : 's'}`
                                : `${rowHabit.label} + ${activityCooccurrence.habits[cell.colIndex].label}: ${cell.count} co-occurrence${cell.count === 1 ? '' : 's'} (${cell.pctOfTotal}%)`
                            }
                            className={`border-0 w-full h-12 rounded-full font-mono text-[13px] tabular-nums transition-colors flex flex-col items-center justify-center shadow-[0_1px_4px_rgba(30,36,33,0.08)] dark:shadow-[0_1px_5px_rgba(0,0,0,0.28)] ${style.bgClass} ${style.textClass} ${
                              clickable ? 'cursor-pointer' : 'cursor-default'
                            }`}
                          >
                            <span>{cell.count}</span>
                            {!isDiagonal && cell.count > 0 && (
                              <span className="text-[13px] leading-none opacity-85 mt-0.5">
                                {cell.pctOfTotal}%
                              </span>
                            )}
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};

