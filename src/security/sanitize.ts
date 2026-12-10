import {
  AllocationDeduction,
  AllocationRecord,
  BoxOption,
  CaptureViewId,
  DecisionMode,
  DimensionUnit,
  MaterialType,
  MeasurementLineage,
  OptimizationObjective,
  OptimizationSettings,
  PackagingCondition,
  PipelineProcessingStatus,
  ProductSpec,
  SavedOptimization,
  SavedProduct,
  UserPreferences,
  WeightUnit,
} from '../types/packaging';
import {
  DEFAULT_SETTINGS,
  DEFAULT_USER_PREFERENCES,
  MATERIAL_PRESETS_SAFE_DEFAULTS,
} from '../data/presets';

export const SECURITY_LIMITS = {
  MAX_NAME_LENGTH: 120,
  MAX_NOTES_LENGTH: 300,
  MAX_ID_LENGTH: 80,
  MAX_DIM_MM: 10000, // 10 meters per axis
  MAX_WEIGHT_G: 50_000_000, // 50,000 kg
  MAX_WALL_MM: 100,
  MIN_BOARD_GSM: 50,
  MAX_BOARD_GSM: 5000,
  MAX_QUANTITY: 1_000_000,
  MAX_CLEARANCE_MM: 200,
  MAX_STORED_ITEMS: 200,
  MAX_PHOTO_UPLOAD_BYTES: 15 * 1024 * 1024,
  MAX_STORED_PHOTO_CHARS: 600_000,
} as const;

const VALID_DIM_UNITS: ReadonlySet<string> = new Set(['cm', 'mm', 'in']);
const VALID_WEIGHT_UNITS: ReadonlySet<string> = new Set(['g', 'kg', 'lb']);
const VALID_MATERIALS: ReadonlySet<string> = new Set([
  'single-wall',
  'double-wall',
  'heavy-duty',
  'kraft-mailer',
]);
const VALID_CONDITIONS: ReadonlySet<string> = new Set([
  'good',
  'fair',
  'damaged',
  'contaminated',
]);
const VALID_MODES: ReadonlySet<string> = new Set([
  'balanced',
  'material-savings',
  'max-protection',
]);
const VALID_OBJECTIVES: ReadonlySet<string> = new Set(['surface-area', 'cardboard-mass']);
const VALID_PRODUCT_CATEGORIES: ReadonlySet<string> = new Set([
  'footwear',
  'drinkware',
  'glassware-ceramics',
  'electronics',
  'apparel',
  'books-media',
  'cosmetics',
  'general',
]);

/**
 * Strips ASCII control characters (except standard space) and caps length.
 */
export function sanitizeText(value: unknown, maxLength: number): string {
  if (typeof value !== 'string') return '';
  // Remove control chars U+0000..U+001F and U+007F
  const cleaned = value.replace(/[\u0000-\u001F\u007F]/g, ' ').trim();
  return cleaned.slice(0, maxLength);
}

/**
 * Sanitizes an identifier string to safe alphanumeric/dash/underscore characters.
 */
export function sanitizeId(value: unknown, fallbackPrefix = 'id'): string {
  if (typeof value !== 'string') return `${fallbackPrefix}-${Date.now()}`;
  const cleaned = value.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, SECURITY_LIMITS.MAX_ID_LENGTH);
  return cleaned || `${fallbackPrefix}-${Date.now()}`;
}

/**
 * Neutralizes CSV formula injection (=, +, -, @, tab, CR) and quotes safely.
 */
export function sanitizeCsvCell(value: unknown): string {
  const str = String(value ?? '').replace(/[\r\n]+/g, ' ');
  const trimmedLeading = str.replace(/^[ \t]+/, '');
  const needsPrefix = /^[=+\-@\t\r]/.test(trimmedLeading) || /^[=+\-@\t\r]/.test(str);
  const safeStr = needsPrefix ? `'${str}` : str;
  return `"${safeStr.replace(/"/g, '""')}"`;
}

/**
 * Produces a safe download filename free of path traversal or OS-reserved characters.
 */
export function sanitizeExportFilename(rawBase: string, extension: 'csv' | 'txt'): string {
  const slug = sanitizeText(rawBase, 60)
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  const safeBase = slug || 'packless-export';
  return `${safeBase}.${extension}`;
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function finiteInRange(
  value: unknown,
  min: number,
  max: number,
  fallback: number
): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  if (value < min || value > max) return Math.min(max, Math.max(min, value));
  return value;
}

export function sanitizeDimensionUnit(
  value: unknown,
  fallback: DimensionUnit = 'cm'
): DimensionUnit {
  return typeof value === 'string' && VALID_DIM_UNITS.has(value)
    ? (value as DimensionUnit)
    : fallback;
}

export function sanitizeWeightUnit(value: unknown, fallback: WeightUnit = 'kg'): WeightUnit {
  return typeof value === 'string' && VALID_WEIGHT_UNITS.has(value)
    ? (value as WeightUnit)
    : fallback;
}

const VALID_PROCESSING_STATUSES: ReadonlySet<string> = new Set([
  'idle',
  'processing',
  'valid',
  'invalidated',
  'failed',
]);

const VALID_VIEW_IDS: ReadonlySet<string> = new Set([
  'front',
  'side',
  'top',
  'angled',
]);

export function sanitizeMeasurementLineage(raw: unknown): MeasurementLineage | undefined {
  if (!isPlainObject(raw)) return undefined;
  const targetKind = raw.targetKind === 'box' ? 'box' : raw.targetKind === 'product' ? 'product' : null;
  if (!targetKind) return undefined;
  const imageSetVersion = sanitizeText(raw.imageSetVersion, 80);
  const calibrationVersion = sanitizeText(raw.calibrationVersion, 80);
  const reconstructionVersion = sanitizeText(raw.reconstructionVersion, 80);
  const measurementResultVersion = sanitizeText(raw.measurementResultVersion, 80);
  if (!imageSetVersion || !measurementResultVersion) return undefined;
  const processingStatus: PipelineProcessingStatus =
    typeof raw.processingStatus === 'string' && VALID_PROCESSING_STATUSES.has(raw.processingStatus)
      ? (raw.processingStatus as PipelineProcessingStatus)
      : 'idle';
  const sanitizeViews = (val: unknown): CaptureViewId[] =>
    Array.isArray(val)
      ? val.filter((v): v is CaptureViewId => typeof v === 'string' && VALID_VIEW_IDS.has(v))
      : [];
  return {
    targetKind,
    targetId: sanitizeId(raw.targetId, targetKind === 'box' ? 'box' : 'prod'),
    imageSetVersion,
    calibrationVersion: calibrationVersion || imageSetVersion,
    reconstructionVersion: reconstructionVersion || imageSetVersion,
    measurementResultVersion,
    processingStatus,
    reusedViewIds: sanitizeViews(raw.reusedViewIds),
    recomputedViewIds: sanitizeViews(raw.recomputedViewIds),
    invalidatedAt:
      typeof raw.invalidatedAt === 'string' && !Number.isNaN(Date.parse(raw.invalidatedAt))
        ? raw.invalidatedAt
        : null,
  };
}

export function sanitizeProductSpec(raw: unknown): ProductSpec | null {
  if (!isPlainObject(raw)) return null;
  const name = sanitizeText(raw.name, SECURITY_LIMITS.MAX_NAME_LENGTH);
  const length = typeof raw.length === 'number' && Number.isFinite(raw.length) ? raw.length : 0;
  const width = typeof raw.width === 'number' && Number.isFinite(raw.width) ? raw.width : 0;
  const height = typeof raw.height === 'number' && Number.isFinite(raw.height) ? raw.height : 0;
  const weight = typeof raw.weight === 'number' && Number.isFinite(raw.weight) ? raw.weight : 0;

  if (!name || length <= 0 || width <= 0 || height <= 0 || weight <= 0) {
    return null;
  }

  const category =
    typeof raw.category === 'string' && VALID_PRODUCT_CATEGORIES.has(raw.category)
      ? (raw.category as ProductSpec['category'])
      : undefined;

  const sanitizedAssetPath = sanitizeDemoPhotoPath(raw.photoAssetPath);
  const measurementLineage = sanitizeMeasurementLineage(raw.measurementLineage);
  const measurementStatus =
    raw.measurementStatus === 'verified' ||
    raw.measurementStatus === 'estimated' ||
    raw.measurementStatus === 'manual'
      ? raw.measurementStatus
      : undefined;
  const measurementVariancePct =
    typeof raw.measurementVariancePct === 'number' &&
    Number.isFinite(raw.measurementVariancePct) &&
    raw.measurementVariancePct >= 0
      ? Math.min(100, raw.measurementVariancePct)
      : raw.measurementVariancePct === null
        ? null
        : undefined;

  return {
    name,
    length: Math.min(length, SECURITY_LIMITS.MAX_DIM_MM),
    width: Math.min(width, SECURITY_LIMITS.MAX_DIM_MM),
    height: Math.min(height, SECURITY_LIMITS.MAX_DIM_MM),
    dimensionUnit: sanitizeDimensionUnit(raw.dimensionUnit),
    weight: Math.min(weight, SECURITY_LIMITS.MAX_WEIGHT_G),
    weightUnit: sanitizeWeightUnit(raw.weightUnit),
    fragile: Boolean(raw.fragile),
    allowRotation: raw.allowRotation !== false,
    keepUpright: Boolean(raw.keepUpright),
    ...(category ? { category } : {}),
    ...(raw.hasPhoto || sanitizedAssetPath ? { hasPhoto: true } : {}),
    ...(sanitizedAssetPath ? { photoAssetPath: sanitizedAssetPath } : {}),
    ...(measurementLineage ? { measurementLineage } : {}),
    ...(measurementStatus ? { measurementStatus } : {}),
    ...(measurementVariancePct !== undefined ? { measurementVariancePct } : {}),
  };
}

export function sanitizeBoxOption(raw: unknown): BoxOption | null {
  if (!isPlainObject(raw)) return null;
  const name = sanitizeText(raw.name, SECURITY_LIMITS.MAX_NAME_LENGTH);
  const length = typeof raw.length === 'number' && Number.isFinite(raw.length) ? raw.length : 0;
  const width = typeof raw.width === 'number' && Number.isFinite(raw.width) ? raw.width : 0;
  const height = typeof raw.height === 'number' && Number.isFinite(raw.height) ? raw.height : 0;

  if (!name || length <= 0 || width <= 0 || height <= 0) {
    return null;
  }

  const materialType: MaterialType =
    typeof raw.materialType === 'string' && VALID_MATERIALS.has(raw.materialType)
      ? (raw.materialType as MaterialType)
      : 'single-wall';

  const defaults = MATERIAL_PRESETS_SAFE_DEFAULTS[materialType];

  const availableQty =
    raw.availableQty === null || raw.availableQty === undefined
      ? null
      : Math.floor(
          finiteInRange(raw.availableQty, 0, SECURITY_LIMITS.MAX_QUANTITY, 0)
        );

  const condition: PackagingCondition =
    typeof raw.condition === 'string' && VALID_CONDITIONS.has(raw.condition)
      ? (raw.condition as PackagingCondition)
      : 'good';

  const notes = sanitizeText(raw.notes, SECURITY_LIMITS.MAX_NOTES_LENGTH);
  const measurementLineage = sanitizeMeasurementLineage(raw.measurementLineage);
  const measurementStatus =
    raw.measurementStatus === 'verified' ||
    raw.measurementStatus === 'estimated' ||
    raw.measurementStatus === 'manual'
      ? raw.measurementStatus
      : undefined;
  const measurementVariancePct =
    typeof raw.measurementVariancePct === 'number' &&
    Number.isFinite(raw.measurementVariancePct) &&
    raw.measurementVariancePct >= 0
      ? Math.min(100, raw.measurementVariancePct)
      : raw.measurementVariancePct === null
        ? null
        : undefined;

  return {
    id: sanitizeId(raw.id, 'box'),
    name,
    length: Math.min(length, SECURITY_LIMITS.MAX_DIM_MM),
    width: Math.min(width, SECURITY_LIMITS.MAX_DIM_MM),
    height: Math.min(height, SECURITY_LIMITS.MAX_DIM_MM),
    dimensionUnit: sanitizeDimensionUnit(raw.dimensionUnit),
    dimensionBasis: raw.dimensionBasis === 'external' ? 'external' : 'internal',
    materialType,
    wallThicknessMm: finiteInRange(
      raw.wallThicknessMm,
      0,
      SECURITY_LIMITS.MAX_WALL_MM,
      defaults.wall
    ),
    boardGsm: finiteInRange(
      raw.boardGsm,
      SECURITY_LIMITS.MIN_BOARD_GSM,
      SECURITY_LIMITS.MAX_BOARD_GSM,
      defaults.gsm
    ),
    availableQty,
    isReusable: Boolean(raw.isReusable),
    condition,
    ...(notes ? { notes } : {}),
    ...(raw.hasPhoto ? { hasPhoto: true } : {}),
    ...(raw.dimensionsConfirmed === false ? { dimensionsConfirmed: false } : {}),
    ...(raw.isDemo ? { isDemo: true } : {}),
    ...(sanitizeDemoPhotoPath(raw.photoAssetPath)
      ? { photoAssetPath: sanitizeDemoPhotoPath(raw.photoAssetPath) ?? undefined }
      : {}),
    ...(measurementLineage ? { measurementLineage } : {}),
    ...(measurementStatus ? { measurementStatus } : {}),
    ...(measurementVariancePct !== undefined ? { measurementVariancePct } : {}),
  };
}

const SAFE_DEMO_PHOTO_PATH_RE = /^\/demo-(?:boxes|products)\/[a-z0-9-]+\.png$/;

export function sanitizeDemoPhotoPath(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  return SAFE_DEMO_PHOTO_PATH_RE.test(value) ? value : null;
}

const SAFE_IMAGE_DATA_URL_RE =
  /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;

/**
 * Validates that a stored photo data URL is strictly a safe raster image (JPEG/PNG/WebP).
 * Rejects SVG, HTML, or unexpected schemes to prevent XSS.
 */
export function sanitizePhotoDataUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  if (value.length === 0 || value.length > SECURITY_LIMITS.MAX_STORED_PHOTO_CHARS) {
    return null;
  }
  return SAFE_IMAGE_DATA_URL_RE.test(value) ? value : null;
}

export function sanitizeBoxPhotoUrl(value: unknown): string | null {
  return sanitizeDemoPhotoPath(value) ?? sanitizePhotoDataUrl(value);
}

export function sanitizeSavedProduct(raw: unknown): SavedProduct | null {
  if (!isPlainObject(raw)) return null;
  const spec = sanitizeProductSpec(raw);
  if (!spec) return null;

  return {
    ...spec,
    id: sanitizeId(raw.id, 'prod'),
    preferredBaselineBoxId:
      typeof raw.preferredBaselineBoxId === 'string' && raw.preferredBaselineBoxId
        ? sanitizeId(raw.preferredBaselineBoxId, 'box')
        : '',
    defaultOrderQty: Math.floor(
      finiteInRange(raw.defaultOrderQty, 1, SECURITY_LIMITS.MAX_QUANTITY, 1)
    ),
    updatedAt:
      typeof raw.updatedAt === 'string' && !Number.isNaN(Date.parse(raw.updatedAt))
        ? raw.updatedAt
        : new Date().toISOString(),
  };
}

export function sanitizeUserPreferences(raw: unknown): UserPreferences {
  if (!isPlainObject(raw)) return { ...DEFAULT_USER_PREFERENCES };
  return {
    defaultDimensionUnit: sanitizeDimensionUnit(
      raw.defaultDimensionUnit,
      DEFAULT_USER_PREFERENCES.defaultDimensionUnit
    ),
    defaultWeightUnit: sanitizeWeightUnit(
      raw.defaultWeightUnit,
      DEFAULT_USER_PREFERENCES.defaultWeightUnit
    ),
    defaultDecisionMode:
      typeof raw.defaultDecisionMode === 'string' && VALID_MODES.has(raw.defaultDecisionMode)
        ? (raw.defaultDecisionMode as DecisionMode)
        : DEFAULT_USER_PREFERENCES.defaultDecisionMode,
  };
}

export function sanitizeSettings(raw: unknown): OptimizationSettings {
  if (!isPlainObject(raw)) return { ...DEFAULT_SETTINGS };
  return {
    decisionMode:
      typeof raw.decisionMode === 'string' && VALID_MODES.has(raw.decisionMode)
        ? (raw.decisionMode as DecisionMode)
        : DEFAULT_SETTINGS.decisionMode,
    preferReusable:
      typeof raw.preferReusable === 'boolean'
        ? raw.preferReusable
        : DEFAULT_SETTINGS.preferReusable,
    nonFragileClearanceMm: Math.round(
      finiteInRange(
        raw.nonFragileClearanceMm,
        0,
        SECURITY_LIMITS.MAX_CLEARANCE_MM,
        DEFAULT_SETTINGS.nonFragileClearanceMm
      )
    ),
    fragileClearanceMm: Math.round(
      finiteInRange(
        raw.fragileClearanceMm,
        0,
        SECURITY_LIMITS.MAX_CLEARANCE_MM,
        DEFAULT_SETTINGS.fragileClearanceMm
      )
    ),
    optimizeBy:
      typeof raw.optimizeBy === 'string' && VALID_OBJECTIVES.has(raw.optimizeBy)
        ? (raw.optimizeBy as OptimizationObjective)
        : DEFAULT_SETTINGS.optimizeBy,
    ignoreOutOfStock:
      typeof raw.ignoreOutOfStock === 'boolean'
        ? raw.ignoreOutOfStock
        : DEFAULT_SETTINGS.ignoreOutOfStock,
  };
}

export function sanitizeSavedOptimization(raw: unknown): SavedOptimization | null {
  if (!isPlainObject(raw)) return null;
  const product = sanitizeProductSpec(raw.product);
  if (!product) return null;

  const num = (val: unknown, min = -1e12, max = 1e12) =>
    typeof val === 'number' && Number.isFinite(val) && val >= min && val <= max ? val : null;

  const productVolumeCm3 = num(raw.productVolumeCm3, 0);
  const baselineSurfaceAreaCm2 = num(raw.baselineSurfaceAreaCm2, 0);
  const recommendedSurfaceAreaCm2 = num(raw.recommendedSurfaceAreaCm2, 0);
  const baselineCardboardMassG = num(raw.baselineCardboardMassG, 0);
  const recommendedCardboardMassG = num(raw.recommendedCardboardMassG, 0);
  const baselineInternalVolumeCm3 = num(raw.baselineInternalVolumeCm3, 0);
  const recommendedInternalVolumeCm3 = num(raw.recommendedInternalVolumeCm3, 0);
  const surfaceAreaSavedCm2 = num(raw.surfaceAreaSavedCm2);
  const cardboardMassSavedG = num(raw.cardboardMassSavedG);
  const volumeReducedCm3 = num(raw.volumeReducedCm3);
  const emptySpaceReducedCm3 = num(raw.emptySpaceReducedCm3);

  if (
    productVolumeCm3 === null ||
    baselineSurfaceAreaCm2 === null ||
    recommendedSurfaceAreaCm2 === null ||
    baselineCardboardMassG === null ||
    recommendedCardboardMassG === null ||
    baselineInternalVolumeCm3 === null ||
    recommendedInternalVolumeCm3 === null ||
    surfaceAreaSavedCm2 === null ||
    cardboardMassSavedG === null ||
    volumeReducedCm3 === null ||
    emptySpaceReducedCm3 === null
  ) {
    return null;
  }

  return {
    id: sanitizeId(raw.id, 'opt'),
    createdAt:
      typeof raw.createdAt === 'string' && !Number.isNaN(Date.parse(raw.createdAt))
        ? raw.createdAt
        : new Date().toISOString(),
    product,
    settings: sanitizeSettings(raw.settings),
    baselineBoxId: sanitizeId(raw.baselineBoxId, 'box'),
    recommendedBoxId: sanitizeId(raw.recommendedBoxId, 'box'),
    baselineBoxName: sanitizeText(raw.baselineBoxName, SECURITY_LIMITS.MAX_NAME_LENGTH) || 'Baseline',
    recommendedBoxName:
      sanitizeText(raw.recommendedBoxName, SECURITY_LIMITS.MAX_NAME_LENGTH) || 'Recommended',
    productVolumeCm3,
    baselineSurfaceAreaCm2,
    recommendedSurfaceAreaCm2,
    baselineCardboardMassG,
    recommendedCardboardMassG,
    baselineInternalVolumeCm3,
    recommendedInternalVolumeCm3,
    surfaceAreaSavedCm2,
    cardboardMassSavedG,
    volumeReducedCm3,
    emptySpaceReducedCm3,
    explanationSummary: sanitizeText(raw.explanationSummary, SECURITY_LIMITS.MAX_NOTES_LENGTH),
    orderQty:
      typeof raw.orderQty === 'number' && Number.isFinite(raw.orderQty)
        ? Math.floor(finiteInRange(raw.orderQty, 1, SECURITY_LIMITS.MAX_QUANTITY, 1))
        : 1,
    isDemo: Boolean(raw.isDemo),
  };
}

export function sanitizeAllocationRecord(raw: unknown): AllocationRecord | null {
  if (!isPlainObject(raw)) return null;
  if (!Array.isArray(raw.deductions)) return null;

  const deductions: AllocationDeduction[] = raw.deductions
    .slice(0, 50)
    .map((d): AllocationDeduction | null => {
      if (!isPlainObject(d)) return null;
      const qty =
        typeof d.qty === 'number' && Number.isFinite(d.qty) && d.qty >= 1
          ? Math.floor(finiteInRange(d.qty, 1, SECURITY_LIMITS.MAX_QUANTITY, 0))
          : 0;
      if (qty <= 0) return null;
      return {
        boxId: sanitizeId(d.boxId, 'box'),
        boxName: sanitizeText(d.boxName, SECURITY_LIMITS.MAX_NAME_LENGTH) || 'Box',
        qty,
      };
    })
    .filter((d): d is AllocationDeduction => d !== null);

  if (deductions.length === 0) return null;

  return {
    id: sanitizeId(raw.id, 'alloc'),
    createdAt:
      typeof raw.createdAt === 'string' && !Number.isNaN(Date.parse(raw.createdAt))
        ? raw.createdAt
        : new Date().toISOString(),
    summary: sanitizeText(raw.summary, SECURITY_LIMITS.MAX_NOTES_LENGTH) || 'Simulated allocation',
    orderCount: Math.floor(
      finiteInRange(raw.orderCount, 1, SECURITY_LIMITS.MAX_QUANTITY, 1)
    ),
    deductions,
    ...(raw.sourceInventory === 'demo' || raw.sourceInventory === 'library'
      ? { sourceInventory: raw.sourceInventory }
      : {}),
  };
}

const VALID_THEMES: ReadonlySet<string> = new Set(['light', 'dark', 'system']);

export type ThemePreference = 'light' | 'dark' | 'system';

export function sanitizeThemePreference(value: unknown): ThemePreference {
  return typeof value === 'string' && VALID_THEMES.has(value)
    ? (value as ThemePreference)
    : 'system';
}

export function sanitizeSimulationCounts(raw: unknown): Record<string, number> {
  if (!isPlainObject(raw)) return {};
  const result: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    const cleanKey = sanitizeId(k);
    if (typeof v === 'number' && Number.isFinite(v)) {
      result[cleanKey] = Math.floor(finiteInRange(v, 0, SECURITY_LIMITS.MAX_QUANTITY, 0));
    }
  }
  return result;
}
