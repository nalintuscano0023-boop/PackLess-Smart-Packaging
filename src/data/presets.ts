import {
  MaterialType,
  OptimizationSettings,
  ProductCategoryId,
  UserPreferences,
} from '../types/packaging';

export const MATERIAL_PRESETS_SAFE_DEFAULTS: Record<
  MaterialType,
  { wall: number; gsm: number }
> = {
  'kraft-mailer': { wall: 2, gsm: 350 },
  'single-wall': { wall: 3, gsm: 450 },
  'double-wall': { wall: 6, gsm: 780 },
  'heavy-duty': { wall: 8, gsm: 980 },
};

export const DEFAULT_USER_PREFERENCES: UserPreferences = {
  defaultDimensionUnit: 'cm',
  defaultWeightUnit: 'kg',
  defaultDecisionMode: 'balanced',
};

export const DEFAULT_SETTINGS: OptimizationSettings = {
  decisionMode: 'balanced',
  preferReusable: true,
  nonFragileClearanceMm: 5,
  fragileClearanceMm: 20,
  optimizeBy: 'surface-area',
  ignoreOutOfStock: true,
};

export interface CategoryDimensionEstimate {
  id: ProductCategoryId;
  label: string;
  rangeLabelCm: string;
  sampleCm: { length: number; width: number; height: number };
  suggestedFragile: boolean;
  suggestedKeepUpright: boolean;
  note: string;
}

export const CATEGORY_DIMENSION_ESTIMATES: CategoryDimensionEstimate[] = [
  {
    id: 'electronics',
    label: 'Electronics / Device',
    rangeLabelCm: '14–22 × 7–14 × 2–8 cm (Estimate)',
    sampleCm: { length: 18, width: 10, height: 4 },
    suggestedFragile: true,
    suggestedKeepUpright: false,
    note: 'Includes typical retail box margin and cushioned protection.',
  },
  {
    id: 'drinkware',
    label: 'Bottle / Drinkware',
    rangeLabelCm: '20–27 × 7–10 × 7–10 cm (Estimate)',
    sampleCm: { length: 23, width: 8, height: 8 },
    suggestedFragile: true,
    suggestedKeepUpright: false,
    note: 'Insulated flasks and bottles benefit from extra side padding.',
  },
  {
    id: 'footwear',
    label: 'Footwear / Shoebox',
    rangeLabelCm: '28–36 × 19–25 × 11–15 cm (Estimate)',
    sampleCm: { length: 33, width: 22, height: 13 },
    suggestedFragile: false,
    suggestedKeepUpright: false,
    note: 'Typical pair-in-shoebox range; measure your exact shoebox before shipping.',
  },
  {
    id: 'glassware-ceramics',
    label: 'Glassware & Ceramics',
    rangeLabelCm: '10–20 × 10–18 × 10–16 cm (Estimate)',
    sampleCm: { length: 15, width: 14, height: 13 },
    suggestedFragile: true,
    suggestedKeepUpright: true,
    note: 'Fragile items require thicker protective cushion on all sides.',
  },
  {
    id: 'cosmetics',
    label: 'Cosmetics & Skincare',
    rangeLabelCm: '10–18 × 6–12 × 4–10 cm (Estimate)',
    sampleCm: { length: 14, width: 8, height: 6 },
    suggestedFragile: true,
    suggestedKeepUpright: true,
    note: 'Glass bottles/jars are marked fragile and upright by default.',
  },
  {
    id: 'apparel',
    label: 'Apparel & Textiles',
    rangeLabelCm: '26–36 × 20–28 × 4–10 cm (Estimate)',
    sampleCm: { length: 30, width: 22, height: 6 },
    suggestedFragile: false,
    suggestedKeepUpright: false,
    note: 'Folded garments often fit flat mailers or low-profile cartons.',
  },
  {
    id: 'books-media',
    label: 'Books & Print Media',
    rangeLabelCm: '20–30 × 14–22 × 2–6 cm (Estimate)',
    sampleCm: { length: 24, width: 17, height: 4 },
    suggestedFragile: false,
    suggestedKeepUpright: false,
    note: 'Dense items should use snug flat cartons to prevent corner wear.',
  },
];
