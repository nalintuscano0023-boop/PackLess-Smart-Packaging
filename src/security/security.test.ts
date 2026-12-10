import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { optimizePackaging } from '../engine/optimizer';
import { parseStrictPositiveNumber } from '../engine/units';
import { generateBatchCsv, runBatchOptimization } from '../engine/batchOptimizer';
import { calculateMultiOrderImpact, generateImpactCsv } from '../engine/impact';
import { DEFAULT_SETTINGS } from '../data/presets';
import { STARTER_BOXES } from '../test/fixtures';
import {
  SECURITY_LIMITS,
  sanitizeAllocationRecord,
  sanitizeBoxOption,
  sanitizeCsvCell,
  sanitizeDemoPhotoPath,
  sanitizeExportFilename,
  sanitizePhotoDataUrl,
  sanitizeSavedOptimization,
  sanitizeSavedProduct,
  sanitizeSettings,
  sanitizeSimulationCounts,
  sanitizeText,
  sanitizeThemePreference,
} from './sanitize';
import {
  loadAllocations,
  loadBoxes,
  loadSavedOptimizations,
  loadSavedProducts,
  loadSettings,
  loadSimulationCounts,
  saveAllocations,
  saveBoxes,
  saveSavedProducts,
} from '../storage/localStore';
import { BoxOption, ProductSpec, SavedOptimization, SavedProduct } from '../types/packaging';

describe('PackLess Security & Input Hardening', () => {
  it('rejects NaN, Infinity, negative, and oversized dimensions/weights in optimizer', () => {
    const maliciousProduct: ProductSpec = {
      name: 'Oversized Extreme Item',
      length: 50000, // 500 meters in cm (> 10,000 mm limit)
      width: Infinity,
      height: -10,
      dimensionUnit: 'cm',
      weight: 999999, // > 50,000 kg limit
      weightUnit: 'kg',
      fragile: false,
      allowRotation: true,
      keepUpright: false,
    };

    const res = optimizePackaging(maliciousProduct, STARTER_BOXES, DEFAULT_SETTINGS);
    expect(res.valid).toBe(false);
    expect(res.recommended).toBeNull();
    expect(res.validationErrors.length).toBeGreaterThanOrEqual(4);
  });

  it('rejects boxes with extreme dimensions, invalid GSM, or excessive wall thickness', () => {
    const normalProduct: ProductSpec = {
      name: 'Standard Item',
      length: 15,
      width: 10,
      height: 8,
      dimensionUnit: 'cm',
      weight: 1,
      weightUnit: 'kg',
      fragile: false,
      allowRotation: true,
      keepUpright: false,
    };

    const badBoxes: BoxOption[] = [
      {
        id: 'bad-gsm',
        name: 'Corrupt GSM Box',
        length: 20,
        width: 20,
        height: 20,
        dimensionUnit: 'cm',
        dimensionBasis: 'internal',
        materialType: 'single-wall',
        wallThicknessMm: 3,
        boardGsm: 999999, // Exceeds MAX_BOARD_GSM
        availableQty: 10,
      },
      {
        id: 'overflow-dim',
        name: 'Overflow Box',
        length: 1e12,
        width: 20,
        height: 20,
        dimensionUnit: 'cm',
        dimensionBasis: 'internal',
        materialType: 'single-wall',
        wallThicknessMm: 3,
        boardGsm: 450,
        availableQty: 10,
      },
    ];

    const res = optimizePackaging(normalProduct, badBoxes, DEFAULT_SETTINGS);
    expect(res.valid).toBe(true);
    expect(res.recommended).toBeNull();
    expect(res.evaluations.every((e) => e.status === 'rejected')).toBe(true);
  });

  it('prevents CSV formula injection across product and box names', () => {
    const payloads = ['=CMD("calc")', '+1+1', '-2+3', '@SUM(A1:A2)', '\t=1', '  +HYPERLINK("x")'];
    for (const payload of payloads) {
      const cell = sanitizeCsvCell(payload);
      // Must be quoted and start with single quote after opening quote
      expect(cell.startsWith('"\'')).toBe(true);
    }

    const maliciousSaved: SavedOptimization = {
      id: 'opt-xss',
      createdAt: '2026-12-08T10:00:00Z',
      product: {
        name: '=cmd|"/C calc"!A0',
        length: 15,
        width: 10,
        height: 5,
        dimensionUnit: 'cm',
        weight: 0.5,
        weightUnit: 'kg',
        fragile: false,
        allowRotation: true,
        keepUpright: false,
      },
      settings: DEFAULT_SETTINGS,
      baselineBoxId: 'b1',
      recommendedBoxId: 'b2',
      baselineBoxName: '+SUM(1,2)',
      recommendedBoxName: '@IMPORTXML("http://evil")',
      productVolumeCm3: 750,
      baselineSurfaceAreaCm2: 2000,
      recommendedSurfaceAreaCm2: 1000,
      baselineCardboardMassG: 100,
      recommendedCardboardMassG: 50,
      baselineInternalVolumeCm3: 3000,
      recommendedInternalVolumeCm3: 1500,
      surfaceAreaSavedCm2: 1000,
      cardboardMassSavedG: 50,
      volumeReducedCm3: 1500,
      emptySpaceReducedCm3: 1500,
      explanationSummary: 'Test',
    };

    const impact = calculateMultiOrderImpact([{ optimization: maliciousSaved, orderCount: 10 }]);
    const impactCsv = generateImpactCsv([{ optimization: maliciousSaved, orderCount: 10 }], impact);
    expect(impactCsv).toContain('"\'=cmd|""/C calc""!A0"');
    expect(impactCsv).toContain('"\'+SUM(1,2)"');
    expect(impactCsv).toContain('"\'@IMPORTXML(""http://evil"")"');

    const batch = runBatchOptimization(
      [
        {
          id: 'b1',
          product: { ...maliciousSaved.product, name: '-1+1<script>alert(1)</script>' },
          baselineBoxId: 'box-oversized-lg',
          orderQty: 5,
        },
      ],
      STARTER_BOXES,
      DEFAULT_SETTINGS
    );
    const batchCsv = generateBatchCsv(batch, DEFAULT_SETTINGS);
    expect(batchCsv).toContain('"\'-1+1<script>alert(1)</script>"');
  });

  it('sanitizes export filenames against path traversal and special characters', () => {
    expect(sanitizeExportFilename('../../etc/passwd', 'csv')).toBe('etc-passwd.csv');
    expect(sanitizeExportFilename('   ', 'txt')).toBe('packless-export.txt');
    expect(sanitizeExportFilename('My Product: <script>alert(1)</script>', 'csv')).toBe(
      'my-product-script-alert-1-script.csv'
    );
  });

  it('strips control characters and enforces string length limits', () => {
    const dirty = 'Hello\x00\x07\x1FWorld' + 'A'.repeat(500);
    const clean = sanitizeText(dirty, SECURITY_LIMITS.MAX_NAME_LENGTH);
    expect(clean.length).toBe(SECURITY_LIMITS.MAX_NAME_LENGTH);
    expect(clean).not.toMatch(/[\u0000-\u001F\u007F]/);
  });

  it('clamps manipulated batch and impact order quantities safely', () => {
    const normalProduct: ProductSpec = {
      name: 'Keyboard',
      length: 15,
      width: 33,
      height: 5,
      dimensionUnit: 'cm',
      weight: 0.85,
      weightUnit: 'kg',
      fragile: false,
      allowRotation: true,
      keepUpright: false,
    };

    const batch = runBatchOptimization(
      [{ id: 'x', product: normalProduct, baselineBoxId: 'box-oversized-lg', orderQty: 1e15 }],
      STARTER_BOXES,
      DEFAULT_SETTINGS
    );
    expect(batch.totalOrders).toBe(SECURITY_LIMITS.MAX_QUANTITY);
    expect(Number.isFinite(batch.areaSavedCm2)).toBe(true);
  });

  it('validates and recovers safely from corrupted localStorage data', () => {
    // Reject corrupted objects & __proto__ gadgets
    expect(sanitizeBoxOption(null)).toBeNull();
    expect(sanitizeBoxOption({ name: '', length: -5 })).toBeNull();
    expect(sanitizeSavedOptimization({ product: null, surfaceAreaSavedCm2: NaN })).toBeNull();

    const sanitizedBox = sanitizeBoxOption({
      id: '../bad id!',
      name: 'Safe Box',
      length: 25,
      width: 20,
      height: 15,
      dimensionUnit: 'invalid_unit',
      materialType: 'unknown_material',
      wallThicknessMm: 9999,
      boardGsm: -50,
      availableQty: 1e12,
      condition: 'evil_condition',
    });

    expect(sanitizedBox).not.toBeNull();
    expect(sanitizedBox?.id).toBe('badid');
    expect(sanitizedBox?.dimensionUnit).toBe('cm');
    expect(sanitizedBox?.materialType).toBe('single-wall');
    expect(sanitizedBox?.wallThicknessMm).toBe(SECURITY_LIMITS.MAX_WALL_MM);
    expect(sanitizedBox?.boardGsm).toBe(SECURITY_LIMITS.MIN_BOARD_GSM);
    expect(sanitizedBox?.availableQty).toBe(SECURITY_LIMITS.MAX_QUANTITY);
    expect(sanitizedBox?.condition).toBe('good');

    const safeSettings = sanitizeSettings({
      decisionMode: 'hacked',
      nonFragileClearanceMm: -100,
      fragileClearanceMm: 99999,
    });
    expect(safeSettings.decisionMode).toBe('balanced');
    expect(safeSettings.nonFragileClearanceMm).toBe(0);
    expect(safeSettings.fragileClearanceMm).toBe(SECURITY_LIMITS.MAX_CLEARANCE_MM);

    const parsedCounts = JSON.parse('{"__proto__": 5, "opt1": 999999999, "opt2": "bad"}');
    const safeCounts = sanitizeSimulationCounts(parsedCounts);
    expect(Object.prototype.hasOwnProperty.call(safeCounts, '__proto__')).toBe(false);
    expect(safeCounts.opt1).toBe(SECURITY_LIMITS.MAX_QUANTITY);
    expect(safeCounts.opt2).toBeUndefined();
  });

  describe('Browser localStorage corruption handling', () => {
    const store = new Map<string, string>();
    const originalWindow = globalThis.window;

    beforeEach(() => {
      store.clear();
      (globalThis as unknown as { window: unknown }).window = {
        localStorage: {
          getItem: (k: string) => store.get(k) ?? null,
          setItem: (k: string, v: string) => store.set(k, v),
        },
      };
    });

    afterEach(() => {
      (globalThis as unknown as { window: unknown }).window = originalWindow;
    });

    it('falls back safely when localStorage contains malformed JSON or wrong types', () => {
      store.set('packless_boxes_v1', '{not valid json!!!');
      store.set('packless_saved_optimizations_v1', '{"unexpected": true}');
      store.set('packless_settings_v1', 'null');
      store.set('packless_simulation_counts_v1', '[1,2,3]');
      store.set('packless_allocations_v1', '{corrupted json');

      expect(loadBoxes()).toEqual([]);
      expect(loadSavedOptimizations()).toEqual([]);
      expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
      expect(loadSimulationCounts()).toEqual({});
      expect(loadAllocations()).toEqual([]);
    });

    it('persists and retrieves valid allocation records safely', () => {
      const valid = sanitizeAllocationRecord({
        id: 'alloc-1',
        createdAt: '2026-12-08T10:00:00.000Z',
        summary: 'Test\u0000\nAllocation',
        orderCount: 15,
        deductions: [
          { boxId: 'box-1', boxName: 'Small Carton', qty: 15 },
          { boxId: 'bad', boxName: 'Bad', qty: 0 },
        ],
      });

      expect(valid).not.toBeNull();
      saveAllocations(valid ? [valid] : []);
      expect(loadAllocations()).toHaveLength(1);
    });

    it('starts with empty collections when storage is missing, respects intentionally empty arrays, and recovers safely from malformed data', () => {
      // 1. First-time initialization with no stored values -> clean empty state (no preloaded demo/starter items)
      expect(loadBoxes()).toEqual([]);
      expect(loadSavedProducts()).toEqual([]);

      // 2 & 3. Loading intentionally empty arrays -> stays empty
      store.set('packless_boxes_v1', '[]');
      store.set('packless_saved_products_v1', '[]');
      expect(loadBoxes()).toEqual([]);
      expect(loadSavedProducts()).toEqual([]);

      // 4 & 5. Loading existing saved records preserves custom IDs and data
      const customBox: BoxOption = {
        id: 'custom-box-42',
        name: 'Custom Parcel Box',
        length: 25,
        width: 18,
        height: 12,
        dimensionUnit: 'cm',
        dimensionBasis: 'internal',
        materialType: 'single-wall',
        wallThicknessMm: 3,
        boardGsm: 450,
        availableQty: 35,
      };
      const customProd: SavedProduct = {
        id: 'custom-prod-99',
        name: 'Ceramic Lamp',
        length: 20,
        width: 14,
        height: 10,
        dimensionUnit: 'cm',
        weight: 0.8,
        weightUnit: 'kg',
        fragile: true,
        allowRotation: true,
        keepUpright: true,
        preferredBaselineBoxId: 'custom-box-42',
        defaultOrderQty: 5,
        updatedAt: '2026-12-08T12:00:00.000Z',
        hasPhoto: true,
        photoAssetPath: '/demo-products/water-bottle.png',
      };
      saveBoxes([customBox]);
      saveSavedProducts([customProd]);
      expect(loadBoxes()).toEqual([expect.objectContaining({ id: 'custom-box-42', name: 'Custom Parcel Box' })]);
      expect(loadSavedProducts()).toEqual([
        expect.objectContaining({
          id: 'custom-prod-99',
          name: 'Ceramic Lamp',
          hasPhoto: true,
          photoAssetPath: '/demo-products/water-bottle.png',
        }),
      ]);

      // 6 & 7. Deleting every record -> persists empty across simulated browser reload
      saveBoxes([]);
      saveSavedProducts([]);
      expect(loadBoxes()).toEqual([]);
      expect(loadSavedProducts()).toEqual([]);

      // 8. Malformed JSON, wrong top-level structures, or all-corrupted arrays recover safely
      // to empty [] without silently overwriting stored keys
      store.set('packless_boxes_v1', '{invalid json');
      store.set('packless_saved_products_v1', '[{"corrupt": true}]');
      expect(loadBoxes()).toEqual([]);
      expect(loadSavedProducts()).toEqual([]);
      expect(store.get('packless_boxes_v1')).toBe('{invalid json');
      expect(store.get('packless_saved_products_v1')).toBe('[{"corrupt": true}]');

      // Mixed valid + corrupted entry preserves valid record
      store.set('packless_boxes_v1', JSON.stringify([customBox, { broken: true }]));
      expect(loadBoxes()).toEqual([expect.objectContaining({ id: 'custom-box-42' })]);
    });
  });

  it('validates theme preferences and rejects tampered values', () => {
    expect(sanitizeThemePreference('light')).toBe('light');
    expect(sanitizeThemePreference('dark')).toBe('dark');
    expect(sanitizeThemePreference('system')).toBe('system');
    expect(sanitizeThemePreference('<script>')).toBe('system');
    expect(sanitizeThemePreference(null)).toBe('system');
    expect(sanitizeThemePreference(123)).toBe('system');
  });

  it('validates allocation records and recovers safely from malformed allocation storage', () => {
    expect(sanitizeAllocationRecord(null)).toBeNull();
    expect(sanitizeAllocationRecord({ deductions: [] })).toBeNull();
    expect(
      sanitizeAllocationRecord({
        deductions: [{ boxId: 'box-1', boxName: 'Box 1', qty: -5 }],
      })
    ).toBeNull();
    expect(
      sanitizeAllocationRecord({
        deductions: [{ boxId: 'box-1', boxName: 'Box 1', qty: Number.NaN }],
      })
    ).toBeNull();

    const valid = sanitizeAllocationRecord({
      id: 'alloc-1',
      createdAt: '2026-12-08T10:00:00.000Z',
      summary: 'Test\u0000\nAllocation',
      orderCount: 15,
      deductions: [
        { boxId: 'box-1', boxName: 'Small Carton', qty: 15 },
        { boxId: 'bad', boxName: 'Bad', qty: 0 },
      ],
    });

    expect(valid).not.toBeNull();
    expect(valid?.deductions).toHaveLength(1);
    expect(valid?.deductions[0].qty).toBe(15);
    expect(valid?.summary).not.toContain('\u0000');
  });

  it('rejects unsafe SVG or oversized data URLs in sanitizePhotoDataUrl', () => {
    expect(
      sanitizePhotoDataUrl(
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
      )
    ).not.toBeNull();
    expect(sanitizePhotoDataUrl('data:image/svg+xml;base64,PHN2Zz4=')).toBeNull();
    expect(sanitizePhotoDataUrl('javascript:alert(1)')).toBeNull();
    expect(sanitizePhotoDataUrl('https://evil.example/a.png')).toBeNull();
    expect(
      sanitizePhotoDataUrl(
        `data:image/jpeg;base64,${'A'.repeat(SECURITY_LIMITS.MAX_STORED_PHOTO_CHARS + 10)}`
      )
    ).toBeNull();

    expect(sanitizeDemoPhotoPath('/demo-boxes/small-box.png')).toBe('/demo-boxes/small-box.png');
    expect(sanitizeDemoPhotoPath('/demo-products/shoes.png')).toBe('/demo-products/shoes.png');
    expect(sanitizeDemoPhotoPath('/demo-boxes/../secret.png')).toBeNull();
    expect(sanitizeDemoPhotoPath('/demo-products/../secret.png')).toBeNull();
    expect(sanitizeDemoPhotoPath('https://evil.example/box.png')).toBeNull();
    expect(sanitizeDemoPhotoPath('/demo-boxes/bad.svg')).toBeNull();

    const savedDemoProd = sanitizeSavedProduct({
      id: 'prod-123',
      name: 'Water Bottle (Demo)',
      length: 22,
      width: 8,
      height: 8,
      dimensionUnit: 'cm',
      weight: 0.45,
      weightUnit: 'kg',
      fragile: true,
      allowRotation: true,
      keepUpright: false,
      hasPhoto: true,
      photoAssetPath: '/demo-products/water-bottle.png',
    });
    expect(savedDemoProd?.hasPhoto).toBe(true);
    expect(savedDemoProd?.photoAssetPath).toBe('/demo-products/water-bottle.png');

    const demoAlloc = sanitizeAllocationRecord({
      id: 'alloc-demo',
      createdAt: '2026-12-08T10:00:00.000Z',
      summary: 'Demo Bottle Run',
      orderCount: 5,
      deductions: [{ boxId: 'demo-box-medium', boxName: 'Demo Medium Box', qty: 5 }],
      sourceInventory: 'demo',
    });
    expect(demoAlloc?.sourceInventory).toBe('demo');
  });

  it('preserves manual vs photo measurementStatus across sanitization and rejects non-positive numeric inputs', () => {
    const manualProd = sanitizeSavedProduct({
      id: 'prod-manual-1',
      name: 'Manual Book',
      length: 22,
      width: 15,
      height: 4,
      dimensionUnit: 'cm',
      weight: 0.6,
      weightUnit: 'kg',
      fragile: false,
      allowRotation: true,
      keepUpright: false,
      hasPhoto: false,
      measurementStatus: 'manual',
      measurementVariancePct: null,
    });
    expect(manualProd?.measurementStatus).toBe('manual');
    expect(manualProd?.hasPhoto).toBeUndefined();

    const estProd = sanitizeSavedProduct({
      id: 'prod-photo-1',
      name: 'Estimated Mug',
      length: 11,
      width: 9,
      height: 10,
      dimensionUnit: 'cm',
      weight: 0.4,
      weightUnit: 'kg',
      fragile: true,
      allowRotation: true,
      keepUpright: false,
      hasPhoto: true,
      measurementStatus: 'estimated',
      measurementVariancePct: 4.5,
    });
    expect(estProd?.measurementStatus).toBe('estimated');
    expect(estProd?.measurementVariancePct).toBe(4.5);

    const manualBox = sanitizeBoxOption({
      id: 'box-manual-1',
      name: 'Manual Internal Box',
      length: 30,
      width: 20,
      height: 15,
      dimensionUnit: 'cm',
      dimensionBasis: 'internal',
      materialType: 'single-wall',
      wallThicknessMm: 3,
      boardGsm: 450,
      availableQty: 12,
      isReusable: false,
      condition: 'good',
      hasPhoto: false,
      measurementStatus: 'manual',
    });
    expect(manualBox?.measurementStatus).toBe('manual');
    expect(manualBox?.hasPhoto).toBeUndefined();

    expect(parseStrictPositiveNumber('18.5')).toBe(18.5);
    expect(parseStrictPositiveNumber('0')).toBeNull();
    expect(parseStrictPositiveNumber('-3')).toBeNull();
    expect(parseStrictPositiveNumber('')).toBeNull();
    expect(parseStrictPositiveNumber('   ')).toBeNull();
    expect(parseStrictPositiveNumber('NaN')).toBeNull();
    expect(parseStrictPositiveNumber('Infinity')).toBeNull();
    expect(parseStrictPositiveNumber('12cm')).toBeNull();
  });
});
