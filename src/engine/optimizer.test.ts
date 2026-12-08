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
  DEMO_BOX_PRESETS,
  SAMPLE_SCENARIOS,
  STARTER_BOXES,
} from '../data/presets';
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
