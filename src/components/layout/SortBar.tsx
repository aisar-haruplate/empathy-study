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
    <div className="border-0 bg-[#F2F5F3] dark:bg-[#222926] rounded-3xl p-4 mb-4 shadow-[0_1px_4px_rgba(30,36,33,0.04)] dark:shadow-[0_1px_6px_rgba(0,0,0,0.24)] flex flex-col md:flex-row md:items-center justify-between gap-3">
      {/* Title & Count Badge */}
      <div className="flex items-center gap-2.5 flex-wrap">
        <h3 className="font-heading text-2xl font-medium text-[#1C1B1F] tracking-[-0.01em]">
          Interview Transcripts
        </h3>
        <span className="px-3 py-1 rounded-full text-xs font-medium bg-[#FDF3C7] text-[#3B2E00] tabular-nums">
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
            className="sm:ml-1 bg-[#E7ECE9] dark:bg-[#1A201D]"
            items={[
              { value: 'folders', label: 'Date Folders' },
              { value: 'flat', label: 'Flat List' },
            ]}
          />
        )}
      </div>

      {/* Search & Sort Controls */}
      <div className="flex flex-wrap items-center gap-2.5">
        {/* Material 3 Filled Search Field */}
        <div className="relative w-full sm:w-auto min-w-0 sm:min-w-[230px] flex-1 sm:flex-initial">
          <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-[#444846] pointer-events-none" />
          <input
            type="text"
            value={searchFilter}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search transcripts or files..."
            className="md3-field min-h-[44px] w-full pl-10 pr-3.5 py-2 text-sm placeholder-[#727975]"
          />
        </div>

        {/* Material You Gliding Type Filter */}
        <SlidingPillTabs
          ariaLabel="Filter transcripts by file type"
          size="sm"
          value={typeFilter}
          onChange={onTypeFilterChange}
          className="bg-[#E7ECE9] dark:bg-[#1A201D]"
          items={[
            { value: 'all', label: 'All' },
            { value: 'audio', label: 'MP3 / Audio' },
            { value: 'text', label: 'Text Docs' },
          ]}
        />

        {/* Sort Dropdown / Selector */}
        <div className="min-h-[44px] flex items-center gap-1.5 bg-[#E7ECE9] rounded-full px-4 py-2">
          <span className="text-xs font-medium text-[#444846] uppercase tracking-wider flex items-center gap-1">
            <ArrowUpDown className="w-3.5 h-3.5 text-[#528BCA]" />
            Sort:
          </span>

          <select
            value={sortMode}
            onChange={(e) => onSortChange(e.target.value as SortMode)}
            className="text-sm font-medium text-[#1C1B1F] bg-transparent border-none focus:outline-none cursor-pointer pr-1"
          >
            <option value="date_desc">Interview Date (Latest First)</option>
            <option value="date_asc">Interview Date (Oldest First)</option>
            <option value="upload_desc">Upload Time (Latest at Front)</option>
            <option value="upload_asc">Upload Time (Oldest First)</option>
            <option value="name_asc">File Name (A → Z)</option>
            <option value="name_desc">File Name (Z → A)</option>
          </select>
        </div>
      </div>
    </div>
  );
};
