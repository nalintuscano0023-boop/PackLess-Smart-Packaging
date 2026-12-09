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
  const [slotError, setSlotError] = useState<string | null>(null);

  const handleFile = async (viewId: CaptureViewId, file: File | undefined | null) => {
    if (!file) return;
    setSlotError(null);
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
                  <img
                    src={viewData.previewDataUrl}
                    alt={`${targetKind} ${label} preview`}
                    className="w-full h-12 object-cover rounded border border-[var(--border-default)] bg-[var(--bg-surface)]"
                  />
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
    </div>
  );
};
