import React, { useMemo } from 'react';
import {
  ArrowRight,
  Calculator,
  Calendar,
  Download,
  FileText,
  Info,
  PackageCheck,
  Printer,
  Trash2,
  Undo2,
} from 'lucide-react';
import { AllocationRecord, AppTab, SavedOptimization } from '../types/packaging';
import {
  calculateImpactTrends,
  calculateMultiOrderImpact,
  generateImpactCsv,
  generateTextSummary,
} from '../engine/impact';
import { formatArea, formatMass, formatVolume } from '../engine/units';
import { SECURITY_LIMITS, sanitizeExportFilename } from '../security/sanitize';

interface ImpactReportViewProps {
  savedOptimizations: SavedOptimization[];
  simulationCounts: Record<string, number>;
  onChangeSimulationCounts: (counts: Record<string, number>) => void;
  onDeleteSaved: (id: string) => void;
  onLoadSaved: (item: SavedOptimization) => void;
  onNavigate: (tab: AppTab) => void;
  allocations: AllocationRecord[];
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

export const ImpactReportView: React.FC<ImpactReportViewProps> = ({
  savedOptimizations,
  simulationCounts,
  onChangeSimulationCounts,
  onDeleteSaved,
  onLoadSaved,
  onNavigate,
  allocations,
  onUndoAllocation,
}) => {
  const trends = useMemo(
    () => calculateImpactTrends(savedOptimizations),
    [savedOptimizations]
  );

  const lines = useMemo(
    () =>
      savedOptimizations.map((opt) => ({
        optimization: opt,
        orderCount: simulationCounts[opt.id] ?? 100,
      })),
    [savedOptimizations, simulationCounts]
  );

  const summary = useMemo(() => calculateMultiOrderImpact(lines), [lines]);

  const setOrderCount = (id: string, count: number) => {
    onChangeSimulationCounts({
      ...simulationCounts,
      [id]: Math.min(SECURITY_LIMITS.MAX_QUANTITY, Math.max(0, Math.floor(count || 0))),
    });
  };

  const applyPresetToAll = (count: number) => {
    const next: Record<string, number> = {};
    for (const item of savedOptimizations) {
      next[item.id] = count;
    }
    onChangeSimulationCounts(next);
  };

  const handleDownloadCsv = () => {
    const csv = generateImpactCsv(lines, summary);
    triggerDownload(
      sanitizeExportFilename(`packless-impact-${new Date().toISOString().slice(0, 10)}`, 'csv'),
      csv,
      'text/csv;charset=utf-8;'
    );
  };

  const handleDownloadSummary = () => {
    const txt = generateTextSummary(lines, summary);
    triggerDownload(
      sanitizeExportFilename(`packless-summary-${new Date().toISOString().slice(0, 10)}`, 'txt'),
      txt,
      'text/plain;charset=utf-8;'
    );
  };

  const maxArea = Math.max(summary.totalBaselineAreaCm2, summary.totalRecommendedAreaCm2, 1);
  const maxVol = Math.max(summary.totalBaselineVolumeCm3, summary.totalRecommendedVolumeCm3, 1);

  return (
    <div className="space-y-6 animate-fade-up">
      {/* Header & Exports */}
      <div className="bg-[var(--bg-surface)] rounded-xl border border-[var(--border-default)] p-5 shadow-xs flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-[var(--text-primary)]">
            Impact &amp; Savings Report
          </h1>
          <p className="text-xs text-[var(--text-secondary)] mt-0.5">
            Simulated estimates based on your saved packaging choices.
          </p>
        </div>

        {savedOptimizations.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 no-print">
            <button
              type="button"
              onClick={handleDownloadCsv}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-subtle)] text-xs font-semibold text-[var(--text-primary)] cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Export CSV
            </button>
            <button
              type="button"
              onClick={handleDownloadSummary}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-subtle)] text-xs font-semibold text-[var(--text-primary)] cursor-pointer"
            >
              <FileText className="w-3.5 h-3.5" />
              Summary (.txt)
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-cta-text)] text-xs font-semibold cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              Print Report
            </button>
          </div>
        )}
      </div>

      {savedOptimizations.length === 0 ? (
        <div className="bg-[var(--bg-surface)] rounded-xl border border-dashed border-[var(--border-strong)] p-10 text-center space-y-3">
          <Calculator className="w-8 h-8 text-[var(--text-secondary)] mx-auto" />
          <h2 className="text-base font-semibold text-[var(--text-primary)]">
            Your analytics will appear once real optimization data is available.
          </h2>
          <p className="text-xs text-[var(--text-secondary)] max-w-md mx-auto">
            Run an optimization and save the result to track material usage and savings.
          </p>
          <button
            type="button"
            onClick={() => onNavigate('optimize')}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-cta-text)] text-xs font-semibold cursor-pointer"
          >
            Go to Optimizer <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      ) : (
        <>
          {/* Smart Impact Tracker: Real Recorded Daily / Weekly / Monthly Trends */}
          <section className="bg-[var(--bg-surface)] rounded-xl border border-[var(--border-default)] p-5 shadow-xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-[var(--text-primary)] flex items-center gap-2">
                  <Calendar className="w-4 h-4 text-[var(--brand-text)]" />
                  Saved History Trends
                </h2>
                <p className="text-xs text-[var(--text-secondary)]">
                  Across {trends.totalSavedOrders.toLocaleString()} saved orders (approx. {Math.round(trends.overallReductionPct)}% less estimated material).
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {[trends.daily, trends.weekly, trends.monthly].map((bucket) => (
                <div
                  key={bucket.label}
                  className="rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface-subtle)] p-4 space-y-1.5"
                >
                  <div className="text-xs font-semibold text-[var(--text-secondary)]">
                    {bucket.label}
                  </div>
                  <div className="text-lg font-bold font-mono text-[var(--text-primary)]">
                    {formatMass(bucket.massSavedG)}{' '}
                    <span className="text-xs font-normal text-[var(--brand-text)]">
                      ({Math.round(bucket.reductionPct)}% less)
                    </span>
                  </div>
                  <div className="text-[11px] text-[var(--text-secondary)]">
                    {bucket.totalOrders.toLocaleString()} orders · {bucket.entriesCount}{' '}
                    {bucket.entriesCount === 1 ? 'record' : 'records'}
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Simulated KPI Summary */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-[var(--bg-surface)] rounded-xl border border-[var(--border-sage)] p-5 shadow-xs">
              <div className="text-[11px] uppercase tracking-wider font-semibold text-[var(--brand-text)]">
                Estimated Material Saved
              </div>
              <div className="mt-2 text-2xl font-bold font-mono text-[var(--text-primary)]">
                {formatMass(summary.massSavedG)}
              </div>
              <div className="mt-1 text-xs font-medium text-[var(--brand-text)]">
                Approx. {Math.round(summary.areaSavedPct)}% less estimated material
              </div>
            </div>

            <div className="bg-[var(--bg-surface)] rounded-xl border border-[var(--border-default)] p-5 shadow-xs">
              <div className="text-[11px] uppercase tracking-wider font-semibold text-[var(--text-secondary)]">
                Simulated Orders
              </div>
              <div className="mt-2 text-2xl font-bold font-mono text-[var(--text-primary)]">
                {summary.totalOrders.toLocaleString()}
              </div>
              <div className="mt-1 text-xs text-[var(--text-secondary)]">
                Across {savedOptimizations.length} saved items
              </div>
            </div>

            <div className="bg-[var(--bg-surface)] rounded-xl border border-[var(--border-default)] p-5 shadow-xs">
              <div className="text-[11px] uppercase tracking-wider font-semibold text-[var(--text-secondary)]">
                Empty Space Reduced
              </div>
              <div className="mt-2 text-2xl font-bold font-mono text-[var(--text-primary)]">
                {formatVolume(summary.emptySpaceReducedCm3)}
              </div>
              <div className="mt-1 text-xs text-[var(--text-secondary)]">
                {Math.round(summary.volumeReducedPct)}% smaller box volume
              </div>
            </div>
          </div>

          {/* Before vs After Bar Chart */}
          <div className="bg-[var(--bg-surface)] rounded-xl border border-[var(--border-default)] p-5 shadow-xs grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                Estimated Material Used (Before vs. After)
              </h3>
              <div className="space-y-2.5 text-xs">
                <div>
                  <div className="flex justify-between mb-1">
                    <span className="text-[var(--text-secondary)]">Before Optimization (Baseline)</span>
                    <span className="font-mono font-semibold text-[var(--text-primary)]">
                      {formatArea(summary.totalBaselineAreaCm2)}
                    </span>
                  </div>
                  <div className="h-3.5 w-full rounded-full bg-[var(--bg-surface-subtle)] overflow-hidden">
                    <div
                      className="h-full bg-[#244C70] dark:bg-[#2E5D88] rounded-full transition-all"
                      style={{
                        width: `${(summary.totalBaselineAreaCm2 / maxArea) * 100}%`,
                      }}
                    />
                  </div>
                </div>
                <div>
                  <div className="flex justify-between mb-1">
                    <span className="text-[var(--brand-text)] font-medium">
                      After Optimization (PackLess)
                    </span>
                    <span className="font-mono font-semibold text-[var(--brand-text)]">
                      {formatArea(summary.totalRecommendedAreaCm2)}
                    </span>
                  </div>
                  <div className="h-3.5 w-full rounded-full bg-[var(--bg-surface-subtle)] overflow-hidden">
                    <div
                      className="h-full bg-[var(--brand-primary)] rounded-full transition-all"
                      style={{
                        width: `${(summary.totalRecommendedAreaCm2 / maxArea) * 100}%`,
                      }}
                    />
                  </div>
                </div>
              </div>
            </div>

            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                Box Size (Before vs. After)
              </h3>
              <div className="space-y-2.5 text-xs">
                <div>
                  <div className="flex justify-between mb-1">
                    <span className="text-[var(--text-secondary)]">Before Optimization (Baseline)</span>
                    <span className="font-mono font-semibold text-[var(--text-primary)]">
                      {formatVolume(summary.totalBaselineVolumeCm3)}
                    </span>
                  </div>
                  <div className="h-3.5 w-full rounded-full bg-[var(--bg-surface-subtle)] overflow-hidden">
                    <div
                      className="h-full bg-[#244C70] dark:bg-[#2E5D88] rounded-full transition-all"
                      style={{
                        width: `${(summary.totalBaselineVolumeCm3 / maxVol) * 100}%`,
                      }}
                    />
                  </div>
                </div>
                <div>
                  <div className="flex justify-between mb-1">
                    <span className="text-[var(--brand-text)] font-medium">
                      After Optimization (PackLess)
                    </span>
                    <span className="font-mono font-semibold text-[var(--brand-text)]">
                      {formatVolume(summary.totalRecommendedVolumeCm3)}
                    </span>
                  </div>
                  <div className="h-3.5 w-full rounded-full bg-[var(--bg-surface-subtle)] overflow-hidden">
                    <div
                      className="h-full bg-[var(--brand-primary)] rounded-full transition-all"
                      style={{
                        width: `${(summary.totalRecommendedVolumeCm3 / maxVol) * 100}%`,
                      }}
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Multi-Order Simulation Table */}
          <div className="bg-[var(--bg-surface)] rounded-xl border border-[var(--border-default)] p-5 shadow-xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-[var(--text-primary)]">
                  Simulate Order Volumes by Saved Product ({savedOptimizations.length})
                </h2>
                <p className="text-xs text-[var(--text-secondary)]">
                  Adjust shipment quantities to estimate cumulative savings across orders.
                </p>
              </div>
              <div className="flex items-center gap-1.5 text-xs no-print">
                <span className="text-[var(--text-secondary)] mr-1">Set all:</span>
                {[50, 250, 1000].map((qty) => (
                  <button
                    key={qty}
                    type="button"
                    onClick={() => applyPresetToAll(qty)}
                    className="px-2.5 py-1 rounded-md border border-[var(--border-default)] bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-subtle)] font-mono text-[var(--text-primary)] cursor-pointer"
                  >
                    {qty}
                  </button>
                ))}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[var(--border-default)] text-[var(--text-secondary)] uppercase tracking-wider">
                    <th className="py-2.5 pr-3 font-semibold">Product</th>
                    <th className="py-2.5 pr-3 font-semibold">Box Change</th>
                    <th className="py-2.5 pr-3 font-semibold">Simulated Orders</th>
                    <th className="py-2.5 pr-3 font-semibold">Est. Material Saved</th>
                    <th className="py-2.5 pr-3 font-semibold">Est. Mass Avoided</th>
                    <th className="py-2.5 text-right font-semibold no-print">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-default)]">
                  {lines.map(({ optimization: item, orderCount }) => (
                    <tr key={item.id} className="hover:bg-[var(--bg-surface-subtle)]">
                      <td className="py-3 pr-3">
                        <div className="font-semibold text-[var(--text-primary)]">{item.product.name}</div>
                        <div className="text-[11px] text-[var(--text-secondary)]">
                          {item.product.length}×{item.product.width}×{item.product.height}{' '}
                          {item.product.dimensionUnit} ·{' '}
                          {item.product.fragile ? 'Fragile' : 'Standard'}
                        </div>
                      </td>
                      <td className="py-3 pr-3">
                        <span className="text-[var(--text-secondary)]">{item.baselineBoxName}</span>
                        <span className="mx-1 text-[var(--text-secondary)]">→</span>
                        <span className="font-semibold text-[var(--brand-text)]">
                          {item.recommendedBoxName}
                        </span>
                      </td>
                      <td className="py-3 pr-3">
                        <input
                          type="number"
                          min="0"
                          max={SECURITY_LIMITS.MAX_QUANTITY}
                          step="10"
                          value={orderCount}
                          onChange={(e) =>
                            setOrderCount(item.id, parseInt(e.target.value, 10))
                          }
                          className="w-24 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-[var(--text-primary)] focus:border-[var(--brand-primary)] focus:outline-none"
                        />
                      </td>
                      <td className="py-3 pr-3 font-mono font-semibold text-[var(--brand-text)]">
                        {formatArea(item.surfaceAreaSavedCm2 * orderCount)}
                      </td>
                      <td className="py-3 pr-3 font-mono text-[var(--text-primary)]">
                        {formatMass(item.cardboardMassSavedG * orderCount)}
                      </td>
                      <td className="py-3 text-right space-x-2 whitespace-nowrap no-print">
                        <button
                          type="button"
                          onClick={() => onLoadSaved(item)}
                          className="font-semibold text-[var(--brand-text)] hover:underline cursor-pointer"
                        >
                          Open
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteSaved(item.id)}
                          aria-label={`Delete ${item.product.name}`}
                          className="text-[var(--rose-text)] hover:opacity-80 inline-flex items-center cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {/* Simulated Inventory Allocation Log (with Undo) */}
      {allocations.length > 0 && (
        <section className="bg-[var(--bg-surface)] rounded-xl border border-[var(--border-default)] p-5 shadow-xs space-y-3 no-print">
          <div>
            <h3 className="text-base font-semibold text-[var(--text-primary)] flex items-center gap-2">
              <PackageCheck className="w-4 h-4 text-[var(--brand-text)]" />
              Simulated Inventory Allocations ({allocations.length})
            </h3>
            <p className="text-xs text-[var(--text-secondary)]">
              Local browser stock deductions only—undo any allocation to restore quantities.
            </p>
          </div>
          <div className="divide-y divide-[var(--border-default)]">
            {allocations.slice(0, 6).map((alloc) => (
              <div
                key={alloc.id}
                className="py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs"
              >
                <div>
                  <span className="font-semibold text-[var(--text-primary)]">{alloc.summary}</span>
                  <span className="text-[var(--text-secondary)] ml-2">
                    ({alloc.deductions.map((d) => `-${d.qty} ${d.boxName}`).join(', ')})
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => onUndoAllocation(alloc.id)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[var(--border-default)] hover:bg-[var(--bg-surface-subtle)] text-xs font-medium text-[var(--text-primary)] cursor-pointer self-start sm:self-auto"
                >
                  <Undo2 className="w-3 h-3" />
                  Undo
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Optional Expandable More Details & Local Storage Notice */}
      <details className="bg-[var(--bg-surface-subtle)] rounded-xl border border-[var(--border-default)] p-4">
        <summary className="text-xs font-semibold text-[var(--text-primary)] flex items-center gap-2 cursor-pointer select-none">
          <Info className="w-4 h-4 text-[var(--brand-text)] shrink-0" />
          <span>View calculation details</span>
          <span className="ml-auto font-normal text-[var(--text-secondary)]">
            Simulated estimates · Saved locally in your browser
          </span>
        </summary>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs text-[var(--text-secondary)] leading-relaxed pt-3 mt-3 border-t border-[var(--border-default)]">
          <div className="space-y-1.5">
            <div className="font-semibold text-[var(--text-primary)]">Formulas Used</div>
            <p className="font-mono text-[var(--text-primary)]">
              External Dim = Internal + 2 × WallThickness
            </p>
            <p className="font-mono text-[var(--text-primary)]">
              Surface Area = 2 × (L×W + L×H + W×H)
            </p>
            <p className="font-mono text-[var(--text-primary)]">
              Est. Material Weight = (Area_cm² / 10,000) × Board_GSM
            </p>
            <p className="font-mono text-[var(--text-primary)]">
              Empty Space = Inside Box Volume − Product Volume
            </p>
          </div>
          <div className="space-y-1.5">
            <div className="font-semibold text-[var(--text-primary)]">Important Notes</div>
            <p>
              All savings are simulated estimates based on your entered box sizes and board weights.
              Unverified carbon numbers are intentionally left out.
            </p>
            <p className="text-[11px]">
              <strong>Privacy Note:</strong> Saved items stay in your browser&apos;s local storage
              without encryption. Avoid storing sensitive or confidential data.
            </p>
          </div>
        </div>
      </details>
    </div>
  );
};
