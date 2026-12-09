import {
  AllocationDeduction,
  BoxEvaluation,
  BoxOption,
  DimensionsMm,
  MaterialType,
  OptimizationComparison,
  OptimizationObjective,
  OptimizationResult,
  OptimizationSettings,
  OptimizerInputAudit,
  OrientedProduct,
  ProductSpec,
  SmartAlert,
  SmartAlternative,
  StructuredExplanation,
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
 * Computes the minimum internal box dimensions (including required per-side protection clearance)
 * strictly obeying the product's rotation and keep-upright restrictions.
 */
export function computeMinimumNeededInternalMm(
  productDimsMm: DimensionsMm,
  clearancePerSideMm: number,
  allowRotation: boolean,
  keepUpright: boolean
): DimensionsMm {
  const margin = clearancePerSideMm * 2;
  const { length: L, width: W, height: H } = productDimsMm;

  if (!allowRotation) {
    return {
      length: L + margin,
      width: W + margin,
      height: H + margin,
    };
  }

  if (keepUpright) {
    return {
      length: Math.max(L, W) + margin,
      width: Math.min(L, W) + margin,
      height: H + margin,
    };
  }

  const sortedAxes = [L, W, H].sort((a, b) => b - a);
  return {
    length: sortedAxes[0] + margin,
    width: sortedAxes[1] + margin,
    height: sortedAxes[2] + margin,
  };
}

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

export function computeMeasurementUncertaintyBufferPerSideMm(
  product: ProductSpec,
  box: BoxOption,
  productDimsMm: DimensionsMm,
  internalMm: DimensionsMm
): number {
  const prodBuf =
    product.measurementStatus === 'estimated'
      ? Math.max(
          4,
          Math.min(
            12,
            Math.round(
              Math.max(productDimsMm.length, productDimsMm.width, productDimsMm.height) *
                Math.max(0.03, (product.measurementVariancePct ?? 6) / 200)
            )
          )
        )
      : 0;
  const boxBuf =
    box.measurementStatus === 'estimated'
      ? Math.max(
          3,
          Math.min(
            8,
            Math.round(
              Math.max(internalMm.length, internalMm.width, internalMm.height) *
                Math.max(0.025, (box.measurementVariancePct ?? 5) / 200)
            )
          )
        )
      : 0;
  return prodBuf + boxBuf;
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

  if (
    box.measurementLineage &&
    (box.measurementLineage.processingStatus === 'invalidated' ||
      box.measurementLineage.processingStatus === 'failed')
  ) {
    return {
      box,
      internalMm,
      externalMm,
      internalVolumeCm3,
      externalVolumeCm3,
      externalSurfaceAreaCm2,
      estimatedCardboardMassG,
      status: 'rejected',
      rejectionReason:
        'Box image measurement was invalidated or failed; capture valid views to update dimensions.',
      warnings: ['Invalidated or failed box measurement'],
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

  const nominalProductDimsMm: DimensionsMm = {
    length: Math.max(0, toMm(product.length || 0, product.dimensionUnit)),
    width: Math.max(0, toMm(product.width || 0, product.dimensionUnit)),
    height: Math.max(0, toMm(product.height || 0, product.dimensionUnit)),
  };
  const uncertaintyBufferPerSideMm = computeMeasurementUncertaintyBufferPerSideMm(
    product,
    box,
    nominalProductDimsMm,
    internalMm
  );
  const effectiveClearancePerSideMm = clearancePerSideMm + uncertaintyBufferPerSideMm;
  const totalRequiredClearancePerAxis = effectiveClearancePerSideMm * 2;
  const nominalRequiredClearancePerAxis = clearancePerSideMm * 2;
  const fittingOrientations: Array<{
    orientation: OrientedProduct;
    minSideMarginMm: number;
    totalSlackMm: DimensionsMm;
    sideClearanceMm: DimensionsMm;
  }> = [];

  let closestShortfall = Infinity;
  let closestDeficitSum = Infinity;
  let closestShortfallDesc = '';
  let closestOrientation: OrientedProduct = orientations[0];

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

      const deficitSum = deficits.reduce((acc, d) => acc + d.deficitMm, 0);
      const maxDeficit = Math.max(...deficits.map((d) => d.deficitMm));
      if (
        deficitSum < closestDeficitSum - EPSILON ||
        (Math.abs(deficitSum - closestDeficitSum) <= EPSILON && maxDeficit < closestShortfall)
      ) {
        closestDeficitSum = deficitSum;
        closestShortfall = maxDeficit;
        closestOrientation = orient;
        const unit = product.dimensionUnit;
        closestShortfallDesc = deficits
          .map((d) => `${d.axis} short by ${formatDim(d.deficitMm, unit)} ${unit}`)
          .join(', ');
      }
    }
  }

  if (fittingOrientations.length === 0) {
    // Distinguish borderline boxes excluded by Estimated measurement uncertainty vs nominal clearance vs raw fit
    const fitsWithNominalClearance =
      uncertaintyBufferPerSideMm > 0 &&
      orientations.some(
        (o) =>
          internalMm.length >= o.dimsMm.length + nominalRequiredClearancePerAxis - EPSILON &&
          internalMm.width >= o.dimsMm.width + nominalRequiredClearancePerAxis - EPSILON &&
          internalMm.height >= o.dimsMm.height + nominalRequiredClearancePerAxis - EPSILON
      );
    const fitsRawWithoutClearance = orientations.some(
      (o) =>
        internalMm.length >= o.dimsMm.length - EPSILON &&
        internalMm.width >= o.dimsMm.width - EPSILON &&
        internalMm.height >= o.dimsMm.height - EPSILON
    );

    const reasonPrefix = fitsWithNominalClearance
      ? `Excluded due to measurement uncertainty (+${formatDim(uncertaintyBufferPerSideMm, product.dimensionUnit)} ${product.dimensionUnit}/side safety buffer on Estimated dimensions):`
      : fitsRawWithoutClearance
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
      bestOrientation: closestOrientation,
      closestDeficitMm: Number.isFinite(closestDeficitSum)
        ? Math.round(closestDeficitSum * 100) / 100
        : undefined,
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
  const packedUtilizationPct =
    internalVolumeCm3 > 0
      ? Math.min(100, (requiredEnvelopeVolumeCm3 / internalVolumeCm3) * 100)
      : 0;

  if (uncertaintyBufferPerSideMm > 0) {
    warnings.push(
      `Includes +${formatDim(uncertaintyBufferPerSideMm, product.dimensionUnit)} ${product.dimensionUnit}/side safety buffer for Estimated photo measurements.`
    );
  }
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
    packedUtilizationPct,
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

  if (
    product.measurementLineage &&
    (product.measurementLineage.processingStatus === 'invalidated' ||
      product.measurementLineage.processingStatus === 'failed')
  ) {
    errors.push(
      'Product image measurement was invalidated or failed. Reprocess valid photos before optimizing.'
    );
  }
  return errors;
}

/**
 * Computes comparison metrics between a baseline (current) box and the recommended box.
 */
function buildComparison(
  baselineEval: BoxEvaluation,
  recommendedEval: BoxEvaluation,
  productVolumeCm3 = 0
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

  const baseVoid =
    baselineEval.emptyVoidVolumeCm3 ??
    Math.max(0, baselineEval.internalVolumeCm3 - Math.max(0, productVolumeCm3));
  const recVoid =
    recommendedEval.emptyVoidVolumeCm3 ??
    Math.max(0, recommendedEval.internalVolumeCm3 - Math.max(0, productVolumeCm3));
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
      : settings.decisionMode === 'balanced'
        ? `best balance of snug fit (${Math.round(recommended.spaceUtilizationPct ?? 0)}% filled), safe ${formatDim(minMargin, unit)} ${unit} protection space, and low material (${effectiveObjective === 'cardboard-mass' ? formatMass(recommended.estimatedCardboardMassG) : `${Math.round(recommended.externalSurfaceAreaCm2).toLocaleString()} cm²`})`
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

  if (product.measurementStatus === 'estimated' || recommended.box.measurementStatus === 'estimated') {
    const recBufferMm = computeMeasurementUncertaintyBufferPerSideMm(
      product,
      recommended.box,
      {
        length: Math.max(0, toMm(product.length || 0, product.dimensionUnit)),
        width: Math.max(0, toMm(product.width || 0, product.dimensionUnit)),
        height: Math.max(0, toMm(product.height || 0, product.dimensionUnit)),
      },
      recommended.internalMm
    );
    lines.push(
      `Measurement status notice: Uses Estimated dimensions (not Verified), with a +${formatDim(recBufferMm, unit)} ${unit}/side safety buffer so minor measurement variance does not cause an undersized fit.`
    );
  }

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
 * - When suitable options exist: Material Efficiency, Product Protection, Available Inventory.
 * - When no box fits: Closest unsuitable candidates ranked by actual dimension deficit and fit checks.
 */
export function buildSmartAlternatives(
  suitable: BoxEvaluation[],
  recommended: BoxEvaluation | null,
  product: ProductSpec,
  orderQty = 1,
  rejected: BoxEvaluation[] = [],
  minimumNeededInternalMm?: DimensionsMm
): SmartAlternative[] {
  const unit = product.dimensionUnit;

  if (suitable.length === 0 || !recommended) {
    const validRejected = rejected.filter(
      (ev) => !ev.rejectionReason?.includes('Invalid') && ev.internalVolumeCm3 > 0
    );
    const minReqText = minimumNeededInternalMm
      ? `Minimum internal size required: ${formatDimsTriple(minimumNeededInternalMm, unit)}.`
      : 'Not suitable — cannot safely fit or protect product.';

    return validRejected.slice(0, 3).map((ev, idx) => {
      const orientationNote = ev.bestOrientation
        ? ` Closest tested orientation: ${ev.bestOrientation.orientationLabel}.`
        : '';
      const deficitNote =
        typeof ev.closestDeficitMm === 'number' && ev.closestDeficitMm > 0
          ? ` Total axis deficit: ${formatDim(ev.closestDeficitMm, unit)} ${unit}.`
          : '';
      return {
        role: 'unsuitable-closest',
        title:
          idx === 0
            ? 'Closest Available Box (Unsuitable)'
            : `Alternative #${idx + 1} (Unsuitable)`,
        evaluation: ev,
        isReusableMatch: Boolean(ev.box.isReusable),
        isUnsuitable: true,
        reason: `${ev.rejectionReason ?? 'Box does not meet product fit or clearance.'}${orientationNote}`,
        tradeOff: `Unsuitable — do not use as-is.${deficitNote} ${minReqText}`,
      };
    });
  }

  const alternatives: SmartAlternative[] = [];
  const usedBoxIds = new Set<string>();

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
 * Generates proactive, actionable Smart Packaging Alerts with problem & suggested fix.
 */
function buildSmartAlerts(
  product: ProductSpec,
  productDimsMm: DimensionsMm,
  productWeightG: number,
  productVolumeCm3: number,
  clearancePerSideMm: number,
  recommended: BoxEvaluation | null,
  suitable: BoxEvaluation[],
  rejected: BoxEvaluation[],
  baseline: BoxEvaluation | null,
  minimumNeededInternalMm: DimensionsMm,
  orderQty: number,
  settings: OptimizationSettings
): SmartAlert[] {
  const alerts: SmartAlert[] = [];
  const unit = product.dimensionUnit;

  // 1. Unreasonable product dimensions / extreme density check
  const maxAxisMm = Math.max(productDimsMm.length, productDimsMm.width, productDimsMm.height);
  const minAxisMm = Math.max(1, Math.min(productDimsMm.length, productDimsMm.width, productDimsMm.height));
  const densityGPerCm3 = productVolumeCm3 > 0 ? productWeightG / productVolumeCm3 : 0;

  if (maxAxisMm > 1500) {
    alerts.push({
      id: 'alert-unreasonable-dims',
      severity: 'warning',
      category: 'unreasonable-dims',
      title: 'Large Product Dimensions Detected',
      problem: `Longest product side is ${formatDim(maxAxisMm, unit)} ${unit} (${(maxAxisMm / 10).toFixed(0)} cm).`,
      correction: 'Double-check your unit selector (cm vs. mm vs. in) if this item is smaller.',
    });
  } else if (maxAxisMm / minAxisMm > 20 || densityGPerCm3 > 12) {
    alerts.push({
      id: 'alert-unreasonable-ratio',
      severity: 'info',
      category: 'unreasonable-dims',
      title: 'Unusual Product Proportions or Weight',
      problem:
        densityGPerCm3 > 12
          ? `Estimated density (${densityGPerCm3.toFixed(1)} g/cm³) is unusually high for the entered size.`
          : `Aspect ratio exceeds 20:1 across product axes.`,
      correction: 'Verify product length, width, height, and weight units before finalizing.',
    });
  }

  // 2. Inconsistent / missing packaging data check
  const invalidBoxes = rejected.filter((r) =>
    r.rejectionReason?.includes('Invalid or out-of-range')
  );
  if (invalidBoxes.length > 0) {
    alerts.push({
      id: 'alert-inconsistent-box',
      severity: 'warning',
      category: 'inconsistent-data',
      title: 'Inconsistent Packaging Library Data',
      problem: `${invalidBoxes.length} box option(s) had invalid dimensions or board thickness exceeding outer size.`,
      correction: 'Review and correct those dimensions in Packaging Library.',
    });
  }

  // 3. Low configured protection clearance
  if (
    (product.fragile && clearancePerSideMm < 15) ||
    (!product.fragile && clearancePerSideMm === 0)
  ) {
    alerts.push({
      id: 'alert-low-clearance',
      severity: 'warning',
      category: 'low-clearance',
      title: 'Minimal Protection Clearance Configured',
      problem: `Current clearance is ${formatDim(clearancePerSideMm, unit)} ${unit}/side for a ${product.fragile ? 'fragile' : 'standard'} item.`,
      correction: product.fragile
        ? 'Increase fragile clearance to at least 15–20 mm per side for cushioning.'
        : 'Consider keeping 3–5 mm side clearance so items slide cleanly without wall stress.',
    });
  }

  // 4. No suitable box found
  if (!recommended) {
    alerts.push({
      id: 'alert-no-fit',
      severity: 'error',
      category: 'no-fit',
      title: 'No Available Box Fits Safely',
      problem: `All ${rejected.length} evaluated boxes failed fit, protection clearance, condition, or stock checks.`,
      correction: `Add a box with at least ${formatDimsTriple(minimumNeededInternalMm, unit)} internal space${!product.allowRotation ? ', or enable product rotation' : ''}.`,
    });
    return alerts;
  }

  // 5. Box too large / oversized alert
  const fillPct = recommended.spaceUtilizationPct ?? 0;
  if (fillPct < 25) {
    alerts.push({
      id: 'alert-oversized-rec',
      severity: 'warning',
      category: 'oversized',
      title: 'Recommended Box Still Has High Empty Space',
      problem: `"${recommended.box.name}" is the tightest available match, yet ${(100 - fillPct).toFixed(0)}% of its internal volume remains empty.`,
      correction: `Add a custom box near ${formatDimsTriple(minimumNeededInternalMm, unit)} to cut cardboard and void fill further.`,
    });
  } else if (baseline && baseline.box.id !== recommended.box.id && (baseline.spaceUtilizationPct ?? 100) < 25) {
    alerts.push({
      id: 'alert-oversized-base',
      severity: 'info',
      category: 'oversized',
      title: 'Current Baseline Box Is Significantly Oversized',
      problem: `Your current box ("${baseline.box.name}") leaves ${(100 - (baseline.spaceUtilizationPct ?? 0)).toFixed(0)}% unused internal space.`,
      correction: `Switching to "${recommended.box.name}" eliminates excess void while keeping safe clearance.`,
    });
  }

  // 6. Insufficient or low inventory alerts
  const recStock = recommended.box.availableQty;
  if (recStock !== null && recStock < orderQty) {
    const fallback = suitable.find(
      (s) => s.box.id !== recommended.box.id && (s.box.availableQty === null || s.box.availableQty >= orderQty)
    );
    alerts.push({
      id: 'alert-insufficient-stock',
      severity: 'warning',
      category: 'insufficient-stock',
      title: 'Inventory Shortage for Requested Order Quantity',
      problem: `"${recommended.box.name}" only has ${recStock} units in stock (short by ${orderQty - recStock} for ${orderQty} orders).`,
      correction: fallback
        ? `Split fulfillment with "${fallback.box.name}" or restock ${orderQty - recStock} units before shipping.`
        : 'Restock packaging inventory or add another suitable box size.',
    });
  } else if (recStock !== null && (recStock <= 20 || recStock - orderQty <= 15)) {
    alerts.push({
      id: 'alert-low-stock',
      severity: 'warning',
      category: 'low-stock',
      title: 'Low Packaging Stock Warning',
      problem: `"${recommended.box.name}" has ${recStock} units available (${Math.max(0, recStock - orderQty)} left after ${orderQty} order${orderQty === 1 ? '' : 's'}).`,
      correction: 'Plan a restock soon or review the Best Available Inventory alternative.',
    });
  }

  // 7. Advisory if baseline failed protection
  if (baseline && baseline.status === 'rejected' && settings.decisionMode !== 'material-savings') {
    alerts.push({
      id: 'alert-baseline-unsafe',
      severity: 'warning',
      category: 'low-clearance',
      title: 'Current Baseline Box Fails Protection Check',
      problem: `"${baseline.box.name}" was rejected: ${baseline.rejectionReason}`,
      correction: `Use "${recommended.box.name}" to restore required protective clearance.`,
    });
  }

  // 8. Measurement uncertainty notice when Estimated dimensions govern box selection
  if (product.measurementStatus === 'estimated' || recommended.box.measurementStatus === 'estimated') {
    const bufMm = computeMeasurementUncertaintyBufferPerSideMm(
      product,
      recommended.box,
      productDimsMm,
      recommended.internalMm
    );
    const uncertaintyRejected = rejected.filter((r) =>
      r.rejectionReason?.includes('measurement uncertainty')
    );
    alerts.push({
      id: 'alert-estimated-uncertainty',
      severity: 'info',
      category: 'inconsistent-data',
      title: 'Estimated Dimensions Used (+Safety Buffer Applied)',
      problem: `${product.measurementStatus === 'estimated' ? 'Product' : 'Box'} dimensions come from photo-based estimation rather than Verified physical measurement.${
        uncertaintyRejected.length > 0
          ? ` ${uncertaintyRejected.length} tight borderline box${uncertaintyRejected.length === 1 ? ' was' : 'es were'} excluded to prevent an undersized fit.`
          : ''
      }`,
      correction: `Applied a +${formatDim(bufMm, unit)} ${unit}/side uncertainty buffer cleanly. Measure with a ruler or caliper to confirm tight fits.`,
    });
  }

  return alerts;
}

/**
 * Generates a concise 7-point structured explanation answering every decision question.
 */
function buildStructuredExplanation(
  product: ProductSpec,
  clearancePerSideMm: number,
  recommended: BoxEvaluation | null,
  alternatives: SmartAlternative[],
  suitableCount: number,
  rejectedCount: number,
  orderQty: number,
  settings: OptimizationSettings
): StructuredExplanation | null {
  if (!recommended) return null;

  const unit = product.dimensionUnit;
  const orient = recommended.bestOrientation!;
  const side = recommended.sideClearanceMm!;
  const minMargin = Math.min(side.length, side.width, side.height);
  const modeLabel =
    settings.decisionMode === 'max-protection'
      ? 'Best Protection'
      : settings.decisionMode === 'material-savings'
        ? 'Best Material Efficiency'
        : 'Best Balanced Option';

  const stock = recommended.box.availableQty;
  const inventorySufficient =
    stock === null
      ? `Yes — stock is untracked/unlimited for ${orderQty} order${orderQty === 1 ? '' : 's'}.`
      : stock >= orderQty
        ? `Yes — ${stock} units in stock covers ${orderQty} order${orderQty === 1 ? '' : 's'} (${stock - orderQty} remaining).`
        : `Partial — ${stock} units in stock is ${orderQty - stock} short of ${orderQty} orders.`;

  const otherAlt = alternatives.find((a) => a.evaluation.box.id !== recommended.box.id);
  const materialComparison = otherAlt
    ? `Uses ${formatArea(recommended.externalSurfaceAreaCm2)} (${formatMass(recommended.estimatedCardboardMassG)}) vs. "${otherAlt.evaluation.box.name}" at ${formatArea(otherAlt.evaluation.externalSurfaceAreaCm2)} (${formatMass(otherAlt.evaluation.estimatedCardboardMassG)}).`
    : `Uses ${formatArea(recommended.externalSurfaceAreaCm2)} (${formatMass(recommended.estimatedCardboardMassG)}); it is the sole suitable box among ${suitableCount + rejectedCount} tested.`;

  const tradeOffs = otherAlt
    ? otherAlt.tradeOff
    : recommended.box.isReusable
      ? 'Clean reusable box saves new cardboard production; inspect condition before each dispatch.'
      : 'Balances low cardboard surface area with required protective clearance.';

  return {
    whySelected: `Selected under "${modeLabel}" mode out of ${suitableCount} suitable boxes (${rejectedCount} rejected)${recommended.box.isReusable ? ' with reusable packaging prioritized' : ''}.`,
    productFits: `Yes — internal size ${formatDimsTriple(recommended.internalMm, unit)} fits ${formatDimsTriple(orient.dimsMm, unit)} with ${recommended.spaceUtilizationPct?.toFixed(0)}% product fill.`,
    rotationRequired: orient.wasRotated
      ? `Yes — rotated to "${orient.orientationLabel}" for a tighter fit.`
      : 'No — fits cleanly in standard orientation.',
    clearanceSufficient: `Yes — ${formatDim(minMargin, unit)} ${unit} minimum side cushion meets the ${formatDim(clearancePerSideMm, unit)} ${unit}/side target.`,
    inventorySufficient,
    materialComparison,
    tradeOffs,
  };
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
  const safeOrderQty = Math.max(1, Math.floor(orderQty || 1));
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

  const minimumNeededInternalMm = computeMinimumNeededInternalMm(
    productDimsMm,
    clearancePerSideMm,
    product.allowRotation,
    product.keepUpright
  );

  const buildInputAudit = (resolvedBoxEvals?: BoxEvaluation[]): OptimizerInputAudit => ({
    productTargetId: product.measurementLineage?.targetId ?? 'current-product',
    productName: product.name,
    productMeasurementVersion: product.measurementLineage?.measurementResultVersion ?? null,
    productImageSetVersion: product.measurementLineage?.imageSetVersion ?? null,
    productDimsCm: {
      length: Number((productDimsMm.length / 10).toFixed(2)),
      width: Number((productDimsMm.width / 10).toFixed(2)),
      height: Number((productDimsMm.height / 10).toFixed(2)),
    },
    boxes: (resolvedBoxEvals ?? boxes.map((b) => ({ box: b, internalMm: resolveBoxDimensionsMm(b).internalMm }))).map(
      (ev) => ({
        boxId: ev.box.id,
        boxName: ev.box.name,
        measurementVersion: ev.box.measurementLineage?.measurementResultVersion ?? null,
        imageSetVersion: ev.box.measurementLineage?.imageSetVersion ?? null,
        internalDimsMm: ev.internalMm,
      })
    ),
  });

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
      alerts: [],
      structuredExplanation: null,
      baseline: null,
      comparison: null,
      explanation: ['Fix product dimensions and weight inputs to run optimization.'],
      minimumNeededInternalMm,
      inputAudit: buildInputAudit(),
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

  // Precompute bounds across suitable options for balanced multi-factor scoring
  const materialMetricValues = suitable.map((s) =>
    effectiveObjective === 'cardboard-mass' ? s.estimatedCardboardMassG : s.externalSurfaceAreaCm2
  );
  const minMat = suitable.length > 0 ? Math.min(...materialMetricValues) : 0;
  const maxMat = suitable.length > 0 ? Math.max(...materialMetricValues) : 0;
  const matSpan = Math.max(1e-6, maxMat - minMat);

  const balancedScore = (ev: BoxEvaluation): number => {
    const rawMat =
      effectiveObjective === 'cardboard-mass'
        ? ev.estimatedCardboardMassG
        : ev.externalSurfaceAreaCm2;
    // Material savings efficiency (higher is lower cardboard usage, weight 0.55)
    const materialEfficiency = maxMat > minMat ? 1 - (rawMat - minMat) / matSpan : 1;
    // Snugness / low wasted void (weight 0.28)
    const fitEfficiency = Math.min(1, Math.max(0, (ev.spaceUtilizationPct ?? 0) / 100));
    // Structural protection suitability (weight 0.17)
    const strengthRank = MATERIAL_STRENGTH_RANK[ev.box.materialType];
    const protectionScore = product.fragile || productWeightG >= 2000
      ? strengthRank >= 3
        ? 1
        : strengthRank === 2
          ? 0.65
          : 0.25
      : strengthRank >= 2
        ? 1
        : 0.85;
    return materialEfficiency * 0.55 + fitEfficiency * 0.28 + protectionScore * 0.17;
  };

  // Rank suitable candidates according to Decision Mode, inventory coverage, and objective
  suitable.sort((a, b) => {
    // Prevent recommending a box that exceeds available stock when a full-stock box exists
    const aHasStock = a.box.availableQty === null || a.box.availableQty >= safeOrderQty;
    const bHasStock = b.box.availableQty === null || b.box.availableQty >= safeOrderQty;
    if (aHasStock !== bHasStock) {
      return aHasStock ? -1 : 1;
    }

    if (settings.decisionMode === 'max-protection') {
      const tierA = Math.min(3, MATERIAL_STRENGTH_RANK[a.box.materialType]);
      const tierB = Math.min(3, MATERIAL_STRENGTH_RANK[b.box.materialType]);
      if (tierB !== tierA) return tierB - tierA;
    }

    if (settings.decisionMode === 'balanced' && suitable.length > 1) {
      const scoreDiff = balancedScore(b) - balancedScore(a);
      if (Math.abs(scoreDiff) > 0.015) {
        return scoreDiff;
      }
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
  // within reasonable material overhead (<= 1.45x of smallest suitable full-stock option), promote it first.
  if (settings.preferReusable && suitable.length > 1) {
    const pool = suitable.some((s) => s.box.availableQty === null || s.box.availableQty >= safeOrderQty)
      ? suitable.filter((s) => s.box.availableQty === null || s.box.availableQty >= safeOrderQty)
      : suitable;
    const minArea = Math.min(...pool.map((s) => s.externalSurfaceAreaCm2));
    const reusableIdx = suitable.findIndex(
      (s) =>
        s.box.isReusable &&
        (s.box.availableQty === null || s.box.availableQty >= safeOrderQty || pool === suitable) &&
        (s.box.condition ?? 'good') !== 'damaged' &&
        (s.box.condition ?? 'good') !== 'contaminated' &&
        s.externalSurfaceAreaCm2 <= minArea * 1.45
    );
    if (reusableIdx > 0) {
      const [reusablePick] = suitable.splice(reusableIdx, 1);
      suitable.unshift(reusablePick);
    }
  }

  const requiredEnvelopeVolCm3 = calcVolumeCm3(requiredEnvelopeMm);
  const rejectedRankTier = (ev: BoxEvaluation): number => {
    if (ev.rejectionReason?.includes('Invalid')) return 3;
    const cond = ev.box.condition ?? 'good';
    if (cond === 'damaged' || cond === 'contaminated') return 2;
    if (ev.rejectionReason?.includes('Out of stock')) return 1;
    return 0;
  };
  rejected.sort((a, b) => {
    const tierDiff = rejectedRankTier(a) - rejectedRankTier(b);
    if (tierDiff !== 0) return tierDiff;
    const defA = a.closestDeficitMm ?? 0;
    const defB = b.closestDeficitMm ?? 0;
    if (Math.abs(defA - defB) > 0.5) return defA - defB;
    return (
      Math.abs(a.internalVolumeCm3 - requiredEnvelopeVolCm3) -
      Math.abs(b.internalVolumeCm3 - requiredEnvelopeVolCm3)
    );
  });

  let recommended: BoxEvaluation | null = null;
  if (suitable.length > 0) {
    suitable[0] = { ...suitable[0], status: 'recommended' };
    recommended = suitable[0];
  }

  const orderedEvaluations = [...suitable, ...rejected];
  const alternatives = buildSmartAlternatives(
    suitable,
    recommended,
    product,
    safeOrderQty,
    rejected,
    minimumNeededInternalMm
  );

  let baseline: BoxEvaluation | null = null;
  if (baselineBoxId) {
    baseline = orderedEvaluations.find((e) => e.box.id === baselineBoxId) ?? null;
  }

  const comparison =
    recommended && baseline ? buildComparison(baseline, recommended, productVolumeCm3) : null;

  const explanation = buildExplanation(
    product,
    clearancePerSideMm,
    recommended,
    suitable.length,
    rejected.length,
    comparison,
    settings
  );

  const alerts = buildSmartAlerts(
    product,
    productDimsMm,
    productWeightG,
    productVolumeCm3,
    clearancePerSideMm,
    recommended,
    suitable,
    rejected,
    baseline,
    minimumNeededInternalMm,
    safeOrderQty,
    settings
  );

  const structuredExplanation = buildStructuredExplanation(
    product,
    clearancePerSideMm,
    recommended,
    alternatives,
    suitable.length,
    rejected.length,
    safeOrderQty,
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
    alerts,
    structuredExplanation,
    baseline,
    comparison,
    explanation,
    minimumNeededInternalMm,
    inputAudit: buildInputAudit(orderedEvaluations),
  };
}

export interface WhatIfSimulationResult {
  simulatedResult: OptimizationResult;
  whatIfEval: BoxEvaluation | null;
  whatIfRank: number | null;
  suitableCount: number;
}

/**
 * Evaluates a hypothetical What-If box alongside the existing packaging library.
 */
export function runWhatIfSimulation(
  product: ProductSpec,
  boxes: BoxOption[],
  settings: OptimizationSettings,
  whatIfBox: BoxOption,
  baselineBoxId?: string | null,
  orderQty = 1
): WhatIfSimulationResult {
  const combined = [whatIfBox, ...boxes.filter((b) => b.id !== whatIfBox.id)];
  const simulatedResult = optimizePackaging(
    product,
    combined,
    settings,
    baselineBoxId,
    orderQty
  );
  const whatIfEval =
    simulatedResult.evaluations.find((e) => e.box.id === whatIfBox.id) ?? null;
  const suitableList = simulatedResult.evaluations.filter(
    (e) => e.status === 'recommended' || e.status === 'suitable'
  );
  const rankIdx = suitableList.findIndex((e) => e.box.id === whatIfBox.id);

  return {
    simulatedResult,
    whatIfEval,
    whatIfRank: rankIdx >= 0 ? rankIdx + 1 : null,
    suitableCount: suitableList.length,
  };
}

export interface WorkflowEvaluationResult {
  ready: boolean;
  errorMessage: string | null;
  optimization: OptimizationResult;
}

/**
 * Executes the full packaging optimization workflow for the user-selected product,
 * selected available boxes, and optional original baseline box from the library.
 */
export function evaluatePackagingWorkflow(
  product: ProductSpec,
  selectedAvailableBoxes: BoxOption[],
  allBoxes: BoxOption[],
  settings: OptimizationSettings,
  baselineBoxId?: string | null,
  orderQty = 1
): WorkflowEvaluationResult {
  const productErrors = validateProduct(product);
  if (productErrors.length > 0) {
    const emptyRes = optimizePackaging(product, [], settings, null, orderQty);
    return {
      ready: false,
      errorMessage: productErrors[0],
      optimization: emptyRes,
    };
  }

  if (selectedAvailableBoxes.length === 0) {
    const emptyRes = optimizePackaging(product, [], settings, null, orderQty);
    return {
      ready: false,
      errorMessage: 'Select or add at least one available box in Step 2.',
      optimization: emptyRes,
    };
  }

  const primary = optimizePackaging(
    product,
    selectedAvailableBoxes,
    settings,
    baselineBoxId || null,
    orderQty
  );

  // If the original baseline box was unchecked from shipping availability, still evaluate it for comparison only.
  if (primary.valid && baselineBoxId && !primary.baseline) {
    const baseBox = allBoxes.find((b) => b.id === baselineBoxId);
    if (baseBox) {
      const baseEval = optimizePackaging(
        product,
        [baseBox],
        settings,
        baseBox.id,
        orderQty
      ).baseline;
      if (baseEval) {
        if (!primary.recommended) {
          return {
            ready: true,
            errorMessage: null,
            optimization: { ...primary, baseline: baseEval },
          };
        }
          return {
            ready: true,
            errorMessage: null,
            optimization: {
              ...primary,
              baseline: baseEval,
              comparison: buildComparison(baseEval, primary.recommended, primary.productVolumeCm3),
            },
          };
      }
    }
  }

  return {
    ready: true,
    errorMessage: null,
    optimization: primary,
  };
}

export interface AllocationApplyResult {
  updatedBoxes: BoxOption[];
  appliedDeductions: AllocationDeduction[];
  skippedCount: number;
}

/**
 * Safely applies inventory deductions to a target box pool (demo or regular inventory)
 * without allowing negative quantities or mutating mismatched box IDs.
 */
export function applyAllocationDeductions(
  pool: BoxOption[],
  deductions: AllocationDeduction[]
): AllocationApplyResult {
  const requestedById = new Map<string, number>();
  let skippedCount = 0;

  for (const d of deductions) {
    const qty = typeof d.qty === 'number' && Number.isFinite(d.qty) ? Math.floor(d.qty) : 0;
    if (!d.boxId || qty <= 0) {
      skippedCount += 1;
      continue;
    }
    requestedById.set(d.boxId, (requestedById.get(d.boxId) ?? 0) + qty);
  }

  const appliedDeductions: AllocationDeduction[] = [];
  const boxIdSet = new Set(pool.map((b) => b.id));
  for (const [id] of requestedById.entries()) {
    if (!boxIdSet.has(id)) skippedCount += 1;
  }

  const updatedBoxes = pool.map((b) => {
    const reqQty = requestedById.get(b.id);
    if (!reqQty) return b;
    if (b.availableQty === null) {
      skippedCount += 1;
      return b;
    }
    const safeAvailable = Math.max(0, Math.floor(b.availableQty));
    const actualDeducted = Math.min(safeAvailable, reqQty);
    if (actualDeducted <= 0) {
      skippedCount += 1;
      return b;
    }
    appliedDeductions.push({
      boxId: b.id,
      boxName: b.name,
      qty: actualDeducted,
    });
    return {
      ...b,
      availableQty: safeAvailable - actualDeducted,
    };
  });

  return { updatedBoxes, appliedDeductions, skippedCount };
}

/**
 * Restores previously applied allocation deductions cleanly onto the owning box pool.
 */
export function restoreAllocationDeductions(
  pool: BoxOption[],
  deductions: AllocationDeduction[]
): BoxOption[] {
  const restoreMap = new Map<string, number>();
  for (const d of deductions) {
    const qty = typeof d.qty === 'number' && Number.isFinite(d.qty) ? Math.floor(d.qty) : 0;
    if (d.boxId && qty > 0) {
      restoreMap.set(d.boxId, (restoreMap.get(d.boxId) ?? 0) + qty);
    }
  }
  return pool.map((b) => {
    const restore = restoreMap.get(b.id);
    if (!restore || b.availableQty === null) return b;
    return { ...b, availableQty: Math.max(0, Math.floor(b.availableQty)) + restore };
  });
}
