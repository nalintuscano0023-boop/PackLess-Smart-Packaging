import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Loader2,
  RefreshCw,
  Ruler,
  Trash2,
} from 'lucide-react';
import {
  CalibrationReferenceSpec,
  CalibrationReferenceType,
  CaptureViewId,
  CapturedViewAnalysis,
  MultiViewReconstructionResult,
} from '../types/packaging';
import {
  DEFAULT_CALIBRATION_REFERENCES,
  analyzeCaptureView,
} from '../engine/boxPhotoAnalyzer';

interface MultiViewCaptureGridProps {
  targetKind: 'product' | 'box';
  refSpec: CalibrationReferenceSpec;
  onChangeRefSpec: (next: CalibrationReferenceSpec) => void;
  views: Partial<Record<CaptureViewId, CapturedViewAnalysis>>;
  onUpdateView: (viewId: CaptureViewId, result: CapturedViewAnalysis) => void;
  onRemoveView: (viewId: CaptureViewId) => void;
  reconstruction: MultiViewReconstructionResult | null;
}

interface DemoExampleSpec {
  id: string;
  label: string;
  imagePath: string;
  filename: string;
}

const PRODUCT_DEMO_EXAMPLES: readonly DemoExampleSpec[] = [
  {
    id: 'demo-smartphone',
    label: 'Smartphone',
    imagePath: '/demo-products/smartphone.png',
    filename: 'smartphone-demo.png',
  },
  {
    id: 'demo-water-bottle',
    label: 'Water Bottle',
    imagePath: '/demo-products/water-bottle.png',
    filename: 'water-bottle-demo.png',
  },
  {
    id: 'demo-running-shoe',
    label: 'Running Shoe',
    imagePath: '/demo-products/shoes.png',
    filename: 'running-shoe-demo.png',
  },
];

const BOX_DEMO_EXAMPLES: readonly DemoExampleSpec[] = [
  {
    id: 'demo-small-box',
    label: 'Small Shipping Box',
    imagePath: '/demo-boxes/small-box.png',
    filename: 'small-box-demo.png',
  },
  {
    id: 'demo-medium-box',
    label: 'Medium Shipping Box',
    imagePath: '/demo-boxes/medium-box.png',
    filename: 'medium-box-demo.png',
  },
  {
    id: 'demo-large-box',
    label: 'Large Shipping Box',
    imagePath: '/demo-boxes/large-box.png',
    filename: 'large-box-demo.png',
  },
];

const VIEW_SLOTS: Array<{
  id: CaptureViewId;
  productLabel: string;
  boxLabel: string;
  required: boolean;
}> = [
  { id: 'front', productLabel: 'Front View', boxLabel: 'Front View', required: true },
  { id: 'side', productLabel: 'Side View', boxLabel: 'Side View', required: true },
  { id: 'top', productLabel: 'Top View', boxLabel: 'Top / Interior', required: true },
  { id: 'angled', productLabel: 'Angled View', boxLabel: 'Interior / Angled', required: false },
];

export const MultiViewCaptureGrid: React.FC<MultiViewCaptureGridProps> = ({
  targetKind,
  refSpec,
  onChangeRefSpec,
  views,
  onUpdateView,
  onRemoveView,
  reconstruction,
}) => {
  const inputRefs = useRef<Record<CaptureViewId, HTMLInputElement | null>>({
    front: null,
    side: null,
    top: null,
    angled: null,
  });
  const [loadingSlot, setLoadingSlot] = useState<CaptureViewId | null>(null);
  const [loadingDemoId, setLoadingDemoId] = useState<string | null>(null);
  const [activeDemoId, setActiveDemoId] = useState<string | null>(null);
  const [slotError, setSlotError] = useState<string | null>(null);

  const demoExamples = targetKind === 'box' ? BOX_DEMO_EXAMPLES : PRODUCT_DEMO_EXAMPLES;

  const handleFile = async (viewId: CaptureViewId, file: File | undefined | null) => {
    if (!file) return;
    setSlotError(null);
    if (viewId === 'front') {
      setActiveDemoId(null);
    }
    setLoadingSlot(viewId);
    try {
      const result = await analyzeCaptureView(file, viewId, targetKind, refSpec);
      onUpdateView(viewId, result);
      if (!result.valid && result.errorMessage) {
        setSlotError(`${viewId.toUpperCase()}: ${result.errorMessage}`);
      }
    } catch (err) {
      setSlotError(
        err instanceof Error ? err.message : `Could not inspect ${viewId} image.`
      );
    } finally {
      setLoadingSlot(null);
      const inp = inputRefs.current[viewId];
      if (inp) inp.value = '';
    }
  };

  const handleSelectDemo = async (demo: DemoExampleSpec) => {
    // Toggle off cleanly if clicking the active demo card
    if (activeDemoId === demo.id && views.front?.isDemoExample) {
      setActiveDemoId(null);
      setSlotError(null);
      onRemoveView('front');
      return;
    }
    // Protect existing user-uploaded Front view from accidental overwrite
    if (views.front && !views.front.isDemoExample) {
      setSlotError(
        'Remove or replace your uploaded Front photo before loading a demo example.'
      );
      return;
    }
    setSlotError(null);
    setLoadingDemoId(demo.id);
    setLoadingSlot('front');
    try {
      const res = await fetch(demo.imagePath);
      if (!res.ok) {
        throw new Error(`Could not load ${demo.label} demo image.`);
      }
      const blob = await res.blob();
      const file = new File([blob], demo.filename, { type: blob.type || 'image/png' });
      const analyzed = await analyzeCaptureView(file, 'front', targetKind, refSpec);
      const demoResult: CapturedViewAnalysis = {
        ...analyzed,
        isDemoExample: true,
      };
      setActiveDemoId(demo.id);
      onUpdateView('front', demoResult);
      if (!demoResult.valid && demoResult.errorMessage) {
        const prefix = demoResult.viewIdentificationSummary
          ? `${demoResult.viewIdentificationSummary} · `
          : '';
        setSlotError(`DEMO (${demo.label}): ${prefix}${demoResult.errorMessage}`);
      }
    } catch (err) {
      setSlotError(
        err instanceof Error ? err.message : `Could not load ${demo.label} demo image.`
      );
    } finally {
      setLoadingDemoId(null);
      setLoadingSlot(null);
    }
  };

  const validRequiredCount = (['front', 'side', 'top'] as CaptureViewId[]).filter(
    (id) => views[id]?.valid
  ).length;
  const rejectedSlot = VIEW_SLOTS.map((s) => views[s.id]).find((v) => v && !v.valid);

  return (
    <div className="space-y-2.5">
      {/* Calibration Reference Bar */}
      <div className="rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface-subtle)] p-2.5 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-primary)]">
            <Ruler className="w-3.5 h-3.5 text-[var(--brand-text)]" />
            <span>Calibration Reference</span>
          </div>
          <span
            className={`text-[11px] font-semibold ${
              validRequiredCount === 3
                ? 'text-[var(--brand-text)]'
                : 'text-[var(--text-secondary)]'
            }`}
          >
            {validRequiredCount}/3 required views
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
          <select
            aria-label={
              targetKind === 'product'
                ? 'Product calibration reference type'
                : 'Box calibration reference type'
            }
            value={refSpec.type}
            onChange={(e) => {
              const t = e.target.value as CalibrationReferenceType;
              onChangeRefSpec(DEFAULT_CALIBRATION_REFERENCES[t]);
            }}
            className="sm:col-span-7 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-1.5 text-xs focus:border-[var(--brand-primary)] focus:outline-none"
          >
            <option value="credit-card">ID / Credit Card (8.56 × 5.40 cm)</option>
            <option value="a4-sheet">A4 Reference Sheet (29.7 × 21.0 cm)</option>
            <option value="checkerboard">Calibration Checkerboard Grid</option>
            <option value="custom">Custom Rectangular Card (W × H cm)</option>
          </select>

          {refSpec.type === 'checkerboard' && (
            <div className="sm:col-span-5 flex items-center gap-1">
              <input
                type="number"
                min="0.5"
                step="any"
                aria-label={
                  targetKind === 'product'
                    ? 'Product reference size in cm'
                    : 'Box reference size in cm'
                }
                value={refSpec.widthCm || ''}
                onChange={(e) => {
                  const val = parseFloat(e.target.value);
                  onChangeRefSpec({
                    ...refSpec,
                    widthCm: Number.isFinite(val) && val > 0 ? val : 0,
                    heightCm: Number.isFinite(val) && val > 0 ? val : 0,
                  });
                }}
                placeholder="Sq cm"
                className="w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-1.5 text-xs font-mono"
              />
              <span className="text-[11px] text-[var(--text-secondary)] shrink-0">cm sq</span>
            </div>
          )}

          {refSpec.type === 'custom' && (
            <div className="sm:col-span-5 flex items-center gap-1">
              <input
                type="number"
                min="0.5"
                step="any"
                aria-label={
                  targetKind === 'product'
                    ? 'Product reference width in cm'
                    : 'Box reference width in cm'
                }
                value={refSpec.widthCm || ''}
                onChange={(e) => {
                  const val = parseFloat(e.target.value);
                  onChangeRefSpec({
                    ...refSpec,
                    widthCm: Number.isFinite(val) && val > 0 ? val : 0,
                  });
                }}
                placeholder="W"
                className="w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-1.5 py-1.5 text-xs font-mono"
              />
              <span className="text-[10px] text-[var(--text-secondary)]">×</span>
              <input
                type="number"
                min="0.5"
                step="any"
                aria-label={
                  targetKind === 'product'
                    ? 'Product reference height in cm'
                    : 'Box reference height in cm'
                }
                value={refSpec.heightCm || ''}
                onChange={(e) => {
                  const val = parseFloat(e.target.value);
                  onChangeRefSpec({
                    ...refSpec,
                    heightCm: Number.isFinite(val) && val > 0 ? val : 0,
                  });
                }}
                placeholder="H"
                className="w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-1.5 py-1.5 text-xs font-mono"
              />
              <span className="text-[11px] text-[var(--text-secondary)] shrink-0">cm</span>
            </div>
          )}
        </div>

        <p className="text-[11px] text-[var(--text-secondary)] leading-snug">
          {targetKind === 'box'
            ? 'Place marker flat beside the box in clear focus. Open box flaps for Top / Interior view.'
            : 'Place calibration marker flat beside the complete product in all views.'}
        </p>
      </div>

      {/* 4-Slot Guided Multi-View Upload Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        {VIEW_SLOTS.map((slot) => {
          const viewData = views[slot.id];
          const isBusy = loadingSlot === slot.id;
          const label = targetKind === 'box' ? slot.boxLabel : slot.productLabel;
          const ariaLabel = `Upload ${targetKind} ${slot.id} view`;

          return (
            <div
              key={slot.id}
              className={`rounded-lg border p-2 text-center transition-colors flex flex-col justify-between min-h-[108px] ${
                viewData
                  ? viewData.valid
                    ? 'border-[var(--border-sage)] bg-[var(--bg-sage)]/45'
                    : 'border-[var(--rose-border)] bg-[var(--rose-bg)]/70'
                  : 'border-dashed border-[var(--border-strong)] bg-[var(--bg-surface-subtle)] hover:border-[var(--brand-primary)]'
              }`}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                void handleFile(slot.id, e.dataTransfer.files?.[0]);
              }}
            >
              <input
                ref={(el) => {
                  inputRefs.current[slot.id] = el;
                }}
                type="file"
                accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
                className="hidden"
                aria-label={ariaLabel}
                onChange={(e) => handleFile(slot.id, e.target.files?.[0])}
              />

              <div className="flex items-center justify-between gap-1 text-[10px] font-semibold">
                <span className="text-[var(--text-primary)] truncate">
                  {label}
                  {slot.required ? ' *' : ''}
                </span>
                {viewData &&
                  (viewData.valid ? (
                    <span className="inline-flex items-center gap-0.5 text-[9px] text-[var(--brand-text)] shrink-0">
                      <CheckCircle2 className="w-2.5 h-2.5" /> Passed
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-0.5 text-[9px] text-[var(--rose-text)] shrink-0">
                      <AlertTriangle className="w-2.5 h-2.5" /> Failed
                    </span>
                  ))}
              </div>

              {isBusy ? (
                <div className="py-4 flex flex-col items-center gap-1 text-[10px] text-[var(--text-secondary)]">
                  <Loader2 className="w-4 h-4 animate-spin text-[var(--brand-text)]" />
                  <span>Calibrating...</span>
                </div>
              ) : viewData ? (
                <div className="space-y-1.5 pt-1">
                  <div className="relative">
                    <img
                      src={viewData.previewDataUrl}
                      alt={`${targetKind} ${label} preview`}
                      className="w-full h-12 object-cover rounded border border-[var(--border-default)] bg-[var(--bg-surface)]"
                    />
                    {viewData.isDemoExample && (
                      <span className="absolute top-1 left-1 rounded px-1 py-0.2 bg-[var(--brand-primary)] text-white text-[9px] font-semibold leading-tight shadow-xs">
                        Demo
                      </span>
                    )}
                  </div>
                  <div className="flex items-center justify-center gap-2 text-[10px]">
                    <button
                      type="button"
                      onClick={() => inputRefs.current[slot.id]?.click()}
                      className="inline-flex items-center gap-0.5 text-[var(--brand-text)] font-medium hover:underline cursor-pointer"
                    >
                      <RefreshCw className="w-2.5 h-2.5" /> Replace
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSlotError(null);
                        if (slot.id === 'front') setActiveDemoId(null);
                        onRemoveView(slot.id);
                      }}
                      className="inline-flex items-center gap-0.5 text-[var(--rose-text)] font-medium hover:underline cursor-pointer"
                    >
                      <Trash2 className="w-2.5 h-2.5" /> Remove
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => inputRefs.current[slot.id]?.click()}
                  className="flex-1 flex flex-col items-center justify-center gap-1 py-2 text-[11px] font-medium text-[var(--brand-text)] hover:opacity-80 cursor-pointer"
                >
                  <Camera className="w-4 h-4" />
                  <span>{slot.required ? 'Upload' : 'Optional'}</span>
                </button>
              )}
            </div>
          );
        })}
      </div>

      {loadingSlot && (
        <div className="rounded-lg border border-[var(--border-sage)] bg-[var(--bg-sage)]/45 px-2.5 py-1.5 text-[11px] text-[var(--text-primary)] flex items-center gap-1.5">
          <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--brand-text)] shrink-0" />
          <span>Reprocessing {loadingSlot} view and dependent calibration stages…</span>
        </div>
      )}

      {/* Inline View Error / Reconstruction Status */}
      {(slotError || rejectedSlot?.errorMessage) && (
        <div
          role="alert"
          className="rounded-lg border border-[var(--rose-border)] bg-[var(--rose-bg)] px-2.5 py-1.5 text-[11px] text-[var(--rose-text)] flex items-start gap-1.5"
        >
          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <span>{slotError ?? rejectedSlot?.errorMessage}</span>
        </div>
      )}

      {reconstruction && Object.keys(views).length > 0 && (
        <div
          className={`rounded-lg border px-2.5 py-2 text-[11px] space-y-1 ${
            reconstruction.status === 'verified'
              ? 'border-[var(--border-sage)] bg-[var(--bg-sage)]/55 text-[var(--text-primary)]'
              : reconstruction.status === 'estimated'
                ? 'border-[var(--amber-border)] bg-[var(--amber-bg)] text-[var(--amber-text)]'
                : 'border-[var(--rose-border)] bg-[var(--rose-bg)] text-[var(--rose-text)]'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <span className="font-semibold">
              {reconstruction.status === 'verified'
                ? 'Verified'
                : reconstruction.status === 'estimated'
                  ? 'Estimated'
                  : 'Insufficient data'}
              {reconstruction.lineage?.processingStatus === 'failed' && ' · Measurements invalidated'}
            </span>
            {reconstruction.dimensionsCm && (
              <span className="font-mono font-semibold">
                {reconstruction.dimensionsCm.length} × {reconstruction.dimensionsCm.width} ×{' '}
                {reconstruction.dimensionsCm.height} cm
              </span>
            )}
          </div>
          {views.front?.viewIdentificationSummary && (
            <p className="text-[10px] font-medium opacity-95">
              {views.front.viewIdentificationSummary}
            </p>
          )}
          <p className="leading-snug opacity-90">{reconstruction.cautionMessage}</p>
          {reconstruction.lineage && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 pt-0.5 text-[10px] font-mono opacity-75">
              <span>Images: {reconstruction.lineage.imageSetVersion}</span>
              <span>Result: {reconstruction.lineage.measurementResultVersion}</span>
              {reconstruction.lineage.recomputedViewIds.length > 0 && (
                <span>
                  Updated: {reconstruction.lineage.recomputedViewIds.join(', ')}
                  {reconstruction.lineage.reusedViewIds.length > 0
                    ? ` · Reused: ${reconstruction.lineage.reusedViewIds.join(', ')}`
                    : ''}
                </span>
              )}
            </div>
          )}
        </div>
      )}

      {/* Try a demo: strictly 3 selectable example images per upload section */}
      <div className="pt-2 border-t border-[var(--border-default)] space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-1">
          <span className="text-[11px] font-semibold text-[var(--text-secondary)]">
            Try a demo
          </span>
          <span className="text-[10px] text-[var(--text-secondary)]">
            Demo example · runs real validation (uncalibrated)
          </span>
        </div>
        <div
          className="grid grid-cols-3 gap-2"
          aria-label={targetKind === 'box' ? 'Box demo photos' : 'Product demo photos'}
        >
          {demoExamples.map((demo) => {
            const isSelected = activeDemoId === demo.id && Boolean(views.front?.isDemoExample);
            const isLoadingThis = loadingDemoId === demo.id;
            return (
              <button
                key={demo.id}
                type="button"
                onClick={() => void handleSelectDemo(demo)}
                disabled={Boolean(loadingDemoId)}
                aria-pressed={isSelected}
                className={`group rounded-lg border p-1.5 text-left transition-colors cursor-pointer disabled:opacity-60 flex flex-col gap-1 ${
                  isSelected
                    ? 'border-[var(--brand-primary)] bg-[var(--bg-sage)]/55'
                    : 'border-[var(--border-default)] bg-[var(--bg-surface-subtle)] hover:border-[var(--border-sage)] hover:bg-[var(--bg-surface)]'
                }`}
              >
                <div className="relative overflow-hidden rounded border border-[var(--border-default)] bg-[var(--bg-surface)]">
                  <img
                    src={demo.imagePath}
                    alt={`${demo.label} demo example`}
                    className="w-full h-11 object-cover"
                  />
                  <span className="absolute top-0.5 right-0.5 rounded px-1 py-0.2 bg-black/65 text-white text-[8px] font-semibold uppercase tracking-wide">
                    Demo
                  </span>
                </div>
                <span className="text-[10px] font-medium text-[var(--text-primary)] leading-tight truncate">
                  {isLoadingThis ? 'Checking…' : demo.label}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
