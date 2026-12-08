import {
  AllocationRecord,
  BoxOption,
  OptimizationSettings,
  SavedOptimization,
  SavedProduct,
  UserPreferences,
} from '../types/packaging';
import {
  DEFAULT_SETTINGS,
  DEFAULT_USER_PREFERENCES,
  STARTER_BOXES,
  STARTER_SAVED_PRODUCTS,
} from '../data/presets';
import {
  SECURITY_LIMITS,
  sanitizeAllocationRecord,
  sanitizeBoxOption,
  sanitizeSavedOptimization,
  sanitizeSavedProduct,
  sanitizeSettings,
  sanitizeSimulationCounts,
  sanitizeUserPreferences,
} from '../security/sanitize';

/**
 * NOTE: Browser localStorage is client-side, unencrypted, and accessible to
 * anyone with access to the user's browser profile. Never store credentials,
 * API keys, tokens, or sensitive personal information here.
 */
const KEYS = {
  boxes: 'packless_boxes_v1',
  saved: 'packless_saved_optimizations_v1',
  settings: 'packless_settings_v1',
  simCounts: 'packless_simulation_counts_v1',
  products: 'packless_saved_products_v1',
  preferences: 'packless_user_preferences_v1',
  allocations: 'packless_allocations_v1',
};

function safeReadJson(key: string): unknown {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

function safeWrite<T>(key: string, value: T): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore quota or private mode storage failures gracefully
  }
}

export function loadBoxes(): BoxOption[] {
  const parsed = safeReadJson(KEYS.boxes);
  if (!Array.isArray(parsed)) return [...STARTER_BOXES];
  if (parsed.length === 0) return [];

  const valid = parsed
    .slice(0, SECURITY_LIMITS.MAX_STORED_ITEMS)
    .map(sanitizeBoxOption)
    .filter((b): b is BoxOption => b !== null);

  return valid.length > 0 ? valid : [...STARTER_BOXES];
}

export function saveBoxes(boxes: BoxOption[]): void {
  const sanitized = boxes
    .slice(0, SECURITY_LIMITS.MAX_STORED_ITEMS)
    .map(sanitizeBoxOption)
    .filter((b): b is BoxOption => b !== null);
  safeWrite(KEYS.boxes, sanitized);
}

export function loadSavedProducts(): SavedProduct[] {
  const parsed = safeReadJson(KEYS.products);
  if (!Array.isArray(parsed)) return [...STARTER_SAVED_PRODUCTS];
  if (parsed.length === 0) return [];

  const valid = parsed
    .slice(0, SECURITY_LIMITS.MAX_STORED_ITEMS)
    .map(sanitizeSavedProduct)
    .filter((p): p is SavedProduct => p !== null);

  return valid.length > 0 ? valid : [...STARTER_SAVED_PRODUCTS];
}

export function saveSavedProducts(products: SavedProduct[]): void {
  const sanitized = products
    .slice(0, SECURITY_LIMITS.MAX_STORED_ITEMS)
    .map(sanitizeSavedProduct)
    .filter((p): p is SavedProduct => p !== null);
  safeWrite(KEYS.products, sanitized);
}

export function loadUserPreferences(): UserPreferences {
  const parsed = safeReadJson(KEYS.preferences);
  return parsed ? sanitizeUserPreferences(parsed) : { ...DEFAULT_USER_PREFERENCES };
}

export function saveUserPreferences(prefs: UserPreferences): void {
  safeWrite(KEYS.preferences, sanitizeUserPreferences(prefs));
}

export function loadSavedOptimizations(): SavedOptimization[] {
  const parsed = safeReadJson(KEYS.saved);
  if (!Array.isArray(parsed)) return [];
  return parsed
    .slice(0, SECURITY_LIMITS.MAX_STORED_ITEMS)
    .map(sanitizeSavedOptimization)
    .filter((item): item is SavedOptimization => item !== null);
}

export function saveOptimizations(items: SavedOptimization[]): void {
  const sanitized = items
    .slice(0, SECURITY_LIMITS.MAX_STORED_ITEMS)
    .map(sanitizeSavedOptimization)
    .filter((item): item is SavedOptimization => item !== null);
  safeWrite(KEYS.saved, sanitized);
}

export function loadSettings(): OptimizationSettings {
  const parsed = safeReadJson(KEYS.settings);
  return parsed ? sanitizeSettings(parsed) : { ...DEFAULT_SETTINGS };
}

export function saveSettings(settings: OptimizationSettings): void {
  safeWrite(KEYS.settings, sanitizeSettings(settings));
}

export function loadSimulationCounts(): Record<string, number> {
  const parsed = safeReadJson(KEYS.simCounts);
  return parsed ? sanitizeSimulationCounts(parsed) : {};
}

export function saveSimulationCounts(counts: Record<string, number>): void {
  safeWrite(KEYS.simCounts, sanitizeSimulationCounts(counts));
}

export function loadAllocations(): AllocationRecord[] {
  const parsed = safeReadJson(KEYS.allocations);
  if (!Array.isArray(parsed)) return [];
  return parsed
    .slice(0, SECURITY_LIMITS.MAX_STORED_ITEMS)
    .map(sanitizeAllocationRecord)
    .filter((item): item is AllocationRecord => item !== null);
}

export function saveAllocations(records: AllocationRecord[]): void {
  const sanitized = records
    .slice(0, SECURITY_LIMITS.MAX_STORED_ITEMS)
    .map(sanitizeAllocationRecord)
    .filter((item): item is AllocationRecord => item !== null);
  safeWrite(KEYS.allocations, sanitized);
}
