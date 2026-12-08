import {
  BoxEvaluation,
  BoxOption,
  DimensionsMm,
  MaterialType,
  OptimizationComparison,
  OptimizationObjective,
  OptimizationResult,
  OptimizationSettings,
  OrientedProduct,
  ProductSpec,
  SmartAlternative,
} from '../types/packaging';
import { MATERIAL_PRESETS, formatArea, formatDim, formatDimsTriple, formatMass, toGrams, toMm } from './units';
import { SECURITY_LIMITS, sanitizeText } from '../security/sanitize';

const MATERIAL_STRENGTH_RANK: Record<MaterialType, number> = {
  'kraft-mailer': 1,
  'single-wall': 2,
  'double-wall': 3,
  'heavy-duty': 4,
};

/**
 * Resolves effective clearance & ranking objective from the selected Decision Mode
 * while never allowing protection to drop below safe minimum floors.
 */
export function resolveDecisionModeParams(
  product: ProductSpec,
  settings: OptimizationSettings
): { clearancePerSideMm: number; effectiveObjective: OptimizationObjective } {
  const configured = Math.max(
    0,
    product.fragile ? settings.fragileClearanceMm : settings.nonFragileClearanceMm
  );
  const safeFloor = product.fragile ? 15 : 5;

  if (settings.decisionMode === 'material-savings') {
    return {
      clearancePerSideMm: Math.max(safeFloor, Math.min(configured, safeFloor)),
      effectiveObjective: 'cardboard-mass',
    };
  }

  if (settings.decisionMode === 'max-protection') {
    return {
      clearancePerSideMm: Math.max(safeFloor, configured + (product.fragile ? 10 : 8)),
      effectiveObjective: settings.optimizeBy,
    };
  }

  return {
    clearancePerSideMm: configured,
    effectiveObjective: settings.optimizeBy,
  };
}

const EPSILON = 1e-6;

/**
 * Generates candidate axis-aligned orientations for a rectangular product.
 * Deduplicates symmetric dimensions while prioritizing standard orientation first.
 */
export function getCandidateOrientations(
  productMm: DimensionsMm,
  allowRotation: boolean,
  keepUpright: boolean
): OrientedProduct[] {
  const { length: L, width: W, height: H } = productMm;

  const allCandidates: OrientedProduct[] = [
    {
      dimsMm: { length: L, width: W, height: H },
      orientationLabel: 'Standard (L × W × H)',
      wasRotated: false,
      axesMapping: ['L', 'W', 'H'],
    },
  ];

  if (!allowRotation) {
    return allCandidates;
  }

  allCandidates.push({
    dimsMm: { length: W, width: L, height: H },
    orientationLabel: 'Rotated 90° flat (W × L × H)',
    wasRotated: true,
    axesMapping: ['W', 'L', 'H'],
  });

  if (!keepUpright) {
    allCandidates.push(
      {
        dimsMm: { length: L, width: H, height: W },
        orientationLabel: 'Tilted on side (L × H × W)',
        wasRotated: true,
        axesMapping: ['L', 'H', 'W'],
      },
      {
        dimsMm: { length: H, width: L, height: W },
        orientationLabel: 'Tilted & rotated (H × L × W)',
        wasRotated: true,
        axesMapping: ['H', 'L', 'W'],
      },
      {
        dimsMm: { length: W, width: H, height: L },
        orientationLabel: 'Standing on end (W × H × L)',
        wasRotated: true,
        axesMapping: ['W', 'H', 'L'],
      },
      {
        dimsMm: { length: H, width: W, height: L },
        orientationLabel: 'Standing & rotated (H × W × L)',
        wasRotated: true,
        axesMapping: ['H', 'W', 'L'],
      }
    );
  }

  const seen = new Set<string>();
  return allCandidates.filter((item) => {
    const key = `${item.dimsMm.length.toFixed(3)}|${item.dimsMm.width.toFixed(3)}|${item.dimsMm.height.toFixed(3)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Resolves internal and external dimensions in mm from a BoxOption.
 */
export function resolveBoxDimensionsMm(box: BoxOption): {
  internalMm: DimensionsMm;
  externalMm: DimensionsMm;
} {
  const rawL = toMm(box.length, box.dimensionUnit);
  const rawW = toMm(box.width, box.dimensionUnit);
  const rawH = toMm(box.height, box.dimensionUnit);
  const doubleWall = Math.max(0, box.wallThicknessMm) * 2;

  if (box.dimensionBasis === 'external') {
    return {
      externalMm: { length: rawL, width: rawW, height: rawH },
      internalMm: {
        length: rawL - doubleWall,
        width: rawW - doubleWall,
        height: rawH - doubleWall,
      },
    };
  }

  return {
    internalMm: { length: rawL, width: rawW, height: rawH },
    externalMm: {
      length: rawL + doubleWall,
      width: rawW + doubleWall,
      height: rawH + doubleWall,
    },
  };
}

/**
 * Calculates exterior cardboard surface area in cm² using 2*(LW + LH + WH).
 */
export function calcExternalSurfaceAreaCm2(extMm: DimensionsMm): number {
  const lCm = extMm.length / 10;
  const wCm = extMm.width / 10;
  const hCm = extMm.height / 10;
  return 2 * (lCm * wCm + lCm * hCm + wCm * hCm);
}

/**
 * Calculates volume in cm³ from mm dimensions.
 */
export function calcVolumeCm3(dimsMm: DimensionsMm): number {
  return (dimsMm.length * dimsMm.width * dimsMm.height) / 1000;
}

/**
 * Evaluates a single box option against the product, orientations, and required clearance.
 */
export function evaluateBox(
  box: BoxOption,
  product: ProductSpec,
  productWeightG: number,
  orientations: OrientedProduct[],
  clearancePerSideMm: number,
  settings: OptimizationSettings
): BoxEvaluation {
  const { internalMm, externalMm } = resolveBoxDimensionsMm(box);
  const warnings: string[] = [];

  const internalValid =
    internalMm.length > EPSILON &&
    internalMm.width > EPSILON &&
    internalMm.height > EPSILON &&
    internalMm.length <= SECURITY_LIMITS.MAX_DIM_MM &&
    internalMm.width <= SECURITY_LIMITS.MAX_DIM_MM &&
    internalMm.height <= SECURITY_LIMITS.MAX_DIM_MM &&
    Number.isFinite(box.wallThicknessMm) &&
    box.wallThicknessMm >= 0 &&
    box.wallThicknessMm <= SECURITY_LIMITS.MAX_WALL_MM &&
    Number.isFinite(box.boardGsm) &&
    box.boardGsm >= SECURITY_LIMITS.MIN_BOARD_GSM &&
    box.boardGsm <= SECURITY_LIMITS.MAX_BOARD_GSM;

  const internalVolumeCm3 = internalValid ? calcVolumeCm3(internalMm) : 0;
  const externalVolumeCm3 =
    internalValid &&
    externalMm.length > 0 &&
    externalMm.width > 0 &&
    externalMm.height > 0
      ? calcVolumeCm3(externalMm)
      : 0;
  const externalSurfaceAreaCm2 =
    internalValid &&
    externalMm.length > 0 &&
    externalMm.width > 0 &&
    externalMm.height > 0
      ? calcExternalSurfaceAreaCm2(externalMm)
      : 0;
  const estimatedCardboardMassG =
    internalValid ? (externalSurfaceAreaCm2 / 10000) * Math.max(0, box.boardGsm) : 0;

  if (
    !internalValid ||
    !Number.isFinite(box.length) ||
    !Number.isFinite(box.width) ||
    !Number.isFinite(box.height) ||
    box.length <= 0 ||
    box.width <= 0 ||
    box.height <= 0 ||
    !Number.isFinite(externalSurfaceAreaCm2) ||
    !Number.isFinite(estimatedCardboardMassG)
  ) {
    return {
      box,
      internalMm,
      externalMm,
      internalVolumeCm3: 0,
      externalVolumeCm3: 0,
      externalSurfaceAreaCm2: 0,
      estimatedCardboardMassG: 0,
      status: 'rejected',
      rejectionReason: 'Invalid or out-of-range box dimensions/board specs.',
      warnings,
    };
  }

  const condition = box.condition ?? 'good';
  if (condition === 'damaged' || condition === 'contaminated') {
    return {
      box,
      internalMm,
      externalMm,
      internalVolumeCm3,
      externalVolumeCm3,
      externalSurfaceAreaCm2,
      estimatedCardboardMassG,
      status: 'rejected',
      rejectionReason: `Unsafe packaging excluded: marked as ${condition}.`,
      warnings: [`Condition: ${condition}`],
    };
  }

  if (settings.ignoreOutOfStock && box.availableQty !== null && box.availableQty <= 0) {
    return {
      box,
      internalMm,
      externalMm,
      internalVolumeCm3,
      externalVolumeCm3,
      externalSurfaceAreaCm2,
      estimatedCardboardMassG,
      status: 'rejected',
      rejectionReason: 'Out of stock (available quantity is 0).',
      warnings: ['Available quantity is 0'],
    };
  }

  if (box.availableQty !== null && box.availableQty <= 0) {
    warnings.push('Out of stock in library');
  }

  const totalRequiredClearancePerAxis = clearancePerSideMm * 2;
  const fittingOrientations: Array<{
    orientation: OrientedProduct;
    minSideMarginMm: number;
    totalSlackMm: DimensionsMm;
    sideClearanceMm: DimensionsMm;
  }> = [];

  let closestShortfall = Infinity;
  let closestShortfallDesc = '';

  for (const orient of orientations) {
    const reqL = orient.dimsMm.length + totalRequiredClearancePerAxis;
    const reqW = orient.dimsMm.width + totalRequiredClearancePerAxis;
    const reqH = orient.dimsMm.height + totalRequiredClearancePerAxis;

    const slackL = internalMm.length - orient.dimsMm.length;
    const slackW = internalMm.width - orient.dimsMm.width;
    const slackH = internalMm.height - orient.dimsMm.height;

    const diffL = internalMm.length - reqL;
    const diffW = internalMm.width - reqW;
    const diffH = internalMm.height - reqH;

    if (diffL >= -EPSILON && diffW >= -EPSILON && diffH >= -EPSILON) {
      const sideL = Math.max(0, slackL / 2);
      const sideW = Math.max(0, slackW / 2);
      const sideH = Math.max(0, slackH / 2);
      const minSideMarginMm = Math.min(sideL, sideW, sideH);

      fittingOrientations.push({
        orientation: orient,
        minSideMarginMm,
        totalSlackMm: {
          length: Math.max(0, slackL),
          width: Math.max(0, slackW),
          height: Math.max(0, slackH),
        },
        sideClearanceMm: { length: sideL, width: sideW, height: sideH },
      });
    } else {
      const deficits: Array<{ axis: string; deficitMm: number }> = [];
      if (diffL < -EPSILON) deficits.push({ axis: 'length', deficitMm: -diffL });
      if (diffW < -EPSILON) deficits.push({ axis: 'width', deficitMm: -diffW });
      if (diffH < -EPSILON) deficits.push({ axis: 'height', deficitMm: -diffH });

      const maxDeficit = Math.max(...deficits.map((d) => d.deficitMm));
      if (maxDeficit < closestShortfall) {
        closestShortfall = maxDeficit;
        const unit = product.dimensionUnit;
        closestShortfallDesc = deficits
          .map((d) => `${d.axis} short by ${formatDim(d.deficitMm, unit)} ${unit}`)
          .join(', ');
      }
    }
  }

  if (fittingOrientations.length === 0) {
    // Check if the raw product fits without clearance so we can give an even clearer explanation
    const fitsRawWithoutClearance = orientations.some(
      (o) =>
        internalMm.length >= o.dimsMm.length - EPSILON &&
        internalMm.width >= o.dimsMm.width - EPSILON &&
        internalMm.height >= o.dimsMm.height - EPSILON
    );

    const reasonPrefix = fitsRawWithoutClearance
      ? `Insufficient protective clearance (${formatDim(clearancePerSideMm, product.dimensionUnit)} ${product.dimensionUnit}/side required):`
      : 'Box too small for product:';

    return {
      box,
      internalMm,
      externalMm,
      internalVolumeCm3,
      externalVolumeCm3,
      externalSurfaceAreaCm2,
      estimatedCardboardMassG,
      status: 'rejected',
      rejectionReason: `${reasonPrefix} ${closestShortfallDesc}.`,
      warnings,
    };
  }

  // Pick the orientation that leaves the most balanced minimum side cushion, preferring unrotated on ties
  fittingOrientations.sort((a, b) => {
    const marginDiff = b.minSideMarginMm - a.minSideMarginMm;
    if (Math.abs(marginDiff) > 0.5) return marginDiff;
    if (a.orientation.wasRotated !== b.orientation.wasRotated) {
      return a.orientation.wasRotated ? 1 : -1;
    }
    return 0;
  });

  const best = fittingOrientations[0];
  const productVolumeCm3 = calcVolumeCm3(best.orientation.dimsMm);
  const requiredEnvelopeVolumeCm3 = calcVolumeCm3({
    length: best.orientation.dimsMm.length + totalRequiredClearancePerAxis,
    width: best.orientation.dimsMm.width + totalRequiredClearancePerAxis,
    height: best.orientation.dimsMm.height + totalRequiredClearancePerAxis,
  });

  const emptyVoidVolumeCm3 = Math.max(0, internalVolumeCm3 - productVolumeCm3);
  const cushioningVolumeCm3 = Math.max(0, requiredEnvelopeVolumeCm3 - productVolumeCm3);
  const unfilledVoidVolumeCm3 = Math.max(0, internalVolumeCm3 - requiredEnvelopeVolumeCm3);
  const spaceUtilizationPct =
    internalVolumeCm3 > 0 ? Math.min(100, (productVolumeCm3 / internalVolumeCm3) * 100) : 0;

  if (product.fragile && box.materialType === 'kraft-mailer') {
    warnings.push('Thin corrugated mailer may offer less crush resistance for fragile items.');
  }
  if (product.fragile && productWeightG >= 3000 && box.materialType === 'single-wall') {
    warnings.push(
      `Product weighs ${formatMass(productWeightG)}; verify single-wall crush rating or add corner pads.`
    );
  }

  return {
    box,
    internalMm,
    externalMm,
    internalVolumeCm3,
    externalVolumeCm3,
    externalSurfaceAreaCm2,
    estimatedCardboardMassG,
    status: 'suitable',
    bestOrientation: best.orientation,
    totalSlackMm: best.totalSlackMm,
    sideClearanceMm: best.sideClearanceMm,
    emptyVoidVolumeCm3,
    cushioningVolumeCm3,
    unfilledVoidVolumeCm3,
    spaceUtilizationPct,
    warnings,
  };
}

/**
 * Validates product inputs and returns descriptive errors if invalid or out of safe bounds.
 */
export function validateProduct(product: ProductSpec): string[] {
  const errors: string[] = [];
  const cleanName = sanitizeText(product.name, SECURITY_LIMITS.MAX_NAME_LENGTH + 1);
  if (!cleanName) {
    errors.push('Enter a product name.');
  } else if (product.name.trim().length > SECURITY_LIMITS.MAX_NAME_LENGTH) {
    errors.push(`Product name must be ${SECURITY_LIMITS.MAX_NAME_LENGTH} characters or fewer.`);
  }

  const checkDim = (val: number, label: string) => {
    if (!Number.isFinite(val) || val <= 0) {
      errors.push(`Product ${label} must be greater than 0.`);
      return;
    }
    const mm = toMm(val, product.dimensionUnit);
    if (!Number.isFinite(mm) || mm > SECURITY_LIMITS.MAX_DIM_MM) {
      errors.push(`Product ${label} exceeds maximum supported size (10 meters).`);
    }
  };

  checkDim(product.length, 'length');
  checkDim(product.width, 'width');
  checkDim(product.height, 'height');

  if (!Number.isFinite(product.weight) || product.weight <= 0) {
    errors.push('Product weight must be greater than 0.');
  } else {
    const grams = toGrams(product.weight, product.weightUnit);
    if (!Number.isFinite(grams) || grams > SECURITY_LIMITS.MAX_WEIGHT_G) {
      errors.push('Product weight exceeds maximum supported limit (50,000 kg).');
    }
  }
  return errors;
}

/**
 * Computes comparison metrics between a baseline (current) box and the recommended box.
 */
function buildComparison(
  baselineEval: BoxEvaluation,
  recommendedEval: BoxEvaluation
): OptimizationComparison {
  const surfaceAreaSavedCm2 =
    baselineEval.externalSurfaceAreaCm2 - recommendedEval.externalSurfaceAreaCm2;
  const surfaceAreaSavedPct =
    baselineEval.externalSurfaceAreaCm2 > 0
      ? (surfaceAreaSavedCm2 / baselineEval.externalSurfaceAreaCm2) * 100
      : 0;

  const cardboardMassSavedG =
    baselineEval.estimatedCardboardMassG - recommendedEval.estimatedCardboardMassG;
  const cardboardMassSavedPct =
    baselineEval.estimatedCardboardMassG > 0
      ? (cardboardMassSavedG / baselineEval.estimatedCardboardMassG) * 100
      : 0;

  const volumeReducedCm3 =
    baselineEval.internalVolumeCm3 - recommendedEval.internalVolumeCm3;
  const volumeReducedPct =
    baselineEval.internalVolumeCm3 > 0
      ? (volumeReducedCm3 / baselineEval.internalVolumeCm3) * 100
      : 0;

  const baseVoid = baselineEval.emptyVoidVolumeCm3 ?? Math.max(0, baselineEval.internalVolumeCm3);
  const recVoid = recommendedEval.emptyVoidVolumeCm3 ?? Math.max(0, recommendedEval.internalVolumeCm3);
  const emptySpaceReducedCm3 = baseVoid - recVoid;
  const emptySpaceReducedPct = baseVoid > 0 ? (emptySpaceReducedCm3 / baseVoid) * 100 : 0;

  return {
    baselineEval,
    recommendedEval,
    surfaceAreaSavedCm2,
    surfaceAreaSavedPct,
    cardboardMassSavedG,
    cardboardMassSavedPct,
    volumeReducedCm3,
    volumeReducedPct,
    emptySpaceReducedCm3,
    emptySpaceReducedPct,
  };
}

/**
 * Generates plain-language reasons explaining why the box was selected (or why none fit).
 */
function buildExplanation(
  product: ProductSpec,
  clearancePerSideMm: number,
  recommended: BoxEvaluation | null,
  suitableCount: number,
  rejectedCount: number,
  comparison: OptimizationComparison | null,
  settings: OptimizationSettings
): string[] {
  const unit = product.dimensionUnit;

  if (!recommended) {
    return [
      `No box among the ${rejectedCount} evaluated options can fit "${product.name}" with ${formatDim(clearancePerSideMm, unit)} ${unit} protective clearance per side.`,
      product.allowRotation
        ? 'Try adding a larger box to your library, adjusting clearance assumptions, or disabling "Keep Upright" if rotation is safe.'
        : 'Product rotation is currently disabled—enabling rotation may allow the item to fit an existing box.',
    ];
  }

  const lines: string[] = [];
  const orient = recommended.bestOrientation!;
  const side = recommended.sideClearanceMm!;
  const minMargin = Math.min(side.length, side.width, side.height);
  const { effectiveObjective } = resolveDecisionModeParams(product, settings);

  const metricLabel =
    settings.decisionMode === 'max-protection'
      ? `strongest protection profile (${MATERIAL_PRESETS[recommended.box.materialType].shortLabel} board, ${formatDim(minMargin, unit)} ${unit} min cushion)`
      : effectiveObjective === 'cardboard-mass'
        ? `lowest estimated cardboard weight (${formatMass(recommended.estimatedCardboardMassG)})`
        : `lowest estimated cardboard surface area (${Math.round(recommended.externalSurfaceAreaCm2).toLocaleString()} cm²)`;

  const reuseNote = recommended.box.isReusable
    ? ` Uses clean reusable packaging (${recommended.box.condition ?? 'good'} condition), avoiding new box consumption.`
    : ' Uses new recyclable packaging.';

  lines.push(
    `"${recommended.box.name}" was selected out of ${suitableCount} suitable ${suitableCount === 1 ? 'box' : 'boxes'} (${rejectedCount} rejected) because it offers the ${metricLabel} while meeting protection requirements.${reuseNote}`
  );

  if (orient.wasRotated) {
    lines.push(
      `Product rotation enabled a tighter fit: placed in "${orient.orientationLabel}" orientation (${formatDimsTriple(orient.dimsMm, unit)}).`
    );
  } else {
    lines.push(
      `Fits cleanly in standard orientation (${formatDimsTriple(orient.dimsMm, unit)}) without needing to tilt or rotate the product.`
    );
  }

  lines.push(
    `Maintains at least ${formatDim(minMargin, unit)} ${unit} of side clearance (target: ${formatDim(clearancePerSideMm, unit)} ${unit}/side for ${product.fragile ? 'fragile protection' : 'standard fit'}), leaving ${formatDim(side.length, unit)} × ${formatDim(side.width, unit)} × ${formatDim(side.height, unit)} ${unit} per-side margins.`
  );

  if (comparison) {
    if (comparison.baselineEval.box.id === recommended.box.id) {
      lines.push(
        `Your current box ("${comparison.baselineEval.box.name}") is already the most material-efficient suitable option in your library.`
      );
    } else if (comparison.surfaceAreaSavedCm2 > 0) {
      lines.push(
        `Compared to "${comparison.baselineEval.box.name}", this reduces estimated cardboard surface area by ${comparison.surfaceAreaSavedPct.toFixed(1)}% (${Math.round(comparison.surfaceAreaSavedCm2).toLocaleString()} cm²) and cuts empty internal void by ${comparison.emptySpaceReducedPct.toFixed(1)}%.`
      );
    } else if (comparison.baselineEval.status === 'rejected') {
      lines.push(
        `Note: Your current box ("${comparison.baselineEval.box.name}") failed the protection check (${comparison.baselineEval.rejectionReason}), so "${recommended.box.name}" uses more material in order to restore safe cushioning.`
      );
    }
  }

  return lines;
}

/**
 * Selects up to 3 distinct, non-duplicate Smart Alternatives:
 * 1. Best Material Efficiency (or Reuse-First match)
 * 2. Best Product Protection
 * 3. Best Available Inventory Option
 */
export function buildSmartAlternatives(
  suitable: BoxEvaluation[],
  recommended: BoxEvaluation | null,
  product: ProductSpec,
  orderQty = 1
): SmartAlternative[] {
  if (suitable.length === 0 || !recommended) return [];

  const alternatives: SmartAlternative[] = [];
  const usedBoxIds = new Set<string>();
  const unit = product.dimensionUnit;

  // 1. Best Material Efficiency (lowest cardboard mass/area, or top reusable pick)
  const efficiencySorted = [...suitable].sort(
    (a, b) => a.externalSurfaceAreaCm2 - b.externalSurfaceAreaCm2
  );
  const bestEff = recommended.box.isReusable ? recommended : efficiencySorted[0];
  usedBoxIds.add(bestEff.box.id);

  const effMinMargin = bestEff.sideClearanceMm
    ? Math.min(bestEff.sideClearanceMm.length, bestEff.sideClearanceMm.width, bestEff.sideClearanceMm.height)
    : 0;
  alternatives.push({
    role: 'material-efficiency',
    title: bestEff.box.isReusable ? 'Best Reusable & Material Fit' : 'Best Material Efficiency',
    evaluation: bestEff,
    isReusableMatch: Boolean(bestEff.box.isReusable),
    reason: bestEff.box.isReusable
      ? `Clean reusable carton (${bestEff.box.condition ?? 'good'} condition) that meets all clearances and avoids consuming new cardboard.`
      : `Uses ${formatArea(bestEff.externalSurfaceAreaCm2)} (${formatMass(bestEff.estimatedCardboardMassG)})—the lowest material footprint among safe options.`,
    tradeOff: `Min side margin ${formatDim(effMinMargin, unit)} ${unit} · ${MATERIAL_STRENGTH_RANK[bestEff.box.materialType] >= 3 ? 'Double/heavy board' : 'Standard wall board'}`,
  });

  // 2. Best Product Protection (sturdy multi-wall grade + safe cushion without excessive void)
  const protectionSorted = [...suitable].sort((a, b) => {
    const tierA = Math.min(3, MATERIAL_STRENGTH_RANK[a.box.materialType]);
    const tierB = Math.min(3, MATERIAL_STRENGTH_RANK[b.box.materialType]);
    if (tierB !== tierA) return tierB - tierA;
    // Among equally sturdy boxes, prefer snugger fit (less empty rattle void) while keeping >= required cushion
    return a.externalSurfaceAreaCm2 - b.externalSurfaceAreaCm2;
  });

  const bestProt = protectionSorted.find((c) => !usedBoxIds.has(c.box.id));
  if (bestProt) {
    usedBoxIds.add(bestProt.box.id);
    const areaDeltaPct =
      bestEff.externalSurfaceAreaCm2 > 0
        ? ((bestProt.externalSurfaceAreaCm2 - bestEff.externalSurfaceAreaCm2) /
            bestEff.externalSurfaceAreaCm2) *
          100
        : 0;
    const protMinMargin = bestProt.sideClearanceMm
      ? Math.min(
          bestProt.sideClearanceMm.length,
          bestProt.sideClearanceMm.width,
          bestProt.sideClearanceMm.height
        )
      : 0;
    alternatives.push({
      role: 'product-protection',
      title: 'Best Product Protection',
      evaluation: bestProt,
      isReusableMatch: Boolean(bestProt.box.isReusable),
      reason: `Stronger ${MATERIAL_PRESETS[bestProt.box.materialType].shortLabel} walls (${bestProt.box.wallThicknessMm} mm) with ${formatDim(protMinMargin, unit)} ${unit} minimum cushion margin.`,
      tradeOff:
        areaDeltaPct > 0
          ? `Uses ${areaDeltaPct.toFixed(1)}% more cardboard area than top efficiency pick for added crush safety.`
          : 'Matches top efficiency with stronger structural protection.',
    });
  }

  // 3. Best Available Inventory Option (prioritizes boxes that can fulfill orderQty)
  const inventorySorted = [...suitable]
    .filter((c) => !usedBoxIds.has(c.box.id))
    .sort((a, b) => {
      const aQty = a.box.availableQty === null ? Number.MAX_SAFE_INTEGER : a.box.availableQty;
      const bQty = b.box.availableQty === null ? Number.MAX_SAFE_INTEGER : b.box.availableQty;
      const aMeetsOrder = aQty >= orderQty ? 1 : 0;
      const bMeetsOrder = bQty >= orderQty ? 1 : 0;
      if (aMeetsOrder !== bMeetsOrder) return bMeetsOrder - aMeetsOrder;
      if (bQty !== aQty) return bQty - aQty;
      return a.externalSurfaceAreaCm2 - b.externalSurfaceAreaCm2;
    });

  const bestInv = inventorySorted[0];
  if (bestInv) {
    const qtyLabel =
      bestInv.box.availableQty === null ? 'Unlimited stock' : `${bestInv.box.availableQty} in stock`;
    const areaDeltaPct =
      bestEff.externalSurfaceAreaCm2 > 0
        ? ((bestInv.externalSurfaceAreaCm2 - bestEff.externalSurfaceAreaCm2) /
            bestEff.externalSurfaceAreaCm2) *
          100
        : 0;
    alternatives.push({
      role: 'available-inventory',
      title: 'Best Available Inventory',
      evaluation: bestInv,
      isReusableMatch: Boolean(bestInv.box.isReusable),
      reason: `Highest ready stock (${qtyLabel}) among safe candidates${orderQty > 1 ? ` for your ${orderQty}-order run` : ''}.`,
      tradeOff:
        areaDeltaPct > 0
          ? `Requires +${areaDeltaPct.toFixed(1)}% cardboard area vs. top efficiency pick.`
          : 'No extra cardboard penalty.',
    });
  }

  return alternatives;
}

/**
 * Main PackLess optimization engine entry point.
 */
export function optimizePackaging(
  product: ProductSpec,
  boxes: BoxOption[],
  settings: OptimizationSettings,
  baselineBoxId?: string | null,
  orderQty = 1
): OptimizationResult {
  const validationErrors = validateProduct(product);
  const productDimsMm: DimensionsMm = {
    length: Math.max(0, toMm(product.length || 0, product.dimensionUnit)),
    width: Math.max(0, toMm(product.width || 0, product.dimensionUnit)),
    height: Math.max(0, toMm(product.height || 0, product.dimensionUnit)),
  };
  const productWeightG = Math.max(0, toGrams(product.weight || 0, product.weightUnit));
  const productVolumeCm3 = calcVolumeCm3(productDimsMm);

  const { clearancePerSideMm, effectiveObjective } = resolveDecisionModeParams(
    product,
    settings
  );

  const requiredEnvelopeMm: DimensionsMm = {
    length: productDimsMm.length + clearancePerSideMm * 2,
    width: productDimsMm.width + clearancePerSideMm * 2,
    height: productDimsMm.height + clearancePerSideMm * 2,
  };

  // Minimum ideal bounding box if sorted in descending order (for user guidance when none fit)
  const sortedProductAxes = [
    productDimsMm.length,
    productDimsMm.width,
    productDimsMm.height,
  ].sort((a, b) => b - a);
  const minimumNeededInternalMm: DimensionsMm = {
    length: sortedProductAxes[0] + clearancePerSideMm * 2,
    width: sortedProductAxes[1] + clearancePerSideMm * 2,
    height: sortedProductAxes[2] + clearancePerSideMm * 2,
  };

  if (validationErrors.length > 0) {
    return {
      valid: false,
      validationErrors,
      productDimsMm,
      productWeightG,
      productVolumeCm3,
      requiredClearancePerSideMm: clearancePerSideMm,
      requiredEnvelopeMm,
      evaluations: [],
      recommended: null,
      alternatives: [],
      baseline: null,
      comparison: null,
      explanation: ['Fix product dimensions and weight inputs to run optimization.'],
      minimumNeededInternalMm,
    };
  }

  const orientations = getCandidateOrientations(
    productDimsMm,
    product.allowRotation,
    product.keepUpright
  );

  const evaluations = boxes.map((box) =>
    evaluateBox(box, product, productWeightG, orientations, clearancePerSideMm, settings)
  );

  const suitable = evaluations.filter((e) => e.status === 'suitable');
  const rejected = evaluations.filter((e) => e.status === 'rejected');

  // Rank suitable candidates according to Decision Mode and objective
  suitable.sort((a, b) => {
    if (settings.decisionMode === 'max-protection') {
      const tierA = Math.min(3, MATERIAL_STRENGTH_RANK[a.box.materialType]);
      const tierB = Math.min(3, MATERIAL_STRENGTH_RANK[b.box.materialType]);
      if (tierB !== tierA) return tierB - tierA;
    }

    const primaryA =
      effectiveObjective === 'cardboard-mass'
        ? a.estimatedCardboardMassG
        : a.externalSurfaceAreaCm2;
    const primaryB =
      effectiveObjective === 'cardboard-mass'
        ? b.estimatedCardboardMassG
        : b.externalSurfaceAreaCm2;

    if (Math.abs(primaryA - primaryB) > 0.5) {
      return primaryA - primaryB;
    }
    const volDiff = a.internalVolumeCm3 - b.internalVolumeCm3;
    if (Math.abs(volDiff) > 1) return volDiff;
    return a.externalSurfaceAreaCm2 - b.externalSurfaceAreaCm2;
  });

  // Reuse-first check: if preferReusable is enabled and a clean reusable option fits
  // within reasonable material overhead (<= 1.45x of smallest suitable option), promote it first.
  if (settings.preferReusable && suitable.length > 1) {
    const minArea = Math.min(...suitable.map((s) => s.externalSurfaceAreaCm2));
    const reusableIdx = suitable.findIndex(
      (s) =>
        s.box.isReusable &&
        (s.box.condition ?? 'good') !== 'damaged' &&
        (s.box.condition ?? 'good') !== 'contaminated' &&
        s.externalSurfaceAreaCm2 <= minArea * 1.45
    );
    if (reusableIdx > 0) {
      const [reusablePick] = suitable.splice(reusableIdx, 1);
      suitable.unshift(reusablePick);
    }
  }

  // Sort rejected boxes by smallest internal volume first for tidy presentation
  rejected.sort((a, b) => a.internalVolumeCm3 - b.internalVolumeCm3);

  let recommended: BoxEvaluation | null = null;
  if (suitable.length > 0) {
    suitable[0] = { ...suitable[0], status: 'recommended' };
    recommended = suitable[0];
  }

  const orderedEvaluations = [...suitable, ...rejected];
  const alternatives = buildSmartAlternatives(suitable, recommended, product, orderQty);

  let baseline: BoxEvaluation | null = null;
  if (baselineBoxId) {
    baseline = orderedEvaluations.find((e) => e.box.id === baselineBoxId) ?? null;
  }

  const comparison =
    recommended && baseline ? buildComparison(baseline, recommended) : null;

  const explanation = buildExplanation(
    product,
    clearancePerSideMm,
    recommended,
    suitable.length,
    rejected.length,
    comparison,
    settings
  );

  return {
    valid: true,
    validationErrors: [],
    productDimsMm,
    productWeightG,
    productVolumeCm3,
    requiredClearancePerSideMm: clearancePerSideMm,
    requiredEnvelopeMm,
    evaluations: orderedEvaluations,
    recommended,
    alternatives,
    baseline,
    comparison,
    explanation,
    minimumNeededInternalMm,
  };
}
