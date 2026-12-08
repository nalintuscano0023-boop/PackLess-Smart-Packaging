import React, { useMemo } from 'react';
import {
  ArrowRight,
  Calculator,
  Download,
  FileText,
  Info,
  Printer,
  Trash2,
} from 'lucide-react';
import { AppTab, SavedOptimization } from '../types/packaging';
import {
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
}) => {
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
    <div className="space-y-6">
      {/* Header & Exports */}
      <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-xs flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            Multi-Order Impact Simulator & Report
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            All figures below are <span className="font-semibold text-slate-700">simulated estimates</span>{' '}
            based on your saved optimizations and order volumes.
          </p>
        </div>

        {savedOptimizations.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 no-print">
            <button
              type="button"
              onClick={handleDownloadCsv}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Export CSV
            </button>
            <button
              type="button"
              onClick={handleDownloadSummary}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
            >
              <FileText className="w-3.5 h-3.5" />
              Summary (.txt)
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              Print Report
            </button>
          </div>
        )}
      </div>

      {savedOptimizations.length === 0 ? (
        <div className="bg-white rounded-xl border border-dashed border-slate-300 p-10 text-center space-y-3">
          <Calculator className="w-8 h-8 text-slate-400 mx-auto" />
          <h2 className="text-base font-semibold text-slate-900">
            No saved optimizations to simulate yet
          </h2>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Go to Optimize Packaging, test a product against your box library, and click "Save
            Optimization" to include it in multi-order simulations.
          </p>
          <button
            type="button"
            onClick={() => onNavigate('optimize')}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold cursor-pointer"
          >
            Go to Optimizer <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      ) : (
        <>
          {/* Simulated KPI Summary */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white rounded-xl border border-emerald-200 p-5 shadow-xs">
              <div className="text-[11px] uppercase tracking-wider font-semibold text-emerald-700">
                Simulated Material Saved (Area)
              </div>
              <div className="mt-2 text-2xl font-bold font-mono text-slate-900">
                {formatArea(summary.areaSavedCm2)}
              </div>
              <div className="mt-1 text-xs font-medium text-emerald-700">
                {summary.areaSavedPct.toFixed(1)}% reduction across{' '}
                {summary.totalOrders.toLocaleString()} orders
              </div>
            </div>

            <div className="bg-white rounded-xl border border-emerald-200 p-5 shadow-xs">
              <div className="text-[11px] uppercase tracking-wider font-semibold text-emerald-700">
                Est. Cardboard Waste Avoided
              </div>
              <div className="mt-2 text-2xl font-bold font-mono text-slate-900">
                {formatMass(summary.massSavedG)}
              </div>
              <div className="mt-1 text-xs font-medium text-emerald-700">
                {summary.massSavedPct.toFixed(1)}% estimated board mass reduction
              </div>
            </div>

            <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-xs">
              <div className="text-[11px] uppercase tracking-wider font-semibold text-slate-500">
                Packaging Volume Reduced
              </div>
              <div className="mt-2 text-2xl font-bold font-mono text-slate-900">
                {formatVolume(summary.volumeReducedCm3)}
              </div>
              <div className="mt-1 text-xs text-slate-500">
                {summary.volumeReducedPct.toFixed(1)}% smaller external shipping volume
              </div>
            </div>

            <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-xs">
              <div className="text-[11px] uppercase tracking-wider font-semibold text-slate-500">
                Empty Internal Space Reduced
              </div>
              <div className="mt-2 text-2xl font-bold font-mono text-slate-900">
                {formatVolume(summary.emptySpaceReducedCm3)}
              </div>
              <div className="mt-1 text-xs text-slate-500">
                Less unused air & void fill needed
              </div>
            </div>
          </div>

          {/* Before vs After Bar Chart */}
          <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-xs grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-slate-900">
                Total Cardboard Surface Area (Before vs After)
              </h3>
              <div className="space-y-2.5 text-xs">
                <div>
                  <div className="flex justify-between mb-1">
                    <span className="text-slate-600">Before Optimization (Baseline)</span>
                    <span className="font-mono font-semibold text-slate-900">
                      {formatArea(summary.totalBaselineAreaCm2)}
                    </span>
                  </div>
                  <div className="h-3.5 w-full rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className="h-full bg-slate-400 rounded-full transition-all"
                      style={{
                        width: `${(summary.totalBaselineAreaCm2 / maxArea) * 100}%`,
                      }}
                    />
                  </div>
                </div>
                <div>
                  <div className="flex justify-between mb-1">
                    <span className="text-emerald-800 font-medium">After Optimization (PackLess)</span>
                    <span className="font-mono font-semibold text-emerald-800">
                      {formatArea(summary.totalRecommendedAreaCm2)}
                    </span>
                  </div>
                  <div className="h-3.5 w-full rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className="h-full bg-emerald-600 rounded-full transition-all"
                      style={{
                        width: `${(summary.totalRecommendedAreaCm2 / maxArea) * 100}%`,
                      }}
                    />
                  </div>
                </div>
              </div>
            </div>

            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-slate-900">
                Total Internal Packaging Volume (Before vs After)
              </h3>
              <div className="space-y-2.5 text-xs">
                <div>
                  <div className="flex justify-between mb-1">
                    <span className="text-slate-600">Before Optimization (Baseline)</span>
                    <span className="font-mono font-semibold text-slate-900">
                      {formatVolume(summary.totalBaselineVolumeCm3)}
                    </span>
                  </div>
                  <div className="h-3.5 w-full rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className="h-full bg-slate-400 rounded-full transition-all"
                      style={{
                        width: `${(summary.totalBaselineVolumeCm3 / maxVol) * 100}%`,
                      }}
                    />
                  </div>
                </div>
                <div>
                  <div className="flex justify-between mb-1">
                    <span className="text-emerald-800 font-medium">After Optimization (PackLess)</span>
                    <span className="font-mono font-semibold text-emerald-800">
                      {formatVolume(summary.totalRecommendedVolumeCm3)}
                    </span>
                  </div>
                  <div className="h-3.5 w-full rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className="h-full bg-emerald-600 rounded-full transition-all"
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
          <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Simulate Order Volumes by Saved Product ({savedOptimizations.length})
                </h2>
                <p className="text-xs text-slate-500">
                  Adjust shipment quantities to estimate cumulative savings across orders.
                </p>
              </div>
              <div className="flex items-center gap-1.5 text-xs no-print">
                <span className="text-slate-500 mr-1">Set all:</span>
                {[50, 250, 1000].map((qty) => (
                  <button
                    key={qty}
                    type="button"
                    onClick={() => applyPresetToAll(qty)}
                    className="px-2.5 py-1 rounded-md border border-slate-200 hover:bg-slate-50 font-mono text-slate-700 cursor-pointer"
                  >
                    {qty}
                  </button>
                ))}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 uppercase tracking-wider">
                    <th className="py-2.5 pr-3 font-semibold">Product</th>
                    <th className="py-2.5 pr-3 font-semibold">Box Change</th>
                    <th className="py-2.5 pr-3 font-semibold">Simulated Orders</th>
                    <th className="py-2.5 pr-3 font-semibold">Est. Material Saved</th>
                    <th className="py-2.5 pr-3 font-semibold">Est. Mass Avoided</th>
                    <th className="py-2.5 text-right font-semibold no-print">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {lines.map(({ optimization: item, orderCount }) => (
                    <tr key={item.id} className="hover:bg-slate-50/60">
                      <td className="py-3 pr-3">
                        <div className="font-semibold text-slate-900">{item.product.name}</div>
                        <div className="text-[11px] text-slate-500">
                          {item.product.length}×{item.product.width}×{item.product.height}{' '}
                          {item.product.dimensionUnit} ·{' '}
                          {item.product.fragile ? 'Fragile' : 'Standard'}
                        </div>
                      </td>
                      <td className="py-3 pr-3">
                        <span className="text-slate-500">{item.baselineBoxName}</span>
                        <span className="mx-1 text-slate-400">→</span>
                        <span className="font-semibold text-emerald-800">
                          {item.recommendedBoxName}
                        </span>
                      </td>
                      <td className="py-3 pr-3">
                        <input
                          type="number"
                          min="0"
                          step="10"
                          value={orderCount}
                          onChange={(e) =>
                            setOrderCount(item.id, parseInt(e.target.value, 10))
                          }
                          className="w-24 rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-slate-900 focus:border-emerald-600 focus:outline-none"
                        />
                      </td>
                      <td className="py-3 pr-3 font-mono font-semibold text-emerald-700">
                        {formatArea(item.surfaceAreaSavedCm2 * orderCount)}
                      </td>
                      <td className="py-3 pr-3 font-mono text-slate-800">
                        {formatMass(item.cardboardMassSavedG * orderCount)}
                      </td>
                      <td className="py-3 text-right space-x-2 whitespace-nowrap no-print">
                        <button
                          type="button"
                          onClick={() => onLoadSaved(item)}
                          className="font-semibold text-emerald-700 hover:text-emerald-800 cursor-pointer"
                        >
                          Open
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteSaved(item.id)}
                          aria-label={`Delete ${item.product.name}`}
                          className="text-rose-600 hover:text-rose-700 inline-flex items-center cursor-pointer"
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

      {/* Transparency & Formulas Panel */}
      <section className="bg-slate-50 rounded-xl border border-slate-200 p-5 space-y-3">
        <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
          <Info className="w-4 h-4 text-emerald-700" />
          Calculation Formulas & Environmental Transparency
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs text-slate-600 leading-relaxed">
          <div className="space-y-1.5">
            <div className="font-semibold text-slate-800">Formulas Used</div>
            <p>
              <span className="font-mono text-slate-800">External Dim = Internal + 2 × WallThickness</span>
            </p>
            <p>
              <span className="font-mono text-slate-800">Cardboard Area = 2 × (L×W + L×H + W×H)</span>
            </p>
            <p>
              <span className="font-mono text-slate-800">Est. Cardboard Mass = (Area_cm² / 10,000) × Board_GSM</span>
            </p>
            <p>
              <span className="font-mono text-slate-800">Empty Space = Internal Box Volume − Product Volume</span>
            </p>
          </div>
          <div className="space-y-1.5">
            <div className="font-semibold text-slate-800">Important Assumptions & Scope</div>
            <p>
              PackLess distinguishes between <strong>packaging material saved</strong> (cardboard
              surface area & estimated board weight), <strong>packaging volume reduced</strong>, and{' '}
              <strong>empty internal space reduced</strong>.
            </p>
            <p>
              All figures are <strong>simulated estimates</strong>—not real-world verified
              savings—and depend on actual box die-cut flaps, material thickness, protective insert
              practices, and carrier dimensional rules. Carbon emission conversions are intentionally
              omitted unless a verified lifecycle factor is supplied.
            </p>
            <p className="text-[11px] text-slate-500">
              <strong>Local Storage Notice:</strong> Saved products, boxes, and calculations are
              stored unencrypted in your browser&apos;s localStorage. Do not enter personal data,
              passwords, or confidential business secrets.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
};
