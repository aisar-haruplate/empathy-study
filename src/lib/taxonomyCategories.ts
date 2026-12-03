import type { BrandProductLink, ProductTaxonomyBucket } from '../types';

export interface MacroCategoryMeta {
  id: string;
  name: string;
  bucket: ProductTaxonomyBucket;
  color: string;
  description: string;
  keywords: string[];
}

export interface BrandMeta {
  brand: string;
  normalizedBrand: string;
  categoryId: string;
  categoryName: string;
  productBucket: ProductTaxonomyBucket;
  productType: string;
}

export const PRODUCT_TAXONOMY_BUCKETS: readonly ProductTaxonomyBucket[] = [
  'Supplements',
  'Probiotics',
  'Yogurt',
  'Fruits & Vegetables',
  'Other Food/Beverage',
] as const;

export const MACRO_CATEGORIES: MacroCategoryMeta[] = [
  {
    id: 'supplements',
    name: 'Supplements',
    bucket: 'Supplements',
    color: '#7E8CE0',
    description: 'Dietary supplements, vitamins, fish oil, enzymes, and nutritional powders',
    keywords: [
      'supplement', 'supplements', 'fish oil', 'epicode', 'episodo', 'amway', 'nutrilite',
      'omega', 'multivitamin', 'vitamin', 'enzyme', 'calcium', 'blackmores', 'swisse',
      'scotts', "scott's", 'capsule', 'tablet', 'gummy', 'gummies', 'powder', 'pills',
    ],
  },
  {
    id: 'probiotics',
    name: 'Probiotics',
    bucket: 'Probiotics',
    color: '#528BCA',
    description: 'Probiotic drinks, cultured milk, probiotic drops, sachets, and live cultures',
    keywords: [
      'probiotic', 'probiotics', 'bio gaia', 'biogaia', 'biogaya', 'yakult', 'vitagen',
      'cultured milk', 'lactobacillus', 'bifidobacterium', 'good bacteria', 'gut bacteria',
      'life-space', 'lifespace', 'sachet', 'sachets',
    ],
  },
  {
    id: 'yogurt',
    name: 'Yogurt',
    bucket: 'Yogurt',
    color: '#E5B822',
    description: 'Store-bought yogurt, Greek yogurt, homemade yogurt, buttermilk, and kefir',
    keywords: [
      'yogurt', 'yoghurt', 'greek yogurt', 'homemade yogurt', 'buttermilk', 'homemade buttermilk',
      'kefir', 'sunglo', 'emmi', 'farmers union', 'chobani', 'marigold', 'nestle greek',
      'farm fresh', 'dutch lady', 'lactel', 'bliss', 'anlene',
    ],
  },
  {
    id: 'fruits_vegetables',
    name: 'Fruits & Vegetables',
    bucket: 'Fruits & Vegetables',
    color: '#4FA896',
    description: 'Fresh fruits, leafy vegetables, and natural high-fiber produce',
    keywords: [
      'vegetable', 'vegetables', 'sayur', 'sayur-sayuran', 'sayuran', 'carrot',
      'broccoli', 'spinach', 'bayam', 'kangkung', 'sawi', 'salad', 'greens',
      'cucumber', 'tomato', 'cabbage', 'fruit', 'fruits', 'buah', 'buah-buahan',
      'apple', 'banana', 'pisang', 'papaya', 'betik', 'orange', 'prune', 'kiwi', 'berry',
    ],
  },
];

export const KNOWN_BRANDS: BrandMeta[] = [
  { brand: 'Bio Gaia', normalizedBrand: 'bio gaia', categoryId: 'probiotics', categoryName: 'Probiotics', productBucket: 'Probiotics', productType: 'Probiotic drops / chewable tablets' },
  { brand: 'Bio Gaia', normalizedBrand: 'biogaia', categoryId: 'probiotics', categoryName: 'Probiotics', productBucket: 'Probiotics', productType: 'Probiotic drops / chewable tablets' },
  { brand: 'Yakult', normalizedBrand: 'yakult', categoryId: 'probiotics', categoryName: 'Probiotics', productBucket: 'Probiotics', productType: 'Cultured probiotic milk drink' },
  { brand: 'Vitagen', normalizedBrand: 'vitagen', categoryId: 'probiotics', categoryName: 'Probiotics', productBucket: 'Probiotics', productType: 'Cultured milk drink with live probiotic cultures' },
  { brand: 'Nutrilite Probiotic', normalizedBrand: 'nutrilite probiotic', categoryId: 'probiotics', categoryName: 'Probiotics', productBucket: 'Probiotics', productType: 'Probiotic sachets' },
  { brand: 'Life-Space', normalizedBrand: 'life-space', categoryId: 'probiotics', categoryName: 'Probiotics', productBucket: 'Probiotics', productType: 'Probiotic capsules / powder' },
  { brand: 'Farm Fresh', normalizedBrand: 'farm fresh', categoryId: 'yogurt', categoryName: 'Yogurt', productBucket: 'Yogurt', productType: 'Fresh yogurt & yogurt drinks' },
  { brand: 'Dutch Lady', normalizedBrand: 'dutch lady', categoryId: 'yogurt', categoryName: 'Yogurt', productBucket: 'Yogurt', productType: 'Yogurt & cultured dairy' },
  { brand: 'Sunglo', normalizedBrand: 'sunglo', categoryId: 'yogurt', categoryName: 'Yogurt', productBucket: 'Yogurt', productType: 'Cultured fresh yogurt' },
  { brand: 'Emmi', normalizedBrand: 'emmi', categoryId: 'yogurt', categoryName: 'Yogurt', productBucket: 'Yogurt', productType: 'Greek and fruit yogurt' },
  { brand: 'Farmers Union', normalizedBrand: 'farmers union', categoryId: 'yogurt', categoryName: 'Yogurt', productBucket: 'Yogurt', productType: 'Greek style yogurt' },
  { brand: 'Chobani', normalizedBrand: 'chobani', categoryId: 'yogurt', categoryName: 'Yogurt', productBucket: 'Yogurt', productType: 'Greek yogurt' },
  { brand: 'Marigold', normalizedBrand: 'marigold', categoryId: 'yogurt', categoryName: 'Yogurt', productBucket: 'Yogurt', productType: 'Yogurt and yogurt drinks' },
  { brand: 'Nestle Greek', normalizedBrand: 'nestle greek', categoryId: 'yogurt', categoryName: 'Yogurt', productBucket: 'Yogurt', productType: 'Greek yogurt' },
  { brand: 'Homemade', normalizedBrand: 'homemade', categoryId: 'yogurt', categoryName: 'Yogurt', productBucket: 'Yogurt', productType: 'Homemade yogurt / buttermilk' },
  { brand: 'Amway', normalizedBrand: 'amway', categoryId: 'supplements', categoryName: 'Supplements', productBucket: 'Supplements', productType: 'Dietary supplement' },
  { brand: 'Nutrilite', normalizedBrand: 'nutrilite', categoryId: 'supplements', categoryName: 'Supplements', productBucket: 'Supplements', productType: 'Nutritional supplement' },
  { brand: 'Epicode Fish Oil', normalizedBrand: 'epicode', categoryId: 'supplements', categoryName: 'Supplements', productBucket: 'Supplements', productType: 'Fish oil supplement' },
  { brand: 'Episodo', normalizedBrand: 'episodo', categoryId: 'supplements', categoryName: 'Supplements', productBucket: 'Supplements', productType: 'Fish oil supplement' },
  { brand: 'Blackmores', normalizedBrand: 'blackmores', categoryId: 'supplements', categoryName: 'Supplements', productBucket: 'Supplements', productType: 'Dietary supplement' },
  { brand: 'Swisse', normalizedBrand: 'swisse', categoryId: 'supplements', categoryName: 'Supplements', productBucket: 'Supplements', productType: 'Vitamin and enzyme supplement' },
  { brand: "Scott's", normalizedBrand: 'scotts', categoryId: 'supplements', categoryName: 'Supplements', productBucket: 'Supplements', productType: 'Cod liver oil supplement' },
];

export const TRANSLATION_MAP: Record<string, string> = {
  'sayur-sayuran': 'vegetables', sayur: 'vegetables', sayuran: 'vegetables',
  'buah-buahan': 'fruits', buah: 'fruits', 'air suam': 'warm water', 'air panas': 'warm water',
  susu: 'milk', 'susu kambing': 'goat milk', nasi: 'rice', ikan: 'fish', ayam: 'chicken',
  daging: 'meat', telur: 'eggs', roti: 'bread', kacang: 'beans', bubur: 'porridge',
  ubat: 'medicine', makan: 'eat', minum: 'drink', bayam: 'spinach', pisang: 'banana',
  betik: 'papaya', pedas: 'spicy food', tofu: 'tofu (bean curd)', doufu: 'tofu (bean curd)',
  toufu: 'tofu (bean curd)', tauhu: 'tofu (bean curd)', 'liang cha': 'herbal tea',
  liangcha: 'herbal tea', bao: 'steamed bun', congee: 'porridge',
};

export const normalizeQualitativeToken = (text: string): string => {
  if (!text) return '';
  let normalized = text.trim().toLowerCase().replace(/^['"\[]+|['"\]]+$/g, '');
  const entries = Object.entries(TRANSLATION_MAP).sort((a, b) => b[0].length - a[0].length);
  for (const [source, target] of entries) {
    const escaped = source.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    normalized = normalized.replace(new RegExp(`\\b${escaped}\\b`, 'gi'), target);
  }
  return normalized.trim();
};

export const classifyBrandToCategory = (
  rawBrand: string
): { brandName: string; categoryId: string; categoryName: string; productType: string } => {
  const normalized = normalizeQualitativeToken(rawBrand);
  const known = KNOWN_BRANDS.find((brand) => normalized.includes(brand.normalizedBrand));
  if (known) {
    return { brandName: known.brand, categoryId: known.categoryId, categoryName: known.categoryName, productType: known.productType };
  }
  return { brandName: rawBrand, categoryId: '', categoryName: 'unclassified', productType: 'Unclassified brand' };
};

export const getBrandsForCategory = (categoryId: string): BrandMeta[] =>
  KNOWN_BRANDS.filter((brand) => brand.categoryId === categoryId);

export const classifyProductBucket = (rawToken: string): ProductTaxonomyBucket => {
  const normalized = normalizeQualitativeToken(rawToken);
  if (!normalized) return 'Other Food/Beverage';

  const knownBrand = KNOWN_BRANDS.find((b) => normalized.includes(b.normalizedBrand));
  if (knownBrand) return knownBrand.productBucket;

  // Check Probiotics before Supplements so "probiotic supplement/powder/pills" groups under Probiotics when explicit
  if (MACRO_CATEGORIES[1].keywords.some((kw) => normalized.includes(kw))) return 'Probiotics';
  if (MACRO_CATEGORIES[2].keywords.some((kw) => normalized.includes(kw))) return 'Yogurt';
  if (MACRO_CATEGORIES[3].keywords.some((kw) => normalized.includes(kw))) return 'Fruits & Vegetables';
  if (MACRO_CATEGORIES[0].keywords.some((kw) => normalized.includes(kw))) return 'Supplements';
  return 'Other Food/Beverage';
};

export const linkBrandsToProductCategories = (
  brandsRaw: string | null | undefined,
  contextRaw?: string | null
): BrandProductLink[] => {
  if (!brandsRaw || !brandsRaw.trim()) return [];
  const tokens = brandsRaw
    .split(/[,;\n/|]+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 0 && t.toLowerCase() !== 'null' && t.toLowerCase() !== 'none');

  const seen = new Set<string>();
  const links: BrandProductLink[] = [];
  const fallbackBucket = contextRaw ? classifyProductBucket(contextRaw) : 'Other Food/Beverage';

  for (const raw of tokens) {
    // Support explicit "Brand -> Category" or "Brand (Category)" format from Gemini
    const arrowMatch = raw.match(/^(.+?)\s*(?:->|→|\()\s*(Supplements|Probiotics|Yogurt|Fruits & Vegetables|Other Food\/Beverage)\)?$/i);
    const brandName = (arrowMatch ? arrowMatch[1] : raw).trim();
    const explicitBucket = arrowMatch ? (arrowMatch[2].trim() as ProductTaxonomyBucket) : null;
    if (!brandName) continue;

    const known = KNOWN_BRANDS.find((b) => normalizeQualitativeToken(brandName).includes(b.normalizedBrand));
    const bucket: ProductTaxonomyBucket =
      explicitBucket ||
      known?.productBucket ||
      (classifyProductBucket(brandName) !== 'Other Food/Beverage'
        ? classifyProductBucket(brandName)
        : fallbackBucket);

    const canonicalBrand = known ? known.brand : brandName;
    const dedupeKey = `${canonicalBrand.toLowerCase()}::${bucket}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    links.push({
      brand: canonicalBrand,
      productCategory: bucket,
      specificItem: known?.productType,
    });
  }

  return links;
};

export const classifyMacroCategory = (
  rawToken: string
): { macroId: string; macroName: string; specificItem: string } => {
  const normalized = normalizeQualitativeToken(rawToken);
  const bucket = classifyProductBucket(normalized);
  const meta = MACRO_CATEGORIES.find((m) => m.bucket === bucket);
  if (meta) {
    return { macroId: meta.id, macroName: meta.name, specificItem: normalized };
  }
  return { macroId: '', macroName: 'Other Food/Beverage', specificItem: normalized };
};
