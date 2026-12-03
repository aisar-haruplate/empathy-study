import type { ADKOTMDimensionKey } from '../types';
import { ADKOTM_COLORS } from './adkotmColors';

/**
 * Single-source HaruPlate Malaysia (Pealet Sdn. Bhd.) surface & card tokens.
 * Borderless + subtle soft-shadow hierarchy across Light & Dark Mode.
 */
export const CARD_ELEVATED =
  'border-0 bg-white dark:bg-[#1A201D] shadow-[0_2px_10px_-2px_rgba(30,36,33,0.06)] dark:shadow-[0_2px_12px_-2px_rgba(0,0,0,0.32)]';

export const CARD_TONAL =
  'border-0 bg-[#F2F5F3] dark:bg-[#222926] shadow-[0_1px_4px_rgba(30,36,33,0.04)] dark:shadow-[0_1px_6px_rgba(0,0,0,0.24)]';

export interface AdkotmDimensionMeta {
  full: string;
  short: string;
  badge: string;
  title: string;
  color: string;
  bg: string;
  text: string;
  border: string;
  badgeClass: string;
}

/**
 * Single-source ADKOTM category badge & chart color mapping.
 * Coral/rose (#D97A75 / #ED5353) is strictly reserved for destructive/remove/reject/error states.
 */
export const ADKOTM_DIMENSION_META: Record<ADKOTMDimensionKey, AdkotmDimensionMeta> = {
  A: {
    full: 'Activities',
    short: 'A · Act',
    badge: 'A · ACTIVITIES',
    title: 'Routines & Consumption Habits',
    color: ADKOTM_COLORS.A.hexLight,
    bg: ADKOTM_COLORS.A.lightBg,
    text: ADKOTM_COLORS.A.lightText,
    border: ADKOTM_COLORS.A.lightBorder,
    badgeClass: ADKOTM_COLORS.A.badgeClass,
  },
  D: {
    full: 'Demographics',
    short: 'D · Demo',
    badge: 'D · DEMOGRAPHICS',
    title: 'Demographics & Family Profile',
    color: ADKOTM_COLORS.D.hexLight,
    bg: ADKOTM_COLORS.D.lightBg,
    text: ADKOTM_COLORS.D.lightText,
    border: ADKOTM_COLORS.D.lightBorder,
    badgeClass: ADKOTM_COLORS.D.badgeClass,
  },
  K: {
    full: 'Knowledge',
    short: 'K · Know',
    badge: 'K · KNOWLEDGE',
    title: 'Gut Health Awareness & Knowledge',
    color: ADKOTM_COLORS.K.hexLight,
    bg: ADKOTM_COLORS.K.lightBg,
    text: ADKOTM_COLORS.K.lightText,
    border: ADKOTM_COLORS.K.lightBorder,
    badgeClass: ADKOTM_COLORS.K.badgeClass,
  },
  O: {
    full: 'Objects',
    short: 'O · Obj',
    badge: 'O · OBJECTS',
    title: 'Products & Brands Purchased',
    color: ADKOTM_COLORS.O.hexLight,
    bg: ADKOTM_COLORS.O.lightBg,
    text: ADKOTM_COLORS.O.lightText,
    border: ADKOTM_COLORS.O.lightBorder,
    badgeClass: ADKOTM_COLORS.O.badgeClass,
  },
  T: {
    full: 'Timing',
    short: 'T · Time',
    badge: 'T · TIMING',
    title: 'Purchase & Intake Cadence',
    color: ADKOTM_COLORS.T.hexLight,
    bg: ADKOTM_COLORS.T.lightBg,
    text: ADKOTM_COLORS.T.lightText,
    border: ADKOTM_COLORS.T.lightBorder,
    badgeClass: ADKOTM_COLORS.T.badgeClass,
  },
  M: {
    full: 'Metadata',
    short: 'M · Meta',
    badge: 'M · METADATA',
    title: 'Fieldwork Venue Context',
    color: ADKOTM_COLORS.M.hexLight,
    bg: ADKOTM_COLORS.M.lightBg,
    text: ADKOTM_COLORS.M.lightText,
    border: ADKOTM_COLORS.M.lightBorder,
    badgeClass: ADKOTM_COLORS.M.badgeClass,
  },
};

/**
 * Single-source Step 4 scoring tier palette (High -> Low).
 * Dark mode uses borderless translucent tinted-glass pills matching the Accepted badge style.
 */
export const TIER_PALETTE = [
  {
    bar: '#4FA896',
    bg: '#E8F6F2',
    text: '#2F7A6B',
    border: '#96D6C7',
    badgeClass: 'border-0 bg-[#E8F6F2] text-[#2F7A6B] dark:bg-[#4ade80]/15! dark:text-[#4ade80]!',
  }, // High / Top tier
  {
    bar: '#528BCA',
    bg: '#EAF1FA',
    text: '#356399',
    border: '#A7C6EA',
    badgeClass: 'border-0 bg-[#EAF1FA] text-[#356399] dark:bg-[#528BCA]/20! dark:text-[#7FB3EB]!',
  }, // Medium-High
  {
    bar: '#E5B822',
    bg: '#FDF7E2',
    text: '#8F6D0A',
    border: '#F7D147',
    badgeClass: 'border-0 bg-[#FDF7E2] text-[#8F6D0A] dark:bg-[#facc15]/15! dark:text-[#facc15]!',
  }, // Medium
  {
    bar: '#7C8CE0',
    bg: '#F2F5F3',
    text: '#4E5A54',
    border: '#D5DDD8',
    badgeClass: 'border-0 bg-[#F2F5F3] text-[#4E5A54] dark:bg-white/[0.08]! dark:text-[#94A3B8]!',
  }, // Low
] as const;

export function getTierBadgeClass(tier: string | null, outputTiers?: readonly string[]): string {
  if (!tier) {
    return 'border-0 bg-[#F2F5F3] text-[#4E5A54] dark:bg-white/[0.06]! dark:text-[#94A3B8]!';
  }
  const normalized = tier.trim().toLowerCase();
  if (normalized === 'high') return TIER_PALETTE[0].badgeClass;
  if (normalized === 'medium-high') return TIER_PALETTE[1].badgeClass;
  if (normalized === 'medium') return TIER_PALETTE[2].badgeClass;
  if (normalized === 'low') return TIER_PALETTE[3].badgeClass;
  const idx = outputTiers ? outputTiers.indexOf(tier) : -1;
  return TIER_PALETTE[(idx >= 0 ? idx : 0) % TIER_PALETTE.length].badgeClass;
}

/**
 * Splits comma/semicolon/slash-separated [IL] venue strings into deduplicated,
 * trimmed individual fieldwork location labels.
 */
export function splitVenueLocations(rawVenue: string | null | undefined): string[] {
  if (!rawVenue || !rawVenue.trim()) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of rawVenue.split(/[,;|\n]+/)) {
    const cleaned = part.trim().replace(/\s+/g, ' ');
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(cleaned);
    }
  }
  return out;
}
