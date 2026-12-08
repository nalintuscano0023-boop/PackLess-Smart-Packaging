import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookmarkCheck,
  Boxes,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  FileText,
  Info,
  Layers,
  Package,
  PackagePlus,
  Play,
  Printer,
  Recycle,
  RotateCcw,
  RotateCw,
  Shield,
  SlidersHorizontal,
  Sparkles,
  XCircle,
} from 'lucide-react';
import {
  BoxOption,
  DecisionMode,
  DimensionUnit,
  OptimizationObjective,
  OptimizationSettings,
  ProductSpec,
  SavedOptimization,
  SavedProduct,
  UserPreferences,
  WeightUnit,
} from '../types/packaging';
import { SAMPLE_SCENARIOS, SampleProductScenario } from '../data/presets';
import { optimizePackaging } from '../engine/optimizer';
import {
  generateBatchCsv,
  generateBatchSummaryText,
  runBatchOptimization,
} from '../engine/batchOptimizer';
import {
  MATERIAL_PRESETS,
  formatArea,
  formatDimsTriple,
  formatMass,
  formatVolume,
} from '../engine/units';
import { SECURITY_LIMITS, sanitizeExportFilename } from '../security/sanitize';
import { BoxComparisonVisual } from './BoxComparisonVisual';
import { BatchOptimizePanel } from './BatchOptimizePanel';
import { LibraryView } from './LibraryView';

export type OptimizeSubTab = 'single' | 'batch' | 'library';

interface OptimizeViewProps {
  subTab: OptimizeSubTab;
  onChangeSubTab: (tab: OptimizeSubTab) => void;
  isDemoMode: boolean;
  onLoadDemoScenario: (scenario: SampleProductScenario) => void;
  onResetDemo: () => void;
  onExitDemo: () => void;
  product: ProductSpec;
  onChangeProduct: (product: ProductSpec) => void;
  selectedProductId: string;
  onSelectSavedProduct: (item: SavedProduct) => void;
  savedProducts: SavedProduct[];
  onSaveProduct: (item: SavedProduct) => void;
  onDuplicateProduct: (item: SavedProduct) => void;
  onNewBlankProduct: () => void;
  boxes: BoxOption[];
  onSaveBox: (box: BoxOption) => void;
  onDeleteBox: (id: string) => void;
  onResetBoxes: () => void;
  settings: OptimizationSettings;
  onChangeSettings: (settings: OptimizationSettings) => void;
  userPreferences: UserPreferences;
  onChangeUserPreferences: (prefs: UserPreferences) => void;
  baselineBoxId: string;
  onChangeBaselineBoxId: (id: string) => void;
  onSaveOptimization: (record: SavedOptimization) => void;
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

const DECISION_MODES: Array<{
  id: DecisionMode;
  label: string;
  hint: string;
}> = [
  {
    id: 'balanced',
    label: 'Balanced Optimization',
    hint: 'Best balance of cardboard savings and standard protection (default).',
  },
  {
    id: 'material-savings',
    label: 'Maximum Material Savings',
    hint: 'Minimizes cardboard weight & area without dropping below safe clearance.',
  },
  {
    id: 'max-protection',
    label: 'Maximum Product Protection',
    hint: 'Adds extra cushion margin and favors stronger multi-wall cartons.',
  },
];

export const OptimizeView: React.FC<OptimizeViewProps> = ({
  subTab,
  onChangeSubTab,
  isDemoMode,
  onLoadDemoScenario,
  onResetDemo,
  onExitDemo,
  product,
  onChangeProduct,
  selectedProductId,
  onSelectSavedProduct,
  savedProducts,
  onSaveProduct,
  onDuplicateProduct,
  onNewBlankProduct,
  boxes,
  onSaveBox,
  onDeleteBox,
  onResetBoxes,
  settings,
  onChangeSettings,
  userPreferences,
  onChangeUserPreferences,
  baselineBoxId,
  onChangeBaselineBoxId,
  onSaveOptimization,
}) => {
  const [orderQty, setOrderQty] = useState<number>(1);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [justSavedOpt, setJustSavedOpt] = useState(false);
  const [justSavedProduct, setJustSavedProduct] = useState(false);
  const [isCalculating, setIsCalculating] = useState(false);

  const result = useMemo(
    () => optimizePackaging(product, boxes, settings, baselineBoxId || null, orderQty),
    [product, boxes, settings, baselineBoxId, orderQty]
  );

  // Also compute single-SKU batch allocation for repeat-order shortage & automatic impact summary
  const repeatBatch = useMemo(() => {
    if (!result.valid) return null;
    return runBatchOptimization(
      [
        {
          id: selectedProductId || 'current-product',
          product,
          baselineBoxId,
          orderQty: Math.max(1, orderQty),
        },
      ],
      boxes,
      settings
    );
  }, [result.valid, selectedProductId, product, baselineBoxId, orderQty, boxes, settings]);

  const updateField = <K extends keyof ProductSpec>(key: K, value: ProductSpec[K]) => {
    setJustSavedOpt(false);
    setJustSavedProduct(false);
    onChangeProduct({ ...product, [key]: value });
  };

  const handleSelectSaved = (id: string) => {
    const found = savedProducts.find((p) => p.id === id);
    if (!found) return;
    setJustSavedOpt(false);
    setJustSavedProduct(false);
    setOrderQty(found.defaultOrderQty || 1);
    onSelectSavedProduct(found);
  };

  const handleSaveCurrentProduct = () => {
    if (!result.valid) return;
    const now = new Date().toISOString();
    const id = selectedProductId || `prod-${Date.now()}`;
    onSaveProduct({
      ...product,
      id,
      preferredBaselineBoxId: baselineBoxId,
      defaultOrderQty: Math.max(1, orderQty),
      updatedAt: now,
    });
    setJustSavedProduct(true);
  };

  const handleDuplicateCurrentProduct = () => {
    const existing = savedProducts.find((p) => p.id === selectedProductId);
    const base: SavedProduct = existing ?? {
      ...product,
      id: `prod-${Date.now()}`,
      preferredBaselineBoxId: baselineBoxId,
      defaultOrderQty: Math.max(1, orderQty),
      updatedAt: new Date().toISOString(),
    };
    onDuplicateProduct(base);
    setJustSavedProduct(false);
  };

  const handleOneClickOptimize = () => {
    setIsCalculating(true);
    window.setTimeout(() => {
      setIsCalculating(false);
    }, 180);
  };

  const handleSaveResult = () => {
    if (!result.valid || !result.recommended) return;
    const rec = result.recommended;
    const base = result.baseline ?? rec;
    const comp = result.comparison;

    const record: SavedOptimization = {
      id: `opt-${Date.now()}`,
      createdAt: new Date().toISOString(),
      product: { ...product },
      settings: { ...settings },
      baselineBoxId: base.box.id,
      recommendedBoxId: rec.box.id,
      baselineBoxName: base.box.name,
      recommendedBoxName: rec.box.name,
      productVolumeCm3: result.productVolumeCm3,
      baselineSurfaceAreaCm2: base.externalSurfaceAreaCm2,
      recommendedSurfaceAreaCm2: rec.externalSurfaceAreaCm2,
      baselineCardboardMassG: base.estimatedCardboardMassG,
      recommendedCardboardMassG: rec.estimatedCardboardMassG,
      baselineInternalVolumeCm3: base.internalVolumeCm3,
      recommendedInternalVolumeCm3: rec.internalVolumeCm3,
      surfaceAreaSavedCm2: comp ? comp.surfaceAreaSavedCm2 : 0,
      cardboardMassSavedG: comp ? comp.cardboardMassSavedG : 0,
      volumeReducedCm3: comp ? comp.volumeReducedCm3 : 0,
      emptySpaceReducedCm3: comp ? comp.emptySpaceReducedCm3 : 0,
      explanationSummary: result.explanation[0] ?? '',
    };

    onSaveOptimization(record);
    setJustSavedOpt(true);
  };

  const activeClearanceMm = result.requiredClearancePerSideMm;
  const repeatItem = repeatBatch?.items[0] ?? null;

  return (
    <div className="space-y-5">
      {/* Interactive Demo Mode Banner */}
      {isDemoMode && (
        <div className="rounded-xl border border-emerald-300 bg-emerald-50/90 p-4 shadow-xs space-y-3 no-print">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
            <div className="space-y-0.5">
              <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-emerald-800">
                <Sparkles className="w-3.5 h-3.5" />
                Live Interactive Demo — Sample Data Only
              </div>
              <p className="text-xs text-emerald-900">
                Results below are computed in real time by the PackLess engine using sample demo
                data (not verified business savings).
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setJustSavedOpt(false);
                  setOrderQty(1);
                  onResetDemo();
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-emerald-300 hover:bg-emerald-100/60 text-xs font-semibold text-emerald-900 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset Demo
              </button>
              <button
                type="button"
                onClick={() => {
                  setJustSavedOpt(false);
                  onExitDemo();
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold cursor-pointer"
              >
                Enter My Own Product
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-emerald-200/80">
            <span className="text-[11px] font-semibold text-emerald-800">Try Sample Product:</span>
            {SAMPLE_SCENARIOS.map((sc) => (
              <button
                key={sc.id}
                type="button"
                onClick={() => {
                  setJustSavedOpt(false);
                  setOrderQty(1);
                  onLoadDemoScenario(sc);
                }}
                className={`px-2.5 py-1 rounded-full text-xs font-medium border transition-colors cursor-pointer ${
                  product.name === sc.product.name
                    ? 'bg-emerald-700 border-emerald-700 text-white'
                    : 'bg-white border-emerald-300 text-emerald-900 hover:bg-emerald-100/50'
                }`}
              >
                {sc.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Top Assistant Bar: Workflow Mode + Decision Mode */}
      <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs space-y-4 no-print">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
          {/* Single vs Batch vs Library Toggle */}
          <div className="inline-flex flex-wrap rounded-lg border border-slate-200 bg-slate-50 p-0.5 self-start">
            <button
              type="button"
              onClick={() => onChangeSubTab('single')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                subTab === 'single'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Package className="w-3.5 h-3.5" />
              Quick Optimize
            </button>
            <button
              type="button"
              onClick={() => onChangeSubTab('batch')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                subTab === 'batch'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              Batch Orders ({savedProducts.length})
            </button>
            <button
              type="button"
              onClick={() => onChangeSubTab('library')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                subTab === 'library'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Boxes className="w-3.5 h-3.5" />
              Packaging Library ({boxes.length})
            </button>
          </div>

          {/* Decision Mode Selector */}
          {subTab !== 'library' && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mr-1">
                Decision Mode:
              </span>
              {DECISION_MODES.map((m) => {
                const active = settings.decisionMode === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    title={m.hint}
                    onClick={() => {
                      setJustSavedOpt(false);
                      onChangeSettings({ ...settings, decisionMode: m.id });
                      onChangeUserPreferences({ ...userPreferences, defaultDecisionMode: m.id });
                    }}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                      active
                        ? 'bg-emerald-700 border-emerald-700 text-white shadow-xs'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {m.label}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Saved Product Auto-Fill Strip (in Single Mode) */}
        {subTab === 'single' && (
          <div className="pt-3 border-t border-slate-100 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 flex-1">
              <span className="text-xs font-semibold text-slate-600 inline-flex items-center gap-1">
                <Sparkles className="w-3.5 h-3.5 text-emerald-700" />
                Saved Products (Auto-Fill):
              </span>
              <select
                value={selectedProductId}
                onChange={(e) => handleSelectSaved(e.target.value)}
                aria-label="Select a saved product to auto-fill"
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium bg-white text-slate-800 focus:border-emerald-600 focus:outline-none min-w-[220px]"
              >
                <option value="">-- Custom / Unsaved Product --</option>
                {savedProducts.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.length}×{p.width}×{p.height} {p.dimensionUnit})
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={handleSaveCurrentProduct}
                disabled={!result.valid}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-50 text-xs font-medium text-slate-700 cursor-pointer"
              >
                <PackagePlus className="w-3.5 h-3.5 text-emerald-700" />
                {justSavedProduct
                  ? 'Product Saved'
                  : selectedProductId
                    ? 'Update Saved'
                    : 'Save Product'}
              </button>

              <button
                type="button"
                onClick={handleDuplicateCurrentProduct}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-medium text-slate-700 cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
                Duplicate
              </button>

              <button
                type="button"
                onClick={() => {
                  setJustSavedOpt(false);
                  setJustSavedProduct(false);
                  setOrderQty(1);
                  onNewBlankProduct();
                }}
                className="px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-500 hover:text-slate-800 cursor-pointer"
              >
                + New Blank
              </button>
            </div>

            <button
              type="button"
              onClick={() => onChangeSubTab('library')}
              className="text-xs font-medium text-emerald-700 hover:text-emerald-800 cursor-pointer self-start lg:self-auto"
            >
              Add / Edit Boxes ({boxes.length}) →
            </button>
          </div>
        )}
      </div>

      {/* SUB-TAB ROUTING */}
      {subTab === 'library' ? (
        <LibraryView
          boxes={boxes}
          onSaveBox={onSaveBox}
          onDeleteBox={onDeleteBox}
          onResetDefaults={onResetBoxes}
        />
      ) : subTab === 'batch' ? (
        <BatchOptimizePanel
          savedProducts={savedProducts}
          boxes={boxes}
          settings={settings}
        />
      ) : (
        /* SINGLE / REPEAT ORDER WORKFLOW */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* LEFT COLUMN: Product Details & Progressive Disclosure Settings */}
          <div className="lg:col-span-4 space-y-5 no-print">
            <section className="bg-white rounded-xl border border-slate-200 p-5 shadow-xs space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                  <Package className="w-4 h-4 text-emerald-700" />
                  Product &amp; Order Details
                </h2>
                <span className="text-[11px] font-mono text-slate-500">
                  Vol: {result.valid ? formatVolume(result.productVolumeCm3) : '—'}
                </span>
              </div>

              <div className="space-y-3.5">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Product Name
                  </label>
                  <input
                    type="text"
                    maxLength={SECURITY_LIMITS.MAX_NAME_LENGTH}
                    value={product.name}
                    onChange={(e) => updateField('name', e.target.value)}
                    placeholder="e.g., Ceramic Mug Set"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                  />
                </div>

                <div className="grid grid-cols-4 gap-2 items-end">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Length</label>
                    <input
                      type="number"
                      step="any"
                      min="0"
                      value={product.length || ''}
                      onChange={(e) => updateField('length', parseFloat(e.target.value) || 0)}
                      className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-sm font-mono focus:border-emerald-600 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Width</label>
                    <input
                      type="number"
                      step="any"
                      min="0"
                      value={product.width || ''}
                      onChange={(e) => updateField('width', parseFloat(e.target.value) || 0)}
                      className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-sm font-mono focus:border-emerald-600 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Height</label>
                    <input
                      type="number"
                      step="any"
                      min="0"
                      value={product.height || ''}
                      onChange={(e) => updateField('height', parseFloat(e.target.value) || 0)}
                      className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-sm font-mono focus:border-emerald-600 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Unit</label>
                    <select
                      value={product.dimensionUnit}
                      onChange={(e) => {
                        const unit = e.target.value as DimensionUnit;
                        updateField('dimensionUnit', unit);
                        onChangeUserPreferences({ ...userPreferences, defaultDimensionUnit: unit });
                      }}
                      className="w-full rounded-lg border border-slate-300 px-2 py-2 text-sm bg-white focus:border-emerald-600 focus:outline-none"
                    >
                      <option value="cm">cm</option>
                      <option value="mm">mm</option>
                      <option value="in">in</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-6 gap-2">
                  <div className="col-span-2">
                    <label className="block text-xs font-medium text-slate-700 mb-1">Weight</label>
                    <input
                      type="number"
                      step="any"
                      min="0"
                      value={product.weight || ''}
                      onChange={(e) => updateField('weight', parseFloat(e.target.value) || 0)}
                      className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-sm font-mono focus:border-emerald-600 focus:outline-none"
                    />
                  </div>
                  <div className="col-span-2">
                    <label className="block text-xs font-medium text-slate-700 mb-1">Unit</label>
                    <select
                      value={product.weightUnit}
                      onChange={(e) => {
                        const wUnit = e.target.value as WeightUnit;
                        updateField('weightUnit', wUnit);
                        onChangeUserPreferences({ ...userPreferences, defaultWeightUnit: wUnit });
                      }}
                      className="w-full rounded-lg border border-slate-300 px-2 py-2 text-sm bg-white focus:border-emerald-600 focus:outline-none"
                    >
                      <option value="kg">kg</option>
                      <option value="g">g</option>
                      <option value="lb">lb</option>
                    </select>
                  </div>
                  <div className="col-span-2">
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Orders Qty
                    </label>
                      <input
                        type="number"
                        min="1"
                        max={SECURITY_LIMITS.MAX_QUANTITY}
                        step="1"
                        value={orderQty}
                        onChange={(e) =>
                          setOrderQty(
                            Math.min(
                              SECURITY_LIMITS.MAX_QUANTITY,
                              Math.max(1, parseInt(e.target.value, 10) || 1)
                            )
                          )
                        }
                        className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-sm font-mono focus:border-emerald-600 focus:outline-none"
                      />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Product Protection Tier
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => updateField('fragile', false)}
                      className={`py-2 px-3 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
                        !product.fragile
                          ? 'bg-emerald-50 border-emerald-600 text-emerald-900'
                          : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      Non-Fragile
                    </button>
                    <button
                      type="button"
                      onClick={() => updateField('fragile', true)}
                      className={`py-2 px-3 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
                        product.fragile
                          ? 'bg-amber-50 border-amber-500 text-amber-900'
                          : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      Fragile Item
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Current / Baseline Box (for comparison)
                  </label>
                  <select
                    value={baselineBoxId}
                    onChange={(e) => {
                      setJustSavedOpt(false);
                      onChangeBaselineBoxId(e.target.value);
                    }}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white focus:border-emerald-600 focus:outline-none"
                  >
                    <option value="">None (show best box only)</option>
                    {boxes.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name} ({b.length}×{b.width}×{b.height} {b.dimensionUnit})
                      </option>
                    ))}
                  </select>
                </div>

                {/* One-Click Optimize CTA */}
                <button
                  type="button"
                  onClick={handleOneClickOptimize}
                  disabled={!result.valid}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-300 text-white py-2.5 text-sm font-semibold shadow-xs transition-colors cursor-pointer"
                >
                  <Play className="w-4 h-4" />
                  {isCalculating ? 'Optimizing...' : 'Optimize Packaging'}
                </button>
              </div>
            </section>

            {/* Progressive Disclosure: Advanced Settings */}
            <section className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
              <button
                type="button"
                onClick={() => setShowAdvanced((s) => !s)}
                className="w-full px-5 py-3.5 flex items-center justify-between text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                <span className="inline-flex items-center gap-2">
                  <SlidersHorizontal className="w-3.5 h-3.5 text-emerald-700" />
                  Advanced Protection &amp; Rotation Settings
                </span>
                {showAdvanced ? (
                  <ChevronUp className="w-4 h-4 text-slate-400" />
                ) : (
                  <ChevronDown className="w-4 h-4 text-slate-400" />
                )}
              </button>

              {showAdvanced && (
                <div className="px-5 pb-5 pt-2 border-t border-slate-100 space-y-3.5">
                  <div className="space-y-2">
                    <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={product.allowRotation}
                        onChange={(e) => updateField('allowRotation', e.target.checked)}
                        className="rounded border-slate-300 text-emerald-700 focus:ring-emerald-600"
                      />
                      <span className="inline-flex items-center gap-1 font-medium">
                        <RotateCw className="w-3.5 h-3.5 text-slate-500" />
                        Allow product rotation for better fit
                      </span>
                    </label>
                    {product.allowRotation && (
                      <label className="flex items-center gap-2 text-xs text-slate-600 pl-5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={product.keepUpright}
                          onChange={(e) => updateField('keepUpright', e.target.checked)}
                          className="rounded border-slate-300 text-emerald-700 focus:ring-emerald-600"
                        />
                        <span>Keep upright (do not tip)</span>
                      </label>
                    )}
                  </div>

                  <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-800">
                        Base {product.fragile ? 'Fragile' : 'Standard'} Clearance
                      </span>
                      <span className="font-mono font-semibold text-emerald-800">
                        {activeClearanceMm} mm/side (active)
                      </span>
                    </div>
                    <input
                      type="range"
                      min={product.fragile ? 15 : 5}
                      max={product.fragile ? 60 : 30}
                      step={1}
                      value={
                        product.fragile
                          ? settings.fragileClearanceMm
                          : settings.nonFragileClearanceMm
                      }
                      onChange={(e) => {
                        const val = parseInt(e.target.value, 10);
                        setJustSavedOpt(false);
                        onChangeSettings({
                          ...settings,
                          ...(product.fragile
                            ? { fragileClearanceMm: val }
                            : { nonFragileClearanceMm: val }),
                        });
                      }}
                      className="w-full accent-emerald-700 cursor-pointer"
                    />
                  </div>

                  <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={settings.preferReusable}
                      onChange={(e) =>
                        onChangeSettings({ ...settings, preferReusable: e.target.checked })
                      }
                      className="rounded border-slate-300 text-emerald-700 focus:ring-emerald-600"
                    />
                    <span className="font-medium">Prioritize clean reusable boxes first</span>
                  </label>

                  <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={settings.ignoreOutOfStock}
                      onChange={(e) =>
                        onChangeSettings({ ...settings, ignoreOutOfStock: e.target.checked })
                      }
                      className="rounded border-slate-300 text-emerald-700 focus:ring-emerald-600"
                    />
                    <span>Skip boxes with 0 stock quantity</span>
                  </label>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Material Tie-Breaker Metric
                    </label>
                    <select
                      value={settings.optimizeBy}
                      onChange={(e) =>
                        onChangeSettings({
                          ...settings,
                          optimizeBy: e.target.value as OptimizationObjective,
                        })
                      }
                      className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs bg-white focus:border-emerald-600 focus:outline-none"
                    >
                      <option value="surface-area">Cardboard Surface Area (cm²)</option>
                      <option value="cardboard-mass">Estimated Cardboard Weight (g)</option>
                    </select>
                  </div>
                </div>
              )}
            </section>
          </div>

          {/* RIGHT COLUMN: Recommendation, Alternatives, Shortage Alert, Visuals */}
          <div className="lg:col-span-8 space-y-5">
            {/* Validation Errors */}
            {!result.valid && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 space-y-1.5">
                <div className="text-sm font-semibold text-rose-800 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4" />
                  Fix Product Inputs to Run Optimization
                </div>
                <ul className="list-disc pl-5 text-xs text-rose-700 space-y-0.5">
                  {result.validationErrors.map((err, i) => (
                    <li key={i}>{err}</li>
                  ))}
                </ul>
              </div>
            )}

            {/* Inventory Shortage Banner for Repeat Orders */}
            {result.valid && repeatItem?.shortage && (
              <div className="rounded-xl border border-amber-300 bg-amber-50/90 p-4 space-y-2">
                <div className="flex items-center gap-2 text-sm font-semibold text-amber-900">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                  Inventory Shortage for {orderQty} Orders
                </div>
                <p className="text-xs text-amber-900">
                  <strong>{repeatItem.shortage.boxName}</strong> has{' '}
                  <span className="font-mono font-semibold">
                    {repeatItem.shortage.availableQty}
                  </span>{' '}
                  units in stock, leaving a shortfall of{' '}
                  <span className="font-mono font-bold text-rose-700">
                    {repeatItem.shortage.shortfallQty} units
                  </span>
                  .
                  {repeatItem.shortage.alternativeBox
                    ? ` Safe fallback: use "${repeatItem.shortage.alternativeBox.box.name}" for the remaining ${repeatItem.fallbackQty} orders (+${formatArea(repeatItem.shortage.additionalAreaPerUnitCm2)} / +${formatMass(repeatItem.shortage.additionalMassPerUnitG)} per unit).`
                    : ' No secondary box in stock can safely fit this product—restock required.'}
                </p>
              </div>
            )}

            {/* Primary Recommendation + Automatic Impact Summary */}
            {result.valid && result.recommended && (
              <section className="bg-white rounded-xl border border-slate-200 p-5 sm:p-6 shadow-xs space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 uppercase tracking-wider">
                        <CheckCircle2 className="w-4 h-4" />
                        Recommended Packaging
                      </span>
                      {result.recommended.box.isReusable ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[11px] font-semibold">
                          <Recycle className="w-3 h-3" /> Reusable ({result.recommended.box.condition ?? 'good'})
                        </span>
                      ) : (
                        <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 text-[11px] font-medium">
                          New Recyclable Carton
                        </span>
                      )}
                    </div>
                    <h2 className="text-xl sm:text-2xl font-bold text-slate-900">
                      {result.recommended.box.name}
                    </h2>
                    <p className="text-xs text-slate-600">
                      Internal:{' '}
                      <span className="font-mono font-semibold text-slate-800">
                        {formatDimsTriple(result.recommended.internalMm, product.dimensionUnit)}
                      </span>{' '}
                      · {MATERIAL_PRESETS[result.recommended.box.materialType].label} (
                      {result.recommended.box.boardGsm} gsm)
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0 no-print">
                    <button
                      type="button"
                      onClick={handleSaveResult}
                      className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                        justSavedOpt
                          ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                          : 'bg-emerald-700 hover:bg-emerald-800 text-white shadow-xs'
                      }`}
                    >
                      <BookmarkCheck className="w-4 h-4" />
                      {justSavedOpt ? 'Saved to History' : 'Save Result'}
                    </button>
                    {repeatBatch && (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            triggerDownload(
                              sanitizeExportFilename(`packless-${product.name}`, 'csv'),
                              generateBatchCsv(repeatBatch, settings),
                              'text/csv;charset=utf-8;'
                            )
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-medium text-slate-700 cursor-pointer"
                          title="Export CSV summary"
                        >
                          <Download className="w-3.5 h-3.5" />
                          CSV
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            triggerDownload(
                              sanitizeExportFilename(`packless-${product.name}`, 'txt'),
                              generateBatchSummaryText(repeatBatch, settings),
                              'text/plain;charset=utf-8;'
                            )
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-medium text-slate-700 cursor-pointer"
                          title="Export text summary"
                        >
                          <FileText className="w-3.5 h-3.5" />
                          TXT
                        </button>
                        <button
                          type="button"
                          onClick={() => window.print()}
                          className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-medium text-slate-700 cursor-pointer"
                          title="Print or save PDF"
                        >
                          <Printer className="w-3.5 h-3.5" />
                          PDF
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {/* Automatic Impact Summary (scales cleanly for 1 or N repeat orders!) */}
                {result.comparison && repeatBatch && (
                  <div className="space-y-2">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      Automatic Impact Summary{' '}
                      {orderQty > 1
                        ? `(Simulated across ${orderQty.toLocaleString()} orders)`
                        : '(Per shipment vs. current baseline)'}
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      <div className="rounded-lg bg-emerald-50/70 border border-emerald-200 p-3">
                        <div className="text-[11px] font-medium text-emerald-800">
                          Cardboard Area Saved
                        </div>
                        <div className="mt-1 text-lg font-bold font-mono text-emerald-900">
                          {formatArea(Math.abs(repeatBatch.areaSavedCm2))}
                        </div>
                        <div className="text-[11px] font-medium text-emerald-700">
                          {repeatBatch.areaSavedPct >= 0
                            ? `${repeatBatch.areaSavedPct.toFixed(1)}% area reduction`
                            : `${Math.abs(repeatBatch.areaSavedPct).toFixed(1)}% added (safety)`}
                        </div>
                      </div>

                      <div className="rounded-lg bg-emerald-50/70 border border-emerald-200 p-3">
                        <div className="text-[11px] font-medium text-emerald-800">
                          Est. Cardboard Mass Saved
                        </div>
                        <div className="mt-1 text-lg font-bold font-mono text-emerald-900">
                          {formatMass(Math.abs(repeatBatch.massSavedG))}
                        </div>
                        <div className="text-[11px] font-medium text-emerald-700">
                          {repeatBatch.massSavedPct >= 0
                            ? `${repeatBatch.massSavedPct.toFixed(1)}% mass reduction`
                            : 'Added for protection'}
                        </div>
                      </div>

                      <div className="rounded-lg bg-slate-50 border border-slate-200 p-3">
                        <div className="text-[11px] font-medium text-slate-600">
                          Box Volume Reduced
                        </div>
                        <div className="mt-1 text-lg font-bold font-mono text-slate-900">
                          {formatVolume(Math.abs(repeatBatch.volumeReducedCm3))}
                        </div>
                        <div className="text-[11px] font-medium text-slate-500">
                          {repeatBatch.volumeReducedPct >= 0
                            ? `${repeatBatch.volumeReducedPct.toFixed(1)}% smaller volume`
                            : 'Larger than baseline'}
                        </div>
                      </div>

                      <div className="rounded-lg bg-[#f7f6f2] border border-[#e6e3dc] p-3">
                        <div className="text-[11px] font-medium text-[#5c645e]">
                          Empty Void Reduced
                        </div>
                        <div className="mt-1 text-lg font-bold font-mono text-[#181a18]">
                          {formatVolume(Math.abs(repeatBatch.emptyVoidReducedCm3))}
                        </div>
                        <div className="text-[11px] font-medium text-[#5c645e]">
                          {result.comparison.emptySpaceReducedPct >= 0
                            ? `${result.comparison.emptySpaceReducedPct.toFixed(1)}% less void`
                            : 'Extra cushion space'}
                        </div>
                      </div>
                    </div>

                    {/* Original vs Recommended Material Usage Bar Chart */}
                    <div className="rounded-lg border border-[#e6e3dc] bg-[#f7f6f2]/60 p-3.5 space-y-2.5">
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-[#5c645e]">
                        Original vs. Recommended Usage
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                        {(() => {
                          const maxA = Math.max(
                            repeatBatch.totalBaselineAreaCm2,
                            repeatBatch.totalOptimizedAreaCm2,
                            1
                          );
                          const maxM = Math.max(
                            repeatBatch.totalBaselineMassG,
                            repeatBatch.totalOptimizedMassG,
                            1
                          );
                          return (
                            <>
                              <div className="space-y-1.5">
                                <div className="flex justify-between text-[11px] text-[#5c645e]">
                                  <span>Cardboard Surface Area</span>
                                  <span className="font-mono text-[#181a18]">
                                    {formatArea(repeatBatch.totalBaselineAreaCm2)} →{' '}
                                    <strong className="text-[#14532d]">
                                      {formatArea(repeatBatch.totalOptimizedAreaCm2)}
                                    </strong>
                                  </span>
                                </div>
                                <div className="space-y-1">
                                  <div className="h-2 rounded-full bg-[#e6e3dc] overflow-hidden">
                                    <div
                                      className="h-full bg-[#8b948e] rounded-full transition-all"
                                      style={{
                                        width: `${(repeatBatch.totalBaselineAreaCm2 / maxA) * 100}%`,
                                      }}
                                    />
                                  </div>
                                  <div className="h-2 rounded-full bg-[#e6e3dc] overflow-hidden">
                                    <div
                                      className="h-full bg-[#14532d] rounded-full transition-all"
                                      style={{
                                        width: `${(repeatBatch.totalOptimizedAreaCm2 / maxA) * 100}%`,
                                      }}
                                    />
                                  </div>
                                </div>
                              </div>

                              <div className="space-y-1.5">
                                <div className="flex justify-between text-[11px] text-[#5c645e]">
                                  <span>Est. Cardboard Mass</span>
                                  <span className="font-mono text-[#181a18]">
                                    {formatMass(repeatBatch.totalBaselineMassG)} →{' '}
                                    <strong className="text-[#14532d]">
                                      {formatMass(repeatBatch.totalOptimizedMassG)}
                                    </strong>
                                  </span>
                                </div>
                                <div className="space-y-1">
                                  <div className="h-2 rounded-full bg-[#e6e3dc] overflow-hidden">
                                    <div
                                      className="h-full bg-[#8b948e] rounded-full transition-all"
                                      style={{
                                        width: `${(repeatBatch.totalBaselineMassG / maxM) * 100}%`,
                                      }}
                                    />
                                  </div>
                                  <div className="h-2 rounded-full bg-[#e6e3dc] overflow-hidden">
                                    <div
                                      className="h-full bg-[#14532d] rounded-full transition-all"
                                      style={{
                                        width: `${(repeatBatch.totalOptimizedMassG / maxM) * 100}%`,
                                      }}
                                    />
                                  </div>
                                </div>
                              </div>
                            </>
                          );
                        })()}
                      </div>
                    </div>
                  </div>
                )}

                {/* Why This Box? */}
                <div className="rounded-lg bg-slate-50 border border-slate-200 p-4 space-y-2">
                  <div className="text-xs font-semibold uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
                    <Info className="w-3.5 h-3.5 text-emerald-700" />
                    Why This Box?
                  </div>
                  <ul className="space-y-1.5 text-xs sm:text-sm text-slate-700">
                    {result.explanation.map((line, i) => (
                      <li key={i} className="flex items-start gap-2">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-600 mt-1.5 shrink-0" />
                        <span>{line}</span>
                      </li>
                    ))}
                  </ul>
                  {result.recommended.warnings.length > 0 && (
                    <div className="pt-2 mt-2 border-t border-slate-200 space-y-1">
                      {result.recommended.warnings.map((w, idx) => (
                        <div
                          key={idx}
                          className="flex items-center gap-1.5 text-xs text-amber-800 font-medium"
                        >
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                          <span>{w}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </section>
            )}

            {/* Up to 3 Smart Alternative Recommendations */}
            {result.valid && result.alternatives.length > 1 && (
              <section className="bg-white rounded-xl border border-slate-200 p-5 shadow-xs space-y-3">
                <div>
                  <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                    <Shield className="w-4 h-4 text-emerald-700" />
                    Smart Alternative Options ({result.alternatives.length})
                  </h3>
                  <p className="text-xs text-slate-500">
                    Compare material efficiency, protection strength, and ready inventory before deciding.
                  </p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  {result.alternatives.map((alt) => {
                    const isPrimary = alt.evaluation.box.id === result.recommended?.box.id;
                    return (
                      <div
                        key={alt.role}
                        className={`rounded-lg border p-3.5 flex flex-col justify-between gap-2.5 ${
                          isPrimary
                            ? 'border-emerald-500 bg-emerald-50/40'
                            : 'border-slate-200 bg-slate-50/50'
                        }`}
                      >
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between gap-1">
                            <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-800">
                              {alt.title}
                            </span>
                            {alt.isReusableMatch && (
                              <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800">
                                Reusable
                              </span>
                            )}
                          </div>
                          <div className="text-sm font-semibold text-slate-900">
                            {alt.evaluation.box.name}
                          </div>
                          <div className="text-[11px] font-mono text-slate-600">
                            {formatArea(alt.evaluation.externalSurfaceAreaCm2)} ·{' '}
                            {formatMass(alt.evaluation.estimatedCardboardMassG)}
                          </div>
                          <p className="text-xs text-slate-700 leading-snug">{alt.reason}</p>
                        </div>
                        <div className="pt-2 border-t border-slate-200/80 text-[11px] text-slate-500">
                          <span className="font-semibold text-slate-600">Trade-off:</span>{' '}
                          {alt.tradeOff}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {/* No Suitable Box Found State */}
            {result.valid && !result.recommended && (
              <section className="rounded-xl border border-amber-200 bg-amber-50/70 p-6 space-y-3">
                <div className="flex items-center gap-2 text-amber-900 font-semibold text-base">
                  <AlertTriangle className="w-5 h-5 text-amber-600" />
                  No Available Box Fits With Required Protection
                </div>
                <ul className="space-y-1 text-sm text-amber-900/90">
                  {result.explanation.map((line, i) => (
                    <li key={i}>{line}</li>
                  ))}
                </ul>
                <div className="rounded-lg bg-white border border-amber-200 p-3 text-xs text-slate-700 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <span className="font-semibold text-slate-900">
                      Minimum Internal Dimensions Needed:{' '}
                    </span>
                    <span className="font-mono font-bold text-emerald-800">
                      {formatDimsTriple(result.minimumNeededInternalMm, product.dimensionUnit)}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => onChangeSubTab('library')}
                    className="px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold cursor-pointer"
                  >
                    Add Box to Library
                  </button>
                </div>
              </section>
            )}

            {/* Visual 2D / 3D Comparison */}
            {result.valid && (result.recommended || result.baseline) && (
              <BoxComparisonVisual
                productName={product.name}
                productDimsMm={result.productDimsMm}
                clearancePerSideMm={result.requiredClearancePerSideMm}
                unit={product.dimensionUnit}
                baseline={result.baseline}
                recommended={result.recommended}
              />
            )}

            {/* All Evaluated Boxes Breakdown */}
            {result.valid && result.evaluations.length > 0 && (
              <section className="bg-white rounded-xl border border-slate-200 p-5 shadow-xs space-y-3">
                <div>
                  <h3 className="text-base font-semibold text-slate-900">
                    All Library Boxes Evaluated ({result.evaluations.length})
                  </h3>
                  <p className="text-xs text-slate-500">
                    PackLess evaluates every box automatically so you do not have to compare manually.
                  </p>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500 uppercase tracking-wider">
                        <th className="py-2 pr-3 font-semibold">Box</th>
                        <th className="py-2 pr-3 font-semibold">Status</th>
                        <th className="py-2 pr-3 font-semibold">
                          Internal ({product.dimensionUnit})
                        </th>
                        <th className="py-2 pr-3 font-semibold">Surface Area</th>
                        <th className="py-2 pr-3 font-semibold">Est. Mass</th>
                        <th className="py-2 pr-3 font-semibold">Fit / Rejection Notes</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {result.evaluations.map((ev) => {
                        const isRec = ev.status === 'recommended';
                        const isSuitable = ev.status === 'suitable';
                        return (
                          <tr
                            key={ev.box.id}
                            className={isRec ? 'bg-emerald-50/50' : 'hover:bg-slate-50/70'}
                          >
                            <td className="py-2.5 pr-3">
                              <div className="font-semibold text-slate-900 flex items-center gap-1.5">
                                {ev.box.name}
                                {ev.box.isReusable && (
                                  <span className="text-[10px] font-semibold px-1.5 py-0.2 rounded-full bg-emerald-100 text-emerald-800">
                                    Reusable
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] text-slate-500">
                                {MATERIAL_PRESETS[ev.box.materialType].shortLabel}
                                {ev.box.availableQty !== null
                                  ? ` · ${ev.box.availableQty} in stock`
                                  : ''}
                              </div>
                            </td>
                            <td className="py-2.5 pr-3">
                              {isRec && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-semibold">
                                  <CheckCircle2 className="w-3 h-3" /> Recommended
                                </span>
                              )}
                              {isSuitable && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 font-medium">
                                  Suitable
                                </span>
                              )}
                              {ev.status === 'rejected' && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 font-medium">
                                  <XCircle className="w-3 h-3" /> Rejected
                                </span>
                              )}
                            </td>
                            <td className="py-2.5 pr-3 font-mono text-slate-800 whitespace-nowrap">
                              {formatDimsTriple(ev.internalMm, product.dimensionUnit).replace(
                                ` ${product.dimensionUnit}`,
                                ''
                              )}
                            </td>
                            <td className="py-2.5 pr-3 font-mono text-slate-800 whitespace-nowrap">
                              {formatArea(ev.externalSurfaceAreaCm2)}
                            </td>
                            <td className="py-2.5 pr-3 font-mono text-slate-800 whitespace-nowrap">
                              {formatMass(ev.estimatedCardboardMassG)}
                            </td>
                            <td className="py-2.5 pr-3 max-w-xs">
                              {ev.status === 'rejected' ? (
                                <span className="text-rose-700">{ev.rejectionReason}</span>
                              ) : (
                                <div className="text-slate-600">
                                  <span className="font-mono font-medium text-slate-800">
                                    {ev.spaceUtilizationPct?.toFixed(0)}% fill
                                  </span>{' '}
                                  · {ev.bestOrientation?.orientationLabel}
                                </div>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
