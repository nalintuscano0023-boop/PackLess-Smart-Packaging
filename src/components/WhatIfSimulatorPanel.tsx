import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FlaskConical,
  PackagePlus,
  RotateCcw,
  XCircle,
} from 'lucide-react';
import {
  BoxOption,
  DecisionMode,
  MaterialType,
  OptimizationSettings,
  ProductSpec,
} from '../types/packaging';
import {
  MATERIAL_PRESETS,
  formatArea,
  formatDim,
  formatMass,
  formatVolume,
  fromMm,
} from '../engine/units';
import { optimizePackaging, runWhatIfSimulation } from '../engine/optimizer';
import { SECURITY_LIMITS } from '../security/sanitize';
import { BoxComparisonVisual } from './BoxComparisonVisual';

interface WhatIfSimulatorPanelProps {
  product: ProductSpec;
  boxes: BoxOption[];
  settings: OptimizationSettings;
  baselineBoxId: string;
  orderQty: number;
  onSaveWhatIfBoxToLibrary: (box: BoxOption) => void;
}

export const WhatIfSimulatorPanel: React.FC<WhatIfSimulatorPanelProps> = ({
  product,
  boxes,
  settings,
  baselineBoxId,
  orderQty,
  onSaveWhatIfBoxToLibrary,
}) => {
  const initialBase = useMemo(
    () => optimizePackaging(product, boxes, settings, baselineBoxId || null, orderQty),
    [product, boxes, settings, baselineBoxId, orderQty]
  );

  const unit = product.dimensionUnit;
  const defaultDims = useMemo(() => {
    const rec = initialBase.recommended;
    if (rec) {
      return {
        length: Number(fromMm(rec.internalMm.length, unit).toFixed(1)),
        width: Number(fromMm(rec.internalMm.width, unit).toFixed(1)),
        height: Number(fromMm(rec.internalMm.height, unit).toFixed(1)),
        materialType: rec.box.materialType,
        isReusable: Boolean(rec.box.isReusable),
      };
    }
    return {
      length: Number(fromMm(initialBase.minimumNeededInternalMm.length, unit).toFixed(1)),
      width: Number(fromMm(initialBase.minimumNeededInternalMm.width, unit).toFixed(1)),
      height: Number(fromMm(initialBase.minimumNeededInternalMm.height, unit).toFixed(1)),
      materialType: 'single-wall' as MaterialType,
      isReusable: false,
    };
  }, [initialBase, unit]);

  const [length, setLength] = useState<number>(defaultDims.length);
  const [width, setWidth] = useState<number>(defaultDims.width);
  const [height, setHeight] = useState<number>(defaultDims.height);
  const [materialType, setMaterialType] = useState<MaterialType>(defaultDims.materialType);
  const [isReusable, setIsReusable] = useState<boolean>(defaultDims.isReusable);
  const [clearanceMm, setClearanceMm] = useState<number>(
    product.fragile ? settings.fragileClearanceMm : settings.nonFragileClearanceMm
  );
  const [decisionMode, setDecisionMode] = useState<DecisionMode>(settings.decisionMode);
  const [savedNotice, setSavedNotice] = useState(false);
  const [showCalcDetails, setShowCalcDetails] = useState(false);

  const preset = MATERIAL_PRESETS[materialType];

  const hasValidDims =
    Number.isFinite(length) &&
    Number.isFinite(width) &&
    Number.isFinite(height) &&
    length > 0 &&
    width > 0 &&
    height > 0;

  const whatIfBox: BoxOption = useMemo(
    () => ({
      id: 'whatif-box-draft',
      name: `What-If Carton (${length || 0}×${width || 0}×${height || 0} ${unit})`,
      length: Math.max(0, length || 0),
      width: Math.max(0, width || 0),
      height: Math.max(0, height || 0),
      dimensionUnit: unit,
      dimensionBasis: 'internal',
      materialType,
      wallThicknessMm: preset.defaultWallThicknessMm,
      boardGsm: preset.defaultBoardGsm,
      availableQty: null,
      isReusable,
      condition: 'good',
    }),
    [length, width, height, unit, materialType, preset, isReusable]
  );

  const simSettings: OptimizationSettings = useMemo(
    () => ({
      ...settings,
      decisionMode,
      ...(product.fragile
        ? { fragileClearanceMm: clearanceMm }
        : { nonFragileClearanceMm: clearanceMm }),
    }),
    [settings, decisionMode, product.fragile, clearanceMm]
  );

  const sim = useMemo(
    () =>
      runWhatIfSimulation(
        product,
        boxes,
        simSettings,
        whatIfBox,
        baselineBoxId || null,
        orderQty
      ),
    [product, boxes, simSettings, whatIfBox, baselineBoxId, orderQty]
  );

  const handleReset = () => {
    setSavedNotice(false);
    setLength(defaultDims.length);
    setWidth(defaultDims.width);
    setHeight(defaultDims.height);
    setMaterialType(defaultDims.materialType);
    setIsReusable(defaultDims.isReusable);
    setClearanceMm(product.fragile ? settings.fragileClearanceMm : settings.nonFragileClearanceMm);
    setDecisionMode(settings.decisionMode);
  };

  const handleSaveToLibrary = () => {
    onSaveWhatIfBoxToLibrary({
      ...whatIfBox,
      id: `box-${Date.now()}`,
      name: `Custom ${preset.shortLabel} (${length}×${width}×${height} ${unit})`,
    });
    setSavedNotice(true);
  };

  const whatIfEval = sim.whatIfEval;
  const baselineEval = sim.simulatedResult.baseline;
  const areaSavedVsBase =
    baselineEval && whatIfEval
      ? baselineEval.externalSurfaceAreaCm2 - whatIfEval.externalSurfaceAreaCm2
      : 0;
  const areaSavedPct =
    baselineEval && baselineEval.externalSurfaceAreaCm2 > 0
      ? (areaSavedVsBase / baselineEval.externalSurfaceAreaCm2) * 100
      : 0;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Left Controls: Hypothetical Box & Rules */}
      <section className="lg:col-span-4 bg-[var(--bg-surface)] rounded-xl border border-[var(--border-default)] p-5 shadow-xs space-y-4 no-print">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-[var(--text-primary)] flex items-center gap-2">
            <FlaskConical className="w-4 h-4 text-[var(--brand-text)]" />
            What-If Parameters
          </h2>
          <button
            type="button"
            onClick={handleReset}
            className="inline-flex items-center gap-1 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset
          </button>
        </div>

        <p className="text-xs text-[var(--text-secondary)]">
          Try different box sizes or protection space for{' '}
          <strong className="text-[var(--text-primary)]">{product.name || 'your product'}</strong>{' '}
          without changing your saved boxes.
        </p>

        <div className="grid grid-cols-3 gap-2">
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
              Box L ({unit})
            </label>
            <input
              type="number"
              step="0.5"
              min="0.5"
              max={SECURITY_LIMITS.MAX_DIM_MM}
              value={length}
              onChange={(e) => {
                setSavedNotice(false);
                setLength(parseFloat(e.target.value) || 0);
              }}
              className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-2 text-sm font-mono focus:border-[var(--brand-primary)] focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
              Box W ({unit})
            </label>
            <input
              type="number"
              step="0.5"
              min="0.5"
              max={SECURITY_LIMITS.MAX_DIM_MM}
              value={width}
              onChange={(e) => {
                setSavedNotice(false);
                setWidth(parseFloat(e.target.value) || 0);
              }}
              className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-2 text-sm font-mono focus:border-[var(--brand-primary)] focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
              Box H ({unit})
            </label>
            <input
              type="number"
              step="0.5"
              min="0.5"
              max={SECURITY_LIMITS.MAX_DIM_MM}
              value={height}
              onChange={(e) => {
                setSavedNotice(false);
                setHeight(parseFloat(e.target.value) || 0);
              }}
              className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-2 text-sm font-mono focus:border-[var(--brand-primary)] focus:outline-none"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
            Packaging Material
          </label>
          <select
            value={materialType}
            onChange={(e) => {
              setSavedNotice(false);
              setMaterialType(e.target.value as MaterialType);
            }}
            className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-sm focus:border-[var(--brand-primary)] focus:outline-none"
          >
            {Object.values(MATERIAL_PRESETS).map((m) => (
              <option key={m.type} value={m.type}>
                {m.label} ({m.defaultBoardGsm} gsm)
              </option>
            ))}
          </select>
        </div>

        <div className="rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-default)] p-3 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-[var(--text-primary)]">
              Protection Space ({product.fragile ? 'Fragile' : 'Standard'})
            </span>
            <span className="font-mono font-semibold text-[var(--brand-text)]">
              {formatDim(clearanceMm, unit)} {unit}/side
            </span>
          </div>
          <input
            type="range"
            min={0}
            max={60}
            step={1}
            value={clearanceMm}
            onChange={(e) => setClearanceMm(parseInt(e.target.value, 10))}
            className="w-full accent-[var(--brand-primary)] cursor-pointer"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
            Optimization Mode
          </label>
          <select
            value={decisionMode}
            onChange={(e) => setDecisionMode(e.target.value as DecisionMode)}
            className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-sm focus:border-[var(--brand-primary)] focus:outline-none"
          >
            <option value="balanced">Best Balanced Option</option>
            <option value="material-savings">Best Material Efficiency</option>
            <option value="max-protection">Best Protection</option>
          </select>
        </div>

        <label className="flex items-center gap-2 text-xs text-[var(--text-primary)] cursor-pointer">
          <input
            type="checkbox"
            checked={isReusable}
            onChange={(e) => {
              setSavedNotice(false);
              setIsReusable(e.target.checked);
            }}
            className="rounded border-[var(--border-strong)] accent-[var(--brand-primary)]"
          />
          <span className="font-medium">Treat hypothetical box as reusable</span>
        </label>

        <button
          type="button"
          onClick={handleSaveToLibrary}
          disabled={!hasValidDims || !whatIfEval || whatIfEval.status === 'rejected'}
          className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-transparent bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] disabled:bg-[var(--bg-surface-subtle)] disabled:text-[var(--text-secondary)] disabled:border-[var(--border-strong)] disabled:cursor-not-allowed text-[var(--brand-cta-text)] py-2.5 text-xs font-semibold cursor-pointer"
        >
          <PackagePlus className="w-4 h-4" />
          {savedNotice ? 'Added to Packaging Library' : 'Save Hypothetical Box to Library'}
        </button>
        {!hasValidDims && (
          <p className="text-[11px] text-[var(--rose-text)] font-medium">
            Enter box length, width, and height greater than 0.
          </p>
        )}
      </section>

      {/* Right Results: Immediate Fit, Rank, Savings & Live 3D Visual */}
      <div className="lg:col-span-8 space-y-5">
        <section className="bg-[var(--bg-surface)] rounded-xl border border-[var(--border-default)] p-5 shadow-xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold text-[var(--text-primary)]">
                What-If Result
              </h3>
              <p className="text-xs text-[var(--text-secondary)]">
                Compared against {boxes.length} saved boxes ({orderQty} {orderQty === 1 ? 'order' : 'orders'})
              </p>
            </div>
            {whatIfEval && (
              <span
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold ${
                  whatIfEval.status === 'rejected'
                    ? 'bg-[var(--rose-bg)] text-[var(--rose-text)]'
                    : sim.whatIfRank === 1
                      ? 'bg-[var(--bg-sage)] text-[var(--brand-text)] border border-[var(--border-sage)]'
                      : 'bg-[var(--bg-surface-subtle)] text-[var(--text-primary)] border border-[var(--border-default)]'
                }`}
              >
                {whatIfEval.status === 'rejected' ? (
                  <>
                    <XCircle className="w-3.5 h-3.5" /> Does Not Fit
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5" />{' '}
                    {sim.whatIfRank === 1
                      ? 'Best Match (#1)'
                      : `Product Fits (#${sim.whatIfRank} of ${sim.suitableCount})`}
                  </>
                )}
              </span>
            )}
          </div>

          {whatIfEval && (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-default)] p-3">
                  <div className="text-[11px] text-[var(--text-secondary)]">Space Used</div>
                  <div className="mt-1 text-base font-bold font-mono text-[var(--text-primary)]">
                    {whatIfEval.status === 'rejected'
                      ? 'Does Not Fit'
                      : `${Math.round(whatIfEval.spaceUtilizationPct ?? 0)}%`}
                  </div>
                </div>
                <div className="rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-default)] p-3">
                  <div className="text-[11px] text-[var(--text-secondary)]">Estimated Material Used</div>
                  <div className="mt-1 text-base font-bold font-mono text-[var(--text-primary)]">
                    {formatMass(whatIfEval.estimatedCardboardMassG)}
                  </div>
                </div>
                <div className="rounded-lg bg-[var(--bg-sage)] border border-[var(--border-sage)] p-3">
                  <div className="text-[11px] text-[var(--brand-text)]">Estimated Material Saved</div>
                  <div className="mt-1 text-base font-bold font-mono text-[var(--text-primary)]">
                    {baselineEval
                      ? `${Math.round(areaSavedPct)}% ${areaSavedPct >= 0 ? 'less' : 'more'}`
                      : '—'}
                  </div>
                </div>
              </div>

              {whatIfEval.status === 'rejected' ? (
                <div className="rounded-lg border border-[var(--rose-border)] bg-[var(--rose-bg)] p-3 text-xs text-[var(--rose-text)]">
                  <strong>Does Not Fit:</strong> {whatIfEval.rejectionReason}
                </div>
              ) : (
                <div className="rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface-subtle)] p-3 text-xs text-[var(--text-primary)]">
                  Product fits cleanly.{' '}
                  {sim.whatIfRank === 1
                    ? 'This test size uses the best match for your selected goal.'
                    : `"${sim.simulatedResult.recommended?.box.name}" is still the best match.`}
                </div>
              )}

              <div className="border-t border-[var(--border-default)] pt-2">
                <button
                  type="button"
                  onClick={() => setShowCalcDetails((v) => !v)}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--brand-text)] hover:underline cursor-pointer"
                >
                  {showCalcDetails ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                  View calculation details
                </button>
                {showCalcDetails && (
                  <div className="mt-2.5 grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs bg-[var(--bg-surface-subtle)] rounded-lg border border-[var(--border-default)] p-3">
                    <div>
                      <div className="text-[11px] text-[var(--text-secondary)]">Surface Area</div>
                      <div className="font-mono font-semibold text-[var(--text-primary)]">
                        {formatArea(whatIfEval.externalSurfaceAreaCm2)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-[var(--text-secondary)]">Inside Volume</div>
                      <div className="font-mono font-semibold text-[var(--text-primary)]">
                        {formatVolume(whatIfEval.internalVolumeCm3)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-[var(--text-secondary)]">Orientation</div>
                      <div className="font-medium text-[var(--text-primary)]">
                        {whatIfEval.bestOrientation?.orientationLabel ?? 'N/A'}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </>
          )}
        </section>

        {sim.simulatedResult.valid && (whatIfEval || baselineEval) && (
          <BoxComparisonVisual
            productName={product.name}
            productDimsMm={sim.simulatedResult.productDimsMm}
            clearancePerSideMm={sim.simulatedResult.requiredClearancePerSideMm}
            unit={unit}
            baseline={baselineEval}
            recommended={whatIfEval}
          />
        )}
      </div>
    </div>
  );
};
