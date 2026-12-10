import { DimensionUnit, MaterialPreset, MaterialType, WeightUnit } from '../types/packaging';

export const MATERIAL_PRESETS: Record<MaterialType, MaterialPreset> = {
  'kraft-mailer': {
    type: 'kraft-mailer',
    label: 'Corrugated Mailer (E-Flute)',
    shortLabel: 'Mailer (E-Flute)',
    defaultWallThicknessMm: 2,
    defaultBoardGsm: 350,
    description: 'Thin, lightweight rigid mailer suited for compact or non-fragile goods.',
  },
  'single-wall': {
    type: 'single-wall',
    label: 'Single-Wall Corrugated',
    shortLabel: 'Single-Wall',
    defaultWallThicknessMm: 3,
    defaultBoardGsm: 450,
    description: 'Standard e-commerce shipping carton balancing strength and low material weight.',
  },
  'double-wall': {
    type: 'double-wall',
    label: 'Double-Wall Corrugated',
    shortLabel: 'Double-Wall',
    defaultWallThicknessMm: 6,
    defaultBoardGsm: 780,
    description: 'Two-layer fluted board offering higher crush resistance for heavier or fragile items.',
  },
  'heavy-duty': {
    type: 'heavy-duty',
    label: 'Heavy-Duty Corrugated',
    shortLabel: 'Heavy-Duty',
    defaultWallThicknessMm: 8,
    defaultBoardGsm: 980,
    description: 'Reinforced industrial carton for bulky or high-weight shipments.',
  },
};

const MM_PER_UNIT: Record<DimensionUnit, number> = {
  mm: 1,
  cm: 10,
  in: 25.4,
};

const GRAMS_PER_UNIT: Record<WeightUnit, number> = {
  g: 1,
  kg: 1000,
  lb: 453.59237,
};

export function toMm(value: number, unit: DimensionUnit): number {
  return value * MM_PER_UNIT[unit];
}

/**
 * Parses a strictly finite positive numeric string; rejects blank, 0, negative,
 * NaN, Infinity, or trailing non-numeric text.
 */
export function parseStrictPositiveNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return parsed;
}

export function fromMm(mm: number, unit: DimensionUnit): number {
  return mm / MM_PER_UNIT[unit];
}

export function toGrams(value: number, unit: WeightUnit): number {
  return value * GRAMS_PER_UNIT[unit];
}

export function fromGrams(grams: number, unit: WeightUnit): number {
  return grams / GRAMS_PER_UNIT[unit];
}

export function formatDim(mm: number, unit: DimensionUnit, decimals?: number): string {
  const converted = fromMm(mm, unit);
  const digits = decimals ?? (unit === 'mm' ? 0 : unit === 'cm' ? 1 : 2);
  return `${Number(converted.toFixed(digits))}`;
}

export function formatDimsTriple(
  dimsMm: { length: number; width: number; height: number },
  unit: DimensionUnit
): string {
  return `${formatDim(dimsMm.length, unit)} × ${formatDim(dimsMm.width, unit)} × ${formatDim(dimsMm.height, unit)} ${unit}`;
}

export function formatArea(cm2: number): string {
  if (cm2 >= 10000) {
    return `${(cm2 / 10000).toFixed(2)} m²`;
  }
  return `${Math.round(cm2).toLocaleString()} cm²`;
}

export function formatVolume(cm3: number): string {
  if (cm3 >= 1000) {
    return `${(cm3 / 1000).toFixed(2)} L`;
  }
  return `${Math.round(cm3).toLocaleString()} cm³`;
}

export function formatMass(grams: number): string {
  if (grams >= 1000) {
    return `${(grams / 1000).toFixed(2)} kg`;
  }
  return `${Math.round(grams).toLocaleString()} g`;
}
