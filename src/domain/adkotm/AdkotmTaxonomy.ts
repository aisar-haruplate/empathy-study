import type { ADKOTMDimensionKey } from '../../types';
import { ADKOTM_PARAMETER_CATALOG } from '../../lib/adkotmCopilot';
import { ADKOTM_COLORS } from '../../lib/adkotmColors';
import {
  classifyMacroCategory,
  KNOWN_BRANDS,
  MACRO_CATEGORIES,
} from '../../lib/taxonomyCategories';

export interface DimensionTheme {
  readonly key: ADKOTMDimensionKey;
  readonly label: string;
  readonly shortLabel: string;
  readonly accentHex: string;
  readonly tintHex: string;
  readonly inkHex: string;
  readonly highlightClass: string;
}

const DIMENSION_THEMES: Record<ADKOTMDimensionKey, DimensionTheme> = {
  A: {
    key: 'A',
    label: 'Activities',
    shortLabel: 'Activities (A)',
    accentHex: ADKOTM_COLORS.A.hexLight,
    tintHex: ADKOTM_COLORS.A.lightBg,
    inkHex: ADKOTM_COLORS.A.lightText,
    highlightClass: 'adkotm-highlight adkotm-highlight--A',
  },
  D: {
    key: 'D',
    label: 'Demographics',
    shortLabel: 'Demographics (D)',
    accentHex: ADKOTM_COLORS.D.hexLight,
    tintHex: ADKOTM_COLORS.D.lightBg,
    inkHex: ADKOTM_COLORS.D.lightText,
    highlightClass: 'adkotm-highlight adkotm-highlight--D',
  },
  K: {
    key: 'K',
    label: 'Knowledge',
    shortLabel: 'Knowledge (K)',
    accentHex: ADKOTM_COLORS.K.hexLight,
    tintHex: ADKOTM_COLORS.K.lightBg,
    inkHex: ADKOTM_COLORS.K.lightText,
    highlightClass: 'adkotm-highlight adkotm-highlight--K',
  },
  O: {
    key: 'O',
    label: 'Objects',
    shortLabel: 'Objects (O)',
    accentHex: ADKOTM_COLORS.O.hexLight,
    tintHex: ADKOTM_COLORS.O.lightBg,
    inkHex: ADKOTM_COLORS.O.lightText,
    highlightClass: 'adkotm-highlight adkotm-highlight--O',
  },
  T: {
    key: 'T',
    label: 'Time',
    shortLabel: 'Time (T)',
    accentHex: ADKOTM_COLORS.T.hexLight,
    tintHex: ADKOTM_COLORS.T.lightBg,
    inkHex: ADKOTM_COLORS.T.lightText,
    highlightClass: 'adkotm-highlight adkotm-highlight--T',
  },
  M: {
    key: 'M',
    label: 'Metadata',
    shortLabel: 'Metadata (M)',
    accentHex: ADKOTM_COLORS.M.hexLight,
    tintHex: ADKOTM_COLORS.M.lightBg,
    inkHex: ADKOTM_COLORS.M.lightText,
    highlightClass: 'adkotm-highlight adkotm-highlight--M',
  },
};

export const ADKOTM_DIMENSION_ORDER: readonly ADKOTMDimensionKey[] = ['A', 'D', 'K', 'O', 'T', 'M'];

/**
 * Domain service encapsulating ADKOTM dimension labels, color tokens,
 * parameter catalog queries, and product macro-category classification.
 */
export class AdkotmTaxonomy {
  getDimensionTheme(key: ADKOTMDimensionKey): DimensionTheme {
    return DIMENSION_THEMES[key];
  }

  getAllDimensions(): readonly DimensionTheme[] {
    return ADKOTM_DIMENSION_ORDER.map((k) => DIMENSION_THEMES[k]);
  }

  getParametersForDimension(key: ADKOTMDimensionKey) {
    return ADKOTM_PARAMETER_CATALOG.filter((p) => p.dimension === key);
  }

  classifyProduct(rawLabel: string) {
    return classifyMacroCategory(rawLabel);
  }

  getMacroCategories() {
    return MACRO_CATEGORIES;
  }

  getKnownBrands() {
    return KNOWN_BRANDS;
  }
}

export const defaultAdkotmTaxonomy = new AdkotmTaxonomy();
