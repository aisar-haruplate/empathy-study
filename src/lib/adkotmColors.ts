import type { ADKOTMDimensionKey } from '../types';

export interface AdkotmColorToken {
  readonly key: ADKOTMDimensionKey;
  readonly name: string;
  readonly hexLight: string;
  readonly hexDark: string;
  readonly barTextColor: string;
  readonly lightBg: string;
  readonly lightText: string;
  readonly lightBorder: string;
  readonly badgeClass: string;
  readonly dotClass: string;
  readonly highlightClass: string;
  readonly activeHighlightClass: string;
  readonly borderAccentClass: string;
  readonly popoverHoverClass: string;
}

/**
 * Single canonical color-coding map for all 6 ADKOTM categories (O, A, K, D, T, M).
 * Shared across Step 3 Review Workspace, Step 3 ADKOTM Breakdown & Theme Insights,
 * Step 4 Cross-Analysis, drawers, modals, and chart exports in both Light and Dark Mode.
 */
export const ADKOTM_COLORS: Record<ADKOTMDimensionKey, AdkotmColorToken> = {
  O: {
    key: 'O',
    name: 'Object',
    hexLight: '#E5B822',
    hexDark: '#F7D147',
    barTextColor: '#3B2E00',
    lightBg: '#FDF7E2',
    lightText: '#8F6D0A',
    lightBorder: '#F7D147',
    badgeClass: 'border-0 bg-[#FDF7E2] text-[#8F6D0A] dark:bg-[#F7D147]/15! dark:text-[#F7D147]!',
    dotClass: 'bg-[#E5B822] dark:bg-[#F7D147]!',
    highlightClass:
      'bg-[#FDF7E2] text-[#292524] border-b-2 border-[#E5B822] dark:bg-[#F7D147]/15! dark:text-[#F8FAFC]! dark:border-[#F7D147]!',
    activeHighlightClass:
      'bg-[#FEF4C7] text-[#292524] ring-2 ring-[#E5B822] border-b-2 border-[#D4AD1F] dark:bg-[#F7D147]/25! dark:text-[#F8FAFC]! dark:ring-[#F7D147]! dark:border-[#F7D147]!',
    borderAccentClass: 'border-[#E5B822]/60 dark:border-[#F7D147]/50',
    popoverHoverClass:
      'border-0 hover:bg-[#FDF7E2] text-[#8F6D0A] dark:hover:bg-[#F7D147]/15 dark:text-[#F7D147]',
  },
  A: {
    key: 'A',
    name: 'Activity',
    hexLight: '#4FA896',
    hexDark: '#6EE7B7',
    barTextColor: '#FFFFFF',
    lightBg: '#E8F6F2',
    lightText: '#2F7A6B',
    lightBorder: '#96D6C7',
    badgeClass: 'border-0 bg-[#E8F6F2] text-[#2F7A6B] dark:bg-[#4FA896]/18! dark:text-[#96D6C7]!',
    dotClass: 'bg-[#4FA896] dark:bg-[#6EE7B7]!',
    highlightClass:
      'bg-[#E8F6F2] text-[#292524] border-b-2 border-[#4FA896] dark:bg-[#4FA896]/18! dark:text-[#F8FAFC]! dark:border-[#6EE7B7]!',
    activeHighlightClass:
      'bg-[#DDF5EE] text-[#1E4D42] ring-2 ring-[#4FA896] border-b-2 border-[#4FA896] dark:bg-[#4FA896]/30! dark:text-[#F8FAFC]! dark:ring-[#6EE7B7]! dark:border-[#6EE7B7]!',
    borderAccentClass: 'border-[#4FA896]/60 dark:border-[#6EE7B7]/50',
    popoverHoverClass:
      'border-0 hover:bg-[#E8F6F2] text-[#2F7A6B] dark:hover:bg-[#4FA896]/18 dark:text-[#96D6C7]',
  },
  K: {
    key: 'K',
    name: 'Knowledge',
    hexLight: '#528BCA',
    hexDark: '#60A5FA',
    barTextColor: '#FFFFFF',
    lightBg: '#EAF1FA',
    lightText: '#356399',
    lightBorder: '#528BCA',
    badgeClass: 'border-0 bg-[#EAF1FA] text-[#356399] dark:bg-[#528BCA]/20! dark:text-[#7FB3EB]!',
    dotClass: 'bg-[#528BCA] dark:bg-[#60A5FA]!',
    highlightClass:
      'bg-[#EAF1FA] text-[#292524] border-b-2 border-[#528BCA]/80 dark:bg-[#528BCA]/20! dark:text-[#F8FAFC]! dark:border-[#60A5FA]!',
    activeHighlightClass:
      'bg-[#DCE8F7] text-[#234B78] ring-2 ring-[#528BCA] border-b-2 border-[#528BCA] dark:bg-[#528BCA]/30! dark:text-[#F8FAFC]! dark:ring-[#60A5FA]! dark:border-[#60A5FA]!',
    borderAccentClass: 'border-[#528BCA]/60 dark:border-[#60A5FA]/50',
    popoverHoverClass:
      'border-0 hover:bg-[#EAF1FA] text-[#356399] dark:hover:bg-[#528BCA]/20 dark:text-[#7FB3EB]',
  },
  D: {
    key: 'D',
    name: 'Demographic',
    hexLight: '#7E8CE0',
    hexDark: '#9BA6F2',
    barTextColor: '#FFFFFF',
    lightBg: '#EEF0FC',
    lightText: '#4956A8',
    lightBorder: '#7E8CE0',
    badgeClass: 'border-0 bg-[#EEF0FC] text-[#4956A8] dark:bg-[#7E8CE0]/20! dark:text-[#A5B4FC]!',
    dotClass: 'bg-[#7E8CE0] dark:bg-[#9BA6F2]!',
    highlightClass:
      'bg-[#EEF0FC] text-[#292524] border-b-2 border-[#7E8CE0]/80 dark:bg-[#7E8CE0]/20! dark:text-[#F8FAFC]! dark:border-[#9BA6F2]!',
    activeHighlightClass:
      'bg-[#E4E8FA] text-[#33418A] ring-2 ring-[#7E8CE0] border-b-2 border-[#7E8CE0] dark:bg-[#7E8CE0]/30! dark:text-[#F8FAFC]! dark:ring-[#9BA6F2]! dark:border-[#9BA6F2]!',
    borderAccentClass: 'border-[#7E8CE0]/60 dark:border-[#9BA6F2]/50',
    popoverHoverClass:
      'border-0 hover:bg-[#EEF0FC] text-[#4956A8] dark:hover:bg-[#7E8CE0]/20 dark:text-[#A5B4FC]',
  },
  T: {
    key: 'T',
    name: 'Timing',
    hexLight: '#D97A75',
    hexDark: '#F2918C',
    barTextColor: '#FFFFFF',
    lightBg: '#FBECEB',
    lightText: '#A64B46',
    lightBorder: '#D97A75',
    badgeClass: 'border-0 bg-[#FBECEB] text-[#A64B46] dark:bg-[#D97A75]/20! dark:text-[#FCA5A5]!',
    dotClass: 'bg-[#D97A75] dark:bg-[#F2918C]!',
    highlightClass:
      'bg-[#FBECEB] text-[#292524] border-b-2 border-[#D97A75]/85 dark:bg-[#D97A75]/20! dark:text-[#F8FAFC]! dark:border-[#F2918C]!',
    activeHighlightClass:
      'bg-[#F5D6D4] text-[#7A3A36] ring-2 ring-[#D97A75] border-b-2 border-[#D97A75] dark:bg-[#D97A75]/30! dark:text-[#F8FAFC]! dark:ring-[#F2918C]! dark:border-[#F2918C]!',
    borderAccentClass: 'border-[#D97A75]/60 dark:border-[#F2918C]/50',
    popoverHoverClass:
      'border-0 hover:bg-[#FBECEB] text-[#A64B46] dark:hover:bg-[#D97A75]/20 dark:text-[#FCA5A5]',
  },
  M: {
    key: 'M',
    name: 'Metadata',
    hexLight: '#7B8C84',
    hexDark: '#A3B5AD',
    barTextColor: '#FFFFFF',
    lightBg: '#EFF3F1',
    lightText: '#46544E',
    lightBorder: '#B8C4BE',
    badgeClass: 'border-0 bg-[#EFF3F1] text-[#46544E] dark:bg-[#7B8C84]/20! dark:text-[#CBD5E1]!',
    dotClass: 'bg-[#7B8C84] dark:bg-[#A3B5AD]!',
    highlightClass:
      'bg-[#EFF3F1] text-[#292524] border-b-2 border-[#7B8C84]/80 dark:bg-[#7B8C84]/20! dark:text-[#F8FAFC]! dark:border-[#A3B5AD]!',
    activeHighlightClass:
      'bg-[#E0E7E3] text-[#46544E] ring-2 ring-[#7B8C84] border-b-2 border-[#7B8C84] dark:bg-[#7B8C84]/30! dark:text-[#F8FAFC]! dark:ring-[#A3B5AD]! dark:border-[#A3B5AD]!',
    borderAccentClass: 'border-[#7B8C84]/60 dark:border-[#A3B5AD]/50',
    popoverHoverClass:
      'border-0 hover:bg-[#EFF3F1] text-[#46544E] dark:hover:bg-[#7B8C84]/20 dark:text-[#CBD5E1]',
  },
};

export function getAdkotmHex(dim: ADKOTMDimensionKey, isDark = false): string {
  return isDark ? ADKOTM_COLORS[dim].hexDark : ADKOTM_COLORS[dim].hexLight;
}
