import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileText,
  Layers,
  Play,
  Printer,
  Recycle,
  XCircle,
} from 'lucide-react';
import {
  BatchItemInput,
  BoxOption,
  OptimizationSettings,
  SavedProduct,
} from '../types/packaging';
import {
  generateBatchCsv,
  generateBatchSummaryText,
  runBatchOptimization,
} from '../engine/batchOptimizer';
import { formatArea, formatMass, formatVolume } from '../engine/units';
import { SECURITY_LIMITS, sanitizeExportFilename } from '../security/sanitize';

interface BatchOptimizePanelProps {
  savedProducts: SavedProduct[];
  boxes: BoxOption[];
  settings: OptimizationSettings;
}

function triggerDownload(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export const BatchOptimizePanel: React.FC<BatchOptimizePanelProps> = ({
  savedProducts,
  boxes,
  settings,
}) => {
  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>(() => {
    const init: Record<string, boolean> = {};
    savedProducts.slice(0, 3).forEach((p) => {
      init[p.id] = true;
    });
    return init;
  });

  const [quantities, setQuantities] = useState<Record<string, number>>(() => {
    const init: Record<string, number> = {};
    savedProducts.forEach((p) => {
      init[p.id] = p.defaultOrderQty || 50;
    });
    return init;
  });

  const [ungroupedIds, setUngroupedIds] = useState<Record<string, boolean>>({});
  const [hasOptimized, setHasOptimized] = useState(true);

  const batchInputs: BatchItemInput[] = useMemo(() => {
    return savedProducts
      .filter((p) => selectedIds[p.id])
      .map((p) => ({
        id: p.id,
        product: p,
        baselineBoxId: p.preferredBaselineBoxId,
        orderQty: Math.max(1, quantities[p.id] ?? p.defaultOrderQty ?? 1),
      }));
  }, [savedProducts, selectedIds, quantities]);

  const batchResult = useMemo(
    () => runBatchOptimization(batchInputs, boxes, settings),
    [batchInputs, boxes, settings]
  );

  const toggleProduct = (id: string) => {
    setSelectedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const setQty = (id: string, val: number) => {
    setQuantities((prev) => ({
      ...prev,
      [id]: Math.min(SECURITY_LIMITS.MAX_QUANTITY, Math.max(1, Math.floor(val || 1))),
    }));
  };

  const toggleGroupSplit = (groupId: string) => {
    setUngroupedIds((prev) => ({ ...prev, [groupId]: !prev[groupId] }));
  };

  const handleExportCsv = () => {
    const csv = generateBatchCsv(batchResult, settings);
    triggerDownload(
      sanitizeExportFilename(`packless-batch-plan-${new Date().toISOString().slice(0, 10)}`, 'csv'),
      csv,
      'text/csv;charset=utf-8;'
    );
  };

  const handleExportText = () => {
    const txt = generateBatchSummaryText(batchResult, settings);
    triggerDownload(
      sanitizeExportFilename(`packless-batch-summary-${new Date().toISOString().slice(0, 10)}`, 'txt'),
      txt,
      'text/plain;charset=utf-8;'
    );
  };

  return (
    <div className="space-y-5">
      {/* Product Selection & Quantities */}
      <section className="bg-white rounded-xl border border-slate-200 p-5 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Select Saved Products & Order Quantities
            </h2>
            <p className="text-xs text-slate-500">
              PackLess loads saved dimensions, allocates shared box inventory, and groups compatible SKUs.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setHasOptimized(true)}
            disabled={batchInputs.length === 0}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-300 text-white text-sm font-semibold shadow-xs transition-colors cursor-pointer self-start"
          >
            <Play className="w-3.5 h-3.5" />
            Optimize Batch ({batchInputs.length})
          </button>
        </div>

        {savedProducts.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-8 text-center text-xs text-slate-600">
            No saved products yet. Save a product in Single Product mode first to run batch optimization.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {savedProducts.map((p) => {
              const checked = Boolean(selectedIds[p.id]);
              const qty = quantities[p.id] ?? p.defaultOrderQty ?? 1;
              return (
                <div
                  key={p.id}
                  className={`rounded-lg border p-3.5 flex items-center justify-between gap-3 transition-colors ${
                    checked
                      ? 'border-emerald-500 bg-emerald-50/30'
                      : 'border-slate-200 bg-white hover:bg-slate-50'
                  }`}
                >
                  <label className="flex items-start gap-2.5 cursor-pointer flex-1 min-w-0">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleProduct(p.id)}
                      className="mt-1 rounded border-slate-300 text-emerald-700 focus:ring-emerald-600"
                    />
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-slate-900 truncate">{p.name}</div>
                      <div className="text-xs text-slate-500 font-mono">
                        {p.length}×{p.width}×{p.height} {p.dimensionUnit} ·{' '}
                        {p.fragile ? 'Fragile' : 'Standard'}
                      </div>
                    </div>
                  </label>
                  <div className="shrink-0 flex items-center gap-1.5">
                    <span className="text-[11px] text-slate-500">Qty</span>
                    <input
                      type="number"
                      min="1"
                      step="1"
                      value={qty}
                      onChange={(e) => setQty(p.id, parseInt(e.target.value, 10))}
                      disabled={!checked}
                      className="w-20 rounded-md border border-slate-300 px-2 py-1 text-xs font-mono bg-white disabled:bg-slate-100 focus:border-emerald-600 focus:outline-none"
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {hasOptimized && batchInputs.length > 0 && (
        <>
          {/* Combined Batch Impact Summary + One-Click Export */}
          <section className="bg-white rounded-xl border border-slate-200 p-5 shadow-xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Batch Impact Summary ({batchResult.totalOrders.toLocaleString()} orders)
                </h3>
                <p className="text-xs text-slate-500">
                  Simulated estimates across {batchResult.items.length} products ·{' '}
                  <span className="font-medium text-emerald-800">
                    {batchResult.reusableUnitsUsed} reusable
                  </span>{' '}
                  &amp; {batchResult.newUnitsUsed} new packages planned
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 no-print">
                <button
                  type="button"
                  onClick={handleExportCsv}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Export CSV
                </button>
                <button
                  type="button"
                  onClick={handleExportText}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5" />
                  Summary
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Print / PDF
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="rounded-lg bg-emerald-50/70 border border-emerald-200 p-3">
                <div className="text-[11px] font-medium text-emerald-800">
                  Est. Cardboard Area Saved
                </div>
                <div className="mt-1 text-lg font-bold font-mono text-emerald-900">
                  {formatArea(batchResult.areaSavedCm2)}
                </div>
                <div className="text-[11px] text-emerald-700">
                  {batchResult.areaSavedPct.toFixed(1)}% area reduction
                </div>
              </div>
              <div className="rounded-lg bg-emerald-50/70 border border-emerald-200 p-3">
                <div className="text-[11px] font-medium text-emerald-800">
                  Est. Cardboard Waste Avoided
                </div>
                <div className="mt-1 text-lg font-bold font-mono text-emerald-900">
                  {formatMass(batchResult.massSavedG)}
                </div>
                <div className="text-[11px] text-emerald-700">
                  {batchResult.massSavedPct.toFixed(1)}% board mass saved
                </div>
              </div>
              <div className="rounded-lg bg-slate-50 border border-slate-200 p-3">
                <div className="text-[11px] font-medium text-slate-600">
                  Packaging Volume Reduced
                </div>
                <div className="mt-1 text-lg font-bold font-mono text-slate-900">
                  {formatVolume(batchResult.volumeReducedCm3)}
                </div>
                <div className="text-[11px] text-slate-500">
                  {batchResult.volumeReducedPct.toFixed(1)}% smaller volume
                </div>
              </div>
              <div className="rounded-lg bg-slate-50 border border-slate-200 p-3">
                <div className="text-[11px] font-medium text-slate-600">
                  Reusable Packaging Used
                </div>
                <div className="mt-1 text-lg font-bold font-mono text-slate-900">
                  {batchResult.reusableUnitsUsed.toLocaleString()}
                </div>
                <div className="text-[11px] text-slate-500">
                  of {batchResult.totalOrders.toLocaleString()} total orders
                </div>
              </div>
            </div>
          </section>

          {/* Inventory Shortage Alerts */}
          {batchResult.shortages.length > 0 && (
            <section className="rounded-xl border border-amber-300 bg-amber-50/80 p-5 space-y-3">
              <div className="flex items-center gap-2 text-amber-900 font-semibold text-sm">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                Packaging Inventory Shortages Detected ({batchResult.shortages.length})
              </div>
              <div className="space-y-2">
                {batchResult.shortages.map((sh) => (
                  <div
                    key={sh.boxId}
                    className="rounded-lg bg-white border border-amber-200 p-3 text-xs text-slate-700 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
                  >
                    <div>
                      <span className="font-semibold text-slate-900">{sh.boxName}</span>: short by{' '}
                      <span className="font-mono font-bold text-rose-700">
                        {sh.shortfallQty} units
                      </span>{' '}
                      (needed {sh.requiredQty}, {sh.availableQty} available).
                    </div>
                    {sh.alternativeBox ? (
                      <div className="text-emerald-800 font-medium">
                        Safe Fallback: <span className="font-semibold">{sh.alternativeBox.box.name}</span>{' '}
                        (+{formatArea(sh.additionalAreaPerUnitCm2)} / +
                        {formatMass(sh.additionalMassPerUnitG)} per unit)
                      </div>
                    ) : (
                      <div className="text-rose-700 font-medium">
                        No secondary box with remaining stock fits safely—restock required.
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Smart Product Grouping */}
          {batchResult.groups.length > 0 && (
            <section className="bg-white rounded-xl border border-slate-200 p-5 shadow-xs space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                    <Layers className="w-4 h-4 text-emerald-700" />
                    Smart Product Groups ({batchResult.groups.length})
                  </h3>
                  <p className="text-xs text-slate-500">
                    SKUs sharing the same validated box &amp; protection tier are grouped to streamline packing.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {batchResult.groups.map((grp) => {
                  const isSplit = Boolean(ungroupedIds[grp.groupId]);
                  const memberItems = batchResult.items.filter((i) =>
                    grp.itemIds.includes(i.input.id)
                  );
                  return (
                    <div
                      key={grp.groupId}
                      className="rounded-lg border border-slate-200 bg-slate-50/50 p-4 space-y-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-sm font-semibold text-slate-900">
                              {grp.boxName}
                            </span>
                            {grp.isReusable && (
                              <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800">
                                <Recycle className="w-2.5 h-2.5" /> Reusable
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-slate-500">
                            {grp.fragile ? 'Fragile Protection Tier' : 'Standard Fit Tier'} ·{' '}
                            {grp.totalOrders} total orders
                          </div>
                        </div>
                        {memberItems.length > 1 && (
                          <button
                            type="button"
                            onClick={() => toggleGroupSplit(grp.groupId)}
                            className="text-[11px] font-medium text-emerald-700 hover:text-emerald-800 cursor-pointer"
                          >
                            {isSplit ? 'Collapse Group' : `Inspect ${memberItems.length} SKUs`}
                          </button>
                        )}
                      </div>

                      <div className="flex flex-wrap gap-1.5">
                        {memberItems.map((m) => (
                          <span
                            key={m.input.id}
                            className="text-[11px] bg-white border border-slate-200 rounded-md px-2 py-0.5 text-slate-700"
                          >
                            {m.input.product.name} ({m.input.orderQty})
                          </span>
                        ))}
                      </div>

                      {isSplit && (
                        <div className="pt-2 border-t border-slate-200 space-y-1 text-[11px] text-slate-600">
                          {memberItems.map((m) => (
                            <div key={m.input.id} className="flex justify-between">
                              <span>
                                {m.input.product.name} ({m.primaryBox?.bestOrientation?.orientationLabel})
                              </span>
                              <span className="font-mono text-emerald-700">
                                Saved {formatArea(m.baselineAreaTotalCm2 - m.optimizedAreaTotalCm2)}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}

                      <div className="text-xs font-mono text-emerald-700 font-semibold pt-1">
                        Group Est. Saved: {formatArea(grp.combinedAreaSavedCm2)} (
                        {formatMass(grp.combinedMassSavedG)})
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Per-Product Results Table */}
          <section className="bg-white rounded-xl border border-slate-200 p-5 shadow-xs space-y-3">
            <h3 className="text-base font-semibold text-slate-900">
              Individual Product Recommendations
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 uppercase tracking-wider">
                    <th className="py-2 pr-3 font-semibold">Product (Qty)</th>
                    <th className="py-2 pr-3 font-semibold">Recommended Box</th>
                    <th className="py-2 pr-3 font-semibold">Inventory Status</th>
                    <th className="py-2 pr-3 font-semibold">Est. Material Saved</th>
                    <th className="py-2 pr-3 font-semibold">Reason</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {batchResult.items.map((item) => (
                    <tr key={item.input.id}>
                      <td className="py-2.5 pr-3">
                        <div className="font-semibold text-slate-900">{item.input.product.name}</div>
                        <div className="text-[11px] text-slate-500 font-mono">
                          {item.input.orderQty} orders · {item.input.product.fragile ? 'Fragile' : 'Standard'}
                        </div>
                      </td>
                      <td className="py-2.5 pr-3">
                        {item.primaryBox ? (
                          <div className="space-y-0.5">
                            <span className="inline-flex items-center gap-1 font-semibold text-emerald-800">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              {item.primaryBox.box.name}
                            </span>
                            {item.primaryBox.box.isReusable && (
                              <span className="block text-[11px] text-emerald-700">
                                Reusable ({item.primaryBox.box.condition ?? 'good'})
                              </span>
                            )}
                          </div>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-rose-700 font-semibold">
                            <XCircle className="w-3.5 h-3.5" /> No suitable box
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 pr-3">
                        {!item.primaryBox ? (
                          <span className="text-rose-700">Cannot pack safely</span>
                        ) : item.shortfallQty === 0 ? (
                          <span className="text-emerald-700 font-medium">
                            {item.fulfilledByPrimaryQty} in stock
                          </span>
                        ) : (
                          <div className="text-amber-800">
                            {item.fulfilledByPrimaryQty} primary
                            {item.fallbackBox
                              ? ` + ${item.fallbackQty} in ${item.fallbackBox.box.name}`
                              : ` (${item.shortfallQty} short)`}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 pr-3 font-mono font-semibold text-emerald-700">
                        {item.primaryBox
                          ? `${formatArea(item.baselineAreaTotalCm2 - item.optimizedAreaTotalCm2)}`
                          : '—'}
                      </td>
                      <td className="py-2.5 pr-3 text-slate-600 max-w-xs">
                        {item.optimization.explanation[0]}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  );
};
