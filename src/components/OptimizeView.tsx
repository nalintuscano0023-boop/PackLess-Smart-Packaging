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
  FlaskConical,
  Info,
  Layers,
  Package,
  PackageCheck,
  PackagePlus,
  Play,
  Printer,
  Recycle,
  RotateCcw,
  RotateCw,
  Shield,
  SlidersHorizontal,
  Sparkles,
  Undo2,
  XCircle,
} from 'lucide-react';
import {
  AllocationRecord,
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
import { WhatIfSimulatorPanel } from './WhatIfSimulatorPanel';

export type OptimizeSubTab = 'single' | 'whatif' | 'batch' | 'library';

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

const DECISION_MODES: Array<{
  id: DecisionMode;
  label: string;
  hint: string;
}> = [
  {
    id: 'balanced',
    label: 'Best Balanced Option',
    hint: 'Balances material efficiency, protection, and available inventory (default).',
  },
  {
    id: 'material-savings',
    label: 'Best Material Efficiency',
    hint: 'Lowest estimated cardboard usage while meeting required fit and protection.',
  },
  {
    id: 'max-protection',
    label: 'Best Protection',
    hint: 'Prioritizes stronger multi-wall protection and extra cushioning margin.',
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
  allocations,
  onConfirmAllocation,
  onUndoAllocation,
}) => {
  const [orderQty, setOrderQty] = useState<number>(1);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [justSavedOpt, setJustSavedOpt] = useState(false);
  const [justSavedProduct, setJustSavedProduct] = useState(false);
  const [justAllocatedId, setJustAllocatedId] = useState<string | null>(null);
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
      orderQty: Math.max(1, orderQty),
      isDemo: isDemoMode,
    };

    onSaveOptimization(record);
    setJustSavedOpt(true);
  };

  const handleConfirmSingleAllocation = () => {
    if (!repeatItem || !repeatItem.primaryBox) return;
    const deductions = [];
    if (repeatItem.fulfilledByPrimaryQty > 0 && repeatItem.primaryBox.box.availableQty !== null) {
      deductions.push({
        boxId: repeatItem.primaryBox.box.id,
        boxName: repeatItem.primaryBox.box.name,
        qty: repeatItem.fulfilledByPrimaryQty,
      });
    }
    if (repeatItem.fallbackBox && repeatItem.fallbackQty > 0 && repeatItem.fallbackBox.box.availableQty !== null) {
      deductions.push({
        boxId: repeatItem.fallbackBox.box.id,
        boxName: repeatItem.fallbackBox.box.name,
        qty: repeatItem.fallbackQty,
      });
    }
    if (deductions.length === 0) return;

    const id = `alloc-${Date.now()}`;
    onConfirmAllocation({
      id,
      createdAt: new Date().toISOString(),
      summary: `${product.name} (${orderQty} orders)`,
      orderCount: Math.max(1, orderQty),
      deductions,
    });
    setJustAllocatedId(id);
  };

  const activeClearanceMm = result.requiredClearancePerSideMm;
  const repeatItem = repeatBatch?.items[0] ?? null;

  return (
    <div className="space-y-5 animate-fade-up">
      {/* Interactive Demo Mode Banner */}
      {isDemoMode && (
        <div className="rounded-xl border border-[var(--border-sage)] bg-[var(--bg-sage)] p-4 shadow-xs space-y-3 no-print">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
            <div className="space-y-0.5">
              <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[var(--brand-text)]">
                <Sparkles className="w-3.5 h-3.5" />
                Live Interactive Demo — Sample Data Only
              </div>
              <p className="text-xs text-[var(--text-primary)]">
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
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-sage)] hover:bg-[var(--bg-surface-subtle)] text-xs font-semibold text-[var(--text-primary)] cursor-pointer"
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
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-white text-xs font-semibold cursor-pointer"
              >
                Enter My Own Product
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-[var(--border-sage)]">
            <span className="text-[11px] font-semibold text-[var(--brand-text)]">Try Sample Product:</span>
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
                    ? 'bg-[var(--brand-primary)] border-[var(--brand-primary)] text-white'
                    : 'bg-[var(--bg-surface)] border-[var(--border-sage)] text-[var(--text-primary)] hover:bg-[var(--bg-surface-subtle)]'
                }`}
              >
                {sc.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Top Assistant Bar: Workflow Mode + Decision Mode */}
      <div className="bg-[var(--bg-surface)] rounded-xl border border-[var(--border-default)] p-4 shadow-xs space-y-4 no-print">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
          {/* Single vs Batch vs Library Toggle */}
          <div className="inline-flex flex-wrap rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface-subtle)] p-0.5 self-start">
            <button
              type="button"
              onClick={() => onChangeSubTab('single')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                subTab === 'single'
                  ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Package className="w-3.5 h-3.5" />
              Quick Optimize
            </button>
            <button
              type="button"
              onClick={() => onChangeSubTab('whatif')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                subTab === 'whatif'
                  ? 'bg-[var(--bg-surface)] text-[var(--brand-text)] shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <FlaskConical className="w-3.5 h-3.5" />
              What-If Simulator
            </button>
            <button
              type="button"
              onClick={() => onChangeSubTab('batch')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                subTab === 'batch'
                  ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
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
                  ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Boxes className="w-3.5 h-3.5" />
              Packaging Library ({boxes.length})
            </button>
          </div>

          {/* Decision Mode Selector */}
          {(subTab === 'single' || subTab === 'batch') && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)] mr-1">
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
                        ? 'bg-[var(--brand-primary)] border-[var(--brand-primary)] text-white shadow-xs'
                        : 'bg-[var(--bg-surface)] border-[var(--border-default)] text-[var(--text-primary)] hover:bg-[var(--bg-surface-subtle)]'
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
          <div className="pt-3 border-t border-[var(--border-default)] flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 flex-1">
              <span className="text-xs font-semibold text-[var(--text-secondary)] inline-flex items-center gap-1">
                <Sparkles className="w-3.5 h-3.5 text-[var(--brand-text)]" />
                Saved Products (Auto-Fill):
              </span>
              <select
                value={selectedProductId}
                onChange={(e) => handleSelectSaved(e.target.value)}
                aria-label="Select a saved product to auto-fill"
                className="rounded-lg border border-[var(--border-strong)] px-3 py-1.5 text-xs font-medium bg-[var(--bg-surface)] text-[var(--text-primary)] focus:border-[var(--brand-primary)] focus:outline-none min-w-[220px]"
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
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-subtle)] disabled:opacity-50 text-xs font-medium text-[var(--text-primary)] cursor-pointer"
              >
                <PackagePlus className="w-3.5 h-3.5 text-[var(--brand-text)]" />
                {justSavedProduct
                  ? 'Product Saved'
                  : selectedProductId
                    ? 'Update Saved'
                    : 'Save Product'}
              </button>

              <button
                type="button"
                onClick={handleDuplicateCurrentProduct}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-subtle)] text-xs font-medium text-[var(--text-primary)] cursor-pointer"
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
                className="px-2.5 py-1.5 rounded-lg text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                + New Blank
              </button>
            </div>

            <button
              type="button"
              onClick={() => onChangeSubTab('library')}
              className="text-xs font-medium text-[var(--brand-text)] hover:underline cursor-pointer self-start lg:self-auto"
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
      ) : subTab === 'whatif' ? (
        <WhatIfSimulatorPanel
          product={product}
          boxes={boxes}
          settings={settings}
          baselineBoxId={baselineBoxId}
          orderQty={orderQty}
          onSaveWhatIfBoxToLibrary={(box) => {
            onSaveBox(box);
          }}
        />
      ) : subTab === 'batch' ? (
        <BatchOptimizePanel
          savedProducts={savedProducts}
          boxes={boxes}
          settings={settings}
          allocations={allocations}
          onConfirmAllocation={onConfirmAllocation}
          onUndoAllocation={onUndoAllocation}
        />
      ) : (
        /* SINGLE / REPEAT ORDER WORKFLOW */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* LEFT COLUMN: Product Details & Progressive Disclosure Settings */}
          <div className="lg:col-span-4 space-y-5 no-print">
            <section className="bg-[var(--bg-surface)] rounded-xl border border-[var(--border-default)] p-5 shadow-xs space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold text-[var(--text-primary)] flex items-center gap-2">
                  <Package className="w-4 h-4 text-[var(--brand-text)]" />
                  Product &amp; Order Details
                </h2>
                <span className="text-[11px] font-mono text-[var(--text-secondary)]">
                  Vol: {result.valid ? formatVolume(result.productVolumeCm3) : '—'}
                </span>
              </div>

              <div className="space-y-3.5">
                <div>
                  <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                    Product Name
                  </label>
                  <input
                    type="text"
                    maxLength={SECURITY_LIMITS.MAX_NAME_LENGTH}
                    value={product.name}
                    onChange={(e) => updateField('name', e.target.value)}
                    placeholder="e.g., Ceramic Mug Set"
                    className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-sm focus:border-[var(--brand-primary)] focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-4 gap-2 items-end">
                  <div>
                    <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">Length</label>
                    <input
                      type="number"
                      step="any"
                      min="0"
                      value={product.length || ''}
                      onChange={(e) => updateField('length', parseFloat(e.target.value) || 0)}
                      className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-2 text-sm font-mono focus:border-[var(--brand-primary)] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">Width</label>
                    <input
                      type="number"
                      step="any"
                      min="0"
                      value={product.width || ''}
                      onChange={(e) => updateField('width', parseFloat(e.target.value) || 0)}
                      className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-2 text-sm font-mono focus:border-[var(--brand-primary)] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">Height</label>
                    <input
                      type="number"
                      step="any"
                      min="0"
                      value={product.height || ''}
                      onChange={(e) => updateField('height', parseFloat(e.target.value) || 0)}
                      className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-2 text-sm font-mono focus:border-[var(--brand-primary)] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">Unit</label>
                    <select
                      value={product.dimensionUnit}
                      onChange={(e) => {
                        const unit = e.target.value as DimensionUnit;
                        updateField('dimensionUnit', unit);
                        onChangeUserPreferences({ ...userPreferences, defaultDimensionUnit: unit });
                      }}
                      className="w-full rounded-lg border border-[var(--border-strong)] px-2 py-2 text-sm bg-[var(--bg-surface)] focus:border-[var(--brand-primary)] focus:outline-none"
                    >
                      <option value="cm">cm</option>
                      <option value="mm">mm</option>
                      <option value="in">in</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-6 gap-2">
                  <div className="col-span-2">
                    <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">Weight</label>
                    <input
                      type="number"
                      step="any"
                      min="0"
                      value={product.weight || ''}
                      onChange={(e) => updateField('weight', parseFloat(e.target.value) || 0)}
                      className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-2 text-sm font-mono focus:border-[var(--brand-primary)] focus:outline-none"
                    />
                  </div>
                  <div className="col-span-2">
                    <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">Unit</label>
                    <select
                      value={product.weightUnit}
                      onChange={(e) => {
                        const wUnit = e.target.value as WeightUnit;
                        updateField('weightUnit', wUnit);
                        onChangeUserPreferences({ ...userPreferences, defaultWeightUnit: wUnit });
                      }}
                      className="w-full rounded-lg border border-[var(--border-strong)] px-2 py-2 text-sm bg-[var(--bg-surface)] focus:border-[var(--brand-primary)] focus:outline-none"
                    >
                      <option value="kg">kg</option>
                      <option value="g">g</option>
                      <option value="lb">lb</option>
                    </select>
                  </div>
                  <div className="col-span-2">
                    <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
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
                      className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-2 text-sm font-mono focus:border-[var(--brand-primary)] focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                    Product Protection Tier
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => updateField('fragile', false)}
                      className={`py-2 px-3 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
                        !product.fragile
                          ? 'bg-[var(--bg-sage)] border-[var(--border-sage)] text-[var(--brand-text)]'
                          : 'bg-[var(--bg-surface)] border-[var(--border-default)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-subtle)]'
                      }`}
                    >
                      Non-Fragile
                    </button>
                    <button
                      type="button"
                      onClick={() => updateField('fragile', true)}
                      className={`py-2 px-3 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
                        product.fragile
                          ? 'bg-[var(--amber-bg)] border-[var(--amber-border)] text-[var(--amber-text)]'
                          : 'bg-[var(--bg-surface)] border-[var(--border-default)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-subtle)]'
                      }`}
                    >
                      Fragile Item
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                    Current / Baseline Box (for comparison)
                  </label>
                  <select
                    value={baselineBoxId}
                    onChange={(e) => {
                      setJustSavedOpt(false);
                      onChangeBaselineBoxId(e.target.value);
                    }}
                    className="w-full rounded-lg border border-[var(--border-strong)] px-3 py-2 text-sm bg-[var(--bg-surface)] focus:border-[var(--brand-primary)] focus:outline-none"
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
                  className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] disabled:opacity-40 text-white py-2.5 text-sm font-semibold shadow-xs transition-colors cursor-pointer"
                >
                  <Play className="w-4 h-4" />
                  {isCalculating ? 'Optimizing...' : 'Optimize Packaging'}
                </button>
              </div>
            </section>

            {/* Progressive Disclosure: Advanced Settings */}
            <section className="bg-[var(--bg-surface)] rounded-xl border border-[var(--border-default)] shadow-xs overflow-hidden">
              <button
                type="button"
                onClick={() => setShowAdvanced((s) => !s)}
                className="w-full px-5 py-3.5 flex items-center justify-between text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-surface-subtle)] cursor-pointer"
              >
                <span className="inline-flex items-center gap-2">
                  <SlidersHorizontal className="w-3.5 h-3.5 text-[var(--brand-text)]" />
                  Advanced Protection &amp; Rotation Settings
                </span>
                {showAdvanced ? (
                  <ChevronUp className="w-4 h-4 text-[var(--text-secondary)]" />
                ) : (
                  <ChevronDown className="w-4 h-4 text-[var(--text-secondary)]" />
                )}
              </button>

              {showAdvanced && (
                <div className="px-5 pb-5 pt-2 border-t border-[var(--border-default)] space-y-3.5">
                  <div className="space-y-2">
                    <label className="flex items-center gap-2 text-xs text-[var(--text-primary)] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={product.allowRotation}
                        onChange={(e) => updateField('allowRotation', e.target.checked)}
                        className="rounded border-[var(--border-strong)] accent-[var(--brand-primary)]"
                      />
                      <span className="inline-flex items-center gap-1 font-medium">
                        <RotateCw className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                        Allow product rotation for better fit
                      </span>
                    </label>
                    {product.allowRotation && (
                      <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)] pl-5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={product.keepUpright}
                          onChange={(e) => updateField('keepUpright', e.target.checked)}
                          className="rounded border-[var(--border-strong)] accent-[var(--brand-primary)]"
                        />
                        <span>Keep upright (do not tip)</span>
                      </label>
                    )}
                  </div>

                  <div className="rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-default)] p-3 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-[var(--text-primary)]">
                        Base {product.fragile ? 'Fragile' : 'Standard'} Clearance
                      </span>
                      <span className="font-mono font-semibold text-[var(--brand-text)]">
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
                      className="w-full accent-[var(--brand-primary)] cursor-pointer"
                    />
                  </div>

                  <label className="flex items-center gap-2 text-xs text-[var(--text-primary)] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={settings.preferReusable}
                      onChange={(e) =>
                        onChangeSettings({ ...settings, preferReusable: e.target.checked })
                      }
                      className="rounded border-[var(--border-strong)] accent-[var(--brand-primary)]"
                    />
                    <span className="font-medium">Prioritize clean reusable boxes first</span>
                  </label>

                  <label className="flex items-center gap-2 text-xs text-[var(--text-primary)] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={settings.ignoreOutOfStock}
                      onChange={(e) =>
                        onChangeSettings({ ...settings, ignoreOutOfStock: e.target.checked })
                      }
                      className="rounded border-[var(--border-strong)] accent-[var(--brand-primary)]"
                    />
                    <span>Skip boxes with 0 stock quantity</span>
                  </label>

                  <div>
                    <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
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
                      className="w-full rounded-lg border border-[var(--border-strong)] px-3 py-1.5 text-xs bg-[var(--bg-surface)] focus:border-[var(--brand-primary)] focus:outline-none"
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
              <div className="rounded-xl border border-[var(--rose-border)] bg-[var(--rose-bg)] p-4 space-y-1.5">
                <div className="text-sm font-semibold text-[var(--rose-text)] flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4" />
                  Fix Product Inputs to Run Optimization
                </div>
                <ul className="list-disc pl-5 text-xs text-[var(--rose-text)] space-y-0.5">
                  {result.validationErrors.map((err, i) => (
                    <li key={i}>{err}</li>
                  ))}
                </ul>
              </div>
            )}

            {/* Smart Packaging Alerts (oversized, low stock, insufficient clearance, data checks) */}
            {result.valid && result.alerts.length > 0 && (
              <div className="space-y-2.5 no-print">
                {result.alerts.map((alert) => {
                  const isError = alert.severity === 'error';
                  const isWarn = alert.severity === 'warning';
                  return (
                    <div
                      key={alert.id}
                      className={`rounded-xl border p-3.5 text-xs space-y-1 ${
                        isError
                          ? 'border-[var(--rose-border)] bg-[var(--rose-bg)] text-[var(--rose-text)]'
                          : isWarn
                            ? 'border-[var(--amber-border)] bg-[var(--amber-bg)] text-[var(--amber-text)]'
                            : 'border-[var(--border-sage)] bg-[var(--bg-sage)] text-[var(--brand-text)]'
                      }`}
                    >
                      <div className="font-semibold flex items-center gap-1.5">
                        {isError || isWarn ? (
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                        ) : (
                          <Info className="w-3.5 h-3.5 shrink-0" />
                        )}
                        {alert.title}
                      </div>
                      <p>
                        {alert.problem}{' '}
                        <span className="font-semibold">Suggested fix:</span> {alert.correction}
                      </p>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Primary Recommendation + Automatic Impact Summary */}
            {result.valid && result.recommended && (
              <section className="bg-[var(--bg-surface)] rounded-xl border border-[var(--border-default)] p-5 sm:p-6 shadow-xs space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--brand-text)] uppercase tracking-wider">
                        <CheckCircle2 className="w-4 h-4" />
                        Recommended Packaging
                      </span>
                      {result.recommended.box.isReusable ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--bg-sage)] text-[var(--brand-text)] text-[11px] font-semibold">
                          <Recycle className="w-3 h-3" /> Reusable ({result.recommended.box.condition ?? 'good'})
                        </span>
                      ) : (
                        <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-[var(--bg-surface-subtle)] text-[var(--text-secondary)] text-[11px] font-medium">
                          New Recyclable Carton
                        </span>
                      )}
                    </div>
                    <h2 className="text-xl sm:text-2xl font-bold text-[var(--text-primary)]">
                      {result.recommended.box.name}
                    </h2>
                    <p className="text-xs text-[var(--text-secondary)]">
                      Internal:{' '}
                      <span className="font-mono font-semibold text-[var(--text-primary)]">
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
                          ? 'bg-[var(--bg-sage)] text-[var(--brand-text)] border border-[var(--border-sage)]'
                          : 'bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-white shadow-xs'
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
                          className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-subtle)] text-xs font-medium text-[var(--text-primary)] cursor-pointer"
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
                          className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-subtle)] text-xs font-medium text-[var(--text-primary)] cursor-pointer"
                          title="Export text summary"
                        >
                          <FileText className="w-3.5 h-3.5" />
                          TXT
                        </button>
                        <button
                          type="button"
                          onClick={() => window.print()}
                          className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-subtle)] text-xs font-medium text-[var(--text-primary)] cursor-pointer"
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
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                      Automatic Impact Summary{' '}
                      {orderQty > 1
                        ? `(Simulated across ${orderQty.toLocaleString()} orders)`
                        : '(Per shipment vs. current baseline)'}
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      <div className="rounded-lg bg-[var(--bg-sage)] border border-[var(--border-sage)] p-3">
                        <div className="text-[11px] font-medium text-[var(--brand-text)]">
                          Cardboard Area Saved
                        </div>
                        <div className="mt-1 text-lg font-bold font-mono text-[var(--text-primary)]">
                          {formatArea(Math.abs(repeatBatch.areaSavedCm2))}
                        </div>
                        <div className="text-[11px] font-medium text-[var(--brand-text)]">
                          {repeatBatch.areaSavedPct >= 0
                            ? `${repeatBatch.areaSavedPct.toFixed(1)}% area reduction`
                            : `${Math.abs(repeatBatch.areaSavedPct).toFixed(1)}% added (safety)`}
                        </div>
                      </div>

                      <div className="rounded-lg bg-[var(--bg-sage)] border border-[var(--border-sage)] p-3">
                        <div className="text-[11px] font-medium text-[var(--brand-text)]">
                          Est. Cardboard Mass Saved
                        </div>
                        <div className="mt-1 text-lg font-bold font-mono text-[var(--text-primary)]">
                          {formatMass(Math.abs(repeatBatch.massSavedG))}
                        </div>
                        <div className="text-[11px] font-medium text-[var(--brand-text)]">
                          {repeatBatch.massSavedPct >= 0
                            ? `${repeatBatch.massSavedPct.toFixed(1)}% mass reduction`
                            : 'Added for protection'}
                        </div>
                      </div>

                      <div className="rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-default)] p-3">
                        <div className="text-[11px] font-medium text-[var(--text-secondary)]">
                          Box Volume Reduced
                        </div>
                        <div className="mt-1 text-lg font-bold font-mono text-[var(--text-primary)]">
                          {formatVolume(Math.abs(repeatBatch.volumeReducedCm3))}
                        </div>
                        <div className="text-[11px] font-medium text-[var(--text-secondary)]">
                          {repeatBatch.volumeReducedPct >= 0
                            ? `${repeatBatch.volumeReducedPct.toFixed(1)}% smaller volume`
                            : 'Larger than baseline'}
                        </div>
                      </div>

                      <div className="rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-default)] p-3">
                        <div className="text-[11px] font-medium text-[var(--text-secondary)]">
                          Empty Void Reduced
                        </div>
                        <div className="mt-1 text-lg font-bold font-mono text-[var(--text-primary)]">
                          {formatVolume(Math.abs(repeatBatch.emptyVoidReducedCm3))}
                        </div>
                        <div className="text-[11px] font-medium text-[var(--text-secondary)]">
                          {result.comparison.emptySpaceReducedPct >= 0
                            ? `${result.comparison.emptySpaceReducedPct.toFixed(1)}% less void`
                            : 'Extra cushion space'}
                        </div>
                      </div>
                    </div>

                    {/* Original vs Recommended Material Usage Bar Chart */}
                    <div className="rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface-subtle)] p-3.5 space-y-2.5">
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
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
                                <div className="flex justify-between text-[11px] text-[var(--text-secondary)]">
                                  <span>Cardboard Surface Area</span>
                                  <span className="font-mono text-[var(--text-primary)]">
                                    {formatArea(repeatBatch.totalBaselineAreaCm2)} →{' '}
                                    <strong className="text-[var(--brand-text)]">
                                      {formatArea(repeatBatch.totalOptimizedAreaCm2)}
                                    </strong>
                                  </span>
                                </div>
                                <div className="space-y-1">
                                  <div className="h-2 rounded-full bg-[var(--border-default)] overflow-hidden">
                                    <div
                                      className="h-full bg-[#8b948e] rounded-full transition-all"
                                      style={{
                                        width: `${(repeatBatch.totalBaselineAreaCm2 / maxA) * 100}%`,
                                      }}
                                    />
                                  </div>
                                  <div className="h-2 rounded-full bg-[var(--border-default)] overflow-hidden">
                                    <div
                                      className="h-full bg-[var(--brand-primary)] rounded-full transition-all"
                                      style={{
                                        width: `${(repeatBatch.totalOptimizedAreaCm2 / maxA) * 100}%`,
                                      }}
                                    />
                                  </div>
                                </div>
                              </div>

                              <div className="space-y-1.5">
                                <div className="flex justify-between text-[11px] text-[var(--text-secondary)]">
                                  <span>Est. Cardboard Mass</span>
                                  <span className="font-mono text-[var(--text-primary)]">
                                    {formatMass(repeatBatch.totalBaselineMassG)} →{' '}
                                    <strong className="text-[var(--brand-text)]">
                                      {formatMass(repeatBatch.totalOptimizedMassG)}
                                    </strong>
                                  </span>
                                </div>
                                <div className="space-y-1">
                                  <div className="h-2 rounded-full bg-[var(--border-default)] overflow-hidden">
                                    <div
                                      className="h-full bg-[#8b948e] rounded-full transition-all"
                                      style={{
                                        width: `${(repeatBatch.totalBaselineMassG / maxM) * 100}%`,
                                      }}
                                    />
                                  </div>
                                  <div className="h-2 rounded-full bg-[var(--border-default)] overflow-hidden">
                                    <div
                                      className="h-full bg-[var(--brand-primary)] rounded-full transition-all"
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

                {/* Simulated Inventory Allocation & Undo Bar */}
                {result.recommended.box.availableQty !== null && (
                  <div className="rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface-subtle)] p-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 text-xs no-print">
                    <div>
                      <span className="font-semibold text-[var(--text-primary)]">
                        Simulated Inventory:{' '}
                      </span>
                      <span className="text-[var(--text-secondary)]">
                        {result.recommended.box.availableQty} in local library (simulated—not
                        connected to a live warehouse)
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {justAllocatedId && allocations.some((a) => a.id === justAllocatedId) ? (
                        <button
                          type="button"
                          onClick={() => {
                            onUndoAllocation(justAllocatedId);
                            setJustAllocatedId(null);
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] hover:bg-[var(--bg-sage)] text-xs font-semibold text-[var(--text-primary)] cursor-pointer"
                        >
                          <Undo2 className="w-3.5 h-3.5" />
                          Undo Allocation
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={handleConfirmSingleAllocation}
                          disabled={
                            !repeatItem ||
                            (repeatItem.fulfilledByPrimaryQty === 0 && repeatItem.fallbackQty === 0)
                          }
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] disabled:opacity-40 text-white text-xs font-semibold cursor-pointer"
                        >
                          <PackageCheck className="w-3.5 h-3.5" />
                          Confirm Simulated Allocation (-{orderQty})
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {/* Why This Box? (7-Point Structured Explanation) */}
                <div className="rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-default)] p-4 space-y-3">
                  <div className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)] flex items-center gap-1.5">
                    <Info className="w-3.5 h-3.5 text-[var(--brand-text)]" />
                    Why This Box?
                  </div>
                  {result.structuredExplanation ? (
                    <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2 text-xs">
                      <div>
                        <dt className="font-semibold text-[var(--text-primary)]">Selection Reason</dt>
                        <dd className="text-[var(--text-secondary)]">{result.structuredExplanation.whySelected}</dd>
                      </div>
                      <div>
                        <dt className="font-semibold text-[var(--text-primary)]">Product Fit</dt>
                        <dd className="text-[var(--text-secondary)]">{result.structuredExplanation.productFits}</dd>
                      </div>
                      <div>
                        <dt className="font-semibold text-[var(--text-primary)]">Rotation Required</dt>
                        <dd className="text-[var(--text-secondary)]">{result.structuredExplanation.rotationRequired}</dd>
                      </div>
                      <div>
                        <dt className="font-semibold text-[var(--text-primary)]">Protection Clearance</dt>
                        <dd className="text-[var(--text-secondary)]">{result.structuredExplanation.clearanceSufficient}</dd>
                      </div>
                      <div>
                        <dt className="font-semibold text-[var(--text-primary)]">Inventory Status</dt>
                        <dd className="text-[var(--text-secondary)]">{result.structuredExplanation.inventorySufficient}</dd>
                      </div>
                      <div>
                        <dt className="font-semibold text-[var(--text-primary)]">Material vs. Alternatives</dt>
                        <dd className="text-[var(--text-secondary)]">{result.structuredExplanation.materialComparison}</dd>
                      </div>
                      <div className="sm:col-span-2">
                        <dt className="font-semibold text-[var(--text-primary)]">Trade-Offs</dt>
                        <dd className="text-[var(--text-secondary)]">{result.structuredExplanation.tradeOffs}</dd>
                      </div>
                    </dl>
                  ) : (
                    <ul className="space-y-1.5 text-xs sm:text-sm text-[var(--text-primary)]">
                      {result.explanation.map((line, i) => (
                        <li key={i} className="flex items-start gap-2">
                          <span className="w-1.5 h-1.5 rounded-full bg-[var(--brand-primary)] mt-1.5 shrink-0" />
                          <span>{line}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                  {result.recommended.warnings.length > 0 && (
                    <div className="pt-2 mt-2 border-t border-[var(--border-default)] space-y-1">
                      {result.recommended.warnings.map((w, idx) => (
                        <div
                          key={idx}
                          className="flex items-center gap-1.5 text-xs text-[var(--amber-text)] font-medium"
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
              <section className="bg-[var(--bg-surface)] rounded-xl border border-[var(--border-default)] p-5 shadow-xs space-y-3">
                <div>
                  <h3 className="text-base font-semibold text-[var(--text-primary)] flex items-center gap-2">
                    <Shield className="w-4 h-4 text-[var(--brand-text)]" />
                    Smart Alternative Options ({result.alternatives.length})
                  </h3>
                  <p className="text-xs text-[var(--text-secondary)]">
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
                            ? 'border-[var(--border-sage)] bg-[var(--bg-sage)]'
                            : 'border-[var(--border-default)] bg-[var(--bg-surface-subtle)]'
                        }`}
                      >
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between gap-1">
                            <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--brand-text)]">
                              {alt.title}
                            </span>
                            {alt.isReusableMatch && (
                              <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-[var(--bg-sage-strong)] text-[var(--brand-text)]">
                                Reusable
                              </span>
                            )}
                          </div>
                          <div className="text-sm font-semibold text-[var(--text-primary)]">
                            {alt.evaluation.box.name}
                          </div>
                          <div className="text-[11px] font-mono text-[var(--text-secondary)]">
                            {formatArea(alt.evaluation.externalSurfaceAreaCm2)} ·{' '}
                            {formatMass(alt.evaluation.estimatedCardboardMassG)}
                          </div>
                          <p className="text-xs text-[var(--text-primary)] leading-snug">{alt.reason}</p>
                        </div>
                        <div className="pt-2 border-t border-[var(--border-default)] text-[11px] text-[var(--text-secondary)]">
                          <span className="font-semibold text-[var(--text-primary)]">Trade-off:</span>{' '}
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
              <section className="rounded-xl border border-[var(--amber-border)] bg-[var(--amber-bg)] p-6 space-y-3">
                <div className="flex items-center gap-2 text-[var(--amber-text)] font-semibold text-base">
                  <AlertTriangle className="w-5 h-5" />
                  No Available Box Fits With Required Protection
                </div>
                <ul className="space-y-1 text-sm text-[var(--amber-text)]">
                  {result.explanation.map((line, i) => (
                    <li key={i}>{line}</li>
                  ))}
                </ul>
                <div className="rounded-lg bg-[var(--bg-surface)] border border-[var(--amber-border)] p-3 text-xs text-[var(--text-secondary)] flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <span className="font-semibold text-[var(--text-primary)]">
                      Minimum Internal Dimensions Needed:{' '}
                    </span>
                    <span className="font-mono font-bold text-[var(--brand-text)]">
                      {formatDimsTriple(result.minimumNeededInternalMm, product.dimensionUnit)}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => onChangeSubTab('library')}
                    className="px-3 py-1.5 rounded-lg bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-white text-xs font-semibold cursor-pointer"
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
              <section className="bg-[var(--bg-surface)] rounded-xl border border-[var(--border-default)] p-5 shadow-xs space-y-3">
                <div>
                  <h3 className="text-base font-semibold text-[var(--text-primary)]">
                    All Library Boxes Evaluated ({result.evaluations.length})
                  </h3>
                  <p className="text-xs text-[var(--text-secondary)]">
                    PackLess evaluates every box automatically so you do not have to compare manually.
                  </p>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-[var(--border-default)] text-[var(--text-secondary)] uppercase tracking-wider">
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
                    <tbody className="divide-y divide-[var(--border-default)]">
                      {result.evaluations.map((ev) => {
                        const isRec = ev.status === 'recommended';
                        const isSuitable = ev.status === 'suitable';
                        return (
                          <tr
                            key={ev.box.id}
                            className={isRec ? 'bg-[var(--bg-sage)]' : 'hover:bg-[var(--bg-surface-subtle)]'}
                          >
                            <td className="py-2.5 pr-3">
                              <div className="font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
                                {ev.box.name}
                                {ev.box.isReusable && (
                                  <span className="text-[10px] font-semibold px-1.5 py-0.2 rounded-full bg-[var(--bg-sage-strong)] text-[var(--brand-text)]">
                                    Reusable
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] text-[var(--text-secondary)]">
                                {MATERIAL_PRESETS[ev.box.materialType].shortLabel}
                                {ev.box.availableQty !== null
                                  ? ` · ${ev.box.availableQty} in stock`
                                  : ''}
                              </div>
                            </td>
                            <td className="py-2.5 pr-3">
                              {isRec && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--bg-sage-strong)] text-[var(--brand-text)] font-semibold">
                                  <CheckCircle2 className="w-3 h-3" /> Recommended
                                </span>
                              )}
                              {isSuitable && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--bg-surface-subtle)] text-[var(--text-secondary)] font-medium">
                                  Suitable
                                </span>
                              )}
                              {ev.status === 'rejected' && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--rose-bg)] text-[var(--rose-text)] font-medium">
                                  <XCircle className="w-3 h-3" /> Rejected
                                </span>
                              )}
                            </td>
                            <td className="py-2.5 pr-3 font-mono text-[var(--text-primary)] whitespace-nowrap">
                              {formatDimsTriple(ev.internalMm, product.dimensionUnit).replace(
                                ` ${product.dimensionUnit}`,
                                ''
                              )}
                            </td>
                            <td className="py-2.5 pr-3 font-mono text-[var(--text-primary)] whitespace-nowrap">
                              {formatArea(ev.externalSurfaceAreaCm2)}
                            </td>
                            <td className="py-2.5 pr-3 font-mono text-[var(--text-primary)] whitespace-nowrap">
                              {formatMass(ev.estimatedCardboardMassG)}
                            </td>
                            <td className="py-2.5 pr-3 max-w-xs">
                              {ev.status === 'rejected' ? (
                                <span className="text-[var(--rose-text)]">{ev.rejectionReason}</span>
                              ) : (
                                <div className="text-[var(--text-secondary)]">
                                  <span className="font-mono font-medium text-[var(--text-primary)]">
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
