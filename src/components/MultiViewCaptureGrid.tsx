import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Loader2,
  Plus,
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
  isStageAPhotoAccepted,
  materializeUploadFile,
} from '../engine/boxPhotoAnalyzer';

interface MultiViewCaptureGridProps {
  targetKind: 'product' | 'box';
  refSpec: CalibrationReferenceSpec;
  onChangeRefSpec: (next: CalibrationReferenceSpec) => void;
  views: Partial<Record<CaptureViewId, CapturedViewAnalysis>>;
  onUpdateView: (viewId: CaptureViewId, result: CapturedViewAnalysis) => void;
  onReplaceAllViews?: (nextViews: Partial<Record<CaptureViewId, CapturedViewAnalysis>>) => void;
  onRemoveView: (viewId: CaptureViewId) => void;
  onBeginReplaceView?: (viewId: CaptureViewId) => void;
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

const MAX_CAPTURE_PHOTOS = 4;
const ORDERED_VIEW_SLOTS: CaptureViewId[] = ['front', 'side', 'top', 'angled'];

const VIEW_FALLBACK_LABELS: Record<CaptureViewId, { product: string; box: string }> = {
  front: { product: 'Front View', box: 'Front Exterior' },
  side: { product: 'Side View', box: 'Side Exterior' },
  top: { product: 'Top View', box: 'Top / Open Box' },
  angled: { product: 'Angled View', box: 'Interior / Angled' },
};

export const MultiViewCaptureGrid: React.FC<MultiViewCaptureGridProps> = ({
  targetKind,
  refSpec,
  onChangeRefSpec,
  views,
  onUpdateView,
  onReplaceAllViews,
  onRemoveView,
  onBeginReplaceView,
  reconstruction,
  onProcessingChange,
}) => {
  const addInputRef = useRef<HTMLInputElement | null>(null);
  const inputRefs = useRef<Record<CaptureViewId, HTMLInputElement | null>>({
    front: null,
    side: null,
    top: null,
    angled: null,
  });
  const viewsRef = useRef(views);
  viewsRef.current = views;
  const [loadingSlot, setLoadingSlot] = useState<CaptureViewId | null>(null);
  const [loadingDemoId, setLoadingDemoId] = useState<string | null>(null);
  const [activeDemoId, setActiveDemoId] = useState<string | null>(null);
  const [isDragOver, setIsDragOver] = useState<boolean>(false);
  const [slotError, setSlotError] = useState<string | null>(null);
  const mountedRef = useRef(true);
  const clearEpochRef = useRef(0);
  const nextReqIdRef = useRef(1);
  const slotReqIdsRef = useRef<Partial<Record<CaptureViewId, number>>>({});

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      onProcessingChange?.(false);
    };
  }, [onProcessingChange]);

  const demoExamples = targetKind === 'box' ? BOX_DEMO_EXAMPLES : PRODUCT_DEMO_EXAMPLES;
  const isProcessing = Boolean(loadingSlot || loadingDemoId);

  useEffect(() => {
    onProcessingChange?.(isProcessing);
  }, [isProcessing, onProcessingChange]);

  useEffect(() => {
    const presentViews = Object.values(views).filter(Boolean);
    if (presentViews.length === 0) {
      clearEpochRef.current += 1;
      slotReqIdsRef.current = {};
      if (activeDemoId !== null) {
        setActiveDemoId(null);
        setSlotError(null);
      }
    }
  }, [views, activeDemoId]);

  const handleReplaceFile = async (
    viewId: CaptureViewId,
    file: File | undefined | null,
    inputEl?: HTMLInputElement | null
  ) => {
    if (!file) return;
    // Start copying file bytes to memory synchronously before any await or input reset
    onProcessingChange?.(true);
    if (viewsRef.current[viewId]) {
      onBeginReplaceView?.(viewId);
    }
    const materializePromise = materializeUploadFile(file);
    const reqId = nextReqIdRef.current++;
    slotReqIdsRef.current[viewId] = reqId;
    const startClearEpoch = clearEpochRef.current;

    setSlotError(null);
    const hasOtherDemo = ORDERED_VIEW_SLOTS.some(
      (id) => id !== viewId && Boolean(views[id]?.isDemoExample)
    );
    if (!hasOtherDemo) {
      setActiveDemoId(null);
    }
    setLoadingSlot(viewId);
    try {
      const safeFile = await materializePromise;
      const targetInp = inputEl ?? inputRefs.current[viewId];
      if (targetInp) targetInp.value = '';
      if (!mountedRef.current || slotReqIdsRef.current[viewId] !== reqId || clearEpochRef.current !== startClearEpoch) {
        return;
      }
      const result = await analyzeCaptureView(safeFile, viewId, targetKind, refSpec);
      if (!mountedRef.current || slotReqIdsRef.current[viewId] !== reqId || clearEpochRef.current !== startClearEpoch) {
        return;
      }
      onUpdateView(viewId, result);
      if (!isStageAPhotoAccepted(result) && result.errorMessage) {
        setSlotError(`${viewId.toUpperCase()}: ${result.errorMessage}`);
      }
    } catch (err) {
      if (!mountedRef.current || slotReqIdsRef.current[viewId] !== reqId || clearEpochRef.current !== startClearEpoch) {
        return;
      }
      setActiveDemoId(null);
      if (viewsRef.current[viewId]) {
        onRemoveView(viewId);
      }
      setSlotError(
        `${viewId.toUpperCase()}: ${
          err instanceof Error ? err.message : `Image decoding failed for ${viewId} view.`
        }`
      );
    } finally {
      const targetInp = inputEl ?? inputRefs.current[viewId];
      if (targetInp) targetInp.value = '';
      if (mountedRef.current) {
        setLoadingSlot((prev) => (prev === viewId ? null : prev));
      }
    }
  };

  const handleAddFiles = async (
    fileList: FileList | File[] | undefined | null,
    inputEl?: HTMLInputElement | null
  ) => {
    const files = fileList ? Array.from(fileList) : [];
    if (files.length === 0) return;

    const freeSlots = ORDERED_VIEW_SLOTS.filter((id) => !views[id]);
    if (freeSlots.length === 0) {
      setSlotError(
        `Maximum of ${MAX_CAPTURE_PHOTOS} photos allowed (${MAX_CAPTURE_PHOTOS}/${MAX_CAPTURE_PHOTOS}). Replace or remove a photo before adding another.`
      );
      if (inputEl ?? addInputRef.current) (inputEl ?? addInputRef.current)!.value = '';
      return;
    }

    const overflowCount = Math.max(0, files.length - freeSlots.length);
    const toProcess = files.slice(0, freeSlots.length);
    const overflowMsg =
      overflowCount > 0
        ? `Maximum of ${MAX_CAPTURE_PHOTOS} photos allowed — ${overflowCount} extra photo${overflowCount === 1 ? ' was' : 's were'} skipped.`
        : null;

    // Immediately materialize ALL selected files into RAM in parallel before awaiting or resetting input.value
    onProcessingChange?.(true);
    const startClearEpoch = clearEpochRef.current;
    const assigned = toProcess.map((rawFile, idx) => {
      const slotId = freeSlots[idx];
      const reqId = nextReqIdRef.current++;
      slotReqIdsRef.current[slotId] = reqId;
      return {
        slotId,
        reqId,
        rawName: rawFile.name,
        materializePromise: materializeUploadFile(rawFile),
      };
    });

    setSlotError(overflowMsg);
    const hasExistingDemo = ORDERED_VIEW_SLOTS.some((id) => Boolean(views[id]?.isDemoExample));
    if (!hasExistingDemo) {
      setActiveDemoId(null);
    }

    try {
      const settledReads = await Promise.allSettled(assigned.map((a) => a.materializePromise));
      if (inputEl ?? addInputRef.current) (inputEl ?? addInputRef.current)!.value = '';

      for (let i = 0; i < assigned.length; i++) {
        if (!mountedRef.current || clearEpochRef.current !== startClearEpoch) break;
        const { slotId, reqId, rawName } = assigned[i];
        if (slotReqIdsRef.current[slotId] !== reqId) continue;

        const readResult = settledReads[i];
        if (readResult.status === 'rejected') {
          const reason = readResult.reason;
          const msg = reason instanceof Error ? reason.message : `Could not read ${rawName}.`;
          setSlotError(overflowMsg ? `${overflowMsg} ${msg}` : msg);
          continue;
        }

        setLoadingSlot(slotId);
        try {
          const result = await analyzeCaptureView(readResult.value, slotId, targetKind, refSpec);
          if (!mountedRef.current || slotReqIdsRef.current[slotId] !== reqId || clearEpochRef.current !== startClearEpoch) {
            continue;
          }
          onUpdateView(slotId, result);
          if (!isStageAPhotoAccepted(result) && result.errorMessage) {
            setSlotError(
              overflowMsg ? `${overflowMsg} ${result.errorMessage}` : result.errorMessage
            );
          }
        } catch (err) {
          if (!mountedRef.current || slotReqIdsRef.current[slotId] !== reqId || clearEpochRef.current !== startClearEpoch) {
            continue;
          }
          setSlotError(
            err instanceof Error ? err.message : `Image decoding failed for ${rawName}.`
          );
        } finally {
          if (mountedRef.current) {
            setLoadingSlot((prev) => (prev === slotId ? null : prev));
          }
        }
      }
    } finally {
      if (inputEl ?? addInputRef.current) (inputEl ?? addInputRef.current)!.value = '';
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
        'Remove or clear your uploaded photos before loading a demo example.'
      );
      return;
    }

    setSlotError(null);
    if (activeDemoId && activeDemoId !== demo.id) {
      onBeginReplaceView?.('front');
    }
    setLoadingDemoId(demo.id);
    onProcessingChange?.(true);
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

      const firstHardInvalid = entries.find(
        ([, r]) => !isStageAPhotoAccepted(r) && r.errorMessage
      );
      if (firstHardInvalid) {
        const [invalidViewId, invalidResult] = firstHardInvalid;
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

  const uploadedEntries = ORDERED_VIEW_SLOTS.filter((id) => Boolean(views[id])).map((id) => ({
    id,
    data: views[id]!,
  }));
  const uploadedCount = uploadedEntries.length;
  const validUploadedCount = uploadedEntries.filter((e) => e.data.valid).length;
  const acceptedUploadedCount = uploadedEntries.filter((e) => isStageAPhotoAccepted(e.data)).length;
  const stageARejectedSlot = uploadedEntries
    .map((e) => e.data)
    .find((v) => !isStageAPhotoAccepted(v));
  const stageBAttentionSlot = uploadedEntries
    .map((e) => e.data)
    .find((v) => isStageAPhotoAccepted(v) && !v.valid && v.rejectedReason !== 'missing-reference');
  const missingRefEntries = uploadedEntries.filter(
    (e) => isStageAPhotoAccepted(e.data) && !e.data.valid && e.data.rejectedReason === 'missing-reference'
  );
  const allPhotosStageAAccepted = uploadedCount > 0 && !stageARejectedSlot;
  const isCalibrationMissingOnly =
    uploadedCount > 0 &&
    !stageARejectedSlot &&
    !stageBAttentionSlot &&
    missingRefEntries.length > 0 &&
    !reconstruction?.dimensionsCm;
  const primarySummaryView =
    uploadedEntries.find((e) => e.data.valid)?.data ??
    uploadedEntries.find((e) => isStageAPhotoAccepted(e.data))?.data ??
    uploadedEntries[0]?.data;
  const canAddMore = uploadedCount < MAX_CAPTURE_PHOTOS;

  return (
    <div className="space-y-2.5">
      {/* Calibration Reference Bar */}
      <div className="rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface-subtle)] p-2.5 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-primary)]">
            <Ruler className="w-3.5 h-3.5 text-[var(--brand-text)]" />
            <span>Scale Reference (Optional · Auto-sizing)</span>
          </div>
          <span
            className={`text-[11px] font-semibold ${
              validUploadedCount > 0
                ? 'text-[var(--brand-text)]'
                : 'text-[var(--text-secondary)]'
            }`}
          >
            {uploadedCount}/{MAX_CAPTURE_PHOTOS} photos
            {uploadedCount > 0
              ? ` · ${acceptedUploadedCount} accepted${validUploadedCount > 0 ? `, ${validUploadedCount} calibrated` : ''}`
              : ''}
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
              setSlotError(null);
              onChangeRefSpec(DEFAULT_CALIBRATION_REFERENCES[t]);
            }}
            className="sm:col-span-7 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-1.5 text-xs focus:border-[var(--brand-primary)] focus:outline-none"
          >
            <option value="credit-card">ID / Credit / Debit Card (8.56 × 5.40 cm)</option>
            <option value="a4-sheet">A4 Reference Sheet (29.7 × 21.0 cm)</option>
            <option value="ruler">Physical Ruler / Scale Bar (Graduated cm)</option>
            <option value="checkerboard">Calibration Checkerboard Grid</option>
            <option value="custom">Custom Rectangular Card (W × H cm)</option>
          </select>

          {refSpec.type === 'ruler' && (
            <div className="sm:col-span-5 flex items-center gap-1">
              <input
                type="number"
                min="5"
                max="100"
                step="any"
                aria-label={
                  targetKind === 'product'
                    ? 'Product ruler length in cm'
                    : 'Box ruler length in cm'
                }
                value={refSpec.widthCm || ''}
                onChange={(e) => {
                  const val = parseFloat(e.target.value);
                  onChangeRefSpec({
                    ...refSpec,
                    widthCm: Number.isFinite(val) && val > 0 ? val : 0,
                  });
                }}
                placeholder="15"
                className="w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-1.5 text-xs font-mono"
              />
              <span className="text-[11px] text-[var(--text-secondary)] shrink-0">cm ruler</span>
            </div>
          )}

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
            ? 'Upload 1 box photo (more angles optional). Include a card/ruler for auto-sizing, or enter internal dimensions below.'
            : 'Upload 1 product photo (more angles optional). Include a card/ruler for auto-sizing, or enter product dimensions below.'}
        </p>
      </div>

      <input
        ref={addInputRef}
        type="file"
        multiple
        accept="image/jpeg,image/png,image/webp,image/heic,image/heif,image/avif,image/bmp,image/gif,.jpg,.jpeg,.png,.webp,.heic,.heif,.avif,.bmp,.gif"
        className="hidden"
        aria-label={
          targetKind === 'box'
            ? 'Upload cardboard box photo (1 to 4)'
            : 'Upload product photo (1 to 4)'
        }
        onChange={(e) => {
          const inp = e.currentTarget;
          const picked = inp.files ? Array.from(inp.files) : [];
          void handleAddFiles(picked, inp);
        }}
      />

      {/* Flexible 1-4 Photo Upload Area */}
      {uploadedCount === 0 ? (
        <button
          type="button"
          disabled={isProcessing}
          onClick={() => addInputRef.current?.click()}
          onDragOver={(e) => {
            e.preventDefault();
            if (!isProcessing) setIsDragOver(true);
          }}
          onDragLeave={() => setIsDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragOver(false);
            if (isProcessing) return;
            const picked = e.dataTransfer?.files ? Array.from(e.dataTransfer.files) : [];
            void handleAddFiles(picked, addInputRef.current);
          }}
          className={`w-full rounded-lg border border-dashed px-4 py-5 text-center transition-colors flex flex-col items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60 ${
            isDragOver
              ? 'border-[var(--brand-primary)] bg-[var(--bg-sage)]/55'
              : 'border-[var(--border-strong)] bg-[var(--bg-surface-subtle)] hover:border-[var(--brand-primary)] hover:bg-[var(--bg-surface)]'
          }`}
        >
          {isProcessing ? (
            <>
              <Loader2 className="w-5 h-5 animate-spin text-[var(--brand-text)]" />
              <span className="text-xs font-medium text-[var(--text-primary)]">
                {targetKind === 'box'
                  ? 'Analysing your cardboard box photo...'
                  : 'Analysing your product photo...'}
              </span>
            </>
          ) : (
            <>
              <Camera className="w-5 h-5 text-[var(--brand-text)]" />
              <span className="text-xs font-semibold text-[var(--text-primary)]">
                {targetKind === 'box'
                  ? 'Upload Cardboard Box Photo (1–4)'
                  : 'Upload Product Photo (1–4)'}
              </span>
              <span className="text-[11px] text-[var(--text-secondary)]">
                Click or drag &amp; drop a photo (JPG, PNG, WebP, or HEIC)
              </span>
            </>
          )}
        </button>
      ) : (
        <div
          className={`space-y-2 rounded-lg transition-colors ${
            isDragOver ? 'ring-2 ring-[var(--brand-primary)]/40 bg-[var(--bg-sage)]/20 p-1 -m-1' : ''
          }`}
          onDragOver={(e) => {
            e.preventDefault();
            if (!isProcessing) setIsDragOver(true);
          }}
          onDragLeave={() => setIsDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragOver(false);
            if (isProcessing) return;
            const picked = e.dataTransfer?.files ? Array.from(e.dataTransfer.files) : [];
            void handleAddFiles(picked, addInputRef.current);
          }}
        >
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {uploadedEntries.map(({ id: slotId, data: viewData }) => {
              const isBusy = loadingSlot === slotId || Boolean(loadingDemoId);
              const label =
                viewData.detectedViewLabel ||
                (targetKind === 'box'
                  ? VIEW_FALLBACK_LABELS[slotId].box
                  : VIEW_FALLBACK_LABELS[slotId].product);
              const replaceAriaLabel = `Replace ${targetKind} ${label} photo`;

              const stageAAccepted = isStageAPhotoAccepted(viewData);
              const isStageBCalError =
                stageAAccepted &&
                !viewData.valid &&
                viewData.rejectedReason !== 'missing-reference' &&
                viewData.rejectedReason !== 'cropped';

              return (
                <div
                  key={slotId}
                  className={`rounded-lg border p-2 text-center transition-colors flex flex-col justify-between min-h-[112px] ${
                    viewData.valid
                      ? 'border-[var(--border-sage)] bg-[var(--bg-sage)]/45'
                      : stageAAccepted
                        ? 'border-[var(--amber-border)] bg-[var(--amber-bg)]/55'
                        : 'border-[var(--rose-border)] bg-[var(--rose-bg)]/70'
                  }`}
                >
                  <input
                    ref={(el) => {
                      inputRefs.current[slotId] = el;
                    }}
                    type="file"
                    accept="image/jpeg,image/png,image/webp,image/heic,image/heif,image/avif,image/bmp,image/gif,.jpg,.jpeg,.png,.webp,.heic,.heif,.avif,.bmp,.gif"
                    className="hidden"
                    aria-label={replaceAriaLabel}
                    onChange={(e) => {
                      const inp = e.currentTarget;
                      const picked = inp.files?.[0];
                      void handleReplaceFile(slotId, picked, inp);
                    }}
                  />

                  <div className="flex items-center justify-between gap-1 text-[10px] font-semibold">
                    <span className="text-[var(--text-primary)] truncate" title={label}>
                      {label}
                    </span>
                    {viewData.valid ? (
                      <span
                        title="Photo Accepted · Measurement Ready"
                        className="inline-flex items-center gap-0.5 text-[9px] text-[var(--brand-text)] shrink-0"
                      >
                        <CheckCircle2 className="w-2.5 h-2.5" /> Passed
                      </span>
                    ) : stageAAccepted && viewData.rejectedReason === 'missing-reference' ? (
                      <span
                        title="Photo Accepted · Scale Reference Missing"
                        className="inline-flex items-center gap-0.5 text-[9px] text-[var(--amber-text)] shrink-0"
                      >
                        <Ruler className="w-2.5 h-2.5" /> Photo Clear
                      </span>
                    ) : isStageBCalError ? (
                      <span
                        title="Photo Accepted · Calibration Unavailable"
                        className="inline-flex items-center gap-0.5 text-[9px] text-[var(--amber-text)] shrink-0"
                      >
                        <Ruler className="w-2.5 h-2.5" /> Calibration N/A
                      </span>
                    ) : stageAAccepted ? (
                      <span
                        title="Photo Accepted · Partial Measurement Data"
                        className="inline-flex items-center gap-0.5 text-[9px] text-[var(--amber-text)] shrink-0"
                      >
                        <CheckCircle2 className="w-2.5 h-2.5" /> Photo Accepted
                      </span>
                    ) : (
                      <span
                        title="Photo Not Accepted"
                        className="inline-flex items-center gap-0.5 text-[9px] text-[var(--rose-text)] shrink-0"
                      >
                        <AlertTriangle className="w-2.5 h-2.5" /> Failed
                      </span>
                    )}
                  </div>

                  {isBusy ? (
                    <div className="py-4 flex flex-col items-center gap-1 text-[10px] text-[var(--text-secondary)]">
                      <Loader2 className="w-4 h-4 animate-spin text-[var(--brand-text)]" />
                      <span>Analysing...</span>
                    </div>
                  ) : (
                    <div className="space-y-1 pt-1">
                      <div className="relative">
                        <img
                          src={viewData.previewDataUrl}
                          alt={`${targetKind} ${label} preview`}
                          className="w-full h-12 object-contain rounded border border-[var(--border-default)] bg-[var(--bg-surface)]"
                        />
                        {viewData.isDemoExample && (
                          <span className="absolute top-1 left-1 rounded px-1 py-0.2 bg-[var(--brand-primary)] text-[var(--brand-cta-text)] text-[9px] font-semibold leading-tight shadow-xs">
                            Demo
                          </span>
                        )}
                      </div>
                      {viewData.valid && viewData.measuredPlaneCm && (
                        <div className="text-[9px] font-mono text-[var(--text-secondary)] truncate">
                          2D: {viewData.measuredPlaneCm.widthCm} × {viewData.measuredPlaneCm.heightCm} cm
                        </div>
                      )}
                      <div className="flex items-center justify-center gap-2 text-[10px]">
                        <button
                          type="button"
                          onClick={() => inputRefs.current[slotId]?.click()}
                          className="inline-flex items-center gap-0.5 text-[var(--brand-text)] font-medium hover:underline cursor-pointer"
                        >
                          <RefreshCw className="w-2.5 h-2.5" /> Replace
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            clearEpochRef.current += 1;
                            delete slotReqIdsRef.current[slotId];
                            setSlotError(null);
                            const hasOtherDemo = ORDERED_VIEW_SLOTS.some(
                              (otherId) =>
                                otherId !== slotId && Boolean(views[otherId]?.isDemoExample)
                            );
                            if (!hasOtherDemo) setActiveDemoId(null);
                            onRemoveView(slotId);
                          }}
                          className="inline-flex items-center gap-0.5 text-[var(--rose-text)] font-medium hover:underline cursor-pointer"
                        >
                          <Trash2 className="w-2.5 h-2.5" /> Remove
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}

            {canAddMore && (
              <button
                type="button"
                disabled={isProcessing}
                onClick={() => addInputRef.current?.click()}
                aria-label={
                  targetKind === 'box'
                    ? 'Add another box photo'
                    : 'Add another product photo'
                }
                className="rounded-lg border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface-subtle)] hover:border-[var(--brand-primary)] hover:bg-[var(--bg-surface)] p-2 text-center transition-colors flex flex-col items-center justify-center gap-1 min-h-[112px] cursor-pointer disabled:opacity-60"
              >
                {loadingSlot && !views[loadingSlot] ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin text-[var(--brand-text)]" />
                    <span className="text-[10px] text-[var(--text-secondary)]">Adding...</span>
                  </>
                ) : (
                  <>
                    <Plus className="w-4 h-4 text-[var(--brand-text)]" />
                    <span className="text-[11px] font-semibold text-[var(--brand-text)]">
                      Add Photo
                    </span>
                    <span className="text-[9px] text-[var(--text-secondary)]">
                      {uploadedCount}/{MAX_CAPTURE_PHOTOS} photos
                    </span>
                  </>
                )}
              </button>
            )}
          </div>

          {!canAddMore && (
            <p className="text-[11px] text-[var(--text-secondary)]">
              Maximum 4/4 photos reached. Replace or remove a photo above to test a different angle.
            </p>
          )}
        </div>
      )}

      {loadingSlot && (
        <div className="rounded-lg border border-[var(--border-sage)] bg-[var(--bg-sage)]/45 px-2.5 py-1.5 text-[11px] text-[var(--text-primary)] flex items-center gap-1.5">
          <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--brand-text)] shrink-0" />
          <span>
            {targetKind === 'box'
              ? 'Analysing your cardboard box photo and updating dimensions…'
              : 'Analysing your product photo and updating dimensions…'}
          </span>
        </div>
      )}

      {/* Inline View Error (Stage A unreadable/wrong-type in Rose red; Stage B calibration issues in Amber with manual fallback guidance) */}
      {(slotError || stageARejectedSlot?.errorMessage) ? (
        <div
          role="alert"
          className="rounded-lg border border-[var(--rose-border)] bg-[var(--rose-bg)] px-2.5 py-1.5 text-[11px] text-[var(--rose-text)] flex items-start gap-1.5"
        >
          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <span>{slotError ?? stageARejectedSlot?.errorMessage}</span>
        </div>
      ) : stageBAttentionSlot &&
        stageBAttentionSlot.rejectedReason !== 'cropped' &&
        stageBAttentionSlot.errorMessage ? (
        <div
          role="alert"
          className="rounded-lg border border-[var(--amber-border)] bg-[var(--amber-bg)] px-2.5 py-1.5 text-[11px] text-[var(--amber-text)] flex items-start gap-1.5"
        >
          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <div className="flex flex-wrap items-center justify-between gap-2 flex-1">
            <span>
              Photo Accepted · Calibration unavailable: {stageBAttentionSlot.errorMessage} You can still enter Length, Breadth and Height manually below.
            </span>
            {stageBAttentionSlot.rawMarkerKind &&
              stageBAttentionSlot.rawMarkerKind !== refSpec.type &&
              DEFAULT_CALIBRATION_REFERENCES[stageBAttentionSlot.rawMarkerKind] && (
                <button
                  type="button"
                  onClick={() => {
                    setSlotError(null);
                    onChangeRefSpec(
                      DEFAULT_CALIBRATION_REFERENCES[stageBAttentionSlot.rawMarkerKind!]
                    );
                  }}
                  className="px-2 py-0.5 rounded border border-[var(--amber-border)] bg-[var(--bg-surface)] text-[var(--brand-text)] font-semibold hover:underline cursor-pointer shrink-0"
                >
                  Switch to{' '}
                  {DEFAULT_CALIBRATION_REFERENCES[stageBAttentionSlot.rawMarkerKind].label.split(
                    ' ('
                  )[0]}
                </button>
              )}
          </div>
        </div>
      ) : null}

      {reconstruction && uploadedCount > 0 && (
        <div
          className={`rounded-lg border px-2.5 py-2 text-[11px] space-y-1 ${
            reconstruction.status === 'verified'
              ? 'border-[var(--border-sage)] bg-[var(--bg-sage)]/55 text-[var(--text-primary)]'
              : allPhotosStageAAccepted
                ? 'border-[var(--amber-border)] bg-[var(--amber-bg)] text-[var(--amber-text)]'
                : 'border-[var(--rose-border)] bg-[var(--rose-bg)] text-[var(--rose-text)]'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span className="font-semibold">
                Photo status: {allPhotosStageAAccepted ? 'Photo Accepted' : 'Unable to Read (Action Needed)'}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-semibold">
                Measurement status:{' '}
                {isProcessing
                  ? 'Processing…'
                  : reconstruction.status === 'verified'
                    ? 'Verified'
                    : reconstruction.status === 'estimated'
                      ? 'Estimated'
                      : 'Needs More Information'}
              </span>
            </div>
            {reconstruction.dimensionsCm ? (
              <span className="font-mono font-semibold">
                {reconstruction.dimensionsCm.length} × {reconstruction.dimensionsCm.width} ×{' '}
                {reconstruction.dimensionsCm.height} cm
              </span>
            ) : reconstruction.partialDimensionsCm ? (
              <span className="font-mono font-semibold">
                2D: {reconstruction.partialDimensionsCm.axis1Cm} ×{' '}
                {reconstruction.partialDimensionsCm.axis2Cm} cm · depth pending
              </span>
            ) : null}
          </div>
          {primarySummaryView?.viewIdentificationSummary && (
            <p className="text-[10px] font-medium opacity-95">
              Analysis Completed · {primarySummaryView.viewIdentificationSummary}
            </p>
          )}
          <p className="leading-snug opacity-90">{reconstruction.cautionMessage}</p>
          {allPhotosStageAAccepted && !reconstruction.dimensionsCm && (
            <p className="text-[10px] font-semibold leading-snug">
              Automatic measurement is unavailable for this photo. You can enter the dimensions manually to continue.
            </p>
          )}
          {isCalibrationMissingOnly && missingRefEntries[0]?.data.errorMessage && (
            <p className="text-[10px] leading-snug opacity-90">
              {missingRefEntries[0].data.errorMessage}
            </p>
          )}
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
            Demo examples · loads 4 calibrated angles (1–4 photos supported)
          </span>
        </div>
        <div
          className="grid grid-cols-3 gap-2"
          aria-label={targetKind === 'box' ? 'Box demo photos' : 'Product demo photos'}
        >
          {demoExamples.map((demo) => {
            const isSelected =
              activeDemoId === demo.id &&
              ORDERED_VIEW_SLOTS.some((id) => Boolean(views[id]?.isDemoExample));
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
                  <span className="absolute top-0.5 left-0.5 rounded px-1 py-0.2 bg-[var(--brand-primary)]/95 text-[var(--brand-cta-text)] text-[8px] font-semibold tracking-wide">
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
