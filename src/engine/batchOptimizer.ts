import {
  BatchItemInput,
  BatchItemResult,
  BatchOptimizationResult,
  BoxEvaluation,
  BoxOption,
  InventoryShortageInfo,
  OptimizationSettings,
  ProductGroup,
} from '../types/packaging';
import { optimizePackaging } from './optimizer';
import { formatArea, formatMass, formatVolume } from './units';
import { SECURITY_LIMITS, finiteInRange, sanitizeCsvCell, sanitizeText } from '../security/sanitize';

function getRemainingStock(stockMap: Map<string, number | null>, boxId: string): number {
  const val = stockMap.get(boxId);
  if (val === undefined || val === null) return Number.MAX_SAFE_INTEGER;
  return Math.max(0, val);
}

function consumeStock(stockMap: Map<string, number | null>, boxId: string, qty: number): void {
  const val = stockMap.get(boxId);
  if (val === undefined || val === null) return;
  stockMap.set(boxId, Math.max(0, val - qty));
}

/**
 * Finds the best safe alternative box from remaining inventory when the primary box runs short.
 */
function findInventoryFallback(
  suitableEvaluations: BoxEvaluation[],
  excludeBoxId: string,
  stockMap: Map<string, number | null>
): BoxEvaluation | null {
  const candidates = suitableEvaluations.filter(
    (ev) => ev.box.id !== excludeBoxId && getRemainingStock(stockMap, ev.box.id) > 0
  );
  if (candidates.length === 0) return null;

  candidates.sort((a, b) => a.externalSurfaceAreaCm2 - b.externalSurfaceAreaCm2);
  return candidates[0];
}

/**
 * Runs multi-product & batch-repeat optimization with shared inventory tracking,
 * shortage detection, safe fallback allocation, and smart product grouping.
 */
export function runBatchOptimization(
  inputs: BatchItemInput[],
  boxes: BoxOption[],
  settings: OptimizationSettings
): BatchOptimizationResult {
  const stockMap = new Map<string, number | null>();
  for (const b of boxes) {
    stockMap.set(b.id, b.availableQty === null ? null : Math.max(0, b.availableQty));
  }

  const items: BatchItemResult[] = [];
  const shortagesMap = new Map<string, InventoryShortageInfo>();

  let totalOrders = 0;
  let reusableUnitsUsed = 0;
  let newUnitsUsed = 0;
  let totalBaselineAreaCm2 = 0;
  let totalOptimizedAreaCm2 = 0;
  let totalBaselineMassG = 0;
  let totalOptimizedMassG = 0;
  let totalBaselineVolumeCm3 = 0;
  let totalOptimizedVolumeCm3 = 0;
  let emptyVoidReducedCm3 = 0;

  for (const rawInput of inputs) {
    const qty = Math.floor(
      finiteInRange(rawInput.orderQty, 1, SECURITY_LIMITS.MAX_QUANTITY, 1)
    );
    const input = { ...rawInput, orderQty: qty };
    const optimization = optimizePackaging(
      input.product,
      boxes,
      settings,
      input.baselineBoxId || null,
      qty
    );

    if (!optimization.valid || !optimization.recommended) {
      items.push({
        input,
        optimization,
        primaryBox: null,
        fulfilledByPrimaryQty: 0,
        shortfallQty: qty,
        fallbackBox: null,
        fallbackQty: 0,
        reusableUnitsUsed: 0,
        newUnitsUsed: 0,
        baselineAreaTotalCm2: 0,
        optimizedAreaTotalCm2: 0,
        baselineMassTotalG: 0,
        optimizedMassTotalG: 0,
        baselineVolumeTotalCm3: 0,
        optimizedVolumeTotalCm3: 0,
        emptyVoidReducedTotalCm3: 0,
        shortage: null,
      });
      continue;
    }

    const primaryBox = optimization.recommended;
    const baselineBox = optimization.baseline ?? primaryBox;
    const suitableList = optimization.evaluations.filter(
      (e) => e.status === 'recommended' || e.status === 'suitable'
    );

    const availablePrimary = getRemainingStock(stockMap, primaryBox.box.id);
    const fulfilledByPrimaryQty = Math.min(qty, availablePrimary);
    consumeStock(stockMap, primaryBox.box.id, fulfilledByPrimaryQty);

    const shortfallQty = Math.max(0, qty - fulfilledByPrimaryQty);
    let fallbackBox: BoxEvaluation | null = null;
    let fallbackQty = 0;
    let shortage: InventoryShortageInfo | null = null;

    if (shortfallQty > 0) {
      fallbackBox = findInventoryFallback(suitableList, primaryBox.box.id, stockMap);
      if (fallbackBox) {
        const availFallback = getRemainingStock(stockMap, fallbackBox.box.id);
        fallbackQty = Math.min(shortfallQty, availFallback);
        consumeStock(stockMap, fallbackBox.box.id, fallbackQty);
      }

      const additionalAreaPerUnitCm2 = fallbackBox
        ? fallbackBox.externalSurfaceAreaCm2 - primaryBox.externalSurfaceAreaCm2
        : 0;
      const additionalMassPerUnitG = fallbackBox
        ? fallbackBox.estimatedCardboardMassG - primaryBox.estimatedCardboardMassG
        : 0;

      shortage = {
        boxId: primaryBox.box.id,
        boxName: primaryBox.box.name,
        requiredQty: qty,
        availableQty: availablePrimary === Number.MAX_SAFE_INTEGER ? qty : availablePrimary,
        shortfallQty,
        alternativeBox: fallbackBox,
        additionalAreaPerUnitCm2,
        additionalMassPerUnitG,
      };

      const existingShortage = shortagesMap.get(primaryBox.box.id);
      if (existingShortage) {
        existingShortage.requiredQty += qty;
        existingShortage.shortfallQty += shortfallQty;
        if (!existingShortage.alternativeBox && fallbackBox) {
          existingShortage.alternativeBox = fallbackBox;
          existingShortage.additionalAreaPerUnitCm2 = additionalAreaPerUnitCm2;
          existingShortage.additionalMassPerUnitG = additionalMassPerUnitG;
        }
      } else {
        shortagesMap.set(primaryBox.box.id, { ...shortage });
      }
    }

    const itemReusable =
      (primaryBox.box.isReusable ? fulfilledByPrimaryQty : 0) +
      (fallbackBox?.box.isReusable ? fallbackQty : 0);
    const itemNew =
      (!primaryBox.box.isReusable ? fulfilledByPrimaryQty : 0) +
      (fallbackBox && !fallbackBox.box.isReusable ? fallbackQty : 0);

    // Unfulfilled units (if even fallback ran out) still estimate against primary box footprint for planning,
    // while shortage alert explicitly warns the user.
    const unfulfilledQty = Math.max(0, shortfallQty - fallbackQty);
    const effectivePrimaryPlanningQty = fulfilledByPrimaryQty + unfulfilledQty;

    const baselineAreaTotalCm2 = baselineBox.externalSurfaceAreaCm2 * qty;
    const optimizedAreaTotalCm2 =
      primaryBox.externalSurfaceAreaCm2 * effectivePrimaryPlanningQty +
      (fallbackBox ? fallbackBox.externalSurfaceAreaCm2 * fallbackQty : 0);

    const baselineMassTotalG = baselineBox.estimatedCardboardMassG * qty;
    const optimizedMassTotalG =
      primaryBox.estimatedCardboardMassG * effectivePrimaryPlanningQty +
      (fallbackBox ? fallbackBox.estimatedCardboardMassG * fallbackQty : 0);

    const baselineVolumeTotalCm3 = baselineBox.internalVolumeCm3 * qty;
    const optimizedVolumeTotalCm3 =
      primaryBox.internalVolumeCm3 * effectivePrimaryPlanningQty +
      (fallbackBox ? fallbackBox.internalVolumeCm3 * fallbackQty : 0);

    const baseVoidUnit = baselineBox.emptyVoidVolumeCm3 ?? baselineBox.internalVolumeCm3;
    const primVoidUnit = primaryBox.emptyVoidVolumeCm3 ?? primaryBox.internalVolumeCm3;
    const fallVoidUnit = fallbackBox?.emptyVoidVolumeCm3 ?? fallbackBox?.internalVolumeCm3 ?? primVoidUnit;
    const itemVoidReduced =
      baseVoidUnit * qty -
      (primVoidUnit * effectivePrimaryPlanningQty + fallVoidUnit * fallbackQty);

    totalOrders += qty;
    reusableUnitsUsed += itemReusable;
    newUnitsUsed += itemNew;
    totalBaselineAreaCm2 += baselineAreaTotalCm2;
    totalOptimizedAreaCm2 += optimizedAreaTotalCm2;
    totalBaselineMassG += baselineMassTotalG;
    totalOptimizedMassG += optimizedMassTotalG;
    totalBaselineVolumeCm3 += baselineVolumeTotalCm3;
    totalOptimizedVolumeCm3 += optimizedVolumeTotalCm3;
    emptyVoidReducedCm3 += itemVoidReduced;

    items.push({
      input,
      optimization,
      primaryBox,
      fulfilledByPrimaryQty,
      shortfallQty,
      fallbackBox,
      fallbackQty,
      reusableUnitsUsed: itemReusable,
      newUnitsUsed: itemNew,
      baselineAreaTotalCm2,
      optimizedAreaTotalCm2,
      baselineMassTotalG,
      optimizedMassTotalG,
      baselineVolumeTotalCm3,
      optimizedVolumeTotalCm3,
      emptyVoidReducedTotalCm3: itemVoidReduced,
      shortage,
    });
  }

  // Smart Product Grouping: group products that share the same recommended box and protection tier
  const groupMap = new Map<string, ProductGroup>();
  for (const item of items) {
    if (!item.primaryBox) continue;
    const key = `${item.primaryBox.box.id}__${item.input.product.fragile ? 'fragile' : 'std'}`;
    const existing = groupMap.get(key);
    const savedArea = item.baselineAreaTotalCm2 - item.optimizedAreaTotalCm2;
    const savedMass = item.baselineMassTotalG - item.optimizedMassTotalG;

    if (existing) {
      existing.totalOrders += item.input.orderQty;
      existing.itemIds.push(item.input.id);
      existing.combinedAreaSavedCm2 += savedArea;
      existing.combinedMassSavedG += savedMass;
    } else {
      groupMap.set(key, {
        groupId: key,
        label: `${item.primaryBox.box.name} (${item.input.product.fragile ? 'Fragile Protection' : 'Standard Fit'})`,
        boxId: item.primaryBox.box.id,
        boxName: item.primaryBox.box.name,
        fragile: item.input.product.fragile,
        isReusable: Boolean(item.primaryBox.box.isReusable),
        totalOrders: item.input.orderQty,
        itemIds: [item.input.id],
        combinedAreaSavedCm2: savedArea,
        combinedMassSavedG: savedMass,
      });
    }
  }

  const areaSavedCm2 = totalBaselineAreaCm2 - totalOptimizedAreaCm2;
  const areaSavedPct =
    totalBaselineAreaCm2 > 0 ? (areaSavedCm2 / totalBaselineAreaCm2) * 100 : 0;

  const massSavedG = totalBaselineMassG - totalOptimizedMassG;
  const massSavedPct =
    totalBaselineMassG > 0 ? (massSavedG / totalBaselineMassG) * 100 : 0;

  const volumeReducedCm3 = totalBaselineVolumeCm3 - totalOptimizedVolumeCm3;
  const volumeReducedPct =
    totalBaselineVolumeCm3 > 0 ? (volumeReducedCm3 / totalBaselineVolumeCm3) * 100 : 0;

  return {
    items,
    groups: Array.from(groupMap.values()),
    shortages: Array.from(shortagesMap.values()),
    totalOrders,
    reusableUnitsUsed,
    newUnitsUsed,
    totalBaselineAreaCm2,
    totalOptimizedAreaCm2,
    areaSavedCm2,
    areaSavedPct,
    totalBaselineMassG,
    totalOptimizedMassG,
    massSavedG,
    massSavedPct,
    totalBaselineVolumeCm3,
    totalOptimizedVolumeCm3,
    volumeReducedCm3,
    volumeReducedPct,
    emptyVoidReducedCm3,
  };
}

export function generateBatchCsv(
  batch: BatchOptimizationResult,
  settings: OptimizationSettings
): string {
  const headers = [
    'Product',
    'Fragile',
    'Order Qty',
    'Optimization Mode',
    'Recommended Box',
    'Reusable Packaging',
    'Fulfilled Primary Qty',
    'Fallback Box',
    'Fallback Qty',
    'Shortfall Unfulfilled',
    'Baseline Cardboard Area (cm2)',
    'Optimized Cardboard Area (cm2)',
    'Estimated Material Saved (cm2)',
    'Estimated Mass Saved (g)',
    'Volume Reduced (cm3)',
  ];

  const rows = batch.items.map((item) => {
    const p = item.input.product;
    const unfulfilled = Math.max(0, item.shortfallQty - item.fallbackQty);
    return [
      sanitizeCsvCell(p.name),
      p.fragile ? 'Yes' : 'No',
      item.input.orderQty,
      sanitizeCsvCell(settings.decisionMode),
      sanitizeCsvCell(item.primaryBox?.box.name ?? 'No Suitable Box'),
      item.primaryBox?.box.isReusable ? 'Yes' : 'No',
      item.fulfilledByPrimaryQty,
      sanitizeCsvCell(item.fallbackBox?.box.name ?? 'None'),
      item.fallbackQty,
      unfulfilled,
      Math.round(item.baselineAreaTotalCm2),
      Math.round(item.optimizedAreaTotalCm2),
      Math.round(item.baselineAreaTotalCm2 - item.optimizedAreaTotalCm2),
      Math.round(item.baselineMassTotalG - item.optimizedMassTotalG),
      Math.round(item.baselineVolumeTotalCm3 - item.optimizedVolumeTotalCm3),
    ].join(',');
  });

  const summaryRow = [
    '"TOTAL (SIMULATED ESTIMATE)"',
    '',
    batch.totalOrders,
    settings.decisionMode,
    '',
    `"${batch.reusableUnitsUsed} reusable / ${batch.newUnitsUsed} new"`,
    '',
    '',
    '',
    '',
    Math.round(batch.totalBaselineAreaCm2),
    Math.round(batch.totalOptimizedAreaCm2),
    Math.round(batch.areaSavedCm2),
    Math.round(batch.massSavedG),
    Math.round(batch.volumeReducedCm3),
  ].join(',');

  return [headers.join(','), ...rows, summaryRow].join('\n');
}

export function generateBatchSummaryText(
  batch: BatchOptimizationResult,
  settings: OptimizationSettings
): string {
  const modeLabels: Record<OptimizationSettings['decisionMode'], string> = {
    balanced: 'Balanced Optimization',
    'material-savings': 'Maximum Material Savings',
    'max-protection': 'Maximum Product Protection',
  };

  const lines = [
    `PackLess — Packaging Optimization Plan (${new Date().toISOString().slice(0, 10)})`,
    `==================================================================`,
    `Optimization Mode: ${modeLabels[settings.decisionMode]}`,
    `Prefer Reusable Packaging: ${settings.preferReusable ? 'Yes' : 'No'}`,
    `Total Orders Planned: ${batch.totalOrders.toLocaleString()}`,
    `Packaging Mix: ${batch.reusableUnitsUsed} reusable units, ${batch.newUnitsUsed} new units`,
    `Estimated Cardboard Area Saved: ${formatArea(batch.areaSavedCm2)} (${batch.areaSavedPct.toFixed(1)}%)`,
    `Estimated Cardboard Mass Saved: ${formatMass(batch.massSavedG)} (${batch.massSavedPct.toFixed(1)}%)`,
    `Estimated Box Volume Reduced:   ${formatVolume(batch.volumeReducedCm3)} (${batch.volumeReducedPct.toFixed(1)}%)`,
    ``,
    `Product Breakdown:`,
    ...batch.items.map((item) => {
      const prodName = sanitizeText(item.input.product.name, SECURITY_LIMITS.MAX_NAME_LENGTH);
      const boxName = sanitizeText(
        item.primaryBox?.box.name ?? 'No Suitable Box',
        SECURITY_LIMITS.MAX_NAME_LENGTH
      );
      const reuseTag = item.primaryBox?.box.isReusable ? ' [Reusable]' : '';
      const fallbackNote = item.fallbackBox
        ? ` (+ ${item.fallbackQty} in fallback: ${sanitizeText(item.fallbackBox.box.name, SECURITY_LIMITS.MAX_NAME_LENGTH)})`
        : '';
      return `- ${prodName} × ${item.input.orderQty}: ${boxName}${reuseTag}${fallbackNote} | Saved ${formatArea(item.baselineAreaTotalCm2 - item.optimizedAreaTotalCm2)}`;
    }),
    ``,
    `Assumptions & Environmental Transparency:`,
    `- Clearance defaults: ${settings.nonFragileClearanceMm} mm/side (non-fragile), ${settings.fragileClearanceMm} mm/side (fragile), adjusted by mode.`,
    `- Cardboard surface area uses exterior box dimensions: 2 * (L*W + L*H + W*H).`,
    `- Packaging volume reduction does not equal cardboard savings 1:1; both are reported separately.`,
    `- All figures are simulated estimates; no unverified carbon-emission claims are included.`,
  ];

  return lines.join('\n');
}
