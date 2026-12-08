import {
  BatchBoxInventorySummary,
  BatchFallbackAllocation,
  BatchItemInput,
  BatchItemResult,
  BatchOptimizationResult,
  BoxEvaluation,
  BoxOption,
  InventoryShortageInfo,
  MaterialType,
  OptimizationSettings,
  ProductGroup,
  ShortageFallbackDetail,
} from '../types/packaging';
import { optimizePackaging, resolveDecisionModeParams } from './optimizer';
import { formatArea, formatMass, formatVolume } from './units';
import { SECURITY_LIMITS, finiteInRange, sanitizeCsvCell, sanitizeText } from '../security/sanitize';

const MATERIAL_STRENGTH_RANK: Record<MaterialType, number> = {
  'kraft-mailer': 1,
  'single-wall': 2,
  'double-wall': 3,
  'heavy-duty': 4,
};

function getRemainingStock(stockMap: Map<string, number | null>, boxId: string): number {
  const val = stockMap.get(boxId);
  if (val === undefined || val === null) return Number.MAX_SAFE_INTEGER;
  return Math.max(0, val);
}

function consumeStock(stockMap: Map<string, number | null>, boxId: string, qty: number): number {
  if (qty <= 0) return 0;
  const val = stockMap.get(boxId);
  if (val === undefined) return 0;
  if (val === null) return qty;
  const taken = Math.min(Math.max(0, val), qty);
  stockMap.set(boxId, Math.max(0, val - taken));
  return taken;
}

function compareFallbackCandidates(
  a: BoxEvaluation,
  b: BoxEvaluation,
  settings: OptimizationSettings,
  effectiveObjective: 'surface-area' | 'cardboard-mass'
): number {
  if (settings.preferReusable) {
    const aReus = Boolean(a.box.isReusable) && (a.box.condition ?? 'good') !== 'damaged' && (a.box.condition ?? 'good') !== 'contaminated';
    const bReus = Boolean(b.box.isReusable) && (b.box.condition ?? 'good') !== 'damaged' && (b.box.condition ?? 'good') !== 'contaminated';
    if (aReus !== bReus) {
      const aMat = effectiveObjective === 'cardboard-mass' ? a.estimatedCardboardMassG : a.externalSurfaceAreaCm2;
      const bMat = effectiveObjective === 'cardboard-mass' ? b.estimatedCardboardMassG : b.externalSurfaceAreaCm2;
      if (aReus && aMat <= bMat * 1.45) return -1;
      if (bReus && bMat <= aMat * 1.45) return 1;
    }
  }

  if (settings.decisionMode === 'max-protection') {
    const tierA = Math.min(3, MATERIAL_STRENGTH_RANK[a.box.materialType]);
    const tierB = Math.min(3, MATERIAL_STRENGTH_RANK[b.box.materialType]);
    if (tierB !== tierA) return tierB - tierA;
  }

  const metricA =
    effectiveObjective === 'cardboard-mass'
      ? a.estimatedCardboardMassG
      : a.externalSurfaceAreaCm2;
  const metricB =
    effectiveObjective === 'cardboard-mass'
      ? b.estimatedCardboardMassG
      : b.externalSurfaceAreaCm2;

  if (Math.abs(metricA - metricB) > 0.5) {
    return metricA - metricB;
  }
  return a.internalVolumeCm3 - b.internalVolumeCm3;
}

/**
 * Allocates remaining shortfall across suitable fallback boxes:
 * 1. Prefers a single suitable box with enough stock to fulfill the entire remaining quantity.
 * 2. Otherwise allocates safely across multiple suitable boxes up to their remaining stock.
 */
function allocateFallbackBoxes(
  suitableEvaluations: BoxEvaluation[],
  excludeBoxId: string,
  shortfallQty: number,
  stockMap: Map<string, number | null>,
  settings: OptimizationSettings,
  effectiveObjective: 'surface-area' | 'cardboard-mass'
): {
  allocations: BatchFallbackAllocation[];
  totalFallbackQty: number;
  unfulfilledQty: number;
} {
  if (shortfallQty <= 0) {
    return { allocations: [], totalFallbackQty: 0, unfulfilledQty: 0 };
  }

  const candidates = suitableEvaluations.filter(
    (ev) => ev.box.id !== excludeBoxId && getRemainingStock(stockMap, ev.box.id) > 0
  );
  if (candidates.length === 0) {
    return { allocations: [], totalFallbackQty: 0, unfulfilledQty: shortfallQty };
  }

  // 1. Prefer any suitable box that can fulfill the entire remaining shortfall cleanly
  const fullFulfillmentCandidates = candidates
    .filter((ev) => getRemainingStock(stockMap, ev.box.id) >= shortfallQty)
    .sort((a, b) => compareFallbackCandidates(a, b, settings, effectiveObjective));

  if (fullFulfillmentCandidates.length > 0) {
    const winner = fullFulfillmentCandidates[0];
    const taken = consumeStock(stockMap, winner.box.id, shortfallQty);
    return {
      allocations: taken > 0 ? [{ box: winner, qty: taken }] : [],
      totalFallbackQty: taken,
      unfulfilledQty: Math.max(0, shortfallQty - taken),
    };
  }

  // 2. Otherwise spread across multiple suitable boxes without exceeding stock
  const ordered = [...candidates].sort((a, b) => {
    const priDiff = compareFallbackCandidates(a, b, settings, effectiveObjective);
    if (priDiff !== 0) return priDiff;
    return getRemainingStock(stockMap, b.box.id) - getRemainingStock(stockMap, a.box.id);
  });

  const allocations: BatchFallbackAllocation[] = [];
  let remaining = shortfallQty;
  for (const cand of ordered) {
    if (remaining <= 0) break;
    const avail = getRemainingStock(stockMap, cand.box.id);
    if (avail <= 0) continue;
    const take = Math.min(remaining, avail);
    const taken = consumeStock(stockMap, cand.box.id, take);
    if (taken > 0) {
      allocations.push({ box: cand, qty: taken });
      remaining -= taken;
    }
  }

  const totalFallbackQty = shortfallQty - remaining;
  return {
    allocations,
    totalFallbackQty,
    unfulfilledQty: Math.max(0, remaining),
  };
}

function compareStringsDeterministic(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/**
 * Deterministic allocation priority for batch items competing for shared inventory:
 * 1. Fragile products first (stricter protection & higher breakage risk).
 * 2. Keep-upright products next (stricter orientation constraint).
 * 3. Smaller order quantity first (maximizes completely fulfilled SKUs under scarcity).
 * 4. Stable identifier (`input.id`), then product name and dimensions for deterministic tie-breaking.
 */
function compareAllocationPriority(
  a: { input: BatchItemInput; qty: number },
  b: { input: BatchItemInput; qty: number }
): number {
  if (a.input.product.fragile !== b.input.product.fragile) {
    return a.input.product.fragile ? -1 : 1;
  }
  if (a.input.product.keepUpright !== b.input.product.keepUpright) {
    return a.input.product.keepUpright ? -1 : 1;
  }
  if (a.qty !== b.qty) {
    return a.qty - b.qty;
  }
  const idDiff = compareStringsDeterministic(a.input.id ?? '', b.input.id ?? '');
  if (idDiff !== 0) return idDiff;
  const nameDiff = compareStringsDeterministic(
    a.input.product.name ?? '',
    b.input.product.name ?? ''
  );
  if (nameDiff !== 0) return nameDiff;
  if (a.input.product.length !== b.input.product.length) {
    return a.input.product.length - b.input.product.length;
  }
  if (a.input.product.width !== b.input.product.width) {
    return a.input.product.width - b.input.product.width;
  }
  return a.input.product.height - b.input.product.height;
}

/**
 * Runs multi-product & batch-repeat optimization with shared inventory tracking,
 * shortage detection, safe single/multi-box fallback allocation, and smart product grouping.
 */
export function runBatchOptimization(
  inputs: BatchItemInput[],
  boxes: BoxOption[],
  settings: OptimizationSettings
): BatchOptimizationResult {
  const initialStockMap = new Map<string, number | null>();
  const stockMap = new Map<string, number | null>();
  const boxNameMap = new Map<string, string>();

  const primaryDemandMap = new Map<string, number>();
  const primaryFulfilledMap = new Map<string, number>();
  const consumedByBoxMap = new Map<string, number>();
  const unfulfilledByPrimaryMap = new Map<string, number>();
  const fallbacksByPrimaryMap = new Map<string, ShortageFallbackDetail[]>();

  for (const b of boxes) {
    const init = b.availableQty === null ? null : Math.max(0, Math.floor(b.availableQty));
    initialStockMap.set(b.id, init);
    stockMap.set(b.id, init);
    boxNameMap.set(b.id, b.name);
  }

  interface PreparedBatchEntry {
    input: BatchItemInput;
    optimization: ReturnType<typeof optimizePackaging>;
    qty: number;
    isValid: boolean;
    primaryBox: BoxEvaluation | null;
    baselineBox: BoxEvaluation | null;
    suitableList: BoxEvaluation[];
    effectiveObjective: 'surface-area' | 'cardboard-mass';
    availablePrimaryAtAllocation: number;
    fulfilledByPrimaryQty: number;
    shortfallQty: number;
    fallbackAllocations: BatchFallbackAllocation[];
    fallbackBox: BoxEvaluation | null;
    fallbackQty: number;
    unfulfilledQty: number;
  }

  const prepared: PreparedBatchEntry[] = [];
  let totalOrders = 0;
  let fulfilledOrders = 0;
  let unfulfilledOrders = 0;
  let invalidItemCount = 0;
  let reusableUnitsUsed = 0;
  let newUnitsUsed = 0;
  let totalBaselineAreaCm2 = 0;
  let totalOptimizedAreaCm2 = 0;
  let totalBaselineMassG = 0;
  let totalOptimizedMassG = 0;
  let totalBaselineVolumeCm3 = 0;
  let totalOptimizedVolumeCm3 = 0;
  let emptyVoidReducedCm3 = 0;

  // In multi-product batches, select each product's true structural/material primary box (qty = 1)
  // so partial primary stock isn't skipped in favor of another product's primary box before Pass 1 & 2.
  const primaryEvalQty = inputs.length > 1 ? 1 : undefined;

  // Pre-pass: Validate all inputs, run packaging fit/protection optimization, and collect primary demand.
  for (const rawInput of inputs) {
    const rawQtyFinite =
      typeof rawInput.orderQty === 'number' && Number.isFinite(rawInput.orderQty);
    const hasPositiveQty = rawQtyFinite && rawInput.orderQty >= 1;
    const qty = hasPositiveQty
      ? Math.floor(finiteInRange(rawInput.orderQty, 1, SECURITY_LIMITS.MAX_QUANTITY, 1))
      : 0;

    const input = { ...rawInput, orderQty: qty };
    const optimization = optimizePackaging(
      input.product,
      boxes,
      settings,
      input.baselineBoxId || null,
      primaryEvalQty ?? Math.max(1, qty)
    );

    if (!optimization.valid || !hasPositiveQty) {
      invalidItemCount += 1;
      prepared.push({
        input,
        optimization,
        qty: 0,
        isValid: false,
        primaryBox: null,
        baselineBox: null,
        suitableList: [],
        effectiveObjective: 'surface-area',
        availablePrimaryAtAllocation: 0,
        fulfilledByPrimaryQty: 0,
        shortfallQty: 0,
        fallbackAllocations: [],
        fallbackBox: null,
        fallbackQty: 0,
        unfulfilledQty: 0,
      });
      continue;
    }

    // Valid product & valid order quantity, even when NO suitable box fits -> count in totalOrders and unfulfilledOrders
    totalOrders += qty;

    if (!optimization.recommended) {
      unfulfilledOrders += qty;
      prepared.push({
        input,
        optimization,
        qty,
        isValid: true,
        primaryBox: null,
        baselineBox: null,
        suitableList: [],
        effectiveObjective: 'surface-area',
        availablePrimaryAtAllocation: 0,
        fulfilledByPrimaryQty: 0,
        shortfallQty: qty,
        fallbackAllocations: [],
        fallbackBox: null,
        fallbackQty: 0,
        unfulfilledQty: qty,
      });
      continue;
    }

    const primaryBox = optimization.recommended;
    const baselineBox = optimization.baseline ?? primaryBox;
    const suitableList = optimization.evaluations.filter(
      (e) => e.status === 'recommended' || e.status === 'suitable'
    );
    const { effectiveObjective } = resolveDecisionModeParams(input.product, settings);

    primaryDemandMap.set(
      primaryBox.box.id,
      (primaryDemandMap.get(primaryBox.box.id) ?? 0) + qty
    );

    prepared.push({
      input,
      optimization,
      qty,
      isValid: true,
      primaryBox,
      baselineBox,
      suitableList,
      effectiveObjective,
      availablePrimaryAtAllocation: 0,
      fulfilledByPrimaryQty: 0,
      shortfallQty: 0,
      fallbackAllocations: [],
      fallbackBox: null,
      fallbackQty: 0,
      unfulfilledQty: 0,
    });
  }

  // Order valid items by explicit deterministic allocation priority so shared-stock primary
  // and fallback allocations never depend on product input order.
  const prioritizedEntries = prepared
    .filter((entry) => entry.isValid && entry.primaryBox !== null)
    .sort(compareAllocationPriority);

  // Pass 1: Allocate all valid primary recommendations first so later products' primary stock is protected
  // before any fallback allocation consumes surplus inventory.
  for (const entry of prioritizedEntries) {
    const primaryId = entry.primaryBox!.box.id;
    const availablePrimary = getRemainingStock(stockMap, primaryId);
    const wantedPrimary = Math.min(entry.qty, availablePrimary);
    const fulfilledByPrimaryQty = consumeStock(stockMap, primaryId, wantedPrimary);

    entry.availablePrimaryAtAllocation = availablePrimary;
    entry.fulfilledByPrimaryQty = fulfilledByPrimaryQty;
    entry.shortfallQty = Math.max(0, entry.qty - fulfilledByPrimaryQty);
    entry.unfulfilledQty = entry.shortfallQty;

    primaryFulfilledMap.set(
      primaryId,
      (primaryFulfilledMap.get(primaryId) ?? 0) + fulfilledByPrimaryQty
    );
    consumedByBoxMap.set(
      primaryId,
      (consumedByBoxMap.get(primaryId) ?? 0) + fulfilledByPrimaryQty
    );
  }

  // Pass 2: Allocate fallback boxes in the same deterministic priority order strictly from surplus left after Pass 1.
  for (const entry of prioritizedEntries) {
    if (entry.shortfallQty <= 0) continue;
    const primaryBox = entry.primaryBox!;

    const fallbackRes = allocateFallbackBoxes(
      entry.suitableList,
      primaryBox.box.id,
      entry.shortfallQty,
      stockMap,
      settings,
      entry.effectiveObjective
    );
    entry.fallbackAllocations = fallbackRes.allocations;
    entry.fallbackQty = fallbackRes.totalFallbackQty;
    entry.unfulfilledQty = fallbackRes.unfulfilledQty;
    entry.fallbackBox = fallbackRes.allocations[0]?.box ?? null;

    for (const fa of entry.fallbackAllocations) {
      consumedByBoxMap.set(
        fa.box.box.id,
        (consumedByBoxMap.get(fa.box.box.id) ?? 0) + fa.qty
      );
    }

    if (entry.fallbackAllocations.length > 0) {
      const list = fallbacksByPrimaryMap.get(primaryBox.box.id) ?? [];
      for (const fa of entry.fallbackAllocations) {
        if (fa.qty <= 0) continue;
        const existingFb = list.find((item) => item.box.box.id === fa.box.box.id);
        if (existingFb) {
          existingFb.qty += fa.qty;
        } else {
          list.push({
            box: fa.box,
            qty: fa.qty,
            additionalAreaPerUnitCm2:
              fa.box.externalSurfaceAreaCm2 - primaryBox.externalSurfaceAreaCm2,
            additionalMassPerUnitG:
              fa.box.estimatedCardboardMassG - primaryBox.estimatedCardboardMassG,
          });
        }
      }
      fallbacksByPrimaryMap.set(primaryBox.box.id, list);
    }
    if (entry.unfulfilledQty > 0) {
      unfulfilledByPrimaryMap.set(
        primaryBox.box.id,
        (unfulfilledByPrimaryMap.get(primaryBox.box.id) ?? 0) + entry.unfulfilledQty
      );
    }
  }

  // Pass 3: Assemble final per-item results and reconciled savings strictly from fulfilled quantities.
  const items: BatchItemResult[] = [];
  for (const entry of prepared) {
    if (!entry.isValid || !entry.primaryBox || !entry.baselineBox) {
      items.push({
        input: entry.input,
        optimization: entry.optimization,
        primaryBox: null,
        fulfilledByPrimaryQty: 0,
        shortfallQty: entry.isValid ? entry.qty : 0,
        fallbackBox: null,
        fallbackQty: 0,
        fallbackAllocations: [],
        unfulfilledQty: entry.isValid ? entry.qty : 0,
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

    const {
      input,
      optimization,
      qty,
      primaryBox,
      baselineBox,
      availablePrimaryAtAllocation,
      fulfilledByPrimaryQty,
      shortfallQty,
      fallbackAllocations,
      fallbackBox,
      fallbackQty,
      unfulfilledQty,
    } = entry;

    const fulfilledItemTotal = fulfilledByPrimaryQty + fallbackQty;
    fulfilledOrders += fulfilledItemTotal;
    unfulfilledOrders += unfulfilledQty;

    const itemReusable =
      (primaryBox.box.isReusable ? fulfilledByPrimaryQty : 0) +
      fallbackAllocations.reduce(
        (sum, fa) => sum + (fa.box.box.isReusable ? fa.qty : 0),
        0
      );
    const itemNew =
      (!primaryBox.box.isReusable ? fulfilledByPrimaryQty : 0) +
      fallbackAllocations.reduce(
        (sum, fa) => sum + (!fa.box.box.isReusable ? fa.qty : 0),
        0
      );

    // Compute material usage and savings strictly from fulfilled allocations (never unfulfilled orders)
    const baselineAreaTotalCm2 = baselineBox.externalSurfaceAreaCm2 * fulfilledItemTotal;
    const optimizedAreaTotalCm2 =
      primaryBox.externalSurfaceAreaCm2 * fulfilledByPrimaryQty +
      fallbackAllocations.reduce((s, fa) => s + fa.box.externalSurfaceAreaCm2 * fa.qty, 0);

    const baselineMassTotalG = baselineBox.estimatedCardboardMassG * fulfilledItemTotal;
    const optimizedMassTotalG =
      primaryBox.estimatedCardboardMassG * fulfilledByPrimaryQty +
      fallbackAllocations.reduce((s, fa) => s + fa.box.estimatedCardboardMassG * fa.qty, 0);

    const baselineVolumeTotalCm3 = baselineBox.internalVolumeCm3 * fulfilledItemTotal;
    const optimizedVolumeTotalCm3 =
      primaryBox.internalVolumeCm3 * fulfilledByPrimaryQty +
      fallbackAllocations.reduce((s, fa) => s + fa.box.internalVolumeCm3 * fa.qty, 0);

    const baseVoidUnit = baselineBox.emptyVoidVolumeCm3 ?? baselineBox.internalVolumeCm3;
    const primVoidUnit = primaryBox.emptyVoidVolumeCm3 ?? primaryBox.internalVolumeCm3;
    const itemVoidReduced =
      baseVoidUnit * fulfilledItemTotal -
      (primVoidUnit * fulfilledByPrimaryQty +
        fallbackAllocations.reduce(
          (s, fa) => s + (fa.box.emptyVoidVolumeCm3 ?? fa.box.internalVolumeCm3) * fa.qty,
          0
        ));

    reusableUnitsUsed += itemReusable;
    newUnitsUsed += itemNew;
    totalBaselineAreaCm2 += baselineAreaTotalCm2;
    totalOptimizedAreaCm2 += optimizedAreaTotalCm2;
    totalBaselineMassG += baselineMassTotalG;
    totalOptimizedMassG += optimizedMassTotalG;
    totalBaselineVolumeCm3 += baselineVolumeTotalCm3;
    totalOptimizedVolumeCm3 += optimizedVolumeTotalCm3;
    emptyVoidReducedCm3 += itemVoidReduced;

    const primInitial = initialStockMap.get(primaryBox.box.id) ?? 0;
    const primConsumed = consumedByBoxMap.get(primaryBox.box.id) ?? 0;
    const itemFallbackBoxes: ShortageFallbackDetail[] = fallbackAllocations
      .filter((fa) => fa.qty > 0)
      .map((fa) => ({
        box: fa.box,
        qty: fa.qty,
        additionalAreaPerUnitCm2:
          fa.box.externalSurfaceAreaCm2 - primaryBox.externalSurfaceAreaCm2,
        additionalMassPerUnitG:
          fa.box.estimatedCardboardMassG - primaryBox.estimatedCardboardMassG,
      }));

    const itemShortage: InventoryShortageInfo | null =
      shortfallQty > 0
        ? {
            boxId: primaryBox.box.id,
            boxName: primaryBox.box.name,
            initialStockQty: primInitial === null ? 0 : primInitial,
            requiredQty: qty,
            availableQty:
              availablePrimaryAtAllocation === Number.MAX_SAFE_INTEGER
                ? qty
                : availablePrimaryAtAllocation,
            consumedQty: primConsumed,
            remainingQty: primInitial === null ? 0 : Math.max(0, primInitial - primConsumed),
            shortfallQty,
            unfulfilledAfterFallbackQty: unfulfilledQty,
            alternativeBox: fallbackBox,
            additionalAreaPerUnitCm2: itemFallbackBoxes[0]?.additionalAreaPerUnitCm2 ?? 0,
            additionalMassPerUnitG: itemFallbackBoxes[0]?.additionalMassPerUnitG ?? 0,
            fallbackBoxes: itemFallbackBoxes,
          }
        : null;

    items.push({
      input,
      optimization,
      primaryBox,
      fulfilledByPrimaryQty,
      shortfallQty,
      fallbackBox,
      fallbackQty,
      fallbackAllocations,
      unfulfilledQty,
      reusableUnitsUsed: itemReusable,
      newUnitsUsed: itemNew,
      baselineAreaTotalCm2,
      optimizedAreaTotalCm2,
      baselineMassTotalG,
      optimizedMassTotalG,
      baselineVolumeTotalCm3,
      optimizedVolumeTotalCm3,
      emptyVoidReducedTotalCm3: itemVoidReduced,
      shortage: itemShortage,
    });
  }

  // Reconcile combined box shortages & box inventory summary across ALL consumed boxes (primary + fallback-only)
  const shortages: InventoryShortageInfo[] = [];
  const boxInventorySummary: BatchBoxInventorySummary[] = [];
  const seenSummaryBoxIds = new Set<string>();

  for (const box of boxes) {
    if (seenSummaryBoxIds.has(box.id)) continue;
    const consumedQty = consumedByBoxMap.get(box.id) ?? 0;
    if (consumedQty <= 0) continue;
    seenSummaryBoxIds.add(box.id);

    const initialQty = initialStockMap.get(box.id) ?? null;
    const remainingQty = initialQty === null ? null : Math.max(0, initialQty - consumedQty);
    const requestedAsPrimary = primaryDemandMap.get(box.id) ?? 0;
    const fulfilledAsPrimary = primaryFulfilledMap.get(box.id) ?? 0;
    const combinedShortfall = Math.max(0, requestedAsPrimary - fulfilledAsPrimary);

    boxInventorySummary.push({
      boxId: box.id,
      boxName: boxNameMap.get(box.id) ?? box.name,
      initialQty,
      consumedQty,
      remainingQty,
      requestedAsPrimaryQty: requestedAsPrimary,
      shortfallQty: combinedShortfall,
    });
  }

  const seenShortageBoxIds = new Set<string>();
  for (const box of boxes) {
    if (seenShortageBoxIds.has(box.id)) continue;
    seenShortageBoxIds.add(box.id);

    const requestedAsPrimary = primaryDemandMap.get(box.id) ?? 0;
    if (requestedAsPrimary <= 0) continue;

    const initialQty = initialStockMap.get(box.id) ?? null;
    const consumedQty = consumedByBoxMap.get(box.id) ?? 0;
    const fulfilledAsPrimary = primaryFulfilledMap.get(box.id) ?? 0;
    const combinedShortfall = Math.max(0, requestedAsPrimary - fulfilledAsPrimary);

    if (combinedShortfall > 0 && initialQty !== null) {
      const fallbackBoxes = fallbacksByPrimaryMap.get(box.id) ?? [];
      const primaryFallback = fallbackBoxes[0] ?? null;
      shortages.push({
        boxId: box.id,
        boxName: boxNameMap.get(box.id) ?? box.name,
        initialStockQty: initialQty,
        requiredQty: requestedAsPrimary,
        availableQty: initialQty,
        consumedQty,
        remainingQty: Math.max(0, initialQty - consumedQty),
        shortfallQty: combinedShortfall,
        unfulfilledAfterFallbackQty: unfulfilledByPrimaryMap.get(box.id) ?? 0,
        alternativeBox: primaryFallback?.box ?? null,
        additionalAreaPerUnitCm2: primaryFallback?.additionalAreaPerUnitCm2 ?? 0,
        additionalMassPerUnitG: primaryFallback?.additionalMassPerUnitG ?? 0,
        fallbackBoxes,
      });
    }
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
    shortages,
    boxInventorySummary,
    totalOrders,
    fulfilledOrders,
    unfulfilledOrders,
    invalidItemCount,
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
    const fallbackLabel =
      item.fallbackAllocations.length > 0
        ? item.fallbackAllocations
            .map((fa) => `${fa.box.box.name} (${fa.qty})`)
            .join('; ')
        : 'None';
    return [
      sanitizeCsvCell(p.name),
      p.fragile ? 'Yes' : 'No',
      item.input.orderQty,
      sanitizeCsvCell(settings.decisionMode),
      sanitizeCsvCell(item.primaryBox?.box.name ?? 'No Suitable Box'),
      item.primaryBox?.box.isReusable ? 'Yes' : 'No',
      item.fulfilledByPrimaryQty,
      sanitizeCsvCell(fallbackLabel),
      item.fallbackQty,
      item.unfulfilledQty,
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
    batch.fulfilledOrders,
    '',
    '',
    batch.unfulfilledOrders,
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
    `Total Orders Planned: ${batch.totalOrders.toLocaleString()} (${batch.fulfilledOrders.toLocaleString()} fulfilled, ${batch.unfulfilledOrders.toLocaleString()} unfulfilled)`,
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
      const fallbackNote =
        item.fallbackAllocations.length > 0
          ? ` (+ ${item.fallbackAllocations
              .map((fa) => `${fa.qty} in ${sanitizeText(fa.box.box.name, SECURITY_LIMITS.MAX_NAME_LENGTH)}`)
              .join(', ')})`
          : '';
      const unfulfilledNote =
        item.unfulfilledQty > 0 ? ` [${item.unfulfilledQty} unfulfilled]` : '';
      return `- ${prodName} × ${item.input.orderQty}: ${boxName}${reuseTag}${fallbackNote}${unfulfilledNote} | Saved ${formatArea(item.baselineAreaTotalCm2 - item.optimizedAreaTotalCm2)}`;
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
