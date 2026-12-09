import React, { useEffect, useRef, useState } from 'react';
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
  onReplaceAllViews?: (nextViews: Partial<Record<CaptureViewId, CapturedViewAnalysis>>) => void;
  onRemoveView: (viewId: CaptureViewId) => void;
  reconstruction: MultiViewReconstructionResult | null;
  onProcessingChange?: (isProcessing: boolean) => void;
}

interface DemoExampleSpec {
  id: string;
  label: string;
  categoryLabel: string;
  views: Record<CaptureViewId, { imagePath: string; filename: string }>;
}

const PRODUCT_DEMO_EXAMPLES: readonly DemoExampleSpec[] = [
  {
    id: 'demo-smartphone',
    label: 'Smartphone',
    categoryLabel: 'Electronics',
    views: {
      front: { imagePath: '/demo-products/smartphone-front.png', filename: 'smartphone-front-demo.png' },
      side: { imagePath: '/demo-products/smartphone-side.png', filename: 'smartphone-side-demo.png' },
      top: { imagePath: '/demo-products/smartphone-top.png', filename: 'smartphone-top-demo.png' },
      angled: { imagePath: '/demo-products/smartphone-angled.png', filename: 'smartphone-angled-demo.png' },
    },
  },
  {
    id: 'demo-water-bottle',
    label: 'Water Bottle',
    categoryLabel: 'Drinkware',
    views: {
      front: { imagePath: '/demo-products/water-bottle-front.png', filename: 'water-bottle-front-demo.png' },
      side: { imagePath: '/demo-products/water-bottle-side.png', filename: 'water-bottle-side-demo.png' },
      top: { imagePath: '/demo-products/water-bottle-top.png', filename: 'water-bottle-top-demo.png' },
      angled: { imagePath: '/demo-products/water-bottle-angled.png', filename: 'water-bottle-angled-demo.png' },
    },
  },
  {
    id: 'demo-running-shoe',
    label: 'Running Shoe',
    categoryLabel: 'Footwear',
    views: {
      front: { imagePath: '/demo-products/running-shoe-front.png', filename: 'running-shoe-front-demo.png' },
      side: { imagePath: '/demo-products/running-shoe-side.png', filename: 'running-shoe-side-demo.png' },
      top: { imagePath: '/demo-products/running-shoe-top.png', filename: 'running-shoe-top-demo.png' },
      angled: { imagePath: '/demo-products/running-shoe-angled.png', filename: 'running-shoe-angled-demo.png' },
    },
  },
];

const BOX_DEMO_EXAMPLES: readonly DemoExampleSpec[] = [
  {
    id: 'demo-small-box',
    label: 'Small Shipping Box',
    categoryLabel: 'Small Carton',
    views: {
      front: { imagePath: '/demo-boxes/small-box-front.png', filename: 'small-box-front-demo.png' },
      side: { imagePath: '/demo-boxes/small-box-side.png', filename: 'small-box-side-demo.png' },
      top: { imagePath: '/demo-boxes/small-box-top.png', filename: 'small-box-top-demo.png' },
      angled: { imagePath: '/demo-boxes/small-box-angled.png', filename: 'small-box-angled-demo.png' },
    },
  },
  {
    id: 'demo-medium-box',
    label: 'Medium Shipping Box',
    categoryLabel: 'Medium Carton',
    views: {
      front: { imagePath: '/demo-boxes/medium-box-front.png', filename: 'medium-box-front-demo.png' },
      side: { imagePath: '/demo-boxes/medium-box-side.png', filename: 'medium-box-side-demo.png' },
      top: { imagePath: '/demo-boxes/medium-box-top.png', filename: 'medium-box-top-demo.png' },
      angled: { imagePath: '/demo-boxes/medium-box-angled.png', filename: 'medium-box-angled-demo.png' },
    },
  },
  {
    id: 'demo-large-box',
    label: 'Large Shipping Box',
    categoryLabel: 'Large Carton',
    views: {
      front: { imagePath: '/demo-boxes/large-box-front.png', filename: 'large-box-front-demo.png' },
      side: { imagePath: '/demo-boxes/large-box-side.png', filename: 'large-box-side-demo.png' },
      top: { imagePath: '/demo-boxes/large-box-top.png', filename: 'large-box-top-demo.png' },
      angled: { imagePath: '/demo-boxes/large-box-angled.png', filename: 'large-box-angled-demo.png' },
    },
  },
];

const VIEW_SLOTS: Array<{
  id: CaptureViewId;
  productLabel: string;
  boxLabel: string;
  required: boolean;
}> = [
  { id: 'front', productLabel: 'Front View', boxLabel: 'Front Exterior', required: true },
  { id: 'side', productLabel: 'Side View', boxLabel: 'Side Exterior', required: true },
  { id: 'top', productLabel: 'Top View', boxLabel: 'Top / Open Box', required: true },
  { id: 'angled', productLabel: 'Angled View', boxLabel: 'Interior / Angled', required: false },
];

export const MultiViewCaptureGrid: React.FC<MultiViewCaptureGridProps> = ({
  targetKind,
  refSpec,
  onChangeRefSpec,
  views,
  onUpdateView,
  onReplaceAllViews,
  onRemoveView,
  reconstruction,
  onProcessingChange,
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
  const isProcessing = Boolean(loadingSlot || loadingDemoId);

  useEffect(() => {
    onProcessingChange?.(isProcessing);
  }, [isProcessing, onProcessingChange]);

  useEffect(() => {
    const presentViews = Object.values(views).filter(Boolean);
    if (presentViews.length === 0 && activeDemoId !== null) {
      setActiveDemoId(null);
      setSlotError(null);
    }
  }, [views, activeDemoId]);

  const handleFile = async (viewId: CaptureViewId, file: File | undefined | null) => {
    if (!file) return;
    setSlotError(null);
    const hasOtherDemo = VIEW_SLOTS.some(
      (s) => s.id !== viewId && Boolean(views[s.id]?.isDemoExample)
    );
    if (!hasOtherDemo) {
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
        `${viewId.toUpperCase()}: ${
          err instanceof Error ? err.message : `Image decoding failed for ${viewId} view.`
        }`
      );
    } finally {
      setLoadingSlot((prev) => (prev === viewId ? null : prev));
      const inp = inputRefs.current[viewId];
      if (inp) inp.value = '';
    }
  };

  const handleSelectDemo = async (demo: DemoExampleSpec) => {
    const viewIds: CaptureViewId[] = ['front', 'side', 'top', 'angled'];
    const hasAnyUserView = viewIds.some((id) => views[id] && !views[id]?.isDemoExample);
    const allCurrentDemo =
      activeDemoId === demo.id &&
      viewIds.some((id) => Boolean(views[id]?.isDemoExample)) &&
      !hasAnyUserView;

    // Toggle off cleanly if clicking the active demo card while no real user photos are loaded
    if (allCurrentDemo) {
      setActiveDemoId(null);
      setSlotError(null);
      if (onReplaceAllViews) {
        onReplaceAllViews({});
      } else {
        for (const id of viewIds) {
          onRemoveView(id);
        }
      }
      return;
    }

    // Protect existing real user-uploaded photos from accidental overwrite
    if (hasAnyUserView) {
      setSlotError(
        'Remove or clear your uploaded photos before loading a 4-view demo example.'
      );
      return;
    }

    setSlotError(null);
    setLoadingDemoId(demo.id);
    try {
      const entries = await Promise.all(
        viewIds.map(async (viewId) => {
          const asset = demo.views[viewId];
          let res: Response;
          try {
            res = await fetch(asset.imagePath);
          } catch {
            throw new Error(`Image asset could not be loaded for ${demo.label} (${viewId} view).`);
          }
          if (!res.ok) {
            throw new Error(
              `Image asset could not be loaded for ${demo.label} (${viewId} view · HTTP ${res.status}).`
            );
          }
          const contentType = (res.headers.get('content-type') || '').toLowerCase();
          if (contentType && contentType.includes('text/html')) {
            throw new Error(`Image asset could not be loaded for ${demo.label} (${viewId} view).`);
          }
          const blob = await res.blob();
          if (blob.size <= 0) {
            throw new Error(`Image asset is empty for ${demo.label} (${viewId} view).`);
          }
          const file = new File([blob], asset.filename, {
            type: blob.type || 'image/png',
          });
          const analyzed = await analyzeCaptureView(file, viewId, targetKind, refSpec);
          const demoResult: CapturedViewAnalysis = {
            ...analyzed,
            isDemoExample: true,
          };
          return [viewId, demoResult] as const;
        })
      );

      const nextAll: Partial<Record<CaptureViewId, CapturedViewAnalysis>> = {};
      for (const [viewId, demoResult] of entries) {
        nextAll[viewId] = demoResult;
      }

      setActiveDemoId(demo.id);
      if (onReplaceAllViews) {
        onReplaceAllViews(nextAll);
      } else {
        for (const [viewId, demoResult] of entries) {
          onUpdateView(viewId, demoResult);
        }
      }

      const firstInvalid = entries.find(([, r]) => !r.valid && r.errorMessage);
      if (firstInvalid) {
        const [invalidViewId, invalidResult] = firstInvalid;
        const prefix = invalidResult.viewIdentificationSummary
          ? `${invalidResult.viewIdentificationSummary} · `
          : '';
        setSlotError(
          `DEMO (${demo.label} · ${invalidViewId.toUpperCase()}): ${prefix}${invalidResult.errorMessage}`
        );
      }
    } catch (err) {
      setSlotError(
        err instanceof Error ? err.message : `Could not load ${demo.label} demo views.`
      );
    } finally {
      setLoadingDemoId(null);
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
          const isBusy = loadingSlot === slot.id || Boolean(loadingDemoId);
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
                      className="w-full h-12 object-contain rounded border border-[var(--border-default)] bg-[var(--bg-surface)]"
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
                        const hasOtherDemo = VIEW_SLOTS.some(
                          (s) => s.id !== slot.id && views[s.id]?.isDemoExample
                        );
                        if (!hasOtherDemo) setActiveDemoId(null);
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

      {/* Try a demo: strictly 3 selectable 4-view example sets per upload section */}
      <div className="pt-2 border-t border-[var(--border-default)] space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-1">
          <span className="text-[11px] font-semibold text-[var(--text-secondary)]">
            Try a demo
          </span>
          <span className="text-[10px] text-[var(--text-secondary)]">
            Demo examples · auto-fills all 4 views through calibration pipeline
          </span>
        </div>
        <div
          className="grid grid-cols-3 gap-2"
          aria-label={targetKind === 'box' ? 'Box demo photos' : 'Product demo photos'}
        >
          {demoExamples.map((demo) => {
            const isSelected =
              activeDemoId === demo.id &&
              VIEW_SLOTS.some((s) => Boolean(views[s.id]?.isDemoExample));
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
                    src={demo.views.front.imagePath}
                    alt={`${demo.label} demo example`}
                    className="w-full h-11 object-contain"
                  />
                  <span className="absolute top-0.5 left-0.5 rounded px-1 py-0.2 bg-[var(--brand-primary)]/90 text-white text-[8px] font-semibold tracking-wide">
                    4 views
                  </span>
                  <span className="absolute top-0.5 right-0.5 rounded px-1 py-0.2 bg-black/65 text-white text-[8px] font-semibold uppercase tracking-wide">
                    Demo
                  </span>
                </div>
                <span className="text-[10px] font-medium text-[var(--text-primary)] leading-tight truncate">
                  {isLoadingThis ? 'Loading 4 views…' : demo.label}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
