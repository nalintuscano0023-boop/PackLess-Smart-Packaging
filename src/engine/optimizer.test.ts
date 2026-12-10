import { describe, expect, it } from 'vitest';
import {
  applyAllocationDeductions,
  computeMinimumNeededInternalMm,
  optimizePackaging,
  restoreAllocationDeductions,
  runWhatIfSimulation,
} from './optimizer';
import { runBatchOptimization } from './batchOptimizer';
import { calculateImpactTrends, calculateMultiOrderImpact } from './impact';
import {
  CATEGORY_DIMENSION_ESTIMATES,
  DEFAULT_SETTINGS,
} from '../data/presets';
import {
  DEMO_BOX_PRESETS,
  SAMPLE_SCENARIOS,
  STARTER_BOXES,
} from '../test/fixtures';
import { BoxOption, ProductSpec, SavedOptimization } from '../types/packaging';

describe('PackLess Optimization Engine', () => {
  it('rotates a non-fragile keyboard to fit a slim carton instead of an oversized box', () => {
    const keyboard: ProductSpec = {
      name: 'Wireless Keyboard',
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

    const result = optimizePackaging(keyboard, STARTER_BOXES, DEFAULT_SETTINGS, 'box-oversized-lg');

    expect(result.valid).toBe(true);
    expect(result.recommended).not.toBeNull();
    // Slim Tech Carton M is 36 x 18 x 9 cm. Rotated keyboard is 33 x 15 x 5 cm + 1 cm (5 mm/side * 2) = 34 x 16 x 6 cm -> fits!
    expect(result.recommended?.box.id).toBe('box-flat-md');
    expect(result.recommended?.bestOrientation?.wasRotated).toBe(true);
    expect(result.comparison?.surfaceAreaSavedCm2).toBeGreaterThan(0);
    expect(result.comparison?.volumeReducedCm3).toBeGreaterThan(0);
  });

  it('rejects slim carton when product rotation is disabled', () => {
    const keyboardNoRotate: ProductSpec = {
      name: 'Wireless Keyboard',
      length: 15,
      width: 33,
      height: 5,
      dimensionUnit: 'cm',
      weight: 0.85,
      weightUnit: 'kg',
      fragile: false,
      allowRotation: false,
      keepUpright: false,
    };

    const result = optimizePackaging(keyboardNoRotate, STARTER_BOXES, DEFAULT_SETTINGS);
    const slimEval = result.evaluations.find((e) => e.box.id === 'box-flat-md');
    expect(slimEval?.status).toBe('rejected');
    expect(slimEval?.rejectionReason).toContain('width short');
  });

  it('respects keepUpright constraint for fragile liquids/ceramics', () => {
    const tallBottle: ProductSpec = {
      name: 'Tall Glass Decanter',
      length: 10,
      width: 10,
      height: 22,
      dimensionUnit: 'cm',
      weight: 600,
      weightUnit: 'g',
      fragile: true,
      allowRotation: true,
      keepUpright: true,
    };

    // With 20 mm per side clearance, required height is 22 + 4 = 26 cm.
    // Standard Retail Carton M (32x24x16) could fit it lying down, but keepUpright=true forbids tipping!
    const result = optimizePackaging(tallBottle, STARTER_BOXES, DEFAULT_SETTINGS);
    expect(result.recommended?.box.id).toBe('box-bulk-xl'); // Only XL (height 30 cm) fits upright >= 26 cm
  });

  it('rejects boxes that fit raw product dimensions but violate fragile clearance', () => {
    const fragileItem: ProductSpec = {
      name: 'Ceramic Mug',
      length: 16,
      width: 16,
      height: 14,
      dimensionUnit: 'cm',
      weight: 500,
      weightUnit: 'g',
      fragile: true,
      allowRotation: true,
      keepUpright: false,
    };

    // Eco Cube Carton S is 18 x 18 x 16 cm internal.
    // Raw product fits (16<=18, 16<=18, 14<=16), but fragile needs 2 cm/side -> 20 x 20 x 18 cm!
    const result = optimizePackaging(fragileItem, STARTER_BOXES, DEFAULT_SETTINGS);
    const cubeEval = result.evaluations.find((e) => e.box.id === 'box-cube-sm');
    expect(cubeEval?.status).toBe('rejected');
    expect(cubeEval?.rejectionReason).toContain('Insufficient protective clearance');
    expect(result.recommended?.box.id).toBe('box-fragile-md');
  });

  it('selects lower cardboard surface area / mass over smaller internal volume when material differs', () => {
    const product: ProductSpec = {
      name: 'Standard Apparel Box',
      length: 19,
      width: 14,
      height: 4,
      dimensionUnit: 'cm',
      weight: 300,
      weightUnit: 'g',
      fragile: false,
      allowRotation: true,
      keepUpright: false,
    };

    const boxes: BoxOption[] = [
      {
        id: 'smaller-vol-thick',
        name: 'Small Cube Double-Wall',
        length: 20,
        width: 15,
        height: 12, // Volume = 3600 cm3, thick 6mm wall, 780 gsm
        dimensionUnit: 'cm',
        dimensionBasis: 'internal',
        materialType: 'double-wall',
        wallThicknessMm: 6,
        boardGsm: 780,
        availableQty: 50,
      },
      {
        id: 'larger-vol-flat-thin',
        name: 'Flat Mailer',
        length: 25,
        width: 20,
        height: 8, // Volume = 4000 cm3 (larger volume!), thin 2mm wall, 350 gsm
        dimensionUnit: 'cm',
        dimensionBasis: 'internal',
        materialType: 'kraft-mailer',
        wallThicknessMm: 2,
        boardGsm: 350,
        availableQty: 50,
      },
    ];

    const byArea = optimizePackaging(product, boxes, {
      ...DEFAULT_SETTINGS,
      optimizeBy: 'surface-area',
    });
    // Small Cube external: 21.2 * 16.2 * 13.2 -> SA = 2*(343.44 + 279.84 + 213.84) = 1674.24 cm2
    // Flat Mailer external: 25.4 * 20.4 * 8.4 -> SA = 2*(518.16 + 213.36 + 171.36) = 1805.76 cm2
    expect(byArea.recommended?.box.id).toBe('smaller-vol-thick');

    const byMass = optimizePackaging(product, boxes, {
      ...DEFAULT_SETTINGS,
      optimizeBy: 'cardboard-mass',
    });
    // Flat Mailer mass: 0.1806 m2 * 350 = 63.2 g vs Cube: 0.1674 m2 * 780 = 130.6 g!
    expect(byMass.recommended?.box.id).toBe('larger-vol-flat-thin');
  });

  it('converts inches and pounds accurately and accounts for external box measurements', () => {
    const productInInches: ProductSpec = {
      name: 'Book Bundle',
      length: 8,
      width: 6,
      height: 2,
      dimensionUnit: 'in',
      weight: 2.2,
      weightUnit: 'lb',
      fragile: false,
      allowRotation: true,
      keepUpright: false,
    };

    const externalBox: BoxOption[] = [
      {
        id: 'ext-box',
        name: 'External Measured Carton',
        length: 9,
        width: 7,
        height: 3,
        dimensionUnit: 'in',
        dimensionBasis: 'external',
        materialType: 'double-wall',
        wallThicknessMm: 6, // subtracts 12mm total -> ~0.47 in; with 10mm clearance total = 22mm < 25.4mm (1 in) -> fits!
        boardGsm: 780,
        availableQty: 10,
      },
    ];

    const res = optimizePackaging(productInInches, externalBox, DEFAULT_SETTINGS);
    expect(res.recommended?.box.id).toBe('ext-box');
    // Internal length: 9*25.4 - 12 = 216.6 mm. Product: 8*25.4 = 203.2 mm. Slack = 13.4 mm >= 10 mm.
    expect(res.recommended?.totalSlackMm?.length).toBeCloseTo(13.4, 1);
  });

  it('skips out-of-stock boxes when ignoreOutOfStock is true', () => {
    const product: ProductSpec = {
      name: 'Phone Case',
      length: 16,
      width: 9,
      height: 2,
      dimensionUnit: 'cm',
      weight: 120,
      weightUnit: 'g',
      fragile: false,
      allowRotation: true,
      keepUpright: false,
    };

    const boxes = STARTER_BOXES.map((b) =>
      b.id === 'box-mailer-xs' ? { ...b, availableQty: 0 } : b
    );

    const res = optimizePackaging(product, boxes, {
      ...DEFAULT_SETTINGS,
      ignoreOutOfStock: true,
    });

    const mailer = res.evaluations.find((e) => e.box.id === 'box-mailer-xs');
    expect(mailer?.status).toBe('rejected');
    expect(mailer?.rejectionReason).toContain('Out of stock');
    expect(res.recommended?.box.id).not.toBe('box-mailer-xs');
  });

  it('returns validation errors for non-positive dimensions', () => {
    const badProduct: ProductSpec = {
      name: '',
      length: 0,
      width: -5,
      height: 10,
      dimensionUnit: 'cm',
      weight: 0,
      weightUnit: 'kg',
      fragile: false,
      allowRotation: true,
      keepUpright: false,
    };

    const res = optimizePackaging(badProduct, STARTER_BOXES, DEFAULT_SETTINGS);
    expect(res.valid).toBe(false);
    expect(res.validationErrors.length).toBe(4);
    expect(res.recommended).toBeNull();
  });

  it('aggregates multi-order impact estimates accurately', () => {
    const saved: SavedOptimization = {
      id: 'sim-1',
      createdAt: '2026-12-08T10:00:00Z',
      product: {
        name: 'Mug',
        length: 20,
        width: 15,
        height: 13,
        dimensionUnit: 'cm',
        weight: 1,
        weightUnit: 'kg',
        fragile: true,
        allowRotation: true,
        keepUpright: true,
      },
      settings: DEFAULT_SETTINGS,
      baselineBoxId: 'b1',
      recommendedBoxId: 'b2',
      baselineBoxName: 'Large Box',
      recommendedBoxName: 'Medium Box',
      productVolumeCm3: 3900,
      baselineSurfaceAreaCm2: 7000,
      recommendedSurfaceAreaCm2: 3000,
      baselineCardboardMassG: 500,
      recommendedCardboardMassG: 200,
      baselineInternalVolumeCm3: 35000,
      recommendedInternalVolumeCm3: 10000,
      surfaceAreaSavedCm2: 4000,
      cardboardMassSavedG: 300,
      volumeReducedCm3: 25000,
      emptySpaceReducedCm3: 25000,
      explanationSummary: 'Test',
    };

    const impact = calculateMultiOrderImpact([{ optimization: saved, orderCount: 100 }]);
    expect(impact.totalOrders).toBe(100);
    expect(impact.areaSavedCm2).toBe(400000);
    expect(impact.massSavedG).toBe(30000);
    expect(impact.volumeReducedCm3).toBe(2500000);
    expect(impact.areaSavedPct).toBeCloseTo(57.14, 1);
  });

  it('excludes damaged or contaminated packaging and prioritizes clean reusable options', () => {
    const organizer: ProductSpec = {
      name: 'Bamboo Desk Organizer',
      length: 19,
      width: 14,
      height: 9,
      dimensionUnit: 'cm',
      weight: 0.55,
      weightUnit: 'kg',
      fragile: false,
      allowRotation: true,
      keepUpright: false,
    };

    const customBoxes: BoxOption[] = [
      {
        id: 'damaged-reusable',
        name: 'Damaged Mailer',
        length: 22,
        width: 17,
        height: 11,
        dimensionUnit: 'cm',
        dimensionBasis: 'internal',
        materialType: 'single-wall',
        wallThicknessMm: 3,
        boardGsm: 400,
        availableQty: 50,
        isReusable: true,
        condition: 'damaged',
      },
      {
        id: 'clean-reusable',
        name: 'Reclaimed Returnable Carton M',
        length: 25,
        width: 19,
        height: 12,
        dimensionUnit: 'cm',
        dimensionBasis: 'internal',
        materialType: 'single-wall',
        wallThicknessMm: 3,
        boardGsm: 450,
        availableQty: 40,
        isReusable: true,
        condition: 'good',
      },
      {
        id: 'new-tight-box',
        name: 'New Tight Box',
        length: 21,
        width: 16,
        height: 11,
        dimensionUnit: 'cm',
        dimensionBasis: 'internal',
        materialType: 'single-wall',
        wallThicknessMm: 3,
        boardGsm: 450,
        availableQty: 200,
        isReusable: false,
        condition: 'good',
      },
    ];

    const res = optimizePackaging(organizer, customBoxes, {
      ...DEFAULT_SETTINGS,
      preferReusable: true,
    });

    const damaged = res.evaluations.find((e) => e.box.id === 'damaged-reusable');
    expect(damaged?.status).toBe('rejected');
    expect(damaged?.rejectionReason).toContain('Unsafe packaging excluded');

    // Clean reusable box fits within 1.45x area of New Tight Box and should be recommended first
    expect(res.recommended?.box.id).toBe('clean-reusable');
  });

  it('adjusts protection priority in Maximum Product Protection mode and returns unique smart alternatives', () => {
    const glassBottle: ProductSpec = {
      name: 'Glass Vase',
      length: 15,
      width: 12,
      height: 12,
      dimensionUnit: 'cm',
      weight: 800,
      weightUnit: 'g',
      fragile: true,
      allowRotation: true,
      keepUpright: true,
    };

    const res = optimizePackaging(
      glassBottle,
      STARTER_BOXES,
      { ...DEFAULT_SETTINGS, decisionMode: 'max-protection' },
      'box-oversized-lg',
      20
    );

    expect(res.valid).toBe(true);
    // Max protection adds +10 mm to fragile 20 mm = 30 mm/side (6 cm total), requiring 21 x 18 x 18
    // CushionGuard Double-Wall M (26x22x18) fits and is double-wall!
    expect(res.recommended?.box.materialType).toBe('double-wall');
    expect(res.alternatives.length).toBeGreaterThanOrEqual(2);
    const ids = res.alternatives.map((a) => a.evaluation.box.id);
    expect(new Set(ids).size).toBe(ids.length); // Strictly deduplicated alternatives
  });

  it('tracks inventory shortages, allocates safe fallbacks, and groups compatible SKUs in batch mode', () => {
    const productA: ProductSpec = {
      name: 'Desk Organizer A',
      length: 19,
      width: 14,
      height: 9,
      dimensionUnit: 'cm',
      weight: 0.5,
      weightUnit: 'kg',
      fragile: false,
      allowRotation: true,
      keepUpright: false,
    };
    const productB: ProductSpec = {
      name: 'Desk Organizer B',
      length: 18,
      width: 13,
      height: 8,
      dimensionUnit: 'cm',
      weight: 0.45,
      weightUnit: 'kg',
      fragile: false,
      allowRotation: true,
      keepUpright: false,
    };

    // Reclaimed Returnable Carton M has 40 in stock in STARTER_BOXES.
    // Requesting 30 of A and 30 of B (60 total) triggers a shortage of 20 units on B and assigns Standard Retail Carton M!
    const batch = runBatchOptimization(
      [
        { id: 'a', product: productA, baselineBoxId: 'box-oversized-lg', orderQty: 30 },
        { id: 'b', product: productB, baselineBoxId: 'box-oversized-lg', orderQty: 30 },
      ],
      STARTER_BOXES,
      DEFAULT_SETTINGS
    );

    expect(batch.totalOrders).toBe(60);
    expect(batch.reusableUnitsUsed).toBe(40);
    expect(batch.newUnitsUsed).toBe(20);
    expect(batch.shortages.length).toBe(1);
    expect(batch.shortages[0].shortfallQty).toBe(20);
    expect(batch.shortages[0].alternativeBox).not.toBeNull();
    expect(batch.groups.length).toBe(1); // Both compatible SKUs grouped onto the same box & tier
    expect(batch.areaSavedCm2).toBeGreaterThan(0);
  });

  it('prioritizes full-stock boxes over partial-stock boxes and emits SmartAlerts and 7-point structuredExplanation', () => {
    const item: ProductSpec = {
      name: 'Smart Coffee Mug',
      length: 12,
      width: 10,
      height: 11,
      dimensionUnit: 'cm',
      weight: 450,
      weightUnit: 'g',
      fragile: false,
      allowRotation: true,
      keepUpright: false,
    };

    const limitedSmallBox: BoxOption = {
      id: 'box-limited',
      name: 'Limited Compact Box',
      length: 15,
      width: 13,
      height: 14,
      dimensionUnit: 'cm',
      dimensionBasis: 'internal',
      materialType: 'single-wall',
      wallThicknessMm: 3,
      boardGsm: 440,
      availableQty: 40,
      isReusable: false,
      condition: 'good',
    };

    const stockedBox: BoxOption = {
      id: 'box-stocked',
      name: 'Well-Stocked Medium Box',
      length: 20,
      width: 16,
      height: 16,
      dimensionUnit: 'cm',
      dimensionBasis: 'internal',
      materialType: 'single-wall',
      wallThicknessMm: 3,
      boardGsm: 440,
      availableQty: 250,
      isReusable: false,
      condition: 'good',
    };

    const oversizedBaseline: BoxOption = {
      id: 'box-oversized-base',
      name: 'Oversized Master Box',
      length: 50,
      width: 40,
      height: 35,
      dimensionUnit: 'cm',
      dimensionBasis: 'internal',
      materialType: 'double-wall',
      wallThicknessMm: 6,
      boardGsm: 720,
      availableQty: 500,
      isReusable: false,
      condition: 'good',
    };

    const res = optimizePackaging(
      item,
      [limitedSmallBox, stockedBox, oversizedBaseline],
      DEFAULT_SETTINGS,
      oversizedBaseline.id,
      100
    );

    expect(res.valid).toBe(true);
    expect(res.recommended?.box.id).toBe('box-stocked');
    expect(res.alerts.some((a) => a.category === 'oversized')).toBe(true);
    expect(res.structuredExplanation).not.toBeNull();
    expect(res.structuredExplanation?.whySelected.length).toBeGreaterThan(10);
    expect(res.structuredExplanation?.productFits.length).toBeGreaterThan(10);
    expect(res.structuredExplanation?.rotationRequired.length).toBeGreaterThan(5);
    expect(res.structuredExplanation?.clearanceSufficient.length).toBeGreaterThan(10);
    expect(res.structuredExplanation?.inventorySufficient.length).toBeGreaterThan(10);
    expect(res.structuredExplanation?.materialComparison.length).toBeGreaterThan(10);
    expect(res.structuredExplanation?.tradeOffs.length).toBeGreaterThan(5);

    // When only partial stock fits an order, surface insufficient-stock SmartAlert
    const partialRes = optimizePackaging(
      item,
      [limitedSmallBox],
      DEFAULT_SETTINGS,
      null,
      100
    );
    expect(partialRes.alerts.some((a) => a.category === 'insufficient-stock')).toBe(true);

    // When remaining stock after fulfillment is <= 15, surface low-stock SmartAlert
    const lowStockRes = optimizePackaging(
      item,
      [stockedBox],
      DEFAULT_SETTINGS,
      null,
      240
    );
    expect(lowStockRes.alerts.some((a) => a.category === 'low-stock')).toBe(true);
  });

  it('evaluates hypothetical boxes in runWhatIfSimulation including rank and rejection checks', () => {
    const product: ProductSpec = {
      name: 'Desk Lamp',
      length: 18,
      width: 14,
      height: 22,
      dimensionUnit: 'cm',
      weight: 900,
      weightUnit: 'g',
      fragile: true,
      allowRotation: true,
      keepUpright: true,
    };

    const tightWhatIf: BoxOption = {
      id: 'whatif-snug',
      name: 'Custom Snug Box',
      length: 23,
      width: 19,
      height: 27,
      dimensionUnit: 'cm',
      dimensionBasis: 'internal',
      materialType: 'single-wall',
      wallThicknessMm: 3,
      boardGsm: 440,
      availableQty: null,
      isReusable: false,
      condition: 'good',
    };

    const sim = runWhatIfSimulation(
      product,
      STARTER_BOXES,
      DEFAULT_SETTINGS,
      tightWhatIf,
      null,
      1
    );

    expect(sim.whatIfEval).not.toBeNull();
    expect(sim.whatIfEval?.status).not.toBe('rejected');
    expect(sim.whatIfRank).not.toBeNull();
    expect(sim.suitableCount).toBeGreaterThan(0);

    const tooSmallWhatIf: BoxOption = {
      ...tightWhatIf,
      length: 15,
      width: 10,
      height: 15,
    };
    const rejectedSim = runWhatIfSimulation(
      product,
      STARTER_BOXES,
      DEFAULT_SETTINGS,
      tooSmallWhatIf,
      null,
      1
    );
    expect(rejectedSim.whatIfEval?.status).toBe('rejected');
    expect(rejectedSim.whatIfRank).toBeNull();
  });

  it('aggregates daily, weekly, and monthly impact trends strictly from saved optimizations', () => {
    const now = Date.parse('2026-12-08T12:00:00.000Z');
    const makeSaved = (id: string, createdAt: string, orderQty: number): SavedOptimization => ({
      id,
      createdAt,
      product: {
        name: 'Item',
        length: 10,
        width: 10,
        height: 10,
        dimensionUnit: 'cm',
        weight: 200,
        weightUnit: 'g',
        fragile: false,
        allowRotation: true,
        keepUpright: false,
      },
      settings: DEFAULT_SETTINGS,
      baselineBoxId: 'b1',
      recommendedBoxId: 'r1',
      baselineBoxName: 'Base',
      recommendedBoxName: 'Rec',
      productVolumeCm3: 1000,
      baselineSurfaceAreaCm2: 2000,
      recommendedSurfaceAreaCm2: 1000,
      baselineCardboardMassG: 120,
      recommendedCardboardMassG: 60,
      baselineInternalVolumeCm3: 5000,
      recommendedInternalVolumeCm3: 2000,
      surfaceAreaSavedCm2: 1000,
      cardboardMassSavedG: 60,
      volumeReducedCm3: 3000,
      emptySpaceReducedCm3: 3000,
      explanationSummary: 'Compact fit',
      orderQty,
    });

    const records: SavedOptimization[] = [
      makeSaved('today', '2026-12-08T08:00:00.000Z', 2),
      makeSaved('week', '2026-12-04T10:00:00.000Z', 3),
      makeSaved('month', '2026-11-20T10:00:00.000Z', 5),
      makeSaved('older', '2026-10-01T10:00:00.000Z', 10),
    ];

    const trends = calculateImpactTrends(records, now);
    expect(trends.totalSavedEntries).toBe(4);
    expect(trends.totalSavedOrders).toBe(20);
    expect(trends.daily.totalOrders).toBe(2);
    expect(trends.weekly.totalOrders).toBe(5);
    expect(trends.monthly.totalOrders).toBe(10);
    expect(trends.daily.areaSavedCm2).toBe(2000);
    expect(trends.weekly.areaSavedCm2).toBe(5000);
    expect(trends.monthly.areaSavedCm2).toBe(10000);
  });

  it('never selects an unsuitable smaller box and ranks balanced fit, protection, and material usage', () => {
    const fragileBowl: ProductSpec = {
      name: 'Fragile Ceramic Bowl',
      length: 18,
      width: 18,
      height: 12,
      dimensionUnit: 'cm',
      weight: 900,
      weightUnit: 'g',
      fragile: true,
      allowRotation: true,
      keepUpright: false,
    };

    const customPool: BoxOption[] = [
      {
        id: 'too-tight-mailer',
        name: 'Too Tight Small Box',
        length: 20,
        width: 20,
        height: 14, // Fits raw 18x18x12, fails fragile 2cm/side clearance (needs 22x22x16)!
        dimensionUnit: 'cm',
        dimensionBasis: 'internal',
        materialType: 'kraft-mailer',
        wallThicknessMm: 2,
        boardGsm: 350,
        availableQty: 100,
      },
      {
        id: 'double-wall-balanced',
        name: 'Sturdy Balanced M',
        length: 23,
        width: 23,
        height: 17,
        dimensionUnit: 'cm',
        dimensionBasis: 'internal',
        materialType: 'double-wall',
        wallThicknessMm: 6,
        boardGsm: 780,
        availableQty: 50,
      },
      {
        id: 'oversized-single',
        name: 'Oversized Single-Wall XL',
        length: 40,
        width: 35,
        height: 25,
        dimensionUnit: 'cm',
        dimensionBasis: 'internal',
        materialType: 'single-wall',
        wallThicknessMm: 3,
        boardGsm: 450,
        availableQty: 100,
      },
    ];

    const res = optimizePackaging(fragileBowl, customPool, DEFAULT_SETTINGS, 'oversized-single');
    expect(res.evaluations.find((e) => e.box.id === 'too-tight-mailer')?.status).toBe('rejected');
    expect(res.recommended?.box.id).toBe('double-wall-balanced');
    expect(res.comparison?.surfaceAreaSavedCm2).toBeGreaterThan(0);
    expect(res.recommended?.packedUtilizationPct).toBeGreaterThan(res.recommended?.spaceUtilizationPct ?? 0);
    expect(res.structuredExplanation?.clearanceSufficient).toContain('Yes');
  });

  it('returns closest rejected alternatives and exact minimum internal dimensions when no box fits', () => {
    const hugeFragileItem: ProductSpec = {
      name: 'Oversized Sculpture',
      length: 60,
      width: 45,
      height: 35,
      dimensionUnit: 'cm',
      weight: 4,
      weightUnit: 'kg',
      fragile: true,
      allowRotation: true,
      keepUpright: false,
    };

    const res = optimizePackaging(hugeFragileItem, STARTER_BOXES, DEFAULT_SETTINGS);
    expect(res.valid).toBe(true);
    expect(res.recommended).toBeNull();
    expect(res.evaluations.every((e) => e.status === 'rejected')).toBe(true);
    // 60x45x35 + 4cm (2cm per side * 2) -> 64x49x39 cm = 640x490x390 mm
    expect(res.minimumNeededInternalMm.length).toBe(640);
    expect(res.minimumNeededInternalMm.width).toBe(490);
    expect(res.minimumNeededInternalMm.height).toBe(390);
    expect(CATEGORY_DIMENSION_ESTIMATES.length).toBeGreaterThanOrEqual(7);
  });

  it('evaluates all 9 demo product and demo box combinations with real fit and clearance logic', () => {
    const demoBoxes = DEMO_BOX_PRESETS.map((p) => p.box);
    const small = demoBoxes.find((b) => b.id === 'demo-box-small')!;
    const medium = demoBoxes.find((b) => b.id === 'demo-box-medium')!;
    const large = demoBoxes.find((b) => b.id === 'demo-box-large')!;

    const shoes = SAMPLE_SCENARIOS.find((s) => s.id === 'shoes')!.product;
    const bottle = SAMPLE_SCENARIOS.find((s) => s.id === 'water-bottle')!.product;
    const phone = SAMPLE_SCENARIOS.find((s) => s.id === 'smartphone')!.product;

    // Shoes (35x24x14 cm, needs 36x25x15 cm): Small=REJECT, Medium=REJECT, Large=FIT
    expect(optimizePackaging(shoes, [small], DEFAULT_SETTINGS).recommended).toBeNull();
    expect(optimizePackaging(shoes, [medium], DEFAULT_SETTINGS).recommended).toBeNull();
    expect(optimizePackaging(shoes, [large], DEFAULT_SETTINGS).recommended?.box.id).toBe('demo-box-large');

    // Water Bottle (22x8x8 cm, fragile -> needs 26x12x12 cm): Small(20x15x12)=REJECT, Medium=FIT, Large=FIT
    const bottleSmall = optimizePackaging(bottle, [small], DEFAULT_SETTINGS);
    expect(bottleSmall.recommended).toBeNull();
    expect(bottleSmall.evaluations[0].rejectionReason).toContain('Box too small for product');
    expect(optimizePackaging(bottle, [medium], DEFAULT_SETTINGS).recommended?.box.id).toBe('demo-box-medium');
    expect(optimizePackaging(bottle, [large], DEFAULT_SETTINGS).recommended?.box.id).toBe('demo-box-large');

    // Smartphone (16x8x3 cm, needs 17x9x4 cm): Small=FIT, Medium=FIT, Large=FIT
    expect(optimizePackaging(phone, [small], DEFAULT_SETTINGS).recommended?.box.id).toBe('demo-box-small');
    expect(optimizePackaging(phone, [medium], DEFAULT_SETTINGS).recommended?.box.id).toBe('demo-box-medium');
    expect(optimizePackaging(phone, [large], DEFAULT_SETTINGS).recommended?.box.id).toBe('demo-box-large');

    // Full 3-box ranking checks per demo product
    const recShoes = optimizePackaging(shoes, demoBoxes, DEFAULT_SETTINGS, 'demo-box-large');
    const recBottle = optimizePackaging(bottle, demoBoxes, DEFAULT_SETTINGS, 'demo-box-large');
    const recPhone = optimizePackaging(phone, demoBoxes, DEFAULT_SETTINGS, 'demo-box-large');

    expect(recShoes.recommended?.box.id).toBe('demo-box-large');
    expect(recBottle.recommended?.box.id).toBe('demo-box-medium');
    expect(recPhone.recommended?.box.id).toBe('demo-box-small');
    expect(recBottle.comparison?.cardboardMassSavedPct).toBeGreaterThan(50);
    expect(recPhone.comparison?.cardboardMassSavedPct).toBeGreaterThan(75);
  });

  it('safely deducts and restores demo vs library inventories and clamps negative/invalid allocations', () => {
    const demoPool = DEMO_BOX_PRESETS.map((p) => ({ ...p.box }));
    const initialStarter = STARTER_BOXES.map((b) => ({ ...b }));

    // Deduct from demo-box-medium + attempt over-deduct + invalid ID + negative qty
    const res = applyAllocationDeductions(demoPool, [
      { boxId: 'demo-box-medium', boxName: 'Demo Medium Box', qty: 20 },
      { boxId: 'demo-box-small', boxName: 'Demo Small Box', qty: 9999 }, // only 120 in stock -> clamp to 120
      { boxId: 'nonexistent-box', boxName: 'Ghost', qty: 5 },
      { boxId: 'demo-box-large', boxName: 'Demo Large Box', qty: -3 },
    ]);

    expect(res.appliedDeductions).toHaveLength(2);
    expect(res.updatedBoxes.find((b) => b.id === 'demo-box-medium')?.availableQty).toBe(130);
    expect(res.updatedBoxes.find((b) => b.id === 'demo-box-small')?.availableQty).toBe(0);
    expect(res.updatedBoxes.find((b) => b.id === 'demo-box-large')?.availableQty).toBe(80);
    expect(res.skippedCount).toBe(2);

    // Undo restores exact applied deductions
    const restoredDemo = restoreAllocationDeductions(res.updatedBoxes, res.appliedDeductions);
    expect(restoredDemo.find((b) => b.id === 'demo-box-medium')?.availableQty).toBe(150);
    expect(restoredDemo.find((b) => b.id === 'demo-box-small')?.availableQty).toBe(120);

    // Starter boxes remain completely separate and unaffected
    const starterRes = applyAllocationDeductions(initialStarter, [
      { boxId: 'box-standard-md', boxName: 'Standard Retail Carton M', qty: 10 },
    ]);
    expect(starterRes.updatedBoxes.find((b) => b.id === 'box-standard-md')?.availableQty).toBe(300);
  });

  it('ranks closest unsuitable boxes first by smallest dimensional deficit when no box fits', () => {
    const shoes = SAMPLE_SCENARIOS.find((s) => s.id === 'shoes')!.product; // 35x24x14 (needs 36x25x15)
    const demoBoxesWithoutLarge = DEMO_BOX_PRESETS.filter((p) => p.id !== 'demo-box-large').map(
      (p) => ({ ...p.box })
    );

    const res = optimizePackaging(shoes, demoBoxesWithoutLarge, DEFAULT_SETTINGS);
    expect(res.recommended).toBeNull();
    expect(res.evaluations).toHaveLength(2);
    // Medium (34x24x16) is much closer (deficit 3cm total) than Small (20x15x12)
    expect(res.evaluations[0].box.id).toBe('demo-box-medium');
    expect(res.evaluations[1].box.id).toBe('demo-box-small');
    expect(res.evaluations[0].closestDeficitMm).toBeLessThan(
      res.evaluations[1].closestDeficitMm ?? Infinity
    );
    expect(res.evaluations[0].bestOrientation).toBeDefined();

    // buildSmartAlternatives() populates unsuitable-closest alternatives ranked by real deficit
    expect(res.alternatives).toHaveLength(2);
    expect(res.alternatives[0].role).toBe('unsuitable-closest');
    expect(res.alternatives[0].isUnsuitable).toBe(true);
    expect(res.alternatives[0].evaluation.box.id).toBe('demo-box-medium');
    expect(res.alternatives[0].reason).toContain('short by');
    expect(res.alternatives[0].tradeOff).toContain('Minimum internal size required');
    expect(res.alternatives[1].evaluation.box.id).toBe('demo-box-small');

    // Invalid inputs never produce misleading alternatives
    const invalidRes = optimizePackaging({ ...shoes, length: 0 }, demoBoxesWithoutLarge, DEFAULT_SETTINGS);
    expect(invalidRes.valid).toBe(false);
    expect(invalidRes.alternatives).toEqual([]);
  });

  it('calculates minimumNeededInternalMm consistently with rotation and keepUpright constraints (Scenarios A, B, C)', () => {
    const baseBoxTemplate: Omit<BoxOption, 'id' | 'name' | 'length' | 'width' | 'height' | 'dimensionUnit'> = {
      dimensionBasis: 'internal',
      materialType: 'single-wall',
      wallThicknessMm: 3,
      boardGsm: 450,
      availableQty: 10,
    };

    // Scenario A: Rotation disabled (asymmetric 12 x 28 x 19 cm, standard 5mm/side -> 130 x 290 x 200 mm)
    const noRotateProduct: ProductSpec = {
      name: 'Locked Orientation Part',
      length: 12,
      width: 28,
      height: 19,
      dimensionUnit: 'cm',
      weight: 1.5,
      weightUnit: 'kg',
      fragile: false,
      allowRotation: false,
      keepUpright: false,
    };
    const resA = optimizePackaging(noRotateProduct, [], DEFAULT_SETTINGS);
    expect(resA.minimumNeededInternalMm).toEqual({ length: 130, width: 290, height: 200 });
    // Box built to exact minimumNeededInternalMm must fit!
    const exactBoxA: BoxOption = {
      ...baseBoxTemplate,
      id: 'exact-a',
      name: 'Exact A',
      length: resA.minimumNeededInternalMm.length,
      width: resA.minimumNeededInternalMm.width,
      height: resA.minimumNeededInternalMm.height,
      dimensionUnit: 'mm',
    };
    const sortedBoxWrong: BoxOption = {
      ...baseBoxTemplate,
      id: 'wrong-sorted',
      name: 'Sorted Box',
      length: 290,
      width: 200,
      height: 130,
      dimensionUnit: 'mm',
    };
    expect(optimizePackaging(noRotateProduct, [sortedBoxWrong], DEFAULT_SETTINGS).recommended).toBeNull();
    expect(optimizePackaging(noRotateProduct, [exactBoxA], DEFAULT_SETTINGS).recommended?.box.id).toBe('exact-a');

    // Scenario B: Rotation enabled + Keep Upright enabled (tall asymmetric 10 x 15 x 30 cm, fragile 20mm/side -> 190 x 140 x 340 mm)
    const uprightTallProduct: ProductSpec = {
      name: 'Tall Ceramic Vase',
      length: 10,
      width: 15,
      height: 30,
      dimensionUnit: 'cm',
      weight: 1.2,
      weightUnit: 'kg',
      fragile: true,
      allowRotation: true,
      keepUpright: true,
    };
    const resB = optimizePackaging(uprightTallProduct, [], DEFAULT_SETTINGS);
    expect(resB.minimumNeededInternalMm).toEqual({ length: 190, width: 140, height: 340 });
    const exactBoxB: BoxOption = {
      ...baseBoxTemplate,
      id: 'exact-b',
      name: 'Exact Upright B',
      length: resB.minimumNeededInternalMm.length,
      width: resB.minimumNeededInternalMm.width,
      height: resB.minimumNeededInternalMm.height,
      dimensionUnit: 'mm',
    };
    const tippedWrongBox: BoxOption = {
      ...baseBoxTemplate,
      id: 'tipped-wrong',
      name: 'Tipped Wrong Box',
      length: 340,
      width: 190,
      height: 140,
      dimensionUnit: 'mm',
    };
    expect(optimizePackaging(uprightTallProduct, [tippedWrongBox], DEFAULT_SETTINGS).recommended).toBeNull();
    const fitB = optimizePackaging(uprightTallProduct, [exactBoxB], DEFAULT_SETTINGS);
    expect(fitB.recommended?.box.id).toBe('exact-b');
    expect(fitB.recommended?.bestOrientation?.dimsMm.height).toBe(300); // Vertical height strictly preserved
    expect(fitB.alerts.find((a) => a.category === 'no-fit')).toBeUndefined();

    // Verify no-fit alert agrees with minimumNeededInternalMm in inches
    const inchUpright: ProductSpec = {
      ...uprightTallProduct,
      length: 4,
      width: 6,
      height: 12,
      dimensionUnit: 'in',
    };
    const resInch = optimizePackaging(inchUpright, [tippedWrongBox], DEFAULT_SETTINGS);
    expect(resInch.recommended).toBeNull();
    expect(resInch.minimumNeededInternalMm.height).toBeCloseTo(12 * 25.4 + 40, 2);
    expect(resInch.alerts[0]?.correction).toContain('13.57'); // height 344.8mm = 13.57 in

    // Scenario C: Rotation enabled + Keep Upright disabled (10 x 25 x 18 cm, non-fragile 5mm/side -> 260 x 190 x 110 mm)
    expect(
      computeMinimumNeededInternalMm({ length: 100, width: 250, height: 180 }, 5, true, false)
    ).toEqual({ length: 260, width: 190, height: 110 });
  });
});

describe('Batch Packaging Optimization & Inventory Reporting', () => {
  const makeProduct = (name: string, lengthCm = 18, widthCm = 12, heightCm = 8): ProductSpec => ({
    name,
    length: lengthCm,
    width: widthCm,
    height: heightCm,
    dimensionUnit: 'cm',
    weight: 0.4,
    weightUnit: 'kg',
    fragile: false,
    allowRotation: true,
    keepUpright: false,
  });

  const makeBox = (
    id: string,
    name: string,
    l: number,
    w: number,
    h: number,
    availableQty: number | null,
    isReusable = false
  ): BoxOption => ({
    id,
    name,
    length: l,
    width: w,
    height: h,
    dimensionUnit: 'cm',
    dimensionBasis: 'internal',
    materialType: 'single-wall',
    wallThicknessMm: 3,
    boardGsm: 450,
    availableQty,
    isReusable,
    condition: isReusable ? 'good' : undefined,
    notes: '',
  });

  it('1. prefers a single fallback box that can fulfill the entire remaining shortfall over a smaller-stock fallback', () => {
    const boxes: BoxOption[] = [
      makeBox('primary', 'Primary Snug', 20, 14, 10, 25, false),
      makeBox('small-fb', 'Tight Fallback (Insufficient Stock)', 21, 15, 11, 5, false),
      makeBox('full-fb', 'Medium Fallback (Full Stock)', 24, 17, 13, 20, false),
    ];

    const res = runBatchOptimization(
      [
        { id: 'item-0', product: makeProduct('Gadget A'), baselineBoxId: '', orderQty: 15 },
        { id: 'item-1', product: makeProduct('Gadget B'), baselineBoxId: '', orderQty: 25 },
      ],
      boxes,
      DEFAULT_SETTINGS
    );

    expect(res.items[0].fulfilledByPrimaryQty).toBe(15);
    expect(res.items[1].fulfilledByPrimaryQty).toBe(10);
    expect(res.items[1].fallbackAllocations).toHaveLength(1);
    expect(res.items[1].fallbackAllocations[0].box.box.id).toBe('full-fb');
    expect(res.items[1].fallbackAllocations[0].qty).toBe(15);
    expect(res.items[1].unfulfilledQty).toBe(0);
    expect(res.fulfilledOrders).toBe(40);
  });

  it('2. spreads shortfall across multiple suitable fallback boxes when no single box can cover all remaining units', () => {
    const boxes: BoxOption[] = [
      makeBox('primary', 'Primary Snug', 20, 14, 10, 25, false),
      makeBox('fb-a', 'Fallback A', 22, 15, 11, 8, false),
      makeBox('fb-b', 'Fallback B', 24, 17, 13, 7, false),
    ];

    const res = runBatchOptimization(
      [
        { id: 'item-0', product: makeProduct('Gadget A'), baselineBoxId: '', orderQty: 15 },
        { id: 'item-1', product: makeProduct('Gadget B'), baselineBoxId: '', orderQty: 25 },
      ],
      boxes,
      DEFAULT_SETTINGS
    );

    expect(res.items[0].fulfilledByPrimaryQty).toBe(15);
    expect(res.items[1].fulfilledByPrimaryQty).toBe(10);
    expect(res.items[1].fallbackAllocations.map((a) => ({ id: a.box.box.id, qty: a.qty }))).toEqual([
      { id: 'fb-a', qty: 8 },
      { id: 'fb-b', qty: 7 },
    ]);
    expect(res.items[1].fallbackQty).toBe(15);
    expect(res.items[1].unfulfilledQty).toBe(0);
    expect(res.fulfilledOrders).toBe(40);
    expect(res.unfulfilledOrders).toBe(0);
  });

  it('3. leaves unfulfilledQty and unfulfilledAfterFallbackQty positive when all suitable boxes run out, never over-allocating', () => {
    const boxes: BoxOption[] = [
      makeBox('primary', 'Primary Snug', 20, 14, 10, 10, false),
      makeBox('fb-a', 'Fallback A', 22, 15, 11, 6, false),
      makeBox('too-small', 'Too Small Box', 10, 10, 10, 100, false),
    ];

    const res = runBatchOptimization(
      [{ id: 'item-1', product: makeProduct('Gadget'), baselineBoxId: '', orderQty: 25 }],
      boxes,
      DEFAULT_SETTINGS
    );

    expect(res.items[0].fulfilledByPrimaryQty).toBe(10);
    expect(res.items[0].fallbackQty).toBe(6);
    expect(res.items[0].unfulfilledQty).toBe(9);
    expect(res.totalOrders).toBe(25);
    expect(res.fulfilledOrders).toBe(16);
    expect(res.unfulfilledOrders).toBe(9);
    expect(res.shortages).toHaveLength(1);
    expect(res.shortages[0].unfulfilledAfterFallbackQty).toBe(9);
  });

  it('4. reconciles combined inventory shortage across multiple competing products targeting the same primary box', () => {
    const boxes: BoxOption[] = [
      makeBox('shared-box', 'Shared Snug Box', 20, 14, 10, 25, true),
      makeBox('larger-box', 'Larger Fallback Box', 26, 18, 14, 50, false),
    ];

    const res = runBatchOptimization(
      [
        { id: 'p1', product: makeProduct('Item A', 18, 12, 8), baselineBoxId: '', orderQty: 15 },
        { id: 'p2', product: makeProduct('Item B', 18, 12, 8), baselineBoxId: '', orderQty: 20 },
      ],
      boxes,
      DEFAULT_SETTINGS
    );

    expect(res.shortages).toHaveLength(1);
    const shortage = res.shortages[0];
    expect(shortage.boxId).toBe('shared-box');
    expect(shortage.initialStockQty).toBe(25);
    expect(shortage.requiredQty).toBe(35);
    expect(shortage.consumedQty).toBe(25);
    expect(shortage.remainingQty).toBe(0);
    expect(shortage.shortfallQty).toBe(10);
    expect(shortage.unfulfilledAfterFallbackQty).toBe(0);

    expect(res.boxInventorySummary).toHaveLength(2);
    const sharedSummary = res.boxInventorySummary.find((s) => s.boxId === 'shared-box');
    const largerSummary = res.boxInventorySummary.find((s) => s.boxId === 'larger-box');
    expect(sharedSummary?.initialQty).toBe(25);
    expect(sharedSummary?.consumedQty).toBe(25);
    expect(sharedSummary?.remainingQty).toBe(0);
    expect(sharedSummary?.requestedAsPrimaryQty).toBe(35);
    expect(sharedSummary?.shortfallQty).toBe(10);
    expect(largerSummary?.initialQty).toBe(50);
    expect(largerSummary?.consumedQty).toBe(10);
    expect(largerSummary?.remainingQty).toBe(40);
    expect(largerSummary?.requestedAsPrimaryQty).toBe(0);
    expect(largerSummary?.shortfallQty).toBe(0);
  });

  it('5. tracks primary consumption + fallback consumption against initial stock for the same box without double-counting', () => {
    const boxes: BoxOption[] = [
      makeBox('small-box', 'Small Box', 16, 12, 8, 15, false),
      makeBox('mid-box', 'Medium Box', 22, 16, 12, 20, false),
    ];

    // p-mid consumes 5 primary from mid-box (15 left). p-small-1 takes 10 from small-box (5 left).
    // p-small-2 asks 12 from small-box -> takes remaining 5 primary + 7 fallback from mid-box = 12 total consumed on mid-box.
    const res = runBatchOptimization(
      [
        { id: 'p-mid', product: makeProduct('Mid Product', 20, 14, 10), baselineBoxId: '', orderQty: 5 },
        { id: 'p-small-1', product: makeProduct('Small Product 1', 14, 10, 6), baselineBoxId: '', orderQty: 10 },
        { id: 'p-small-2', product: makeProduct('Small Product 2', 14, 10, 6), baselineBoxId: '', orderQty: 12 },
      ],
      boxes,
      DEFAULT_SETTINGS
    );

    const midSummary = res.boxInventorySummary.find((s) => s.boxId === 'mid-box');
    expect(midSummary).toBeDefined();
    expect(midSummary?.initialQty).toBe(20);
    expect(midSummary?.consumedQty).toBe(12); // 5 primary + 7 fallback
    expect(midSummary?.remainingQty).toBe(8);
    expect(midSummary?.initialQty! - midSummary!.consumedQty).toBe(midSummary?.remainingQty);
  });

  it('6. includes valid no-fit products in totalOrders and unfulfilledOrders without fabricating savings', () => {
    const boxes: BoxOption[] = [makeBox('tiny', 'Tiny Box', 10, 10, 10, 100, false)];

    const res = runBatchOptimization(
      [{ id: 'oversized', product: makeProduct('Large Lamp', 40, 30, 25), baselineBoxId: '', orderQty: 12 }],
      boxes,
      DEFAULT_SETTINGS
    );

    expect(res.totalOrders).toBe(12);
    expect(res.fulfilledOrders).toBe(0);
    expect(res.unfulfilledOrders).toBe(12);
    expect(res.items[0].primaryBox).toBeNull();
    expect(res.items[0].unfulfilledQty).toBe(12);
    expect(res.areaSavedCm2).toBe(0);
    expect(res.massSavedG).toBe(0);
    expect(res.totalBaselineAreaCm2).toBe(0);
    expect(res.totalOptimizedAreaCm2).toBe(0);
  });

  it('7. excludes invalid product specifications and non-positive order quantities from totalOrders', () => {
    const boxes: BoxOption[] = [makeBox('std', 'Standard Box', 25, 18, 12, 100, false)];

    const res = runBatchOptimization(
      [
        { id: 'valid', product: makeProduct('Valid Mug', 12, 10, 10), baselineBoxId: '', orderQty: 7 },
        { id: 'zero-dim', product: makeProduct('Zero Dim', 0, 10, 10), baselineBoxId: '', orderQty: 15 },
        { id: 'zero-qty', product: makeProduct('Zero Qty', 12, 10, 10), baselineBoxId: '', orderQty: 0 },
        { id: 'neg-qty', product: makeProduct('Negative Qty', 12, 10, 10), baselineBoxId: '', orderQty: -4 },
      ],
      boxes,
      DEFAULT_SETTINGS
    );

    expect(res.totalOrders).toBe(7);
    expect(res.fulfilledOrders).toBe(7);
    expect(res.unfulfilledOrders).toBe(0);
    expect(res.invalidItemCount).toBe(3);
  });

  it('8. guarantees totalOrders === fulfilledOrders + unfulfilledOrders across mixed fit, shortage, and no-fit items', () => {
    const boxes: BoxOption[] = [
      makeBox('snug', 'Snug Box', 20, 14, 10, 6, false),
      makeBox('backup', 'Backup Box', 24, 16, 12, 4, false),
    ];

    const res = runBatchOptimization(
      [
        { id: 'fit-partial', product: makeProduct('Book', 18, 12, 8), baselineBoxId: '', orderQty: 15 }, // 6 primary + 4 fallback + 5 unfulfilled
        { id: 'no-fit', product: makeProduct('Chair', 60, 50, 50), baselineBoxId: '', orderQty: 8 }, // 8 unfulfilled
        { id: 'invalid', product: makeProduct('Broken', -5, 10, 10), baselineBoxId: '', orderQty: 20 }, // excluded
      ],
      boxes,
      DEFAULT_SETTINGS
    );

    expect(res.totalOrders).toBe(23);
    expect(res.fulfilledOrders).toBe(10);
    expect(res.unfulfilledOrders).toBe(13);
    expect(res.totalOrders).toBe(res.fulfilledOrders + res.unfulfilledOrders);
    expect(res.invalidItemCount).toBe(1);
  });

  it('9. never allows box stock consumption to exceed initial availableQty or produce negative remainingQty', () => {
    const boxes: BoxOption[] = [
      makeBox('box-a', 'Box A', 20, 14, 10, 5, false),
      makeBox('box-b', 'Box B', 22, 16, 12, 3, false),
    ];

    const res = runBatchOptimization(
      [
        { id: 'o1', product: makeProduct('P1', 18, 12, 8), baselineBoxId: '', orderQty: 4 },
        { id: 'o2', product: makeProduct('P2', 18, 12, 8), baselineBoxId: '', orderQty: 4 },
        { id: 'o3', product: makeProduct('P3', 18, 12, 8), baselineBoxId: '', orderQty: 4 },
      ],
      boxes,
      DEFAULT_SETTINGS
    );

    const aSummary = res.boxInventorySummary.find((s) => s.boxId === 'box-a');
    expect(aSummary?.consumedQty).toBe(5);
    expect(aSummary?.remainingQty).toBe(0);
    expect(res.fulfilledOrders).toBe(8);
    expect(res.unfulfilledOrders).toBe(4);
    for (const s of res.boxInventorySummary) {
      if (s.remainingQty !== null) {
        expect(s.remainingQty).toBeGreaterThanOrEqual(0);
      }
      if (s.initialQty !== null) {
        expect(s.consumedQty).toBeLessThanOrEqual(s.initialQty);
      }
    }
  });

  it('10. prevents duplicate single-box allocation when applying batch deductions', () => {
    const boxes: BoxOption[] = [
      makeBox('box-a', 'Box A', 20, 14, 10, 4, false),
      makeBox('box-b', 'Box B', 22, 16, 12, 3, false),
      makeBox('box-c', 'Box C', 24, 18, 14, 5, false),
    ];

    const res = runBatchOptimization(
      [{ id: 'o1', product: makeProduct('Gadget', 18, 12, 8), baselineBoxId: '', orderQty: 10 }],
      boxes,
      DEFAULT_SETTINGS
    );

    const item = res.items[0];
    expect(item.fulfilledByPrimaryQty).toBe(4);
    expect(item.fallbackAllocations.map((fa) => ({ id: fa.box.box.id, qty: fa.qty }))).toEqual([
      { id: 'box-b', qty: 3 },
      { id: 'box-c', qty: 3 },
    ]);

    const afterDeduct = applyAllocationDeductions(boxes, [
      { boxId: item.primaryBox!.box.id, boxName: item.primaryBox!.box.name, qty: item.fulfilledByPrimaryQty },
      ...item.fallbackAllocations.map((fa) => ({ boxId: fa.box.box.id, boxName: fa.box.box.name, qty: fa.qty })),
    ]);

    expect(afterDeduct.updatedBoxes.find((b) => b.id === 'box-a')?.availableQty).toBe(0);
    expect(afterDeduct.updatedBoxes.find((b) => b.id === 'box-b')?.availableQty).toBe(0);
    expect(afterDeduct.updatedBoxes.find((b) => b.id === 'box-c')?.availableQty).toBe(2);
  });

  it('11. records a single fallback box in shortage fallbackBoxes with exact qty and material delta', () => {
    const boxes: BoxOption[] = [
      makeBox('primary', 'Primary Snug', 20, 14, 10, 20, false),
      makeBox('fb-one', 'Single Fallback', 24, 17, 13, 30, false),
      makeBox('unused-larger', 'Unused Extra Large', 35, 25, 20, 50, false),
    ];

    const res = runBatchOptimization(
      [
        { id: 'o1', product: makeProduct('Item 1'), baselineBoxId: '', orderQty: 15 },
        { id: 'o2', product: makeProduct('Item 2'), baselineBoxId: '', orderQty: 12 },
      ],
      boxes,
      DEFAULT_SETTINGS
    );

    expect(res.shortages).toHaveLength(1);
    const shortage = res.shortages[0];
    expect(shortage.fallbackBoxes).toHaveLength(1);
    expect(shortage.fallbackBoxes[0].box.box.id).toBe('fb-one');
    expect(shortage.fallbackBoxes[0].qty).toBe(7);
    expect(shortage.fallbackBoxes[0].additionalAreaPerUnitCm2).toBeGreaterThan(0);
    expect(shortage.fallbackBoxes[0].additionalMassPerUnitG).toBeGreaterThan(0);
    expect(shortage.fallbackBoxes.some((f) => f.box.box.id === 'unused-larger')).toBe(false);
  });

  it('12. reports ALL actually used fallback boxes in allocation order and excludes unallocated fallback candidates', () => {
    const boxes: BoxOption[] = [
      makeBox('primary', 'Primary Snug', 20, 14, 10, 25, false),
      makeBox('fb-a', 'Fallback A', 22, 15, 11, 6, false),
      makeBox('fb-b', 'Fallback B', 24, 17, 13, 9, false),
      makeBox('fb-empty', 'Fallback Out Of Stock', 26, 18, 14, 0, false),
      makeBox('fb-unfit', 'Too Small Candidate', 12, 10, 8, 50, false),
    ];

    const res = runBatchOptimization(
      [
        { id: 'o1', product: makeProduct('Gadget 1'), baselineBoxId: '', orderQty: 15 },
        { id: 'o2', product: makeProduct('Gadget 2'), baselineBoxId: '', orderQty: 25 },
      ],
      boxes,
      DEFAULT_SETTINGS
    );

    expect(res.shortages).toHaveLength(1);
    const shortage = res.shortages[0];
    expect(shortage.shortfallQty).toBe(15);
    expect(shortage.fallbackBoxes.map((f) => ({ id: f.box.box.id, qty: f.qty }))).toEqual([
      { id: 'fb-a', qty: 6 },
      { id: 'fb-b', qty: 9 },
    ]);
    expect(shortage.fallbackBoxes.some((f) => f.box.box.id === 'fb-empty')).toBe(false);
    expect(shortage.fallbackBoxes.some((f) => f.box.box.id === 'fb-unfit')).toBe(false);
  });

  it('13. merges duplicate fallback box entries cleanly when multiple SKUs hit the same primary shortage', () => {
    const boxes: BoxOption[] = [
      makeBox('primary', 'Primary Snug', 20, 14, 10, 12, false),
      makeBox('fb-a', 'Fallback A', 22, 15, 11, 30, false),
      makeBox('fb-b', 'Fallback B', 24, 17, 13, 30, false),
    ];

    // All three SKUs prefer 'primary' (12 >= 10). o1 takes 10 (2 left), o2 takes 2 + 8 fb-a, o3 takes 0 + 10 fb-a -> merged 18 fb-a.
    const res = runBatchOptimization(
      [
        { id: 'o1', product: makeProduct('SKU 1'), baselineBoxId: '', orderQty: 10 },
        { id: 'o2', product: makeProduct('SKU 2'), baselineBoxId: '', orderQty: 10 },
        { id: 'o3', product: makeProduct('SKU 3'), baselineBoxId: '', orderQty: 10 },
      ],
      boxes,
      DEFAULT_SETTINGS
    );

    expect(res.shortages).toHaveLength(1);
    expect(res.shortages[0].fallbackBoxes.map((f) => ({ id: f.box.box.id, qty: f.qty }))).toEqual([
      { id: 'fb-a', qty: 18 },
    ]);
    expect(res.shortages[0].fallbackBoxes.some((f) => f.box.box.id === 'fb-b')).toBe(false);
  });

  it('14. includes fallback-only boxes in boxInventorySummary and excludes unconsumed catalog boxes', () => {
    const boxes: BoxOption[] = [
      makeBox('primary', 'Primary Snug', 20, 14, 10, 10, false),
      makeBox('fb-only-1', 'Fallback Only 1', 22, 15, 11, 6, false),
      makeBox('fb-only-2', 'Fallback Only 2', 24, 17, 13, 8, false),
      makeBox('untouched', 'Untouched Box', 40, 30, 25, 9, false),
    ];

    const res = runBatchOptimization(
      [{ id: 'o1', product: makeProduct('Gadget'), baselineBoxId: '', orderQty: 20 }],
      boxes,
      DEFAULT_SETTINGS
    );

    expect(res.boxInventorySummary.map((s) => s.boxId)).toEqual([
      'primary',
      'fb-only-1',
      'fb-only-2',
    ]);
    expect(res.boxInventorySummary.find((s) => s.boxId === 'untouched')).toBeUndefined();

    const fb1 = res.boxInventorySummary.find((s) => s.boxId === 'fb-only-1')!;
    const fb2 = res.boxInventorySummary.find((s) => s.boxId === 'fb-only-2')!;
    expect(fb1).toEqual({
      boxId: 'fb-only-1',
      boxName: 'Fallback Only 1',
      initialQty: 6,
      consumedQty: 6,
      remainingQty: 0,
      requestedAsPrimaryQty: 0,
      shortfallQty: 0,
    });
    expect(fb2).toEqual({
      boxId: 'fb-only-2',
      boxName: 'Fallback Only 2',
      initialQty: 8,
      consumedQty: 4,
      remainingQty: 4,
      requestedAsPrimaryQty: 0,
      shortfallQty: 0,
    });
    for (const s of res.boxInventorySummary) {
      if (s.initialQty !== null && s.remainingQty !== null) {
        expect(s.initialQty - s.consumedQty).toBe(s.remainingQty);
        expect(s.remainingQty).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it('A. protects future product primary stock from being consumed by an earlier product fallback', () => {
    const boxes: BoxOption[] = [
      makeBox('box-a', 'Box A (Snug)', 16, 12, 8, 4, false),
      makeBox('box-b', 'Box B (Medium)', 22, 16, 12, 10, false),
    ];

    const productA = makeProduct('Product A', 14, 10, 6);
    const productB = makeProduct('Product B', 20, 14, 10);

    const res = runBatchOptimization(
      [
        { id: 'item-a', product: productA, baselineBoxId: '', orderQty: 10 },
        { id: 'item-b', product: productB, baselineBoxId: '', orderQty: 10 },
      ],
      boxes,
      DEFAULT_SETTINGS
    );

    const resA = res.items.find((i) => i.input.id === 'item-a')!;
    const resB = res.items.find((i) => i.input.id === 'item-b')!;

    expect(resA.primaryBox?.box.id).toBe('box-a');
    expect(resA.fulfilledByPrimaryQty).toBe(4);
    expect(resA.fallbackAllocations).toHaveLength(0);
    expect(resA.fallbackQty).toBe(0);
    expect(resA.unfulfilledQty).toBe(6);

    expect(resB.primaryBox?.box.id).toBe('box-b');
    expect(resB.fulfilledByPrimaryQty).toBe(10);
    expect(resB.unfulfilledQty).toBe(0);
  });

  it('B. produces order-independent primary protection when product order is reversed', () => {
    const boxes: BoxOption[] = [
      makeBox('box-a', 'Box A (Snug)', 16, 12, 8, 4, false),
      makeBox('box-b', 'Box B (Medium)', 22, 16, 12, 10, false),
    ];

    const productA = makeProduct('Product A', 14, 10, 6);
    const productB = makeProduct('Product B', 20, 14, 10);

    const forward = runBatchOptimization(
      [
        { id: 'item-a', product: productA, baselineBoxId: '', orderQty: 10 },
        { id: 'item-b', product: productB, baselineBoxId: '', orderQty: 10 },
      ],
      boxes,
      DEFAULT_SETTINGS
    );
    const reversed = runBatchOptimization(
      [
        { id: 'item-b', product: productB, baselineBoxId: '', orderQty: 10 },
        { id: 'item-a', product: productA, baselineBoxId: '', orderQty: 10 },
      ],
      boxes,
      DEFAULT_SETTINGS
    );

    const revA = reversed.items.find((i) => i.input.id === 'item-a')!;
    const revB = reversed.items.find((i) => i.input.id === 'item-b')!;

    expect(revA.fulfilledByPrimaryQty).toBe(4);
    expect(revA.fallbackQty).toBe(0);
    expect(revA.unfulfilledQty).toBe(6);
    expect(revB.fulfilledByPrimaryQty).toBe(10);
    expect(revB.unfulfilledQty).toBe(0);

    expect(reversed.totalOrders).toBe(forward.totalOrders);
    expect(reversed.fulfilledOrders).toBe(forward.fulfilledOrders);
    expect(reversed.unfulfilledOrders).toBe(forward.unfulfilledOrders);
    expect(reversed.boxInventorySummary).toEqual(forward.boxInventorySummary);
  });

  it('C. allows earlier product fallback only from genuine surplus stock beyond later primary demand', () => {
    const boxes: BoxOption[] = [
      makeBox('box-a', 'Box A (Snug)', 16, 12, 8, 4, false),
      makeBox('box-b', 'Box B (Medium)', 22, 16, 12, 13, false),
    ];

    const res = runBatchOptimization(
      [
        { id: 'item-a', product: makeProduct('Product A', 14, 10, 6), baselineBoxId: '', orderQty: 10 },
        { id: 'item-b', product: makeProduct('Product B', 20, 14, 10), baselineBoxId: '', orderQty: 10 },
      ],
      boxes,
      DEFAULT_SETTINGS
    );

    const resA = res.items.find((i) => i.input.id === 'item-a')!;
    const resB = res.items.find((i) => i.input.id === 'item-b')!;

    expect(resB.fulfilledByPrimaryQty).toBe(10);
    expect(resB.unfulfilledQty).toBe(0);

    expect(resA.fulfilledByPrimaryQty).toBe(4);
    expect(resA.fallbackAllocations.map((fa) => ({ id: fa.box.box.id, qty: fa.qty }))).toEqual([
      { id: 'box-b', qty: 3 },
    ]);
    expect(resA.unfulfilledQty).toBe(3);
    expect(res.fulfilledOrders).toBe(17);
    expect(res.unfulfilledOrders).toBe(3);
  });

  it('D. handles insufficient total stock without over-allocating reserved or fallback boxes', () => {
    const boxes: BoxOption[] = [
      makeBox('box-a', 'Box A (Snug)', 16, 12, 8, 3, false),
      makeBox('box-b', 'Box B (Medium)', 22, 16, 12, 12, false),
    ];

    const res = runBatchOptimization(
      [
        { id: 'item-a', product: makeProduct('Product A', 14, 10, 6), baselineBoxId: '', orderQty: 10 },
        { id: 'item-b', product: makeProduct('Product B', 20, 14, 10), baselineBoxId: '', orderQty: 15 },
      ],
      boxes,
      DEFAULT_SETTINGS
    );

    const resA = res.items.find((i) => i.input.id === 'item-a')!;
    const resB = res.items.find((i) => i.input.id === 'item-b')!;

    expect(resA.fulfilledByPrimaryQty).toBe(3);
    expect(resA.fallbackQty).toBe(0);
    expect(resA.unfulfilledQty).toBe(7);

    expect(resB.fulfilledByPrimaryQty).toBe(12);
    expect(resB.fallbackQty).toBe(0);
    expect(resB.unfulfilledQty).toBe(3);

    expect(res.totalOrders).toBe(25);
    expect(res.fulfilledOrders).toBe(15);
    expect(res.unfulfilledOrders).toBe(10);

    for (const s of res.boxInventorySummary) {
      expect(s.consumedQty).toBeLessThanOrEqual(s.initialQty!);
      expect(s.remainingQty).toBe(0);
    }
  });

  it('E. never allocates an unsuitable fallback box even when surplus inventory exists', () => {
    const fragileProduct: ProductSpec = {
      ...makeProduct('Fragile Glass', 22, 10, 10),
      fragile: true, // Needs 20mm/side => 260 x 140 x 140 mm internal
    };
    const stdProduct = makeProduct('Small Non-Fragile', 18, 10, 10);

    const boxes: BoxOption[] = [
      makeBox('box-fragile', 'Fragile Carton', 28, 16, 16, 4, false),
      makeBox('box-too-tight', 'Smaller Carton', 24, 14, 14, 50, false), // Rejects fragileProduct, fits stdProduct
    ];

    const res = runBatchOptimization(
      [
        { id: 'frag', product: fragileProduct, baselineBoxId: '', orderQty: 10 },
        { id: 'std', product: stdProduct, baselineBoxId: '', orderQty: 10 },
      ],
      boxes,
      DEFAULT_SETTINGS
    );

    const fragRes = res.items.find((i) => i.input.id === 'frag')!;
    const stdRes = res.items.find((i) => i.input.id === 'std')!;

    expect(fragRes.primaryBox?.box.id).toBe('box-fragile');
    expect(fragRes.fulfilledByPrimaryQty).toBe(4);
    expect(fragRes.fallbackAllocations).toHaveLength(0);
    expect(fragRes.unfulfilledQty).toBe(6);

    expect(stdRes.primaryBox?.box.id).toBe('box-too-tight');
    expect(stdRes.fulfilledByPrimaryQty).toBe(10);
  });

  it('F. reconciles initial, consumed, remaining inventory and shortage fallback reporting with surplus', () => {
    const boxes: BoxOption[] = [
      makeBox('box-a', 'Box A (Snug)', 16, 12, 8, 4, false),
      makeBox('box-b', 'Box B (Medium)', 22, 16, 12, 13, false),
    ];

    const res = runBatchOptimization(
      [
        { id: 'item-a', product: makeProduct('Product A', 14, 10, 6), baselineBoxId: '', orderQty: 10 },
        { id: 'item-b', product: makeProduct('Product B', 20, 14, 10), baselineBoxId: '', orderQty: 10 },
      ],
      boxes,
      DEFAULT_SETTINGS
    );

    const sumA = res.boxInventorySummary.find((s) => s.boxId === 'box-a')!;
    const sumB = res.boxInventorySummary.find((s) => s.boxId === 'box-b')!;

    expect(sumA).toEqual({
      boxId: 'box-a',
      boxName: 'Box A (Snug)',
      initialQty: 4,
      consumedQty: 4,
      remainingQty: 0,
      requestedAsPrimaryQty: 10,
      shortfallQty: 6,
    });
    expect(sumB).toEqual({
      boxId: 'box-b',
      boxName: 'Box B (Medium)',
      initialQty: 13,
      consumedQty: 13, // 10 primary (Product B) + 3 surplus fallback (Product A)
      remainingQty: 0,
      requestedAsPrimaryQty: 10,
      shortfallQty: 0,
    });

    expect(res.shortages).toHaveLength(1);
    expect(res.shortages[0].boxId).toBe('box-a');
    expect(res.shortages[0].shortfallQty).toBe(6);
    expect(res.shortages[0].unfulfilledAfterFallbackQty).toBe(3);
    expect(res.shortages[0].fallbackBoxes.map((fb) => ({ id: fb.box.box.id, qty: fb.qty }))).toEqual([
      { id: 'box-b', qty: 3 },
    ]);
  });
});

describe('Shared Primary Inventory Allocation Priority', () => {
  const makeProduct = (
    name: string,
    lengthCm = 18,
    widthCm = 12,
    heightCm = 8,
    fragile = false
  ): ProductSpec => ({
    name,
    length: lengthCm,
    width: widthCm,
    height: heightCm,
    dimensionUnit: 'cm',
    weight: 0.4,
    weightUnit: 'kg',
    fragile,
    allowRotation: true,
    keepUpright: false,
  });

  const makeBox = (
    id: string,
    name: string,
    l: number,
    w: number,
    h: number,
    availableQty: number | null
  ): BoxOption => ({
    id,
    name,
    length: l,
    width: w,
    height: h,
    dimensionUnit: 'cm',
    dimensionBasis: 'internal',
    materialType: 'single-wall',
    wallThicknessMm: 3,
    boardGsm: 450,
    availableQty,
    isReusable: false,
    notes: '',
  });

  it('A. allocates shared limited primary stock accurately across two competing products', () => {
    const boxes: BoxOption[] = [makeBox('box-a', 'Box A', 20, 14, 10, 12)];

    const res = runBatchOptimization(
      [
        { id: 'prod-a', product: makeProduct('Product A'), baselineBoxId: '', orderQty: 10 },
        { id: 'prod-b', product: makeProduct('Product B'), baselineBoxId: '', orderQty: 10 },
      ],
      boxes,
      DEFAULT_SETTINGS
    );

    const a = res.items.find((i) => i.input.id === 'prod-a')!;
    const b = res.items.find((i) => i.input.id === 'prod-b')!;

    expect(a.fulfilledByPrimaryQty + b.fulfilledByPrimaryQty).toBe(12);
    expect(a.fulfilledByPrimaryQty).toBe(10);
    expect(a.unfulfilledQty).toBe(0);
    expect(b.fulfilledByPrimaryQty).toBe(2);
    expect(b.unfulfilledQty).toBe(8);
    expect(res.totalOrders).toBe(20);
    expect(res.fulfilledOrders).toBe(12);
    expect(res.unfulfilledOrders).toBe(8);
  });

  it('B. guarantees identical per-product allocation when competing products are reversed', () => {
    const boxes: BoxOption[] = [makeBox('box-a', 'Box A', 20, 14, 10, 12)];
    const prodA = { id: 'prod-a', product: makeProduct('Product A'), baselineBoxId: '', orderQty: 10 };
    const prodB = { id: 'prod-b', product: makeProduct('Product B'), baselineBoxId: '', orderQty: 10 };

    const forward = runBatchOptimization([prodA, prodB], boxes, DEFAULT_SETTINGS);
    const reversed = runBatchOptimization([prodB, prodA], boxes, DEFAULT_SETTINGS);

    const fwdA = forward.items.find((i) => i.input.id === 'prod-a')!;
    const fwdB = forward.items.find((i) => i.input.id === 'prod-b')!;
    const revA = reversed.items.find((i) => i.input.id === 'prod-a')!;
    const revB = reversed.items.find((i) => i.input.id === 'prod-b')!;

    expect(revA.fulfilledByPrimaryQty).toBe(fwdA.fulfilledByPrimaryQty);
    expect(revA.unfulfilledQty).toBe(fwdA.unfulfilledQty);
    expect(revB.fulfilledByPrimaryQty).toBe(fwdB.fulfilledByPrimaryQty);
    expect(revB.unfulfilledQty).toBe(fwdB.unfulfilledQty);
    expect(reversed.shortages).toEqual(forward.shortages);
    expect(reversed.boxInventorySummary).toEqual(forward.boxInventorySummary);
  });

  it('C. handles three or more competing products deterministically under insufficient stock', () => {
    const boxes: BoxOption[] = [makeBox('box-a', 'Box A', 20, 14, 10, 10)];
    const p1 = { id: 'sku-1', product: makeProduct('SKU 1'), baselineBoxId: '', orderQty: 6 };
    const p2 = { id: 'sku-2', product: makeProduct('SKU 2'), baselineBoxId: '', orderQty: 6 };
    const p3 = { id: 'sku-3', product: makeProduct('SKU 3'), baselineBoxId: '', orderQty: 6 };

    const forward = runBatchOptimization([p1, p2, p3], boxes, DEFAULT_SETTINGS);
    const scrambled = runBatchOptimization([p3, p1, p2], boxes, DEFAULT_SETTINGS);

    for (const run of [forward, scrambled]) {
      expect(run.items.find((i) => i.input.id === 'sku-1')?.fulfilledByPrimaryQty).toBe(6);
      expect(run.items.find((i) => i.input.id === 'sku-2')?.fulfilledByPrimaryQty).toBe(4);
      expect(run.items.find((i) => i.input.id === 'sku-2')?.unfulfilledQty).toBe(2);
      expect(run.items.find((i) => i.input.id === 'sku-3')?.fulfilledByPrimaryQty).toBe(0);
      expect(run.items.find((i) => i.input.id === 'sku-3')?.unfulfilledQty).toBe(6);
      expect(run.totalOrders).toBe(18);
      expect(run.fulfilledOrders).toBe(10);
      expect(run.unfulfilledOrders).toBe(8);
    }
  });

  it('D. resolves equal-priority ties via stable identifiers regardless of input order', () => {
    const boxes: BoxOption[] = [makeBox('box-a', 'Box A', 20, 14, 10, 12)];
    const alpha = { id: 'id-alpha', product: makeProduct('Equal Item', 18, 12, 8, false), baselineBoxId: '', orderQty: 10 };
    const beta = { id: 'id-beta', product: makeProduct('Equal Item', 18, 12, 8, false), baselineBoxId: '', orderQty: 10 };

    const res = runBatchOptimization([beta, alpha], boxes, DEFAULT_SETTINGS);
    expect(res.items.find((i) => i.input.id === 'id-alpha')?.fulfilledByPrimaryQty).toBe(10);
    expect(res.items.find((i) => i.input.id === 'id-beta')?.fulfilledByPrimaryQty).toBe(2);

    // Also verifies fragile handling protection takes priority over non-fragile regardless of ID
    const fragileLateId = { id: 'z-fragile', product: makeProduct('Fragile Vase', 15, 10, 6, true), baselineBoxId: '', orderQty: 8 };
    const stdEarlyId = { id: 'a-std', product: makeProduct('Standard Part', 15, 10, 6, false), baselineBoxId: '', orderQty: 8 };
    const boxesFrag = [makeBox('box-frag', 'Shared Carton', 20, 15, 11, 10)];

    const fragRun1 = runBatchOptimization([stdEarlyId, fragileLateId], boxesFrag, DEFAULT_SETTINGS);
    const fragRun2 = runBatchOptimization([fragileLateId, stdEarlyId], boxesFrag, DEFAULT_SETTINGS);

    for (const run of [fragRun1, fragRun2]) {
      expect(run.items.find((i) => i.input.id === 'z-fragile')?.fulfilledByPrimaryQty).toBe(8);
      expect(run.items.find((i) => i.input.id === 'a-std')?.fulfilledByPrimaryQty).toBe(2);
    }
  });

  it('E. protects primary demand on Box B before shared Box A shortfalls draw fallback surplus', () => {
    const boxes: BoxOption[] = [
      makeBox('box-a', 'Box A (Snug)', 20, 14, 10, 12),
      makeBox('box-b', 'Box B (Medium)', 26, 18, 14, 13), // 10 primary for Prod C + 3 genuine surplus
    ];

    const prodA = { id: 'p-a', product: makeProduct('Small A', 18, 12, 8), baselineBoxId: '', orderQty: 10 };
    const prodB = { id: 'p-b', product: makeProduct('Small B', 18, 12, 8), baselineBoxId: '', orderQty: 10 };
    const prodC = { id: 'p-c', product: makeProduct('Medium C', 24, 16, 12), baselineBoxId: '', orderQty: 10 };

    const run1 = runBatchOptimization([prodA, prodB, prodC], boxes, DEFAULT_SETTINGS);
    const run2 = runBatchOptimization([prodC, prodB, prodA], boxes, DEFAULT_SETTINGS);

    for (const run of [run1, run2]) {
      const c = run.items.find((i) => i.input.id === 'p-c')!;
      const a = run.items.find((i) => i.input.id === 'p-a')!;
      const b = run.items.find((i) => i.input.id === 'p-b')!;

      expect(c.fulfilledByPrimaryQty).toBe(10);
      expect(c.unfulfilledQty).toBe(0);
      expect(a.fulfilledByPrimaryQty).toBe(10);
      expect(b.fulfilledByPrimaryQty).toBe(2);
      expect(b.fallbackAllocations.map((fa) => ({ id: fa.box.box.id, qty: fa.qty }))).toEqual([
        { id: 'box-b', qty: 3 },
      ]);
      expect(b.unfulfilledQty).toBe(5);
    }
  });

  it('F. maintains exact inventory and order reconciliation across shared primary + surplus fallback', () => {
    const boxes: BoxOption[] = [
      makeBox('box-a', 'Box A (Snug)', 20, 14, 10, 12),
      makeBox('box-b', 'Box B (Medium)', 26, 18, 14, 13),
    ];

    const res = runBatchOptimization(
      [
        { id: 'p-b', product: makeProduct('Small B', 18, 12, 8), baselineBoxId: '', orderQty: 10 },
        { id: 'p-c', product: makeProduct('Medium C', 24, 16, 12), baselineBoxId: '', orderQty: 10 },
        { id: 'p-a', product: makeProduct('Small A', 18, 12, 8), baselineBoxId: '', orderQty: 10 },
      ],
      boxes,
      DEFAULT_SETTINGS
    );

    expect(res.totalOrders).toBe(30);
    expect(res.fulfilledOrders).toBe(25);
    expect(res.unfulfilledOrders).toBe(5);
    expect(res.totalOrders - res.fulfilledOrders).toBe(res.unfulfilledOrders);

    for (const summary of res.boxInventorySummary) {
      expect(summary.initialQty).not.toBeNull();
      expect(summary.remainingQty).toBeGreaterThanOrEqual(0);
      expect(summary.consumedQty).toBeLessThanOrEqual(summary.initialQty!);
      expect(summary.initialQty! - summary.consumedQty).toBe(summary.remainingQty);
    }

    expect(res.shortages).toHaveLength(1);
    const s = res.shortages[0];
    expect(s.boxId).toBe('box-a');
    expect(s.initialStockQty - s.consumedQty).toBe(s.remainingQty);
    expect(s.requiredQty - s.consumedQty).toBe(s.shortfallQty);
    expect(s.shortfallQty).toBe(8);
    expect(s.unfulfilledAfterFallbackQty).toBe(5);
    expect(s.fallbackBoxes.map((fb) => ({ id: fb.box.box.id, qty: fb.qty }))).toEqual([
      { id: 'box-b', qty: 3 },
    ]);
  });

  it('rejects invalidated or failed measurement lineages and records exact inputAudit versions', () => {
    const validProduct: ProductSpec = {
      name: 'Measured Gadget',
      length: 18,
      width: 12,
      height: 8,
      dimensionUnit: 'cm',
      weight: 0.7,
      weightUnit: 'kg',
      fragile: false,
      allowRotation: true,
      keepUpright: false,
      measurementLineage: {
        targetKind: 'product',
        targetId: 'prod-1',
        imageSetVersion: 'img-v1',
        calibrationVersion: 'cal-v1',
        reconstructionVersion: 'rec-v1',
        measurementResultVersion: 'meas-v1',
        processingStatus: 'valid',
        reusedViewIds: [],
        recomputedViewIds: ['front', 'side', 'top'],
        invalidatedAt: null,
      },
    };
    const validBox: BoxOption = {
      id: 'box-cal-1',
      name: 'Calibrated Box',
      length: 22,
      width: 16,
      height: 12,
      dimensionUnit: 'cm',
      dimensionBasis: 'internal',
      materialType: 'single-wall',
      wallThicknessMm: 3,
      boardGsm: 500,
      availableQty: 20,
      measurementLineage: {
        targetKind: 'box',
        targetId: 'box-cal-1',
        imageSetVersion: 'img-box-v1',
        calibrationVersion: 'cal-box-v1',
        reconstructionVersion: 'rec-box-v1',
        measurementResultVersion: 'meas-box-v1',
        processingStatus: 'valid',
        reusedViewIds: [],
        recomputedViewIds: ['front', 'side', 'top'],
        invalidatedAt: null,
      },
    };

    const validRes = optimizePackaging(validProduct, [validBox], DEFAULT_SETTINGS);
    expect(validRes.valid).toBe(true);
    expect(validRes.recommended?.box.id).toBe('box-cal-1');
    expect(validRes.inputAudit).toEqual({
      productTargetId: 'prod-1',
      productName: 'Measured Gadget',
      productMeasurementVersion: 'meas-v1',
      productImageSetVersion: 'img-v1',
      productDimsCm: { length: 18, width: 12, height: 8 },
      boxes: [
        {
          boxId: 'box-cal-1',
          boxName: 'Calibrated Box',
          measurementVersion: 'meas-box-v1',
          imageSetVersion: 'img-box-v1',
          internalDimsMm: { length: 220, width: 160, height: 120 },
        },
      ],
    });

    // Invalidated product measurement cannot run optimization
    const invalidProdRes = optimizePackaging(
      {
        ...validProduct,
        measurementLineage: {
          ...validProduct.measurementLineage!,
          processingStatus: 'failed',
          measurementResultVersion: 'inv-v2',
        },
      },
      [validBox],
      DEFAULT_SETTINGS
    );
    expect(invalidProdRes.valid).toBe(false);
    expect(invalidProdRes.recommended).toBeNull();
    expect(invalidProdRes.validationErrors[0]).toContain('invalidated or failed');

    // Invalidated box measurement is strictly rejected even if dims numerically look large enough
    const invalidBoxRes = optimizePackaging(
      validProduct,
      [
        {
          ...validBox,
          measurementLineage: {
            ...validBox.measurementLineage!,
            processingStatus: 'invalidated',
            measurementResultVersion: 'inv-box-v2',
          },
        },
      ],
      DEFAULT_SETTINGS
    );
    expect(invalidBoxRes.valid).toBe(true);
    expect(invalidBoxRes.recommended).toBeNull();
    expect(invalidBoxRes.evaluations[0].status).toBe('rejected');
  });

  it('applies measurement uncertainty safety buffer for Estimated dimensions without blocking Verified/Manual fit', () => {
    const baseProd: ProductSpec = {
      name: 'Estimated Camera Bottle',
      length: 20,
      width: 10,
      height: 8,
      dimensionUnit: 'cm',
      weight: 450,
      weightUnit: 'g',
      fragile: false,
      allowRotation: true,
      keepUpright: true,
    };

    const mkBox = (id: string, name: string, l: number, w: number, h: number): BoxOption => ({
      id,
      name,
      length: l,
      width: w,
      height: h,
      dimensionUnit: 'cm',
      dimensionBasis: 'internal',
      materialType: 'single-wall',
      wallThicknessMm: 3,
      boardGsm: 500,
      availableQty: 40,
      isReusable: false,
      condition: 'good',
    });

    // Borderline box has 6 mm/side clearance (nominal non-fragile requires 5 mm/side,
    // while Estimated 20 cm item with 6% variance adds +6 mm/side safety buffer => requires 11 mm/side!)
    const tightBorderlineBox = mkBox('tight-borderline', 'Tight Borderline Box', 21.2, 11.2, 9.2);
    const safeMarginBox = mkBox('safe-margin', 'Safe Margin Box', 22.8, 12.8, 10.8);

    // 1. With Manual / Verified dimensions, the tight borderline box fits cleanly
    const verifiedRes = optimizePackaging(
      { ...baseProd, measurementStatus: 'verified' },
      [tightBorderlineBox, safeMarginBox],
      DEFAULT_SETTINGS
    );
    expect(verifiedRes.recommended?.box.id).toBe('tight-borderline');
    expect(verifiedRes.alerts.some((a) => a.id === 'alert-estimated-uncertainty')).toBe(false);

    // 2. With Estimated photo dimensions, the borderline box is rejected for uncertainty and safer box is picked!
    const estimatedRes = optimizePackaging(
      { ...baseProd, measurementStatus: 'estimated', measurementVariancePct: 6 },
      [tightBorderlineBox, safeMarginBox],
      DEFAULT_SETTINGS
    );
    expect(estimatedRes.recommended?.box.id).toBe('safe-margin');
    const rejectedTight = estimatedRes.evaluations.find((e) => e.box.id === 'tight-borderline');
    expect(rejectedTight?.status).toBe('rejected');
    expect(rejectedTight?.rejectionReason).toContain('measurement uncertainty');
    expect(estimatedRes.alerts.some((a) => a.id === 'alert-estimated-uncertainty')).toBe(true);
    expect(estimatedRes.explanation.some((line) => line.includes('Estimated'))).toBe(true);
  });

  it('optimizes consistently across all 4 hybrid combinations (Photo/Manual product x Photo/Manual box)', () => {
    const photoProd: ProductSpec = {
      name: 'Hybrid Bottle',
      length: 20,
      width: 8,
      height: 8,
      dimensionUnit: 'cm',
      weight: 0.5,
      weightUnit: 'kg',
      fragile: false,
      allowRotation: true,
      keepUpright: false,
      hasPhoto: true,
      measurementStatus: 'verified',
    };
    const manualProd: ProductSpec = {
      ...photoProd,
      hasPhoto: false,
      measurementStatus: 'manual',
    };
    const mkHybridBox = (id: string, L: number, W: number, H: number, isPhoto: boolean): BoxOption => ({
      id,
      name: `${isPhoto ? 'Photo' : 'Manual'} Box ${L}x${W}x${H}`,
      length: L,
      width: W,
      height: H,
      dimensionUnit: 'cm',
      dimensionBasis: 'internal',
      materialType: 'single-wall',
      wallThicknessMm: 3,
      boardGsm: 450,
      availableQty: 10,
      isReusable: false,
      condition: 'good',
      hasPhoto: isPhoto,
      dimensionsConfirmed: true,
      measurementStatus: isPhoto ? 'verified' : 'manual',
    });

    const combos: Array<[ProductSpec, BoxOption[]]> = [
      [photoProd, [mkHybridBox('b-fit-a', 22, 10, 10, true), mkHybridBox('b-big-a', 35, 25, 20, true)]],
      [photoProd, [mkHybridBox('b-fit-b', 22, 10, 10, false), mkHybridBox('b-big-b', 35, 25, 20, false)]],
      [manualProd, [mkHybridBox('b-fit-c', 22, 10, 10, true), mkHybridBox('b-big-c', 35, 25, 20, true)]],
      [manualProd, [mkHybridBox('b-fit-d', 22, 10, 10, false), mkHybridBox('b-big-d', 35, 25, 20, false)]],
    ];

    for (const [prod, boxList] of combos) {
      const res = optimizePackaging(prod, boxList, DEFAULT_SETTINGS);
      expect(res.valid).toBe(true);
      expect(res.recommended?.box.id).toBe(boxList[0].id);
      expect(res.productDimsMm).toEqual({ length: 200, width: 80, height: 80 });
    }
  });
});
