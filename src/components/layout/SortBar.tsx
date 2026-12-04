import React from 'react';
import { ArrowUpDown, Search } from 'lucide-react';
import { SortMode } from '../../types';
import { SlidingPillTabs } from '../ui/SlidingPillTabs';

interface SortBarProps {
  totalCount: number;
  sortMode: SortMode;
  onSortChange: (mode: SortMode) => void;
  searchFilter: string;
  onSearchChange: (val: string) => void;
  typeFilter: 'all' | 'audio' | 'text';
  onTypeFilterChange: (val: 'all' | 'audio' | 'text') => void;
  groupByFolder?: boolean;
  onToggleGroupByFolder?: () => void;
}

export const SortBar: React.FC<SortBarProps> = ({
  totalCount,
  sortMode,
  onSortChange,
  searchFilter,
  onSearchChange,
  typeFilter,
  onTypeFilterChange,
  groupByFolder = true,
  onToggleGroupByFolder,
}) => {
  return (
    <div className="glass-bento-card rounded-2xl p-4 mb-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
      {/* Title & Count Badge */}
      <div className="flex items-center gap-2.5 flex-wrap">
        <h3 className="font-heading text-lg sm:text-xl font-semibold text-[#0F172A] dark:text-[#F8FAFC]! tracking-[-0.02em]">
          Interview Transcripts
        </h3>
        <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-[#FDF3C7] dark:bg-[#FACC15]/15! text-[#3B2E00] dark:text-[#FDE047]! tabular-nums whitespace-nowrap">
          {totalCount} {totalCount === 1 ? 'record' : 'records'}
        </span>

        {onToggleGroupByFolder && (
          <SlidingPillTabs
            ariaLabel="Transcript grouping view"
            size="sm"
            value={groupByFolder ? 'folders' : 'flat'}
            onChange={(val) => {
              if ((val === 'folders') !== groupByFolder) {
                onToggleGroupByFolder();
              }
            }}
            className="sm:ml-1"
            items={[
              { value: 'folders', label: 'Date Folders' },
              { value: 'flat', label: 'Flat List' },
            ]}
          />
        )}
      </div>

      {/* Search & Sort Controls */}
      <div className="flex flex-wrap items-center gap-2.5">
        <div className="relative w-full sm:w-auto min-w-0 sm:min-w-[230px] flex-1 sm:flex-initial">
          <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-[#64748B] dark:text-[#94A3B8]! pointer-events-none" aria-hidden="true" />
          <input
            type="text"
            aria-label="Search transcripts or files"
            value={searchFilter}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search transcripts or files..."
            className="md3-field min-h-[40px] w-full pl-10 pr-3.5 py-2 text-sm"
          />
        </div>

        <SlidingPillTabs
          ariaLabel="Filter transcripts by file type"
          size="sm"
          value={typeFilter}
          onChange={onTypeFilterChange}
          items={[
            { value: 'all', label: 'All' },
            { value: 'audio', label: 'MP3 / Audio' },
            { value: 'text', label: 'Text Docs' },
          ]}
        />

        {/* Sort Dropdown */}
        <div className="min-h-[40px] flex items-center gap-1.5 bg-[#F5F4EF] dark:bg-white/[0.04]! border border-slate-900/[0.08] dark:border-white/[0.08]! rounded-full px-3.5 py-1.5 shrink-0">
          <span className="text-xs font-medium text-[#64748B] dark:text-[#94A3B8]! flex items-center gap-1 whitespace-nowrap">
            <ArrowUpDown className="w-3.5 h-3.5 text-[#528BCA] dark:text-[#22d3ee]!" aria-hidden="true" />
            Sort:
          </span>

          <select
            aria-label="Sort transcripts"
            value={sortMode}
            onChange={(e) => onSortChange(e.target.value as SortMode)}
            className="text-xs sm:text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC]! !bg-transparent !border-none focus:outline-none cursor-pointer pr-1"
          >
            <option value="date_desc">Interview Date (Latest First)</option>
            <option value="date_asc">Interview Date (Oldest First)</option>
            <option value="upload_desc">Upload Time (Latest at Front)</option>
            <option value="upload_asc">Upload Time (Oldest First)</option>
            <option value="name_asc">File Name (A to Z)</option>
            <option value="name_desc">File Name (Z to A)</option>
          </select>
        </div>
      </div>
    </div>
  );
};
