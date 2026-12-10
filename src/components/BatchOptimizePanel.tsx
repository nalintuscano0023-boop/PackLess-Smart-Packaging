import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileText,
  Layers,
  PackageCheck,
  Play,
  Printer,
  Recycle,
  Undo2,
  XCircle,
} from 'lucide-react';
import {
  AllocationRecord,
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
  allocations: AllocationRecord[];
  onConfirmAllocation: (record: AllocationRecord) => void;
  onUndoAllocation: (id: string) => void;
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
  allocations,
  onConfirmAllocation,
  onUndoAllocation,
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
  const [batchAllocId, setBatchAllocId] = useState<string | null>(null);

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
    setBatchAllocId(null);
    setSelectedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const setQty = (id: string, val: number) => {
    setBatchAllocId(null);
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

  const hasAllocatableStock = useMemo(
    () =>
      batchResult.items.some(
        (item) =>
          (item.primaryBox &&
            item.fulfilledByPrimaryQty > 0 &&
            item.primaryBox.box.availableQty !== null) ||
          item.fallbackAllocations.some(
            (fa) => fa.qty > 0 && fa.box.box.availableQty !== null
          )
      ),
    [batchResult]
  );

  const handleConfirmBatchAllocation = () => {
    const deductions: AllocationRecord['deductions'] = [];
    for (const item of batchResult.items) {
      if (item.primaryBox && item.fulfilledByPrimaryQty > 0 && item.primaryBox.box.availableQty !== null) {
        deductions.push({
          boxId: item.primaryBox.box.id,
          boxName: item.primaryBox.box.name,
          qty: item.fulfilledByPrimaryQty,
        });
      }
      for (const fa of item.fallbackAllocations) {
        if (fa.qty > 0 && fa.box.box.availableQty !== null) {
          deductions.push({
            boxId: fa.box.box.id,
            boxName: fa.box.box.name,
            qty: fa.qty,
          });
        }
      }
    }
    if (deductions.length === 0) return;

    const id = `alloc-batch-${Date.now()}`;
    onConfirmAllocation({
      id,
      createdAt: new Date().toISOString(),
      summary: `Batch (${batchResult.items.length} SKUs, ${batchResult.totalOrders} orders)`,
      orderCount: batchResult.totalOrders,
      deductions,
    });
    setBatchAllocId(id);
  };

  return (
    <div className="space-y-5">
      {/* Product Selection & Quantities */}
      <section className="bg-[var(--bg-surface)] rounded-xl border border-[var(--border-default)] p-5 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-[var(--text-primary)]">
              Select Products &amp; Quantities
            </h2>
            <p className="text-xs text-[var(--text-secondary)]">
              Optimize multiple products together while tracking shared box stock.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setHasOptimized(true)}
            disabled={batchInputs.length === 0}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-transparent bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] disabled:bg-[var(--bg-surface-subtle)] disabled:text-[var(--text-secondary)] disabled:border-[var(--border-strong)] disabled:shadow-none disabled:cursor-not-allowed text-[var(--brand-cta-text)] text-sm font-semibold shadow-xs transition-colors cursor-pointer self-start"
          >
            <Play className="w-3.5 h-3.5" />
            Optimize Batch ({batchInputs.length})
          </button>
        </div>

        {savedProducts.length === 0 ? (
          <div className="rounded-lg border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface-subtle)] p-8 text-center text-xs text-[var(--text-secondary)]">
            No products added yet. Add your first product to get started.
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
                      ? 'border-[var(--border-sage)] bg-[var(--bg-sage)]'
                      : 'border-[var(--border-default)] bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-subtle)]'
                  }`}
                >
                  <label className="flex items-start gap-2.5 cursor-pointer flex-1 min-w-0">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleProduct(p.id)}
                      className="mt-1 rounded border-[var(--border-strong)] accent-[var(--brand-primary)]"
                    />
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-[var(--text-primary)] truncate">{p.name}</div>
                      <div className="text-xs text-[var(--text-secondary)] font-mono">
                        {p.length}×{p.width}×{p.height} {p.dimensionUnit} ·{' '}
                        {p.fragile ? 'Fragile' : 'Standard'}
                      </div>
                    </div>
                  </label>
                  <div className="shrink-0 flex items-center gap-1.5">
                    <span className="text-[11px] text-[var(--text-secondary)]">Qty</span>
                    <input
                      type="number"
                      min="1"
                      max={SECURITY_LIMITS.MAX_QUANTITY}
                      step="1"
                      value={qty}
                      onChange={(e) => setQty(p.id, parseInt(e.target.value, 10))}
                      disabled={!checked}
                      className="w-20 rounded-md border border-[var(--border-strong)] px-2 py-1 text-xs font-mono bg-[var(--bg-surface)] disabled:opacity-50 focus:border-[var(--brand-primary)] focus:outline-none"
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
          <section className="bg-[var(--bg-surface)] rounded-xl border border-[var(--border-default)] p-5 shadow-xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold text-[var(--text-primary)]">
                  Batch Impact Summary ({batchResult.totalOrders.toLocaleString()} orders)
                </h3>
                <p className="text-xs text-[var(--text-secondary)]">
                  Simulated estimates across {batchResult.items.length} products ·{' '}
                  {batchResult.fulfilledOrders.toLocaleString()} fulfilled
                  {batchResult.unfulfilledOrders > 0 && (
                    <span className="font-semibold text-[var(--rose-text)]">
                      {' '}
                      ({batchResult.unfulfilledOrders.toLocaleString()} unfulfilled)
                    </span>
                  )}{' '}
                  ·{' '}
                  <span className="font-medium text-[var(--brand-text)]">
                    {batchResult.reusableUnitsUsed} reusable
                  </span>{' '}
                  &amp; {batchResult.newUnitsUsed} new packages planned
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 no-print">
                {batchAllocId && allocations.some((a) => a.id === batchAllocId) ? (
                  <button
                    type="button"
                    onClick={() => {
                      onUndoAllocation(batchAllocId);
                      setBatchAllocId(null);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] hover:bg-[var(--bg-sage)] text-xs font-semibold text-[var(--text-primary)] cursor-pointer"
                  >
                    <Undo2 className="w-3.5 h-3.5" />
                    Undo Batch Allocation
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleConfirmBatchAllocation}
                    disabled={!hasAllocatableStock}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-transparent bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] disabled:bg-[var(--bg-surface-subtle)] disabled:text-[var(--text-secondary)] disabled:border-[var(--border-strong)] disabled:cursor-not-allowed text-[var(--brand-cta-text)] text-xs font-semibold cursor-pointer"
                  >
                    <PackageCheck className="w-3.5 h-3.5" />
                    Allocate Simulated Stock
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleExportCsv}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-subtle)] text-xs font-semibold text-[var(--text-primary)] cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Export CSV
                </button>
                <button
                  type="button"
                  onClick={handleExportText}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-subtle)] text-xs font-semibold text-[var(--text-primary)] cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5" />
                  Summary
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-cta-text)] text-xs font-semibold cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Print / PDF
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="rounded-lg bg-[var(--bg-sage)] border border-[var(--border-sage)] p-3.5">
                <div className="text-[11px] font-medium text-[var(--brand-text)]">
                  Estimated Material Saved
                </div>
                <div className="mt-1 text-lg font-bold font-mono text-[var(--text-primary)]">
                  {formatMass(batchResult.massSavedG)}
                </div>
                <div className="text-[11px] text-[var(--brand-text)]">
                  Approx. {Math.round(batchResult.areaSavedPct)}% less estimated material
                </div>
              </div>
              <div className="rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-default)] p-3.5">
                <div className="text-[11px] font-medium text-[var(--text-secondary)]">
                  Empty Space Reduced
                </div>
                <div className="mt-1 text-lg font-bold font-mono text-[var(--text-primary)]">
                  {formatVolume(batchResult.volumeReducedCm3)}
                </div>
                <div className="text-[11px] text-[var(--text-secondary)]">
                  {Math.round(batchResult.volumeReducedPct)}% smaller boxes
                </div>
              </div>
              <div className="rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-default)] p-3.5">
                <div className="text-[11px] font-medium text-[var(--text-secondary)]">
                  Reusable Boxes Used
                </div>
                <div className="mt-1 text-lg font-bold font-mono text-[var(--text-primary)]">
                  {batchResult.reusableUnitsUsed.toLocaleString()}
                </div>
                <div className="text-[11px] text-[var(--text-secondary)]">
                  of {batchResult.totalOrders.toLocaleString()} orders
                </div>
              </div>
            </div>
          </section>

          {/* Inventory Shortage Alerts */}
          {batchResult.shortages.length > 0 && (
            <section className="rounded-xl border border-[var(--amber-border)] bg-[var(--amber-bg)] p-5 space-y-3">
              <div className="flex items-center gap-2 text-[var(--amber-text)] font-semibold text-sm">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                Packaging Inventory Shortages Detected ({batchResult.shortages.length})
              </div>
              <div className="space-y-2">
                {batchResult.shortages.map((sh) => (
                  <div
                    key={sh.boxId}
                    className="rounded-lg bg-[var(--bg-surface)] border border-[var(--amber-border)] p-3 text-xs text-[var(--text-secondary)] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
                  >
                    <div>
                      <span className="font-semibold text-[var(--text-primary)]">{sh.boxName}</span>: short by{' '}
                      <span className="font-mono font-bold text-[var(--rose-text)]">
                        {sh.shortfallQty} units
                      </span>{' '}
                      (requested {sh.requiredQty}, initial stock {sh.initialStockQty}, consumed {sh.consumedQty}, remaining {sh.remainingQty}).
                    </div>
                    {sh.fallbackBoxes.length > 0 ? (
                      <div className="space-y-1 text-left sm:text-right">
                        {sh.fallbackBoxes.map((fb) => (
                          <div key={fb.box.box.id} className="text-[var(--brand-text)] font-medium">
                            Safe Fallback: <span className="font-semibold">{fb.box.box.name}</span>{' '}
                            <span className="font-mono font-semibold">({fb.qty} units)</span>{' '}
                            <span className="text-[var(--text-secondary)] font-normal">
                              (+{formatArea(fb.additionalAreaPerUnitCm2)} / +
                              {formatMass(fb.additionalMassPerUnitG)} per unit)
                            </span>
                          </div>
                        ))}
                        {sh.unfulfilledAfterFallbackQty > 0 && (
                          <div className="text-[var(--rose-text)] font-medium">
                            {sh.unfulfilledAfterFallbackQty} units still unfulfilled—restock required.
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="text-[var(--rose-text)] font-medium">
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
            <section className="bg-[var(--bg-surface)] rounded-xl border border-[var(--border-default)] p-5 shadow-xs space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-base font-semibold text-[var(--text-primary)] flex items-center gap-2">
                    <Layers className="w-4 h-4 text-[var(--brand-text)]" />
                    Smart Product Groups ({batchResult.groups.length})
                  </h3>
                  <p className="text-xs text-[var(--text-secondary)]">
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
                      className="rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface-subtle)] p-4 space-y-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-sm font-semibold text-[var(--text-primary)]">
                              {grp.boxName}
                            </span>
                            {grp.isReusable && (
                              <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-[var(--bg-sage)] text-[var(--brand-text)]">
                                <Recycle className="w-2.5 h-2.5" /> Reusable
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-[var(--text-secondary)]">
                            {grp.fragile ? 'Fragile Protection Tier' : 'Standard Fit Tier'} ·{' '}
                            {grp.totalOrders} total orders
                          </div>
                        </div>
                        {memberItems.length > 1 && (
                          <button
                            type="button"
                            onClick={() => toggleGroupSplit(grp.groupId)}
                            className="text-[11px] font-medium text-[var(--brand-text)] hover:underline cursor-pointer"
                          >
                            {isSplit ? 'Collapse Group' : `Inspect ${memberItems.length} SKUs`}
                          </button>
                        )}
                      </div>

                      <div className="flex flex-wrap gap-1.5">
                        {memberItems.map((m) => (
                          <span
                            key={m.input.id}
                            className="text-[11px] bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-md px-2 py-0.5 text-[var(--text-primary)]"
                          >
                            {m.input.product.name} ({m.input.orderQty})
                          </span>
                        ))}
                      </div>

                      {isSplit && (
                        <div className="pt-2 border-t border-[var(--border-default)] space-y-1 text-[11px] text-[var(--text-secondary)]">
                          {memberItems.map((m) => (
                            <div key={m.input.id} className="flex justify-between">
                              <span>
                                {m.input.product.name} ({m.primaryBox?.bestOrientation?.orientationLabel})
                              </span>
                              <span className="font-mono text-[var(--brand-text)]">
                                Saved {formatArea(m.baselineAreaTotalCm2 - m.optimizedAreaTotalCm2)}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}

                      <div className="text-xs font-mono text-[var(--brand-text)] font-semibold pt-1">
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
          <section className="bg-[var(--bg-surface)] rounded-xl border border-[var(--border-default)] p-5 shadow-xs space-y-3">
            <h3 className="text-base font-semibold text-[var(--text-primary)]">
              Individual Product Recommendations
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[var(--border-default)] text-[var(--text-secondary)] uppercase tracking-wider">
                    <th className="py-2 pr-3 font-semibold">Product</th>
                    <th className="py-2 pr-3 font-semibold">Best Match</th>
                    <th className="py-2 pr-3 font-semibold">Stock</th>
                    <th className="py-2 pr-3 font-semibold">Est. Material Saved</th>
                    <th className="py-2 pr-3 font-semibold">Why Selected</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-default)]">
                  {batchResult.items.map((item) => (
                    <tr key={item.input.id}>
                      <td className="py-2.5 pr-3">
                        <div className="font-semibold text-[var(--text-primary)]">{item.input.product.name}</div>
                        <div className="text-[11px] text-[var(--text-secondary)] font-mono">
                          {item.input.orderQty} orders · {item.input.product.fragile ? 'Fragile' : 'Standard'}
                        </div>
                      </td>
                      <td className="py-2.5 pr-3">
                        {item.primaryBox ? (
                          <div className="space-y-0.5">
                            <span className="inline-flex items-center gap-1 font-semibold text-[var(--brand-text)]">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              {item.primaryBox.box.name}
                            </span>
                            {item.primaryBox.box.isReusable && (
                              <span className="block text-[11px] text-[var(--brand-text)]">
                                Reusable ({item.primaryBox.box.condition ?? 'good'})
                              </span>
                            )}
                          </div>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[var(--rose-text)] font-semibold">
                            <XCircle className="w-3.5 h-3.5" /> No suitable box
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 pr-3">
                        {!item.primaryBox ? (
                          <span className="text-[var(--rose-text)]">Cannot pack safely</span>
                        ) : item.shortfallQty === 0 ? (
                          <span className="text-[var(--brand-text)] font-medium">
                            {item.fulfilledByPrimaryQty} in stock
                          </span>
                        ) : (
                          <div className="text-[var(--amber-text)]">
                            {item.fulfilledByPrimaryQty} primary
                            {item.fallbackAllocations.length > 0 &&
                              item.fallbackAllocations.map(
                                (fa) => ` + ${fa.qty} in ${fa.box.box.name}`
                              )}
                            {item.unfulfilledQty > 0 && (
                              <span className="text-[var(--rose-text)] font-semibold">
                                {' '}
                                ({item.unfulfilledQty} unfulfilled)
                              </span>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 pr-3 font-mono font-semibold text-[var(--brand-text)]">
                        {item.primaryBox
                          ? `${formatArea(item.baselineAreaTotalCm2 - item.optimizedAreaTotalCm2)}`
                          : '—'}
                      </td>
                      <td className="py-2.5 pr-3 text-[var(--text-secondary)] max-w-xs">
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
