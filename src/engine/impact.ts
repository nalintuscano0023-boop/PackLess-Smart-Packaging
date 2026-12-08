import { SavedOptimization } from '../types/packaging';
import { formatArea, formatMass, formatVolume } from './units';
import { SECURITY_LIMITS, finiteInRange, sanitizeCsvCell, sanitizeText } from '../security/sanitize';

export interface MultiOrderLineInput {
  optimization: SavedOptimization;
  orderCount: number;
}

export interface MultiOrderImpactSummary {
  totalOrders: number;
  totalBaselineAreaCm2: number;
  totalRecommendedAreaCm2: number;
  areaSavedCm2: number;
  areaSavedPct: number;
  totalBaselineMassG: number;
  totalRecommendedMassG: number;
  massSavedG: number;
  massSavedPct: number;
  totalBaselineVolumeCm3: number;
  totalRecommendedVolumeCm3: number;
  volumeReducedCm3: number;
  volumeReducedPct: number;
  emptySpaceReducedCm3: number;
}

export function calculateMultiOrderImpact(
  lines: MultiOrderLineInput[]
): MultiOrderImpactSummary {
  let totalOrders = 0;
  let totalBaselineAreaCm2 = 0;
  let totalRecommendedAreaCm2 = 0;
  let totalBaselineMassG = 0;
  let totalRecommendedMassG = 0;
  let totalBaselineVolumeCm3 = 0;
  let totalRecommendedVolumeCm3 = 0;
  let emptySpaceReducedCm3 = 0;

  for (const line of lines) {
    const qty = Math.floor(
      finiteInRange(line.orderCount, 0, SECURITY_LIMITS.MAX_QUANTITY, 0)
    );
    if (qty === 0) continue;

    const opt = line.optimization;
    totalOrders += qty;
    totalBaselineAreaCm2 += opt.baselineSurfaceAreaCm2 * qty;
    totalRecommendedAreaCm2 += opt.recommendedSurfaceAreaCm2 * qty;
    totalBaselineMassG += opt.baselineCardboardMassG * qty;
    totalRecommendedMassG += opt.recommendedCardboardMassG * qty;
    totalBaselineVolumeCm3 += opt.baselineInternalVolumeCm3 * qty;
    totalRecommendedVolumeCm3 += opt.recommendedInternalVolumeCm3 * qty;
    emptySpaceReducedCm3 += opt.emptySpaceReducedCm3 * qty;
  }

  const areaSavedCm2 = totalBaselineAreaCm2 - totalRecommendedAreaCm2;
  const areaSavedPct =
    totalBaselineAreaCm2 > 0 ? (areaSavedCm2 / totalBaselineAreaCm2) * 100 : 0;

  const massSavedG = totalBaselineMassG - totalRecommendedMassG;
  const massSavedPct =
    totalBaselineMassG > 0 ? (massSavedG / totalBaselineMassG) * 100 : 0;

  const volumeReducedCm3 = totalBaselineVolumeCm3 - totalRecommendedVolumeCm3;
  const volumeReducedPct =
    totalBaselineVolumeCm3 > 0 ? (volumeReducedCm3 / totalBaselineVolumeCm3) * 100 : 0;

  return {
    totalOrders,
    totalBaselineAreaCm2,
    totalRecommendedAreaCm2,
    areaSavedCm2,
    areaSavedPct,
    totalBaselineMassG,
    totalRecommendedMassG,
    massSavedG,
    massSavedPct,
    totalBaselineVolumeCm3,
    totalRecommendedVolumeCm3,
    volumeReducedCm3,
    volumeReducedPct,
    emptySpaceReducedCm3,
  };
}

export function generateImpactCsv(
  lines: MultiOrderLineInput[],
  summary: MultiOrderImpactSummary
): string {
  const headers = [
    'Product',
    'Fragile',
    'Simulated Orders',
    'Baseline Box',
    'Recommended Box',
    'Baseline Cardboard Area (cm2)',
    'Recommended Cardboard Area (cm2)',
    'Material Area Saved (cm2)',
    'Estimated Cardboard Mass Saved (g)',
    'Packaging Volume Reduced (cm3)',
    'Empty Void Reduced (cm3)',
  ];

  const rows = lines
    .filter((l) => l.orderCount > 0)
    .map((l) => {
      const qty = Math.floor(
        finiteInRange(l.orderCount, 0, SECURITY_LIMITS.MAX_QUANTITY, 0)
      );
      const o = l.optimization;
      return [
        sanitizeCsvCell(o.product.name),
        o.product.fragile ? 'Yes' : 'No',
        qty,
        sanitizeCsvCell(o.baselineBoxName),
        sanitizeCsvCell(o.recommendedBoxName),
        Math.round(o.baselineSurfaceAreaCm2 * qty),
        Math.round(o.recommendedSurfaceAreaCm2 * qty),
        Math.round(o.surfaceAreaSavedCm2 * qty),
        Math.round(o.cardboardMassSavedG * qty),
        Math.round(o.volumeReducedCm3 * qty),
        Math.round(o.emptySpaceReducedCm3 * qty),
      ].join(',');
    });

  const totalRow = [
    '"TOTAL (SIMULATED ESTIMATE)"',
    '',
    summary.totalOrders,
    '',
    '',
    Math.round(summary.totalBaselineAreaCm2),
    Math.round(summary.totalRecommendedAreaCm2),
    Math.round(summary.areaSavedCm2),
    Math.round(summary.massSavedG),
    Math.round(summary.volumeReducedCm3),
    Math.round(summary.emptySpaceReducedCm3),
  ].join(',');

  return [headers.join(','), ...rows, totalRow].join('\n');
}

export function generateTextSummary(
  lines: MultiOrderLineInput[],
  summary: MultiOrderImpactSummary
): string {
  const active = lines.filter((l) => l.orderCount > 0);
  const dateStr = new Date().toISOString().slice(0, 10);

  const itemLines = active.map((l) => {
    const qty = Math.floor(
      finiteInRange(l.orderCount, 0, SECURITY_LIMITS.MAX_QUANTITY, 0)
    );
    const o = l.optimization;
    const pName = sanitizeText(o.product.name, SECURITY_LIMITS.MAX_NAME_LENGTH);
    const baseName = sanitizeText(o.baselineBoxName, SECURITY_LIMITS.MAX_NAME_LENGTH);
    const recName = sanitizeText(o.recommendedBoxName, SECURITY_LIMITS.MAX_NAME_LENGTH);
    return `- ${pName} (${qty} orders): ${baseName} -> ${recName} | Est. cardboard saved: ${formatArea(o.surfaceAreaSavedCm2 * qty)} (${formatMass(o.cardboardMassSavedG * qty)})`;
  });

  return [
    `PackLess — Simulated Packaging Optimization Report (${dateStr})`,
    `================================================================`,
    `Total Simulated Shipments: ${summary.totalOrders.toLocaleString()}`,
    `Cardboard Surface Area (Before): ${formatArea(summary.totalBaselineAreaCm2)}`,
    `Cardboard Surface Area (After):  ${formatArea(summary.totalRecommendedAreaCm2)}`,
    `Estimated Material Saved (Area): ${formatArea(summary.areaSavedCm2)} (${summary.areaSavedPct.toFixed(1)}%)`,
    `Estimated Cardboard Waste Avoided (Mass): ${formatMass(summary.massSavedG)} (${summary.massSavedPct.toFixed(1)}%)`,
    `Estimated Box Volume Reduced:    ${formatVolume(summary.volumeReducedCm3)} (${summary.volumeReducedPct.toFixed(1)}%)`,
    `Estimated Empty Void Reduced:    ${formatVolume(summary.emptySpaceReducedCm3)}`,
    ``,
    `Breakdown by Product:`,
    ...(itemLines.length > 0 ? itemLines : ['(No simulated orders selected)']),
    ``,
    `Methodology & Transparency Note:`,
    `- All figures are simulated estimates based on user-entered dimensions, wall thickness, and board GSM.`,
    `- Surface area uses exterior box dimensions: 2 * (L*W + L*H + W*H).`,
    `- Actual real-world savings depend on final die-cut flap overlaps, void-fill practices, and carrier requirements.`,
  ].join('\n');
}
