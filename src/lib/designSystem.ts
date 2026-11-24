import type { ADKOTMDimensionKey } from '../types';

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
    color: '#4FA896',
    bg: '#F2FBF8',
    text: '#1E4D42',
    border: '#96D6C7',
  },
  D: {
    full: 'Demographics',
    short: 'D · Demo',
    badge: 'D · DEMOGRAPHICS',
    title: 'Demographics & Family Profile',
    color: '#7C8CE0',
    bg: '#F3F5FD',
    text: '#33418A',
    border: '#7C8CE0',
  },
  K: {
    full: 'Knowledge',
    short: 'K · Know',
    badge: 'K · KNOWLEDGE',
    title: 'Gut Health Awareness & Knowledge',
    color: '#528BCA',
    bg: '#EEF4FB',
    text: '#234B78',
    border: '#528BCA',
  },
  O: {
    full: 'Objects',
    short: 'O · Obj',
    badge: 'O · OBJECTS',
    title: 'Products & Brands Purchased',
    color: '#E5B822',
    bg: '#FEFBEB',
    text: '#6B5306',
    border: '#F7D147',
  },
  T: {
    full: 'Timing',
    short: 'T · Time',
    badge: 'T · TIMING',
    title: 'Purchase & Intake Cadence',
    color: '#5B6AD0',
    bg: '#EEF1FC',
    text: '#33418A',
    border: '#C5CEFA',
  },
  M: {
    full: 'Metadata',
    short: 'M · Meta',
    badge: 'M · METADATA',
    title: 'Fieldwork Venue Context',
    color: '#96D6C7',
    bg: '#F2F5F3',
    text: '#444846',
    border: '#D5DDD8',
  },
};

/**
 * Single-source Step 4 scoring tier palette (High -> Low).
 */
export const TIER_PALETTE = [
  { bar: '#4FA896', bg: '#DDF3ED', text: '#1C5B4E', border: '#96D6C7' }, // High / Top tier (Mint Green)
  { bar: '#528BCA', bg: '#DCE8F7', text: '#234B78', border: '#A7C6EA' }, // Medium-High (Cornflower Blue)
  { bar: '#E5B822', bg: '#FDF3C7', text: '#735907', border: '#F7D147' }, // Medium (Sunburst Yellow)
  { bar: '#7C8CE0', bg: '#E9ECFB', text: '#35407A', border: '#C0C8F2' }, // Low (Soft Periwinkle)
] as const;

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
