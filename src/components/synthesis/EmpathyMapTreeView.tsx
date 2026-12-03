import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  GitBranch,
  MessageSquareQuote,
  Brain,
  Heart,
  Footprints,
  AlertTriangle,
  Sparkles,
  Plus,
  RotateCcw,
  Search,
  User,
  X,
} from 'lucide-react';
import type { InterviewRecord } from '../../types';
import {
  buildDynamicEmpathyProfile,
  groupVerifiedRecordsByDynamicRole,
  type AwarenessBranchItem,
  type CohortEmpathyMapBullets,
  type DynamicRoleGroup,
} from '../../lib/cohortAnalytics';
import { isHumanVerifiedRecord, stripRecordingExtension } from '../../lib/adkotmCopilot';
import { ChartExportActions } from '../ui/ExportableChartCard';
import { Button } from '../ui/Button';

interface EmpathyMapTreeViewProps {
  records: InterviewRecord[];
}

const STORAGE_KEY = 'empathy_study_role_empathy_maps_v1';

type QuadrantKey = keyof CohortEmpathyMapBullets;

function loadSavedOverrides(): Record<string, Partial<CohortEmpathyMapBullets>> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

interface CurvedBranchTreeProps {
  title: string;
  roleSubLabel?: string | null;
  count: number;
  tone: 'mint' | 'amber';
  branches: AwarenessBranchItem[];
  emptyMessage: string;
}

const CurvedBranchTree: React.FC<CurvedBranchTreeProps> = ({
  title,
  roleSubLabel,
  count,
  tone,
  branches,
  emptyMessage,
}) => {
  const strokeColor = tone === 'mint' ? '#4FA896' : '#E5B822';
  const rootPillClass =
    tone === 'mint'
      ? 'bg-[#E8F6F2] text-[#2F7A6B] dark:bg-[#4FA896]/20! dark:text-[#96D6C7]!'
      : 'bg-[#FDF7E2] text-[#8F6D0A] dark:bg-[#F7D147]/15! dark:text-[#F7D147]!';
  const countPillClass =
    tone === 'mint'
      ? 'bg-[#4FA896]/15 text-[#2F7A6B] dark:bg-[#4FA896]/25! dark:text-[#96D6C7]!'
      : 'bg-[#E5B822]/15 text-[#8F6D0A] dark:bg-[#F7D147]/20! dark:text-[#F7D147]!';

  if (branches.length === 0) {
    return (
      <div className="rounded-2xl border-0 bg-[#F2F5F3] dark:bg-[#222926] p-4 flex items-center justify-between gap-3">
        <div
          className={`inline-flex flex-col items-start px-3.5 py-2 rounded-2xl border-0 font-heading text-xs font-semibold shrink-0 ${rootPillClass}`}
        >
          <span>{title}</span>
          <span className="text-[11px] font-normal opacity-80 tabular-nums mt-0.5">
            {count} interview{count === 1 ? '' : 's'}
          </span>
        </div>
        <p className="text-xs text-[#64748B] flex-1">{emptyMessage}</p>
      </div>
    );
  }

  const rowHeight = 52;
  const totalHeight = Math.max(96, branches.length * rowHeight);
  const rootY = totalHeight / 2;

  return (
    <div className="rounded-2xl border-0 bg-[#F2F5F3] dark:bg-[#222926] p-4">
      <div className="flex items-stretch gap-0 overflow-x-auto">
        {/* Root Node */}
        <div className="flex items-center shrink-0">
          <div
            className={`inline-flex flex-col items-start px-3.5 py-2.5 rounded-2xl border-0 font-heading text-xs font-semibold min-w-[144px] max-w-[180px] ${rootPillClass}`}
          >
            <span>{title}</span>
            {roleSubLabel && (
              <span className="text-[10px] font-medium opacity-85 truncate max-w-full mt-0.5">
                {roleSubLabel}
              </span>
            )}
            <span className="text-[11px] font-normal opacity-80 tabular-nums mt-0.5">
              {count} interview{count === 1 ? '' : 's'}
            </span>
          </div>
        </div>

        {/* Curved Cubic-Bezier SVG Connectors */}
        <svg
          width="42"
          height={totalHeight}
          viewBox={`0 0 42 ${totalHeight}`}
          className="shrink-0 overflow-visible"
          aria-hidden="true"
        >
          {branches.map((b, idx) => {
            const targetY = idx * rowHeight + rowHeight / 2;
            const pathD = `M 0 ${rootY} C 21 ${rootY}, 21 ${targetY}, 42 ${targetY}`;
            return (
              <g key={b.id}>
                <path
                  d={pathD}
                  fill="none"
                  stroke={strokeColor}
                  strokeWidth="2"
                  strokeOpacity="0.65"
                />
                <circle cx="41" cy={targetY} r="3" fill={strokeColor} />
              </g>
            );
          })}
        </svg>

        {/* Branch Nodes & Sub-Leaves */}
        <div
          className="flex flex-col justify-around flex-1 min-w-[210px] gap-2"
          style={{ minHeight: `${totalHeight}px` }}
        >
          {branches.map((b) => (
            <div
              key={b.id}
              className="flex flex-wrap items-center gap-1.5 rounded-xl border-0 bg-white dark:bg-white/[0.05]! dark:border-0! dark:shadow-none! px-3 py-2 shadow-[0_1px_3px_rgba(30,36,33,0.05)]"
            >
              <span className="text-xs font-semibold text-[#1E293B] leading-snug">
                {b.label}
              </span>
              {b.count > 0 && (
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-semibold tabular-nums border-0 ${countPillClass}`}
                >
                  {b.count}
                </span>
              )}
              {b.children && b.children.length > 0 && (
                <div className="flex flex-wrap items-center gap-1 ml-1">
                  <span className="text-[#94A3B8] text-xs">→</span>
                  {b.children.map((ch) => (
                    <span
                      key={ch.label}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium border-0 bg-[#F2F5F3] text-[#444846] dark:bg-white/[0.08]! dark:text-[#CBD5E1]!"
                    >
                      {ch.label}
                      {typeof ch.count === 'number' && ch.count > 0 && (
                        <span className="opacity-70 tabular-nums">({ch.count})</span>
                      )}
                    </span>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

const TOP_QUADRANTS: {
  key: QuadrantKey;
  label: string;
  icon: React.FC<{ className?: string }>;
  pillClass: string;
}[] = [
  {
    key: 'says',
    label: 'SAYS',
    icon: MessageSquareQuote,
    pillClass: 'bg-[#EAF1FA] text-[#356399] dark:bg-[#528BCA]/20! dark:text-[#7FB3EB]!',
  },
  {
    key: 'thinks',
    label: 'THINKS',
    icon: Brain,
    pillClass: 'bg-[#EEF0FC] text-[#4956A8] dark:bg-[#7E8CE0]/20! dark:text-[#A5B4FC]!',
  },
  {
    key: 'feels',
    label: 'FEELS',
    icon: Heart,
    pillClass: 'bg-[#FDF7E2] text-[#8F6D0A] dark:bg-[#F7D147]/15! dark:text-[#F7D147]!',
  },
  {
    key: 'does',
    label: 'DOES',
    icon: Footprints,
    pillClass: 'bg-[#E8F6F2] text-[#2F7A6B] dark:bg-[#4FA896]/18! dark:text-[#96D6C7]!',
  },
];

interface RoleEmpathyCardProps {
  group: DynamicRoleGroup;
  overrides: Record<string, Partial<CohortEmpathyMapBullets>>;
  onSaveOverride: (overrideKey: string, next: Partial<CohortEmpathyMapBullets> | null) => void;
}

const RoleEmpathyCard: React.FC<RoleEmpathyCardProps> = ({
  group,
  overrides,
  onSaveOverride,
}) => {
  const cardRef = useRef<HTMLDivElement>(null);
  const [selectedParticipantId, setSelectedParticipantId] = useState<string>('ALL');
  const [addingQuadrant, setAddingQuadrant] = useState<QuadrantKey | null>(null);
  const [draftInputs, setDraftInputs] = useState<Partial<Record<QuadrantKey, string>>>({});

  const scopedRecords = useMemo(() => {
    if (selectedParticipantId === 'ALL') return group.records;
    const single = group.records.find((r) => r.id === selectedParticipantId);
    return single ? [single] : group.records;
  }, [group.records, selectedParticipantId]);

  const profile = useMemo(
    () => buildDynamicEmpathyProfile(scopedRecords, 'ALL', 'ALL'),
    [scopedRecords]
  );

  const overrideKey = `${group.roleKey}::${selectedParticipantId}`;
  const customBullets = overrides[overrideKey];

  const activeBullets: CohortEmpathyMapBullets = useMemo(
    () => ({
      says: customBullets?.says ?? profile.empathyMap.says,
      thinks: customBullets?.thinks ?? profile.empathyMap.thinks,
      feels: customBullets?.feels ?? profile.empathyMap.feels,
      does: customBullets?.does ?? profile.empathyMap.does,
      pains: customBullets?.pains ?? profile.empathyMap.pains,
      gains: customBullets?.gains ?? profile.empathyMap.gains,
    }),
    [customBullets, profile]
  );

  const exportSlug = `empathy-map-${group.roleLabel.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
  const anchorId = `empathy-role-${group.roleKey.replace(/[^a-z0-9]+/g, '-')}`;

  const handleAddBullet = (q: QuadrantKey) => {
    const text = (draftInputs[q] || '').trim();
    if (!text) return;
    onSaveOverride(overrideKey, {
      ...(customBullets || {}),
      [q]: [...activeBullets[q], text],
    });
    setDraftInputs((prev) => ({ ...prev, [q]: '' }));
    setAddingQuadrant(null);
  };

  const handleRemoveBullet = (q: QuadrantKey, idx: number) => {
    onSaveOverride(overrideKey, {
      ...(customBullets || {}),
      [q]: activeBullets[q].filter((_, i) => i !== idx),
    });
  };

  const renderQuadrantBox = (
    q: {
      key: QuadrantKey;
      label: string;
      icon: React.FC<{ className?: string }>;
      pillClass: string;
    },
    extraBgClass = 'bg-[#F2F5F3] dark:bg-[#222926]'
  ) => {
    const Icon = q.icon;
    const bullets = activeBullets[q.key];
    return (
      <div
        key={q.key}
        className={`rounded-2xl border-0 p-4 flex flex-col gap-2.5 ${extraBgClass}`}
      >
        <div className="flex items-center justify-between gap-2">
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold tracking-wider border-0 ${q.pillClass}`}
          >
            <Icon className="w-3.5 h-3.5" />
            {q.label}
          </span>
          <button
            type="button"
            data-export-ignore="true"
            onClick={() => setAddingQuadrant((prev) => (prev === q.key ? null : q.key))}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium border-0 bg-white/80 text-[#528BCA] hover:bg-[#EAF1FA] dark:bg-white/[0.06]! dark:text-[#7FB3EB]! dark:border-0! cursor-pointer transition-colors"
            title={`Add ${q.label} bullet`}
          >
            <Plus className="w-3 h-3" />
            Add
          </button>
        </div>

        {bullets.length === 0 ? (
          <p className="text-xs text-[#64748B] italic py-1">
            No stated signals extracted yet — click + Add to note.
          </p>
        ) : (
          <ul className="space-y-1.5 text-xs text-[#1E293B] leading-relaxed">
            {bullets.map((b, idx) => (
              <li key={`${q.key}-${idx}`} className="group flex items-start justify-between gap-2">
                <span className="flex items-start gap-1.5 min-w-0">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#528BCA] mt-1.5 shrink-0" />
                  <span className="break-words">{b}</span>
                </span>
                <button
                  type="button"
                  data-export-ignore="true"
                  onClick={() => handleRemoveBullet(q.key, idx)}
                  aria-label={`Remove bullet from ${q.label}`}
                  className="opacity-0 group-hover:opacity-100 p-0.5 rounded-full text-[#94A3B8] hover:text-[#D97A75] cursor-pointer transition-opacity shrink-0"
                >
                  <X className="w-3 h-3" />
                </button>
              </li>
            ))}
          </ul>
        )}

        {addingQuadrant === q.key && (
          <div data-export-ignore="true" className="flex items-center gap-1.5 pt-1">
            <input
              type="text"
              value={draftInputs[q.key] || ''}
              onChange={(e) => setDraftInputs((prev) => ({ ...prev, [q.key]: e.target.value }))}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleAddBullet(q.key);
              }}
              placeholder={`Add ${q.label.toLowerCase()} insight...`}
              className="flex-1 min-w-0 px-2.5 py-1.5 rounded-xl border border-[#D4DFD9] bg-white text-xs text-[#1B2420] focus:outline-none focus:border-[#528BCA]"
            />
            <button
              type="button"
              onClick={() => handleAddBullet(q.key)}
              className="px-2.5 py-1.5 rounded-xl text-xs font-semibold bg-[#528BCA] text-white hover:bg-[#467BB8] cursor-pointer"
            >
              Save
            </button>
          </div>
        )}
      </div>
    );
  };

  return (
    <div
      id={anchorId}
      ref={cardRef}
      data-exportable-chart="true"
      data-export-name={exportSlug}
      className="border-0 bg-white dark:bg-[#1A201D] rounded-3xl p-5 sm:p-6 shadow-[0_2px_10px_-2px_rgba(30,36,33,0.06)] dark:shadow-[0_2px_12px_-2px_rgba(0,0,0,0.32)] space-y-5 scroll-mt-24"
    >
      {/* Role Card Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3.5 border-b border-[#E2E6E4] dark:border-white/[0.06]">
        <div className="flex flex-wrap items-center gap-2.5 min-w-0">
          <span className="px-3.5 py-1 rounded-full text-xs font-semibold border-0 bg-[#528BCA] text-white shrink-0">
            {group.roleLabel} · {group.records.length} interview{group.records.length === 1 ? '' : 's'}
          </span>

          {group.householdSummary && (
            <span
              title="Household / child context"
              className="px-2.5 py-1 rounded-full text-[11px] font-medium border-0 bg-[#EEF0FC] text-[#4956A8] dark:bg-[#7E8CE0]/20! dark:text-[#A5B4FC]! truncate max-w-[260px]"
            >
              Household: {group.householdSummary}
            </span>
          )}

          {/* Compact Participant Scope Selector within this Role */}
          {group.records.length > 1 && (
            <div
              data-export-ignore="true"
              className="inline-flex items-center gap-1.5 rounded-full border-0 bg-[#F2F5F3] dark:bg-white/[0.06]! px-3 py-1"
            >
              <User className="w-3.5 h-3.5 text-[#528BCA] shrink-0" />
              <select
                aria-label={`Select participant in ${group.roleLabel}`}
                value={selectedParticipantId}
                onChange={(e) => setSelectedParticipantId(e.target.value)}
                className="bg-transparent text-xs font-medium text-[#1E293B] border-none focus:outline-none cursor-pointer max-w-[230px]"
              >
                <option value="ALL">All in Role ({group.records.length})</option>
                {group.records.map((rec) => {
                  const hh =
                    rec.adkotmDecode?.participantProfile?.householdContext ||
                    rec.adkotmDecode?.demographic?.childProfile;
                  return (
                    <option key={rec.id} value={rec.id}>
                      {stripRecordingExtension(rec.fileName)}
                      {hh ? ` — ${hh}` : ''}
                    </option>
                  );
                })}
              </select>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <span className="text-xs tabular-nums font-medium text-[#64748B]">
            With Awareness: <strong className="text-[#2F7A6B] dark:text-[#96D6C7]!">{profile.awarenessTree.withAwarenessCount}</strong>
            {' · '}
            Without Awareness: <strong className="text-[#8F6D0A] dark:text-[#F7D147]!">{profile.awarenessTree.withoutAwarenessCount}</strong>
          </span>

          {customBullets && (
            <Button
              variant="secondary"
              size="sm"
              data-export-ignore="true"
              className="h-8 px-2.5 text-xs font-medium border-0"
              onClick={() => onSaveOverride(overrideKey, null)}
            >
              <RotateCcw className="w-3 h-3" />
              Reset
            </Button>
          )}

          <ChartExportActions
            getTarget={() => cardRef.current}
            exportName={exportSlug}
            compact
          />
        </div>
      </div>

      {/* Left 6-Quadrant Empathy Map -> Arrow -> Right Aggregated Awareness Behavior Tree */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-center">
        <div className="xl:col-span-6 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {TOP_QUADRANTS.map((q) => renderQuadrantBox(q))}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {renderQuadrantBox(
              {
                key: 'pains',
                label: 'PAINS',
                icon: AlertTriangle,
                pillClass: 'bg-[#FBECEB] text-[#A64B46] dark:bg-[#D97A75]/20! dark:text-[#FCA5A5]!',
              },
              'bg-[#FDF4F3]/80 dark:bg-[#D97A75]/10!'
            )}
            {renderQuadrantBox(
              {
                key: 'gains',
                label: 'GAINS',
                icon: Sparkles,
                pillClass: 'bg-[#E8F6F2] text-[#2F7A6B] dark:bg-[#4FA896]/18! dark:text-[#96D6C7]!',
              },
              'bg-[#F2FBF8]/80 dark:bg-[#4FA896]/10!'
            )}
          </div>
        </div>

        {/* Center Connector Arrow (points down on mobile/tablet, right on desktop xl:) */}
        <div className="flex xl:col-span-1 items-center justify-center py-1 xl:py-0">
          <div className="w-10 h-10 rounded-full border-0 bg-[#EAF1FA] text-[#528BCA] dark:bg-[#528BCA]/20! dark:text-[#7FB3EB]! flex items-center justify-center">
            <ArrowRight className="w-5 h-5 rotate-90 xl:rotate-0 transition-transform" />
          </div>
        </div>

        {/* Right Panel: Curved Awareness Branching Trees */}
        <div className="xl:col-span-5 space-y-4">
          <CurvedBranchTree
            title="With awareness"
            roleSubLabel={group.householdSummary ? `${group.roleLabel} · ${group.householdSummary}` : group.roleLabel}
            count={profile.awarenessTree.withAwarenessCount}
            tone="mint"
            branches={profile.awarenessTree.withAwarenessBranches}
            emptyMessage="No verified 'With awareness' pathways recorded in this role group yet."
          />
          <CurvedBranchTree
            title="Without awareness"
            roleSubLabel={group.householdSummary ? `${group.roleLabel} · ${group.householdSummary}` : group.roleLabel}
            count={profile.awarenessTree.withoutAwarenessCount}
            tone="amber"
            branches={profile.awarenessTree.withoutAwarenessBranches}
            emptyMessage="No verified 'Without awareness' pathways recorded in this role group yet."
          />
        </div>
      </div>
    </div>
  );
};

export const EmpathyMapTreeView: React.FC<EmpathyMapTreeViewProps> = ({ records }) => {
  const verifiedRecords = useMemo(() => records.filter(isHumanVerifiedRecord), [records]);
  const roleGroups = useMemo(
    () => groupVerifiedRecordsByDynamicRole(verifiedRecords),
    [verifiedRecords]
  );

  const [searchQuery, setSearchQuery] = useState('');
  const [overrides, setOverrides] = useState(loadSavedOverrides);

  const handleSaveOverride = (overrideKey: string, nextVal: Partial<CohortEmpathyMapBullets> | null) => {
    const next = { ...overrides };
    if (nextVal === null) {
      delete next[overrideKey];
    } else {
      next[overrideKey] = nextVal;
    }
    setOverrides(next);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore storage quota
    }
  };

  const filteredGroups = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return roleGroups;
    return roleGroups.filter((g) => {
      if (g.roleLabel.toLowerCase().includes(q)) return true;
      return g.records.some((r) => {
        const venue = r.adkotmDecode?.metadata?.interviewLocation || r.adkotmDecode?.postAnalysisCodes?.IL || '';
        return `${r.fileName} ${venue}`.toLowerCase().includes(q);
      });
    });
  }, [roleGroups, searchQuery]);

  return (
    <div className="space-y-5">
      {/* Dynamic Role Summary Header + Jump-To Bar */}
      <div className="border-0 bg-white dark:bg-[#1A201D] rounded-3xl p-5 sm:p-6 shadow-[0_2px_10px_-2px_rgba(30,36,33,0.06)] dark:shadow-[0_2px_12px_-2px_rgba(0,0,0,0.32)] space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="w-11 h-11 rounded-2xl border-0 bg-[#EAF1FA] text-[#528BCA] dark:bg-[#22d3ee]/10! dark:text-[#22d3ee]! flex items-center justify-center shrink-0">
              <GitBranch className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2.5 flex-wrap">
                <h3 className="font-heading text-lg font-semibold text-[#1E293B]">
                  Empathy Maps &amp; Awareness Behavior Trees
                </h3>
                <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold border-0 bg-[#EAF1FA] text-[#356399] dark:bg-[#528BCA]/20! dark:text-[#7FB3EB]! tabular-nums">
                  {roleGroups.length} decoded role{roleGroups.length === 1 ? '' : 's'} · {verifiedRecords.length} interviews
                </span>
              </div>
              <p className="text-xs text-[#64748B] mt-0.5">
                Interviewees sharing the same decoded Role / Entity are synthesized into one complete Empathy Map &amp; Awareness Pathway card.
              </p>
            </div>
          </div>

          <div className="relative w-full md:w-72 shrink-0">
            <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter by role, participant, or venue..."
              className="w-full pl-9 pr-3 py-2 rounded-full border border-[#D4DFD9] bg-[#FDFCF8] text-xs text-[#1B2420] focus:outline-none focus:border-[#528BCA]"
            />
          </div>
        </div>

        {/* Quick-Jump Role Pill Bar */}
        {filteredGroups.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-[#E2E6E4] dark:border-white/[0.06]">
            <span className="text-[11px] font-semibold text-[#64748B] mr-1">Jump to:</span>
            {filteredGroups.map((g) => (
              <a
                key={g.roleKey}
                href={`#empathy-role-${g.roleKey.replace(/[^a-z0-9]+/g, '-')}`}
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium border-0 bg-[#F2F5F3] text-[#444846] hover:bg-[#EAF1FA] hover:text-[#528BCA] dark:bg-white/[0.06]! dark:text-[#94A3B8]! dark:hover:text-[#7FB3EB]! transition-colors"
              >
                <span>{g.roleLabel}</span>
                <span className="text-[11px] font-semibold opacity-75 tabular-nums">({g.records.length})</span>
              </a>
            ))}
          </div>
        )}
      </div>

      {/* Stacked Synthesized Role Empathy Map Cards */}
      {filteredGroups.length === 0 ? (
        <div className="border-0 bg-white dark:bg-[#1A201D] rounded-3xl p-10 text-center text-sm text-[#64748B]">
          No decoded roles match &ldquo;{searchQuery}&rdquo;.
        </div>
      ) : (
        <div className="space-y-5">
          {filteredGroups.map((group) => (
            <RoleEmpathyCard
              key={group.roleKey}
              group={group}
              overrides={overrides}
              onSaveOverride={handleSaveOverride}
            />
          ))}
        </div>
      )}
    </div>
  );
};
