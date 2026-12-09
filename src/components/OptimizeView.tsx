import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  BookmarkCheck,
  Boxes,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  Edit2,
  FileText,
  FlaskConical,
  ImagePlus,
  Info,
  Layers,
  Loader2,
  Package,
  PackageCheck,
  PackagePlus,
  Printer,
  Recycle,
  RefreshCw,
  RotateCw,
  Shield,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Undo2,
  XCircle,
} from 'lucide-react';
import {
  AllocationRecord,
  BatchOptimizationResult,
  BoxOption,
  DecisionMode,
  DimensionUnit,
  OptimizationObjective,
  OptimizationResult,
  OptimizationSettings,
  ProductPhotoSuggestion,
  ProductSpec,
  SavedOptimization,
  SavedProduct,
  UserPreferences,
  WeightUnit,
} from '../types/packaging';
import {
  CATEGORY_DIMENSION_ESTIMATES,
} from '../data/presets';
import {
  analyzeProductPhoto,
  analyzeSideDepthPhoto,
  calibrate2DFromReference,
  estimateOrthogonalFromReference,
} from '../engine/boxPhotoAnalyzer';
import { evaluatePackagingWorkflow, validateProduct } from '../engine/optimizer';
import {
  generateBatchCsv,
  generateBatchSummaryText,
  runBatchOptimization,
} from '../engine/batchOptimizer';
import {
  formatArea,
  formatDim,
  formatDimsTriple,
  formatMass,
  formatVolume,
} from '../engine/units';
import { SECURITY_LIMITS, sanitizeExportFilename } from '../security/sanitize';
import { BoxComparisonVisual } from './BoxComparisonVisual';
import { BatchOptimizePanel } from './BatchOptimizePanel';
import { BoxPhotoUploadCard } from './BoxPhotoUploadCard';
import { LibraryView } from './LibraryView';
import { WhatIfSimulatorPanel } from './WhatIfSimulatorPanel';

export type OptimizeSubTab = 'single' | 'whatif' | 'batch' | 'library';

interface OptimizeViewProps {
  subTab: OptimizeSubTab;
  onChangeSubTab: (tab: OptimizeSubTab) => void;
  product: ProductSpec;
  onChangeProduct: (product: ProductSpec) => void;
  selectedProductId: string;
  onSelectSavedProduct: (item: SavedProduct) => void;
  savedProducts: SavedProduct[];
  onSaveProduct: (item: SavedProduct, photoDataUrl?: string | null) => void;
  onDeleteSavedProduct?: (id: string) => void;
  onDuplicateProduct: (item: SavedProduct) => void;
  onNewBlankProduct: () => void;
  boxes: BoxOption[];
  boxPhotos?: Record<string, string>;
  onSaveBox: (box: BoxOption, photoDataUrl?: string | null) => void;
  onDeleteBox: (id: string) => void;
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
  product,
  onChangeProduct,
  selectedProductId,
  onSelectSavedProduct,
  savedProducts,
  onSaveProduct,
  onDeleteSavedProduct,
  onDuplicateProduct,
  onNewBlankProduct,
  boxes,
  boxPhotos = {},
  onSaveBox,
  onDeleteBox,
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
  const [selectedBoxIds, setSelectedBoxIds] = useState<Record<string, boolean>>({});
  const [isDraggingProductPhoto, setIsDraggingProductPhoto] = useState(false);
  const [editingQuickBox, setEditingQuickBox] = useState<BoxOption | null>(null);
  const [showMoreDetails, setShowMoreDetails] = useState(false);
  const [productPhotoUrl, setProductPhotoUrl] = useState<string | null>(null);
  const [productPhotoSuggestion, setProductPhotoSuggestion] =
    useState<ProductPhotoSuggestion | null>(null);
  const [productPhotoValid, setProductPhotoValid] = useState(false);
  const [productPhotoError, setProductPhotoError] = useState<string | null>(null);
  const [isAnalyzingProductPhoto, setIsAnalyzingProductPhoto] = useState(false);
  const [hasEstimatedDims, setHasEstimatedDims] = useState(false);
  const [boxUploadValid, setBoxUploadValid] = useState(false);
  const [boxUploadRejected, setBoxUploadRejected] = useState(false);
  const [refAxis, setRefAxis] = useState<'width' | 'height'>('height');
  const [refKnownVal, setRefKnownVal] = useState('');
  const [activeProdPxCm, setActiveProdPxCm] = useState<number | null>(null);
  const [isAnalyzingSideProduct, setIsAnalyzingSideProduct] = useState(false);
  const productFileRef = useRef<HTMLInputElement | null>(null);
  const productCameraRef = useRef<HTMLInputElement | null>(null);
  const productSideFileRef = useRef<HTMLInputElement | null>(null);

  const getBoxThumb = (box: BoxOption): string | undefined =>
    boxPhotos[box.id] ?? box.photoAssetPath;
  const [justSavedOpt, setJustSavedOpt] = useState(false);
  const [justSavedProduct, setJustSavedProduct] = useState(false);
  const [justAllocatedId, setJustAllocatedId] = useState<string | null>(null);
  const [isCalculating, setIsCalculating] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submittedRun, setSubmittedRun] = useState<{
    runId: number;
    signature: string;
    result: OptimizationResult;
    repeatBatch: BatchOptimizationResult | null;
  } | null>(null);
  const calcTimerRef = useRef<number | null>(null);
  const resultSectionRef = useRef<HTMLDivElement | null>(null);
  const boxUploadSectionRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (selectedProductId) {
      const savedPhoto = boxPhotos[selectedProductId] ?? null;
      setProductPhotoUrl(savedPhoto);
      setProductPhotoValid(Boolean(savedPhoto));
    }
  }, [selectedProductId, boxPhotos]);

  const sortedSavedProducts = useMemo(
    () =>
      [...savedProducts].sort(
        (a, b) => (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0)
      ),
    [savedProducts]
  );

  const nameMatchSavedProduct = useMemo(() => {
    const query = product.name.trim().toLowerCase();
    if (query.length < 3 || selectedProductId) return null;
    return (
      sortedSavedProducts.find(
        (p) =>
          p.name.toLowerCase().includes(query) ||
          (query.length >= 4 && query.includes(p.name.toLowerCase()))
      ) ?? null
    );
  }, [product.name, selectedProductId, sortedSavedProducts]);

  const isSavedProductActive = Boolean(
    selectedProductId && savedProducts.some((p) => p.id === selectedProductId)
  );

  const activeProductPhoto = productPhotoUrl ?? product.photoAssetPath ?? null;

  const handleSelectedProductPhoto = async (file: File | undefined | null) => {
    if (!file) return;
    setProductPhotoError(null);
    setIsAnalyzingProductPhoto(true);
    try {
      const suggestion = await analyzeProductPhoto(file, savedProducts);
      setProductPhotoUrl(suggestion.previewDataUrl);
      setProductPhotoSuggestion(suggestion);
      setJustSavedOpt(false);
      setJustSavedProduct(false);

      if (!suggestion.imageValidation.valid) {
        setProductPhotoValid(false);
        setHasEstimatedDims(false);
        setProductPhotoError(suggestion.imageValidation.message);
        if (product.hasPhoto || product.photoAssetPath) {
          onChangeProduct({ ...product, hasPhoto: false, photoAssetPath: undefined });
        }
        return;
      }

      setProductPhotoValid(true);
      setActiveProdPxCm(suggestion.calibrationDetected?.pixelsPerCm ?? null);
      const nextName =
        !product.name.trim() && suggestion.suggestedName
          ? suggestion.suggestedName
          : product.name;

      const estDims = suggestion.estimatedDimensions;
      const partialAxes = suggestion.calibratedPartialAxes;
      const shouldConfirm = Boolean(estDims || partialAxes) && suggestion.dimensionStatus === 'estimated';
      setHasEstimatedDims(shouldConfirm);

      onChangeProduct({
        ...product,
        name: nextName,
        category: suggestion.category,
        hasPhoto: true,
        photoAssetPath: undefined,
        ...(estDims
          ? {
              length: estDims.length,
              width: estDims.width,
              height: estDims.height,
              dimensionUnit: estDims.unit,
            }
          : partialAxes
            ? {
                length: partialAxes.lengthCm,
                height: partialAxes.heightCm,
                dimensionUnit: 'cm',
              }
            : {}),
        ...(!product.name.trim() || suggestion.matchedSavedProduct
          ? {
              fragile: suggestion.suggestedFragile,
              keepUpright: suggestion.suggestedKeepUpright,
            }
          : {}),
      });
    } catch (err) {
      setProductPhotoValid(false);
      setProductPhotoError(
        err instanceof Error ? err.message : 'Could not inspect this product photo.'
      );
    } finally {
      setIsAnalyzingProductPhoto(false);
    }
  };

  const handleSelectedProductSidePhoto = async (sideFile: File | undefined | null) => {
    if (!sideFile || !productPhotoSuggestion?.foregroundPx || !activeProdPxCm) return;
    setProductPhotoError(null);
    setIsAnalyzingSideProduct(true);
    try {
      const sideRes = await analyzeSideDepthPhoto(
        sideFile,
        productPhotoSuggestion.foregroundPx,
        activeProdPxCm
      );
      setHasEstimatedDims(false);
      onChangeProduct({
        ...product,
        length: sideRes.dimensionsCm.lengthCm,
        width: sideRes.dimensionsCm.widthCm,
        height: sideRes.dimensionsCm.heightCm,
        dimensionUnit: 'cm',
      });
      setProductPhotoSuggestion((prev) =>
        prev
          ? {
              ...prev,
              dimensionStatus: 'verified',
              measurementMethod: 'calibrated-dual-view',
              estimatedDimensions: {
                length: sideRes.dimensionsCm.lengthCm,
                width: sideRes.dimensionsCm.widthCm,
                height: sideRes.dimensionsCm.heightCm,
                unit: 'cm',
              },
              confidenceNote: `Verified 2-view calibrated measurement: ${sideRes.dimensionsCm.lengthCm} × ${sideRes.dimensionsCm.widthCm} × ${sideRes.dimensionsCm.heightCm} cm.`,
              dimensionsWarning: 'Measured across Front and Side views from your calibrated scale reference. Review & confirm below.',
            }
          : prev
      );
    } catch (err) {
      setProductPhotoError(
        err instanceof Error ? err.message : 'Unable to calculate 3D depth from side photo.'
      );
    } finally {
      setIsAnalyzingSideProduct(false);
    }
  };

  const handleClearProductPhoto = () => {
    setProductPhotoUrl(null);
    setProductPhotoSuggestion(null);
    setProductPhotoValid(false);
    setProductPhotoError(null);
    setHasEstimatedDims(false);
    setRefKnownVal('');
    setActiveProdPxCm(null);
    if (productFileRef.current) productFileRef.current.value = '';
    if (productCameraRef.current) productCameraRef.current.value = '';
    if (productSideFileRef.current) productSideFileRef.current.value = '';
    if (product.hasPhoto || product.photoAssetPath) {
      onChangeProduct({ ...product, hasPhoto: false, photoAssetPath: undefined });
    }
  };

  useEffect(() => {
    return () => {
      if (calcTimerRef.current !== null) {
        window.clearTimeout(calcTimerRef.current);
      }
    };
  }, []);

  const activeBoxes = useMemo(
    () => boxes.filter((b) => selectedBoxIds[b.id] !== false),
    [boxes, selectedBoxIds]
  );

  const isProductPhotoRejected = Boolean(
    productPhotoSuggestion && !productPhotoSuggestion.imageValidation.valid
  );
  const hasValidatedProductPhoto =
    !isProductPhotoRejected &&
    (productPhotoValid ||
      Boolean(
        isSavedProductActive &&
          product.hasPhoto &&
          (boxPhotos[selectedProductId] ?? product.photoAssetPath)
      ));
  const hasValidatedBoxPhoto =
    !boxUploadRejected &&
    (boxUploadValid ||
      activeBoxes.some((b) => Boolean(b.hasPhoto && (boxPhotos[b.id] ?? b.photoAssetPath))));

  const liveValidationErrors = useMemo(() => validateProduct(product), [product]);
  const canOptimize =
    hasValidatedProductPhoto &&
    hasValidatedBoxPhoto &&
    liveValidationErrors.length === 0 &&
    activeBoxes.length > 0 &&
    !hasEstimatedDims;

  const currentInputSignature = useMemo(() => {
    const boxSig = activeBoxes
      .map(
        (b) =>
          `${b.id}:${b.length}x${b.width}x${b.height}:${b.dimensionUnit}:${b.dimensionBasis}:${b.materialType}:${b.availableQty ?? 'any'}:${b.condition ?? 'good'}`
      )
      .join('|');
    const prodSig = `${product.name}|${product.length}x${product.width}x${product.height}:${product.dimensionUnit}|${product.weight}${product.weightUnit}|${product.fragile}|${product.allowRotation}|${product.keepUpright}`;
    const setSig = `${settings.decisionMode}|${settings.preferReusable}|${settings.nonFragileClearanceMm}|${settings.fragileClearanceMm}|${settings.optimizeBy}|${settings.ignoreOutOfStock}`;
    return `${prodSig}__${boxSig}__${baselineBoxId}__${orderQty}__${setSig}`;
  }, [activeBoxes, product, baselineBoxId, orderQty, settings]);

  const computeBatchSummary = (
    workflowOpt: OptimizationResult,
    safeQty: number
  ): BatchOptimizationResult | null => {
    if (!workflowOpt.valid) return null;
    const batch = runBatchOptimization(
      [
        {
          id: selectedProductId || 'current-product',
          product,
          baselineBoxId,
          orderQty: safeQty,
        },
      ],
      activeBoxes,
      settings
    );
    if (
      workflowOpt.comparison &&
      workflowOpt.baseline &&
      !activeBoxes.some((b) => b.id === workflowOpt.baseline?.box.id)
    ) {
      const comp = workflowOpt.comparison;
      const baseArea = workflowOpt.baseline.externalSurfaceAreaCm2 * safeQty;
      const recArea = workflowOpt.recommended
        ? workflowOpt.recommended.externalSurfaceAreaCm2 * safeQty
        : 0;
      const baseMass = workflowOpt.baseline.estimatedCardboardMassG * safeQty;
      const recMass = workflowOpt.recommended
        ? workflowOpt.recommended.estimatedCardboardMassG * safeQty
        : 0;
      return {
        ...batch,
        totalBaselineAreaCm2: baseArea,
        totalOptimizedAreaCm2: recArea,
        areaSavedCm2: comp.surfaceAreaSavedCm2 * safeQty,
        areaSavedPct: comp.surfaceAreaSavedPct,
        totalBaselineMassG: baseMass,
        totalOptimizedMassG: recMass,
        massSavedG: comp.cardboardMassSavedG * safeQty,
        massSavedPct: comp.cardboardMassSavedPct,
        volumeReducedCm3: comp.volumeReducedCm3 * safeQty,
        volumeReducedPct: comp.volumeReducedPct,
        emptyVoidReducedCm3: comp.emptySpaceReducedCm3 * safeQty,
      };
    }
    return batch;
  };

  // Fallback live evaluation object so View calculation details controls stay reactive
  const liveWorkflow = useMemo(
    () =>
      evaluatePackagingWorkflow(
        product,
        activeBoxes,
        boxes,
        settings,
        baselineBoxId || null,
        orderQty
      ),
    [product, activeBoxes, boxes, settings, baselineBoxId, orderQty]
  );

  const result = submittedRun ? submittedRun.result : liveWorkflow.optimization;
  const repeatBatch = submittedRun ? submittedRun.repeatBatch : null;
  const hasStaleResults = Boolean(
    submittedRun && submittedRun.signature !== currentInputSignature
  );

  const updateField = <K extends keyof ProductSpec>(key: K, value: ProductSpec[K]) => {
    setJustSavedOpt(false);
    setJustSavedProduct(false);
    if (key === 'length' || key === 'width' || key === 'height' || key === 'dimensionUnit') {
      setHasEstimatedDims(false);
    }
    onChangeProduct({ ...product, [key]: value });
  };

  const handleSelectSaved = (id: string) => {
    const found = savedProducts.find((p) => p.id === id);
    if (!found) return;
    setJustSavedOpt(false);
    setJustSavedProduct(false);
    setHasEstimatedDims(false);
    const savedPhoto = boxPhotos[found.id] ?? null;
    setProductPhotoSuggestion(null);
    setProductPhotoError(null);
    setProductPhotoUrl(savedPhoto);
    setProductPhotoValid(Boolean(found.hasPhoto && (savedPhoto ?? found.photoAssetPath)));
    setOrderQty(found.defaultOrderQty || 1);
    setSubmittedRun(null);
    setSubmitError(null);
    onSelectSavedProduct(found);
  };

  const handleSaveCurrentProduct = () => {
    if (liveValidationErrors.length > 0) return;
    const now = new Date().toISOString();
    // Only update an existing saved product when it is actively selected (not when saving a demo/fresh product)
    const id = isSavedProductActive ? selectedProductId : `prod-${Date.now()}`;
    const uploadedDataUrl =
      productPhotoValid && productPhotoUrl && productPhotoUrl.startsWith('data:image/')
        ? productPhotoUrl
        : null;
    const presetAssetPath = uploadedDataUrl
      ? undefined
      : productPhotoValid
        ? (product.photoAssetPath ?? undefined)
        : undefined;
    const hasAnyPhoto = Boolean(uploadedDataUrl || presetAssetPath);

    const savedPayload: SavedProduct = {
      ...product,
      id,
      hasPhoto: hasAnyPhoto,
      ...(presetAssetPath ? { photoAssetPath: presetAssetPath } : { photoAssetPath: undefined }),
      preferredBaselineBoxId: baselineBoxId,
      defaultOrderQty: Math.max(1, orderQty),
      updatedAt: now,
    };

    onSaveProduct(savedPayload, uploadedDataUrl ?? (presetAssetPath ? undefined : null));
    setHasEstimatedDims(false);
    setJustSavedProduct(true);
  };

  const handleOneClickOptimize = () => {
    if (isCalculating) return;
    if (!hasValidatedProductPhoto) {
      setSubmitError(
        isProductPhotoRejected && productPhotoError
          ? productPhotoError
          : 'Upload a valid product photo before optimizing.'
      );
      return;
    }
    if (!hasValidatedBoxPhoto) {
      setSubmitError(
        boxUploadRejected
          ? 'Replace or remove the rejected box upload image before optimizing.'
          : 'Upload a valid cardboard box photo before optimizing.'
      );
      return;
    }
    if (hasEstimatedDims) {
      setSubmitError('Confirm or adjust the estimated product dimensions before optimizing.');
      return;
    }

    const workflowCheck = evaluatePackagingWorkflow(
      product,
      activeBoxes,
      boxes,
      settings,
      baselineBoxId || null,
      orderQty
    );

    if (!workflowCheck.ready) {
      setSubmitError(workflowCheck.errorMessage ?? 'Please fix product or box inputs.');
      resultSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      return;
    }

    setSubmitError(null);
    setJustSavedOpt(false);
    setIsCalculating(true);

    const safeQty = Math.max(1, orderQty);
    const computedBatch = computeBatchSummary(workflowCheck.optimization, safeQty);

    if (calcTimerRef.current !== null) {
      window.clearTimeout(calcTimerRef.current);
    }

    calcTimerRef.current = window.setTimeout(() => {
      setSubmittedRun((prev) => ({
        runId: (prev?.runId ?? 0) + 1,
        signature: currentInputSignature,
        result: workflowCheck.optimization,
        repeatBatch: computedBatch,
      }));
      setIsCalculating(false);
      resultSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      calcTimerRef.current = null;
    }, 180);
  };

  const toggleAvailableBox = (id: string) => {
    setJustSavedOpt(false);
    setSelectedBoxIds((prev) => ({
      ...prev,
      [id]: prev[id] === false ? true : false,
    }));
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
    for (const fa of repeatItem.fallbackAllocations) {
      if (fa.qty > 0 && fa.box.box.availableQty !== null) {
        deductions.push({
          boxId: fa.box.box.id,
          boxName: fa.box.box.name,
          qty: fa.qty,
        });
      }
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
      {/* Back bar when viewing optional tools (Batch, What-If, or Full Library) */}
      {subTab !== 'single' && (
        <div className="bg-[var(--bg-surface)] rounded-xl border border-[var(--border-default)] px-4 py-3 shadow-xs flex flex-wrap items-center justify-between gap-3 no-print">
          <button
            type="button"
            onClick={() => onChangeSubTab('single')}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--brand-text)] hover:underline cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to Optimizer
          </button>
          <span className="text-xs font-medium text-[var(--text-secondary)]">
            {subTab === 'batch'
              ? 'Batch Orders'
              : subTab === 'whatif'
                ? 'What-If Simulator'
                : 'Manage All Boxes'}
          </span>
        </div>
      )}

      {/* SUB-TAB ROUTING */}
      {subTab === 'library' ? (
        <LibraryView
          boxes={boxes}
          boxPhotos={boxPhotos}
          onSaveBox={onSaveBox}
          onDeleteBox={onDeleteBox}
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
        /* SINGLE 4-STEP MAIN WORKFLOW */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* LEFT COLUMN: Steps 1, 2, 3 */}
          <div className="lg:col-span-5 space-y-4 no-print">
            {/* SECTION 1 — UPLOAD PRODUCT PHOTO & PRODUCT DETAILS */}
            <section
              aria-label="Upload Product Photo"
              className="bg-[var(--bg-surface)] rounded-xl border border-[var(--border-default)] p-4 shadow-xs space-y-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-base font-semibold text-[var(--text-primary)]">
                    Upload Product Photo
                  </h2>
                  <p className="text-xs text-[var(--text-secondary)]">
                    Upload a product or item photo (phone, shoes, bottle, electronics).
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setJustSavedOpt(false);
                    setJustSavedProduct(false);
                    setSubmittedRun(null);
                    setSubmitError(null);
                    setHasEstimatedDims(false);
                    setOrderQty(1);
                    handleClearProductPhoto();
                    onNewBlankProduct();
                  }}
                  className="text-xs font-medium text-[var(--brand-text)] hover:underline cursor-pointer shrink-0"
                >
                  Clear
                </button>
              </div>

              <input
                ref={productFileRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
                className="hidden"
                aria-label="Upload product photo file"
                onChange={(e) => handleSelectedProductPhoto(e.target.files?.[0])}
              />
              <input
                ref={productCameraRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                capture="environment"
                className="hidden"
                aria-label="Take product photo with camera"
                onChange={(e) => handleSelectedProductPhoto(e.target.files?.[0])}
              />

              {!activeProductPhoto ? (
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDraggingProductPhoto(true);
                  }}
                  onDragLeave={() => setIsDraggingProductPhoto(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setIsDraggingProductPhoto(false);
                    handleSelectedProductPhoto(e.dataTransfer.files?.[0]);
                  }}
                  className={`rounded-xl border-2 border-dashed p-3.5 text-center transition-colors space-y-2 ${
                    isDraggingProductPhoto
                      ? 'border-[var(--brand-primary)] bg-[var(--bg-sage)]'
                      : 'border-[var(--border-sage)] bg-[var(--bg-sage)]/55'
                  }`}
                >
                  <div className="w-9 h-9 rounded-full bg-[var(--bg-surface)] border border-[var(--border-sage)] text-[var(--brand-text)] flex items-center justify-center mx-auto shadow-2xs">
                    <ImagePlus className="w-4 h-4" />
                  </div>
                  <div className="space-y-0.5">
                    <div className="text-xs font-semibold text-[var(--text-primary)]">
                      Drop product photo here or choose a file
                    </div>
                    <p className="text-[11px] text-[var(--text-secondary)]">
                      Products only (boxes belong below) · Analysed automatically on upload
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2 pt-0.5">
                    <button
                      type="button"
                      disabled={isAnalyzingProductPhoto}
                      onClick={() => productFileRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] disabled:opacity-50 text-white text-xs font-semibold shadow-xs cursor-pointer"
                    >
                      <ImagePlus className="w-3.5 h-3.5" />
                      {isAnalyzingProductPhoto ? 'Checking photo...' : 'Choose Photo'}
                    </button>
                    <button
                      type="button"
                      disabled={isAnalyzingProductPhoto}
                      onClick={() => productCameraRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-subtle)] disabled:opacity-50 text-[var(--text-primary)] text-xs font-semibold cursor-pointer"
                    >
                      <Camera className="w-3.5 h-3.5 text-[var(--brand-text)]" />
                      Take Photo
                    </button>
                  </div>
                  {productPhotoError && (
                    <div className="rounded-md border border-[var(--rose-border)] bg-[var(--rose-bg)] px-2.5 py-1.5 text-[11px] text-[var(--rose-text)] text-left">
                      {productPhotoError}
                    </div>
                  )}
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-[var(--border-sage)] bg-[var(--bg-sage)]/45 p-3 space-y-2">
                  <div className="space-y-2 rounded-lg border border-[var(--border-sage)] bg-[var(--bg-surface)] p-2.5">
                    <div className="flex items-start gap-2.5">
                      <img
                        src={activeProductPhoto}
                        alt={product.name || 'Product preview'}
                        className="w-16 h-14 rounded-md object-cover border border-[var(--border-default)] shrink-0 bg-[var(--bg-surface-subtle)]"
                      />
                      <div className="flex-1 min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs font-semibold text-[var(--text-primary)]">
                            {product.name || 'Uploaded product'}
                          </span>
                          {productPhotoSuggestion && (
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                                !productPhotoSuggestion.imageValidation.valid
                                  ? 'bg-[var(--rose-bg)] text-[var(--rose-text)] border border-[var(--rose-border)]'
                                  : productPhotoSuggestion.dimensionStatus === 'verified'
                                    ? 'bg-[var(--bg-sage)] text-[var(--brand-text)] border border-[var(--border-sage)]'
                                    : 'bg-[var(--amber-bg)] text-[var(--amber-text)] border border-[var(--amber-border)]'
                              }`}
                            >
                              {!productPhotoSuggestion.imageValidation.valid ? (
                                <AlertTriangle className="w-2.5 h-2.5" />
                              ) : (
                                <Sparkles className="w-2.5 h-2.5" />
                              )}
                              {!productPhotoSuggestion.imageValidation.valid
                                ? 'Rejected — Product Photo Required'
                                : productPhotoSuggestion.dimensionStatus === 'verified'
                                  ? 'Verified'
                                  : productPhotoSuggestion.dimensionStatus === 'estimated'
                                    ? 'Estimated'
                                    : 'Insufficient data'}
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-[var(--text-secondary)] leading-snug">
                          {productPhotoSuggestion
                            ? !productPhotoSuggestion.imageValidation.valid
                              ? 'Upload a photo showing an actual physical product (phone, bottle, shoes, etc.).'
                              : productPhotoSuggestion.confidenceNote
                            : 'Product photo attached.'}
                        </p>
                        <div className="flex flex-wrap items-center gap-3 pt-0.5">
                          <button
                            type="button"
                            onClick={() => productFileRef.current?.click()}
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--brand-text)] hover:underline cursor-pointer"
                          >
                            <RefreshCw className="w-3 h-3" /> Replace
                          </button>
                          <button
                            type="button"
                            onClick={handleClearProductPhoto}
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--rose-text)] hover:underline cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" /> Remove
                          </button>
                        </div>
                      </div>
                    </div>

                    {productPhotoSuggestion && productPhotoSuggestion.imageValidation.valid && (
                      <div className="space-y-1.5 pt-1.5 border-t border-[var(--border-default)] text-[11px]">
                        <p className="text-[var(--text-secondary)] flex items-start gap-1">
                          <Info className="w-3.5 h-3.5 text-[var(--amber-text)] shrink-0 mt-0.5" />
                          <span>{productPhotoSuggestion.dimensionsWarning}</span>
                        </p>
                        {productPhotoSuggestion.shapeAspectRatio && (
                          <div className="flex flex-wrap items-center gap-1.5 pt-1">
                            <span className="text-[var(--text-secondary)]">
                              Known {refAxis}:
                            </span>
                            <input
                              type="number"
                              min="0.1"
                              step="any"
                              value={refKnownVal}
                              onChange={(e) => setRefKnownVal(e.target.value)}
                              placeholder={`Value (${product.dimensionUnit})`}
                              className="w-20 rounded border border-[var(--border-strong)] bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[11px]"
                            />
                            <select
                              aria-label="Reference axis"
                              value={refAxis}
                              onChange={(e) => setRefAxis(e.target.value as 'width' | 'height')}
                              className="rounded border border-[var(--border-strong)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[11px]"
                            >
                              <option value="height">Height</option>
                              <option value="width">Width</option>
                            </select>
                            <button
                              type="button"
                              onClick={() => {
                                const known = parseFloat(refKnownVal);
                                if (productPhotoSuggestion.foregroundPx) {
                                  const cal = calibrate2DFromReference(
                                    known,
                                    productPhotoSuggestion.foregroundPx.width,
                                    productPhotoSuggestion.foregroundPx.height,
                                    refAxis
                                  );
                                  if (!cal) return;
                                  setActiveProdPxCm(cal.pixelsPerCm);
                                  setHasEstimatedDims(true);
                                  onChangeProduct({
                                    ...product,
                                    length: Math.max(cal.visibleLengthCm, cal.visibleHeightCm),
                                    height: Math.min(cal.visibleLengthCm, cal.visibleHeightCm),
                                  });
                                  return;
                                }
                                const other = estimateOrthogonalFromReference(
                                  known,
                                  productPhotoSuggestion.shapeAspectRatio!,
                                  refAxis
                                );
                                if (!other) return;
                                setHasEstimatedDims(true);
                                onChangeProduct({
                                  ...product,
                                  width: refAxis === 'width' ? known : other,
                                  height: refAxis === 'height' ? known : other,
                                });
                              }}
                              className="px-2 py-0.5 rounded bg-[var(--bg-sage)] text-[var(--brand-text)] font-semibold border border-[var(--border-sage)] cursor-pointer"
                            >
                              Scale 2D Axis
                            </button>
                            {activeProdPxCm && productPhotoSuggestion.foregroundPx && (
                              <>
                                <input
                                  ref={productSideFileRef}
                                  type="file"
                                  aria-label="Upload product side view photo"
                                  accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
                                  className="hidden"
                                  onChange={(e) => handleSelectedProductSidePhoto(e.target.files?.[0])}
                                />
                                <button
                                  type="button"
                                  disabled={isAnalyzingSideProduct}
                                  onClick={() => productSideFileRef.current?.click()}
                                  className="px-2 py-0.5 rounded border border-[var(--border-default)] bg-[var(--bg-surface)] hover:bg-[var(--bg-sage)] text-[var(--brand-text)] font-semibold cursor-pointer disabled:opacity-50"
                                >
                                  {isAnalyzingSideProduct ? 'Measuring depth...' : 'Add Side View (3D Depth)'}
                                </button>
                              </>
                            )}
                          </div>
                        )}
                        <div className="flex flex-wrap gap-1.5">
                          {productPhotoSuggestion.matchedSavedProduct && (
                            <button
                              type="button"
                              onClick={() =>
                                handleSelectSaved(productPhotoSuggestion.matchedSavedProduct!.id)
                              }
                              className="px-2.5 py-1 rounded-md bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-white font-semibold cursor-pointer"
                            >
                              Reuse Saved: {productPhotoSuggestion.matchedSavedProduct.name}
                            </button>
                          )}
                          {productPhotoSuggestion.suggestedFragile !== product.fragile && (
                            <button
                              type="button"
                              onClick={() =>
                                onChangeProduct({
                                  ...product,
                                  fragile: productPhotoSuggestion.suggestedFragile,
                                  keepUpright: productPhotoSuggestion.suggestedKeepUpright,
                                })
                              }
                              className="px-2.5 py-1 rounded-md border border-[var(--amber-border)] bg-[var(--amber-bg)] text-[var(--amber-text)] font-semibold cursor-pointer"
                            >
                              {productPhotoSuggestion.suggestedFragile
                                ? 'Set Fragile'
                                : 'Set Standard'}
                            </button>
                          )}
                          {productPhotoSuggestion.printedDims?.length !== null &&
                            productPhotoSuggestion.printedDims?.width !== null &&
                            productPhotoSuggestion.printedDims?.height !== null &&
                            productPhotoSuggestion.printedDims && (
                              <button
                                type="button"
                                onClick={() => {
                                  const pd = productPhotoSuggestion.printedDims!;
                                  setHasEstimatedDims(false);
                                  onChangeProduct({
                                    ...product,
                                    length: pd.length ?? product.length,
                                    width: pd.width ?? product.width,
                                    height: pd.height ?? product.height,
                                    dimensionUnit: pd.unit ?? product.dimensionUnit,
                                  });
                                }}
                                className="px-2.5 py-1 rounded-md border border-[var(--border-sage)] bg-[var(--bg-surface)] text-[var(--brand-text)] font-semibold cursor-pointer"
                              >
                                Apply Printed Sizes
                              </button>
                            )}
                        </div>
                      </div>
                    )}
                  </div>
                  {productPhotoError && (
                    <div className="rounded-md border border-[var(--rose-border)] bg-[var(--rose-bg)] px-2.5 py-1.5 text-[11px] text-[var(--rose-text)]">
                      {productPhotoError}
                    </div>
                  )}
                </div>
              )}

              {sortedSavedProducts.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-[var(--text-secondary)]">
                      Saved products
                    </span>
                    {selectedProductId && onDeleteSavedProduct && (
                      <button
                        type="button"
                        onClick={() => onDeleteSavedProduct(selectedProductId)}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--rose-text)] hover:underline cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" /> Remove saved
                      </button>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {sortedSavedProducts.slice(0, 3).map((item) => {
                      const activeSaved = selectedProductId === item.id;
                      const thumb = boxPhotos[item.id] ?? item.photoAssetPath;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => handleSelectSaved(item.id)}
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-medium transition-colors cursor-pointer max-w-full ${
                            activeSaved
                              ? 'border-[var(--brand-primary)] bg-[var(--bg-sage)] text-[var(--brand-text)] font-semibold'
                              : 'border-[var(--border-default)] bg-[var(--bg-surface-subtle)] hover:border-[var(--border-sage)] text-[var(--text-primary)]'
                          }`}
                        >
                          {thumb ? (
                            <img
                              src={thumb}
                              alt=""
                              className="w-4 h-4 rounded object-cover shrink-0"
                            />
                          ) : (
                            <Package className="w-3 h-3 text-[var(--brand-text)] shrink-0" />
                          )}
                          <span className="truncate max-w-[115px]">{item.name}</span>
                          <span className="font-mono text-[10px] text-[var(--text-secondary)] shrink-0">
                            {item.length}×{item.width}×{item.height}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  <select
                    value={selectedProductId}
                    onChange={(e) => handleSelectSaved(e.target.value)}
                    aria-label="Pick a saved product"
                    className="w-full rounded-lg border border-[var(--border-strong)] px-3 py-2 text-xs font-medium bg-[var(--bg-surface)] text-[var(--text-primary)] focus:border-[var(--brand-primary)] focus:outline-none"
                  >
                    <option value="">All saved products ({sortedSavedProducts.length})</option>
                    {sortedSavedProducts.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.length}×{p.width}×{p.height} {p.dimensionUnit})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                    Product name
                  </label>
                  <input
                    type="text"
                    maxLength={SECURITY_LIMITS.MAX_NAME_LENGTH}
                    value={product.name}
                    onChange={(e) => updateField('name', e.target.value)}
                    placeholder="Enter product name"
                    className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-sm focus:border-[var(--brand-primary)] focus:outline-none"
                  />
                  {nameMatchSavedProduct && (
                    <div className="mt-1.5 flex items-center justify-between gap-2 rounded-md border border-[var(--border-sage)] bg-[var(--bg-sage)] px-2.5 py-1 text-[11px]">
                      <span className="text-[var(--text-primary)] truncate">
                        Saved: <strong>{nameMatchSavedProduct.name}</strong> ({nameMatchSavedProduct.length}×{nameMatchSavedProduct.width}×{nameMatchSavedProduct.height} {nameMatchSavedProduct.dimensionUnit})
                      </span>
                      <button
                        type="button"
                        onClick={() => handleSelectSaved(nameMatchSavedProduct.id)}
                        className="font-semibold text-[var(--brand-text)] hover:underline shrink-0 cursor-pointer"
                      >
                        Reuse
                      </button>
                    </div>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                    Category (optional)
                  </label>
                  <select
                    aria-label="Product category"
                    value={product.category ?? ''}
                    onChange={(e) => {
                      const cat = (e.target.value || undefined) as ProductSpec['category'];
                      updateField('category', cat);
                    }}
                    className="w-full rounded-lg border border-[var(--border-strong)] px-3 py-2 text-xs bg-[var(--bg-surface)] text-[var(--text-primary)] focus:border-[var(--brand-primary)] focus:outline-none"
                  >
                    <option value="">General / Custom Dimensions</option>
                    {CATEGORY_DIMENSION_ESTIMATES.map((cat) => (
                      <option key={cat.id} value={cat.id}>
                        {cat.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-medium text-[var(--text-secondary)]">
                    Product dimensions
                  </label>
                  {productPhotoSuggestion && (
                    <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                      {hasEstimatedDims
                        ? 'Estimated'
                        : productPhotoSuggestion.dimensionStatus === 'verified'
                          ? 'Verified'
                          : productPhotoSuggestion.dimensionStatus === 'insufficient-data' &&
                              liveValidationErrors.length > 0
                            ? 'Insufficient data'
                            : 'Confirmed'}
                    </span>
                  )}
                </div>
                {hasEstimatedDims && (
                  <div className="mb-1.5 rounded-md border border-[var(--amber-border)] bg-[var(--amber-bg)] px-2.5 py-1.5 text-[11px] text-[var(--amber-text)] flex flex-wrap items-center justify-between gap-2">
                    <span>Estimated dimensions — edit or confirm before optimizing.</span>
                    <button
                      type="button"
                      onClick={() => setHasEstimatedDims(false)}
                      className="font-semibold underline cursor-pointer"
                    >
                      Confirm Dimensions
                    </button>
                  </div>
                )}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <div>
                    <input
                      type="number"
                      step="any"
                      min="0"
                      placeholder="Length"
                      aria-label="Product length"
                      value={product.length || ''}
                      onChange={(e) => updateField('length', parseFloat(e.target.value) || 0)}
                      className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-sm font-mono focus:border-[var(--brand-primary)] focus:outline-none"
                    />
                    <span className="text-[10px] text-[var(--text-secondary)] block mt-0.5">Product Length</span>
                  </div>
                  <div>
                    <input
                      type="number"
                      step="any"
                      min="0"
                      placeholder="Width"
                      aria-label="Product width"
                      value={product.width || ''}
                      onChange={(e) => updateField('width', parseFloat(e.target.value) || 0)}
                      className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-sm font-mono focus:border-[var(--brand-primary)] focus:outline-none"
                    />
                    <span className="text-[10px] text-[var(--text-secondary)] block mt-0.5">Product Width</span>
                  </div>
                  <div>
                    <input
                      type="number"
                      step="any"
                      min="0"
                      placeholder="Height"
                      aria-label="Product height"
                      value={product.height || ''}
                      onChange={(e) => updateField('height', parseFloat(e.target.value) || 0)}
                      className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-sm font-mono focus:border-[var(--brand-primary)] focus:outline-none"
                    />
                    <span className="text-[10px] text-[var(--text-secondary)] block mt-0.5">Product Height</span>
                  </div>
                  <div>
                    <select
                      aria-label="Dimension unit"
                      value={product.dimensionUnit}
                      onChange={(e) => {
                        const unit = e.target.value as DimensionUnit;
                        updateField('dimensionUnit', unit);
                        onChangeUserPreferences({ ...userPreferences, defaultDimensionUnit: unit });
                      }}
                      className="w-full rounded-lg border border-[var(--border-strong)] px-2 py-1.5 text-sm bg-[var(--bg-surface)] focus:border-[var(--brand-primary)] focus:outline-none"
                    >
                      <option value="cm">cm</option>
                      <option value="mm">mm</option>
                      <option value="in">in</option>
                    </select>
                    <span className="text-[10px] text-[var(--text-secondary)] block mt-0.5">Unit</span>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-medium text-[var(--text-secondary)]">Fragile?</span>
                  <div className="inline-flex rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface-subtle)] p-0.5">
                    <button
                      type="button"
                      onClick={() => updateField('fragile', false)}
                      className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                        !product.fragile
                          ? 'bg-[var(--bg-surface)] text-[var(--brand-text)] shadow-xs font-semibold'
                          : 'text-[var(--text-secondary)]'
                      }`}
                    >
                      No
                    </button>
                    <button
                      type="button"
                      onClick={() => updateField('fragile', true)}
                      className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                        product.fragile
                          ? 'bg-[var(--amber-bg)] text-[var(--amber-text)] shadow-xs font-semibold'
                          : 'text-[var(--text-secondary)]'
                      }`}
                    >
                      Yes (Extra Space)
                    </button>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleSaveCurrentProduct}
                  disabled={liveValidationErrors.length > 0 || isProductPhotoRejected}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[var(--brand-text)] hover:underline disabled:opacity-40 cursor-pointer"
                >
                  <PackagePlus className="w-3.5 h-3.5" />
                  {justSavedProduct ? 'Saved' : 'Save product'}
                </button>
              </div>
            </section>

            {/* SECTION 2 — UPLOAD CARDBOARD BOX PHOTO & AVAILABLE BOXES */}
            <section
              ref={boxUploadSectionRef}
              aria-label="Upload Cardboard Box Photo"
              className="bg-[var(--bg-surface)] rounded-xl border border-[var(--border-default)] p-4 shadow-xs space-y-3"
            >
              <div>
                <h2 className="text-base font-semibold text-[var(--text-primary)]">
                  Upload Cardboard Box Photo
                </h2>
                <p className="text-xs text-[var(--text-secondary)]">
                  Upload the cardboard shipping box you want to use (separate from your product photo above).
                </p>
              </div>

              <div className="rounded-xl border border-[var(--border-sage)] bg-[var(--bg-surface-subtle)] p-3">
                <BoxPhotoUploadCard
                  compact
                  initialBox={editingQuickBox}
                  initialPhotoUrl={editingQuickBox ? getBoxThumb(editingQuickBox) ?? null : null}
                  defaultUnit={product.dimensionUnit}
                  onBoxValidationChange={(valid, rejected) => {
                    setBoxUploadValid(valid);
                    setBoxUploadRejected(rejected);
                  }}
                  onSaveBoxWithPhoto={(newBox, photoUrl) => {
                    onSaveBox(newBox, photoUrl);
                    setSelectedBoxIds((prev) => ({ ...prev, [newBox.id]: true }));
                    setEditingQuickBox(null);
                  }}
                  onCancel={
                    editingQuickBox
                      ? () => {
                          setEditingQuickBox(null);
                        }
                      : undefined
                  }
                />
              </div>

              <div className="max-h-48 overflow-y-auto space-y-1.5 pr-1">
                {boxes.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface-subtle)] p-4 text-center text-xs text-[var(--text-secondary)]">
                    No boxes added yet. Add your available shipping boxes to begin.
                  </div>
                ) : (
                  boxes.map((box) => {
                  const checked = selectedBoxIds[box.id] !== false;
                  const thumb = getBoxThumb(box);
                  return (
                    <div
                      key={box.id}
                      className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs transition-colors ${
                        checked
                          ? 'border-[var(--border-sage)] bg-[var(--bg-sage)]'
                          : 'border-[var(--border-default)] bg-[var(--bg-surface-subtle)] opacity-75'
                      }`}
                    >
                      <label className="flex items-center gap-2 min-w-0 flex-1 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleAvailableBox(box.id)}
                          className="rounded border-[var(--border-strong)] accent-[var(--brand-primary)] shrink-0"
                        />
                        {thumb && (
                          <img
                            src={thumb}
                            alt=""
                            className="w-7 h-6 rounded object-cover border border-[var(--border-default)] shrink-0 bg-[#f5f3ee]"
                          />
                        )}
                        <span className="font-medium text-[var(--text-primary)] truncate">
                          {box.name}
                        </span>
                      </label>
                      <div className="flex items-center gap-1 shrink-0">
                        <span className="font-mono text-[11px] text-[var(--text-secondary)] mr-0.5">
                          {box.length}×{box.width}×{box.height} {box.dimensionUnit}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingQuickBox(box);
                          }}
                          aria-label={`Edit ${box.name}`}
                          title="Edit saved box"
                          className="p-1 rounded hover:bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--brand-text)] cursor-pointer"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteBox(box.id)}
                          aria-label={`Remove ${box.name}`}
                          title="Delete saved box"
                          className="p-1 rounded hover:bg-[var(--rose-bg)] text-[var(--rose-text)] cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                  Original box (optional, for savings comparison)
                </label>
                <select
                  value={baselineBoxId}
                  onChange={(e) => {
                    setJustSavedOpt(false);
                    onChangeBaselineBoxId(e.target.value);
                  }}
                  className="w-full rounded-lg border border-[var(--border-strong)] px-3 py-2 text-xs bg-[var(--bg-surface)] focus:border-[var(--brand-primary)] focus:outline-none"
                >
                  <option value="">None (only show best box)</option>
                  {boxes.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name} ({b.length}×{b.width}×{b.height} {b.dimensionUnit})
                    </option>
                  ))}
                </select>
              </div>
            </section>

            {/* ACTION — FIND MY BEST BOX */}
            <div className="space-y-2">
              <button
                type="button"
                onClick={handleOneClickOptimize}
                disabled={isCalculating || !canOptimize}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] disabled:opacity-45 disabled:cursor-not-allowed text-white py-3.5 px-5 text-base font-semibold shadow-sm transition-colors cursor-pointer"
              >
                {isCalculating ? (
                  <>
                    <Loader2 className="w-5 h-5 animate-spin" />
                    Finding Best Box...
                  </>
                ) : (
                  <>
                    <Package className="w-5 h-5" />
                    Find My Best Box
                  </>
                )}
              </button>

              {(!canOptimize || submitError) && (
                <div
                  role="alert"
                  className="rounded-lg border border-[var(--amber-border)] bg-[var(--amber-bg)] px-3 py-2 text-xs text-[var(--amber-text)] flex items-center gap-2"
                >
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>
                    {submitError ??
                      (isProductPhotoRejected && productPhotoError
                        ? productPhotoError
                        : !hasValidatedProductPhoto
                          ? 'Upload a valid product photo above before optimizing.'
                          : boxUploadRejected
                            ? 'Replace or remove the rejected box upload image before optimizing.'
                            : !hasValidatedBoxPhoto
                              ? 'Upload a valid cardboard box photo above before optimizing.'
                              : hasEstimatedDims
                                ? 'Confirm estimated product dimensions above before optimizing.'
                                : activeBoxes.length === 0
                                  ? boxUploadValid
                                    ? 'Click "Confirm & Save Box" above to add your box to optimization.'
                                    : 'No boxes added yet. Add your available shipping boxes to begin.'
                                  : liveValidationErrors[0])}
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* RIGHT COLUMN: RECOMMENDATION & FIT */}
          <div ref={resultSectionRef} className="lg:col-span-7 space-y-5">
            {activeBoxes.length === 0 && liveValidationErrors.length > 0 ? (
              <div className="rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface)] p-6 text-center text-sm text-[var(--text-secondary)]">
                Add products and available boxes to find the best packaging solution.
              </div>
            ) : activeBoxes.length === 0 ? (
              <div className="rounded-xl border border-[var(--amber-border)] bg-[var(--amber-bg)] p-5 text-sm text-[var(--amber-text)]">
                Add or select at least one available box to continue.
              </div>
            ) : null}

            {/* Validation Errors */}
            {liveValidationErrors.length > 0 && activeBoxes.length > 0 && (
              <div className="rounded-xl border border-[var(--rose-border)] bg-[var(--rose-bg)] p-4 space-y-1.5">
                <div className="text-sm font-semibold text-[var(--rose-text)] flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4" />
                  Enter product name and dimensions
                </div>
                <ul className="list-disc pl-5 text-xs text-[var(--rose-text)] space-y-0.5">
                  {liveValidationErrors.map((err, i) => (
                    <li key={i}>{err}</li>
                  ))}
                </ul>
              </div>
            )}

            {/* Pre-Submission Ready Card (prompts click on Find My Best Box) */}
            {canOptimize && !submittedRun && (
              <section className="bg-[var(--bg-surface)] rounded-xl border border-[var(--border-sage)] p-6 shadow-xs space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="space-y-1">
                    <span className="text-xs font-semibold uppercase tracking-wider text-[var(--brand-text)]">
                      Ready to Optimize
                    </span>
                    <h2 className="text-xl font-bold text-[var(--text-primary)]">
                      {product.name} ({product.length} × {product.width} × {product.height}{' '}
                      {product.dimensionUnit})
                    </h2>
                    <p className="text-xs text-[var(--text-secondary)]">
                      {activeBoxes.length} available box{activeBoxes.length === 1 ? '' : 'es'}{' '}
                      selected in Step 2
                      {baselineBoxId
                        ? ` · Comparing against ${
                            boxes.find((b) => b.id === baselineBoxId)?.name ?? 'original box'
                          }`
                        : ''}
                    </p>
                  </div>
                </div>

                <div className="rounded-lg bg-[var(--bg-sage)] border border-[var(--border-sage)] p-4 text-xs text-[var(--text-primary)] flex items-center gap-2.5">
                  <Package className="w-4 h-4 text-[var(--brand-text)] shrink-0" />
                  <span>
                    Click <strong>Find My Best Box</strong> on the left to check fit, rotations,
                    protection space, and estimated packaging material savings.
                  </span>
                </div>
              </section>
            )}

            {/* Stale Selection Notice after inputs change post-run */}
            {submittedRun && hasStaleResults && canOptimize && (
              <div className="rounded-xl border border-[var(--amber-border)] bg-[var(--amber-bg)] px-4 py-3 text-xs text-[var(--amber-text)] flex flex-wrap items-center justify-between gap-2 no-print">
                <span>
                  Product or box selection changed. Click <strong>Find My Best Box</strong> to
                  update these results.
                </span>
                <button
                  type="button"
                  onClick={handleOneClickOptimize}
                  disabled={isCalculating}
                  className="px-3 py-1 rounded-md bg-[var(--brand-primary)] text-white font-semibold cursor-pointer"
                >
                  Update Results
                </button>
              </div>
            )}

            {/* Important Actionable Warnings (only after optimization has run) */}
            {submittedRun &&
              result.valid &&
              activeBoxes.length > 0 &&
              result.alerts.some((a) => a.id !== 'alert-oversized-base') && (
              <div className="space-y-2 no-print">
                {result.alerts
                  .filter((a) => a.id !== 'alert-oversized-base')
                  .map((alert) => {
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
                        {alert.problem} <span className="font-semibold">Tip:</span> {alert.correction}
                      </p>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Step 4 Recommendation Card (opens after Find My Best Box runs) */}
            {submittedRun && result.valid && result.recommended && (() => {
              const hasLowClearanceAlert = result.alerts.some((a) => a.category === 'low-clearance');
              const pctSaved = repeatBatch ? Math.round(repeatBatch.areaSavedPct) : 0;

              return (
              <section
                key={submittedRun.runId}
                className="bg-[var(--bg-surface)] rounded-xl border border-[var(--border-default)] p-5 sm:p-6 shadow-xs space-y-5 animate-fade-up"
              >
                <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
                  <div className="flex items-start gap-3">
                    {getBoxThumb(result.recommended.box) && (
                      <img
                        src={getBoxThumb(result.recommended.box)}
                        alt={`${result.recommended.box.name} photo`}
                        className="w-16 h-16 rounded-lg object-cover border border-[var(--border-sage)] shrink-0 bg-[#f5f3ee]"
                      />
                    )}
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-semibold text-[var(--brand-text)] uppercase tracking-wider">
                          Recommended Box
                        </span>
                        {result.recommended.box.isReusable && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--bg-sage)] text-[var(--brand-text)] text-[11px] font-semibold">
                            <Recycle className="w-3 h-3" /> Reusable
                          </span>
                        )}
                      </div>
                      <h2 className="text-2xl font-bold text-[var(--text-primary)]">
                        {result.recommended.box.name}
                      </h2>
                      <p className="text-xs text-[var(--text-secondary)]">
                        Inside size:{' '}
                        <span className="font-mono font-semibold text-[var(--text-primary)]">
                          {formatDimsTriple(result.recommended.internalMm, product.dimensionUnit)}
                        </span>
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={handleSaveResult}
                    className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer shrink-0 no-print ${
                      justSavedOpt
                        ? 'bg-[var(--bg-sage)] text-[var(--brand-text)] border border-[var(--border-sage)]'
                        : 'bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-white shadow-xs'
                    }`}
                  >
                    <BookmarkCheck className="w-4 h-4" />
                    {justSavedOpt ? 'Saved' : 'Save Result'}
                  </button>
                </div>

                {/* Simple Fit, Orientation, Protection & Utilization Summary */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                  <div className="rounded-lg border border-[var(--border-sage)] bg-[var(--bg-sage)] px-3 py-2.5 flex items-start gap-2">
                    <CheckCircle2 className="w-4 h-4 text-[var(--brand-text)] shrink-0 mt-0.5" />
                    <div>
                      <div className="font-semibold text-[var(--text-primary)]">
                        {result.recommended.bestOrientation?.wasRotated ? 'Fits (Rotated)' : 'Fits Upright'}
                      </div>
                      <div className="text-[11px] text-[var(--text-secondary)]">
                        {result.recommended.bestOrientation?.orientationLabel ?? 'Fits cleanly inside'}
                      </div>
                    </div>
                  </div>

                  {(() => {
                    const hasBoardWarnings = result.recommended!.warnings.length > 0;
                    const protectionCaution = hasLowClearanceAlert || hasBoardWarnings;
                    const minCushion = result.recommended!.sideClearanceMm
                      ? Math.min(
                          result.recommended!.sideClearanceMm.length,
                          result.recommended!.sideClearanceMm.width,
                          result.recommended!.sideClearanceMm.height
                        )
                      : 0;
                    return (
                      <div
                        className={`rounded-lg border px-3 py-2.5 flex items-start gap-2 ${
                          protectionCaution
                            ? 'border-[var(--amber-border)] bg-[var(--amber-bg)]'
                            : 'border-[var(--border-sage)] bg-[var(--bg-sage)]'
                        }`}
                      >
                        {protectionCaution ? (
                          <AlertTriangle className="w-4 h-4 text-[var(--amber-text)] shrink-0 mt-0.5" />
                        ) : (
                          <Shield className="w-4 h-4 text-[var(--brand-text)] shrink-0 mt-0.5" />
                        )}
                        <div>
                          <div className="font-semibold text-[var(--text-primary)]">
                            {hasLowClearanceAlert
                              ? 'Protection space is tight'
                              : hasBoardWarnings
                                ? 'Protection advisory'
                                : 'Protection verified'}
                          </div>
                          <div className="text-[11px] text-[var(--text-secondary)]">
                            Min {formatDim(minCushion, product.dimensionUnit)} {product.dimensionUnit}/side (target{' '}
                            {formatDim(result.requiredClearancePerSideMm, product.dimensionUnit)} {product.dimensionUnit})
                          </div>
                        </div>
                      </div>
                    );
                  })()}

                  <div className="rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface-subtle)] px-3 py-2.5">
                    <div className="font-semibold text-[var(--text-primary)]">
                      Utilization Score
                    </div>
                    <div className="text-[11px] text-[var(--text-secondary)] mt-0.5">
                      Product fill{' '}
                      <span className="font-mono font-semibold text-[var(--text-primary)]">
                        {Math.round(result.recommended.spaceUtilizationPct ?? 0)}%
                      </span>{' '}
                      · With cushion{' '}
                      <span className="font-mono font-semibold text-[var(--brand-text)]">
                        {Math.round(result.recommended.packedUtilizationPct ?? 0)}%
                      </span>
                    </div>
                  </div>
                </div>

                {/* Before-and-After Estimated Material Comparison */}
                {result.comparison && repeatBatch && result.baseline ? (() => {
                  const maxCompareMass = Math.max(
                    repeatBatch.totalBaselineMassG,
                    repeatBatch.totalOptimizedMassG,
                    1
                  );
                  const baseBarPct = Math.round((repeatBatch.totalBaselineMassG / maxCompareMass) * 100);
                  const recBarPct = Math.round((repeatBatch.totalOptimizedMassG / maxCompareMass) * 100);
                  return (
                  <div className="rounded-lg border border-[var(--border-sage)] bg-[var(--bg-sage)] p-4 space-y-3">
                    <div className="text-sm font-semibold text-[var(--text-primary)]">
                      {pctSaved > 0
                        ? `You could use approximately ${pctSaved}% less estimated packaging material.`
                        : pctSaved < 0
                          ? `Uses approximately ${Math.abs(pctSaved)}% more estimated material for safer protection.`
                          : 'Uses about the same estimated material as your original box.'}
                    </div>

                    {/* Visual Before-and-After Bar Comparison */}
                    <div className="rounded-md bg-[var(--bg-surface)] border border-[var(--border-default)] p-3 space-y-2 text-[11px]">
                      <div className="space-y-1">
                        <div className="flex justify-between text-[var(--text-secondary)]">
                          <span>Before · {result.baseline.box.name}</span>
                          <span className="font-mono font-medium">
                            Est. {formatMass(repeatBatch.totalBaselineMassG)} ({formatArea(repeatBatch.totalBaselineAreaCm2)})
                          </span>
                        </div>
                        <div className="h-2 rounded-full bg-[var(--bg-surface-subtle)] overflow-hidden">
                          <div
                            className="h-full rounded-full bg-slate-400 dark:bg-slate-500 transition-all"
                            style={{ width: `${baseBarPct}%` }}
                          />
                        </div>
                      </div>
                      <div className="space-y-1">
                        <div className="flex justify-between text-[var(--brand-text)] font-medium">
                          <span>After · {result.recommended.box.name}</span>
                          <span className="font-mono font-semibold">
                            Est. {formatMass(repeatBatch.totalOptimizedMassG)} ({formatArea(repeatBatch.totalOptimizedAreaCm2)})
                          </span>
                        </div>
                        <div className="h-2 rounded-full bg-[var(--bg-surface-subtle)] overflow-hidden">
                          <div
                            className="h-full rounded-full bg-[var(--brand-primary)] transition-all"
                            style={{ width: `${recBarPct}%` }}
                          />
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                      <div className="rounded-md bg-[var(--bg-surface)] border border-[var(--border-default)] p-3">
                        <div className="text-[11px] text-[var(--text-secondary)]">Original box</div>
                        <div className="font-semibold text-[var(--text-primary)] truncate mt-0.5">
                          {result.baseline.box.name}
                        </div>
                        <div className="font-mono text-[var(--text-secondary)] mt-0.5">
                          Est. {formatMass(repeatBatch.totalBaselineMassG)}
                        </div>
                      </div>

                      <div className="rounded-md bg-[var(--bg-surface)] border border-[var(--border-sage)] p-3">
                        <div className="text-[11px] text-[var(--brand-text)]">Recommended box</div>
                        <div className="font-semibold text-[var(--text-primary)] truncate mt-0.5">
                          {result.recommended.box.name}
                        </div>
                        <div className="font-mono font-semibold text-[var(--brand-text)] mt-0.5">
                          Est. {formatMass(repeatBatch.totalOptimizedMassG)}
                        </div>
                      </div>

                      <div className="rounded-md bg-[var(--bg-surface)] border border-[var(--border-default)] p-3">
                        <div className="text-[11px] text-[var(--text-secondary)]">Estimated material saved</div>
                        <div className="font-mono font-bold text-sm text-[var(--brand-text)] mt-1">
                          {repeatBatch.massSavedG >= 0
                            ? `${formatMass(repeatBatch.massSavedG)} less`
                            : `+${formatMass(Math.abs(repeatBatch.massSavedG))}`}
                        </div>
                      </div>
                    </div>
                  </div>
                  );
                })() : (
                  <div className="rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface-subtle)] p-3.5 text-xs text-[var(--text-secondary)]">
                    Estimated packaging material used:{' '}
                    <span className="font-mono font-semibold text-[var(--text-primary)]">
                      {formatMass(result.recommended.estimatedCardboardMassG)}
                    </span>{' '}
                    per box. Pick an original box in Step 2 to see your savings.
                  </div>
                )}

                {/* Structured Explanation: Why Selected, Fit, Orientation, Clearance & Rejections */}
                <div className="rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface-subtle)] p-4 space-y-2 text-xs">
                  <div className="font-semibold text-[var(--text-primary)]">
                    Why {result.recommended.box.name} was selected
                  </div>
                  <p className="text-[var(--text-secondary)] leading-relaxed">
                    {result.explanation[0]}
                  </p>
                  {result.structuredExplanation && (
                    <ul className="space-y-1 text-[var(--text-secondary)] pt-1 border-t border-[var(--border-default)]">
                      <li>
                        <strong className="text-[var(--text-primary)]">Fit &amp; Orientation:</strong>{' '}
                        {result.structuredExplanation.productFits} ({result.recommended.bestOrientation?.orientationLabel})
                      </li>
                      <li>
                        <strong className="text-[var(--text-primary)]">Protection Clearance:</strong>{' '}
                        {result.structuredExplanation.clearanceSufficient}
                      </li>
                      <li>
                        <strong className="text-[var(--text-primary)]">Box Comparison:</strong>{' '}
                        {result.structuredExplanation.materialComparison}
                      </li>
                    </ul>
                  )}
                  {result.evaluations.some((ev) => ev.status === 'rejected') && (
                    <div className="pt-1.5 border-t border-[var(--border-default)] space-y-1">
                      <div className="font-semibold text-[var(--text-primary)]">
                        Why unsuitable options were rejected:
                      </div>
                      <ul className="space-y-0.5 text-[11px] text-[var(--rose-text)]">
                        {result.evaluations
                          .filter((ev) => ev.status === 'rejected')
                          .slice(0, 3)
                          .map((ev) => (
                            <li key={ev.box.id}>
                              <strong>{ev.box.name}:</strong> {ev.rejectionReason}
                            </li>
                          ))}
                      </ul>
                    </div>
                  )}
                </div>

                {result.recommended.warnings.length > 0 && (
                  <div className="space-y-1">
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
              </section>
              );
            })()}

            {/* No Suitable Box Found State (after Find My Best Box runs) */}
            {submittedRun && result.valid && !result.recommended && (
              <section className="rounded-xl border border-[var(--amber-border)] bg-[var(--amber-bg)] p-6 space-y-3">
                <div className="flex items-center gap-2 text-[var(--amber-text)] font-semibold text-base">
                  <AlertTriangle className="w-5 h-5" />
                  None of your selected boxes fit safely
                </div>
                <p className="text-sm text-[var(--amber-text)]">
                  {result.explanation[0]}
                </p>
                {(result.alternatives.some((a) => a.isUnsuitable) ||
                  result.evaluations.some((ev) => ev.status === 'rejected')) && (
                  <div className="rounded-lg bg-[var(--bg-surface)] border border-[var(--amber-border)] p-3 space-y-1.5 text-xs">
                    <div className="font-semibold text-[var(--text-primary)]">
                      Closest boxes tested (unsuitable — cannot safely protect product):
                    </div>
                    <ul className="space-y-1.5 text-[11px] text-[var(--text-secondary)]">
                      {(result.alternatives.some((a) => a.isUnsuitable)
                        ? result.alternatives
                            .filter((a) => a.isUnsuitable)
                            .slice(0, 3)
                            .map((alt) => ({
                              ev: alt.evaluation,
                              title: alt.title,
                              reason: alt.reason,
                              tradeOff: alt.tradeOff,
                            }))
                        : result.evaluations
                            .filter((ev) => ev.status === 'rejected')
                            .slice(0, 3)
                            .map((ev) => ({
                              ev,
                              title: 'Not Suitable',
                              reason: ev.rejectionReason ?? 'Does not fit safely.',
                              tradeOff: '',
                            }))
                      ).map(({ ev, title, reason, tradeOff }) => (
                        <li
                          key={ev.box.id}
                          className="rounded-md border border-[var(--rose-border)] bg-[var(--bg-surface-subtle)] p-2.5 space-y-1"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-semibold text-[var(--text-primary)]">
                              {ev.box.name} ({formatDimsTriple(ev.internalMm, product.dimensionUnit)})
                            </span>
                            <span className="text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full bg-[var(--rose-bg)] border border-[var(--rose-border)] text-[var(--rose-text)]">
                              Not Suitable · {title.replace(/\s*\(Unsuitable\)$/i, '')}
                            </span>
                          </div>
                          <div className="text-[var(--rose-text)]">{reason}</div>
                          {tradeOff && (
                            <div className="text-[11px] text-[var(--text-secondary)] pt-0.5 border-t border-[var(--border-default)]">
                              {tradeOff}
                            </div>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                <div className="rounded-lg bg-[var(--bg-surface)] border border-[var(--amber-border)] p-3 text-xs text-[var(--text-secondary)] flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <span className="font-semibold text-[var(--text-primary)]">
                      Minimum internal box size needed:{' '}
                    </span>
                    <span className="font-mono font-bold text-[var(--brand-text)]">
                      {formatDimsTriple(result.minimumNeededInternalMm, product.dimensionUnit)}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingQuickBox(null);
                      boxUploadSectionRef.current?.scrollIntoView({
                        behavior: 'smooth',
                        block: 'center',
                      });
                    }}
                    className="px-3 py-1.5 rounded-lg bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-white text-xs font-semibold cursor-pointer"
                  >
                    + Add a larger box
                  </button>
                </div>
              </section>
            )}

            {/* Simple Product-Inside-Box Visual (after Find My Best Box runs) */}
            {submittedRun && result.valid && (result.recommended || result.baseline) && (
              <BoxComparisonVisual
                productName={product.name}
                productDimsMm={result.productDimsMm}
                clearancePerSideMm={result.requiredClearancePerSideMm}
                unit={product.dimensionUnit}
                baseline={result.baseline}
                recommended={result.recommended}
              />
            )}

            {/* Optional Expandable "More details" Section (Settings, Calculation Breakdown & Extra Tools) */}
            <section className="bg-[var(--bg-surface)] rounded-xl border border-[var(--border-default)] shadow-xs overflow-hidden no-print">
              <button
                type="button"
                onClick={() => setShowMoreDetails((v) => !v)}
                className="w-full px-5 py-4 flex items-center justify-between text-left hover:bg-[var(--bg-surface-subtle)] transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-2.5">
                  <SlidersHorizontal className="w-4 h-4 text-[var(--brand-text)] shrink-0" />
                  <div>
                    <div className="text-sm font-semibold text-[var(--text-primary)]">
                      View calculation details
                    </div>
                    <div className="text-xs text-[var(--text-secondary)]">
                      Exact measurements, fit checks, all boxes, protection options &amp; batch tools
                    </div>
                  </div>
                </div>
                {showMoreDetails ? (
                  <ChevronUp className="w-4 h-4 text-[var(--text-secondary)] shrink-0" />
                ) : (
                  <ChevronDown className="w-4 h-4 text-[var(--text-secondary)] shrink-0" />
                )}
              </button>

              {showMoreDetails && (
                <div className="px-5 pb-5 pt-4 border-t border-[var(--border-default)] space-y-6">
                  {/* Extra Tools Switcher */}
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-semibold text-[var(--text-secondary)] mr-1">
                      Other tools:
                    </span>
                    <button
                      type="button"
                      onClick={() => onChangeSubTab('batch')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface-subtle)] hover:bg-[var(--bg-sage)] text-xs font-medium text-[var(--text-primary)] cursor-pointer"
                    >
                      <Layers className="w-3.5 h-3.5 text-[var(--brand-text)]" />
                      Batch Orders ({savedProducts.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => onChangeSubTab('whatif')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface-subtle)] hover:bg-[var(--bg-sage)] text-xs font-medium text-[var(--text-primary)] cursor-pointer"
                    >
                      <FlaskConical className="w-3.5 h-3.5 text-[var(--brand-text)]" />
                      What-If Simulator
                    </button>
                    <button
                      type="button"
                      onClick={() => onChangeSubTab('library')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface-subtle)] hover:bg-[var(--bg-sage)] text-xs font-medium text-[var(--text-primary)] cursor-pointer"
                    >
                      <Boxes className="w-3.5 h-3.5 text-[var(--brand-text)]" />
                      Manage All Boxes ({boxes.length})
                    </button>
                  </div>

                  {/* Optional Product Weight, Quantity, Rotation, Protection & Optimization Goal */}
                  <div className="rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface-subtle)] p-4 space-y-4">
                    <div className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                      Optional Product &amp; Protection Settings
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                          Weight (optional)
                        </label>
                        <div className="flex gap-1.5">
                          <input
                            type="number"
                            step="any"
                            min="0.01"
                            value={product.weight || ''}
                            onChange={(e) =>
                              updateField('weight', Math.max(0.01, parseFloat(e.target.value) || 1))
                            }
                            className="w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-mono"
                          />
                          <select
                            value={product.weightUnit}
                            onChange={(e) => {
                              const wUnit = e.target.value as WeightUnit;
                              updateField('weightUnit', wUnit);
                              onChangeUserPreferences({ ...userPreferences, defaultWeightUnit: wUnit });
                            }}
                            className="rounded-md border border-[var(--border-strong)] px-2 py-1.5 text-xs bg-[var(--bg-surface)]"
                          >
                            <option value="kg">kg</option>
                            <option value="g">g</option>
                            <option value="lb">lb</option>
                          </select>
                        </div>
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                          Order Quantity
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
                          className="w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-mono"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                          Priority
                        </label>
                        <select
                          value={settings.decisionMode}
                          onChange={(e) => {
                            const nextMode = e.target.value as DecisionMode;
                            setJustSavedOpt(false);
                            onChangeSettings({ ...settings, decisionMode: nextMode });
                            onChangeUserPreferences({ ...userPreferences, defaultDecisionMode: nextMode });
                          }}
                          className="w-full rounded-md border border-[var(--border-strong)] px-2.5 py-1.5 text-xs bg-[var(--bg-surface)]"
                        >
                          {DECISION_MODES.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                      <label className="flex items-center gap-2 text-[var(--text-primary)] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={product.allowRotation}
                          onChange={(e) => updateField('allowRotation', e.target.checked)}
                          className="rounded border-[var(--border-strong)] accent-[var(--brand-primary)]"
                        />
                        <RotateCw className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                        <span>Allow rotating product to fit</span>
                      </label>

                      {product.allowRotation && (
                        <label className="flex items-center gap-2 text-[var(--text-primary)] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={product.keepUpright}
                            onChange={(e) => updateField('keepUpright', e.target.checked)}
                            className="rounded border-[var(--border-strong)] accent-[var(--brand-primary)]"
                          />
                          <span>Keep upright (do not tip)</span>
                        </label>
                      )}

                      <label className="flex items-center gap-2 text-[var(--text-primary)] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={settings.preferReusable}
                          onChange={(e) =>
                            onChangeSettings({ ...settings, preferReusable: e.target.checked })
                          }
                          className="rounded border-[var(--border-strong)] accent-[var(--brand-primary)]"
                        />
                        <span>Prefer clean reusable boxes</span>
                      </label>

                      <label className="flex items-center gap-2 text-[var(--text-primary)] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={settings.ignoreOutOfStock}
                          onChange={(e) =>
                            onChangeSettings({ ...settings, ignoreOutOfStock: e.target.checked })
                          }
                          className="rounded border-[var(--border-strong)] accent-[var(--brand-primary)]"
                        />
                        <span>Skip out-of-stock boxes</span>
                      </label>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
                      <div>
                        <div className="flex justify-between text-xs mb-1">
                          <span className="font-medium text-[var(--text-primary)]">
                            Protection Space ({product.fragile ? 'Fragile' : 'Standard'})
                          </span>
                          <span className="font-mono text-[var(--brand-text)]">
                            {activeClearanceMm} mm/side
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

                      <div>
                        <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                          Material Comparison Metric
                        </label>
                        <select
                          value={settings.optimizeBy}
                          onChange={(e) =>
                            onChangeSettings({
                              ...settings,
                              optimizeBy: e.target.value as OptimizationObjective,
                            })
                          }
                          className="w-full rounded-md border border-[var(--border-strong)] px-2.5 py-1.5 text-xs bg-[var(--bg-surface)]"
                        >
                          <option value="surface-area">Surface Area (cm²)</option>
                          <option value="cardboard-mass">Estimated Board Weight (g)</option>
                        </select>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          const existing = savedProducts.find((p) => p.id === selectedProductId);
                          onDuplicateProduct(
                            existing ?? {
                              ...product,
                              id: `prod-${Date.now()}`,
                              preferredBaselineBoxId: baselineBoxId,
                              defaultOrderQty: Math.max(1, orderQty),
                              updatedAt: new Date().toISOString(),
                            }
                          );
                        }}
                        disabled={!result.valid}
                        className="px-2.5 py-1 rounded-md border border-[var(--border-default)] bg-[var(--bg-surface)] hover:bg-[var(--bg-sage)] text-xs font-medium text-[var(--text-primary)] cursor-pointer"
                      >
                        Save Copy of Product
                      </button>

                      {result.valid && result.recommended && repeatBatch && (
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
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[var(--border-default)] bg-[var(--bg-surface)] text-xs font-medium text-[var(--text-primary)] cursor-pointer"
                          >
                            <Download className="w-3.5 h-3.5" />
                            Export CSV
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
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[var(--border-default)] bg-[var(--bg-surface)] text-xs font-medium text-[var(--text-primary)] cursor-pointer"
                          >
                            <FileText className="w-3.5 h-3.5" />
                            Export TXT
                          </button>
                          <button
                            type="button"
                            onClick={() => window.print()}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[var(--border-default)] bg-[var(--bg-surface)] text-xs font-medium text-[var(--text-primary)] cursor-pointer"
                          >
                            <Printer className="w-3.5 h-3.5" />
                            Print / PDF
                          </button>
                        </>
                      )}
                    </div>

                    {/* Simulated Stock Update */}
                    {result.valid &&
                      result.recommended &&
                      result.recommended.box.availableQty !== null && (
                        <div className="pt-2 border-t border-[var(--border-default)] flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span className="text-[var(--text-secondary)]">
                            Local stock for {result.recommended.box.name}:{' '}
                            <strong className="text-[var(--text-primary)]">
                              {result.recommended.box.availableQty}
                            </strong>{' '}
                            (simulated)
                          </span>
                          {justAllocatedId && allocations.some((a) => a.id === justAllocatedId) ? (
                            <button
                              type="button"
                              onClick={() => {
                                onUndoAllocation(justAllocatedId);
                                setJustAllocatedId(null);
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] text-xs font-semibold cursor-pointer"
                            >
                              <Undo2 className="w-3.5 h-3.5" />
                              Undo Stock Update
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={handleConfirmSingleAllocation}
                              disabled={
                                !repeatItem ||
                                (repeatItem.fulfilledByPrimaryQty === 0 &&
                                  repeatItem.fallbackQty === 0)
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[var(--brand-primary)] text-white text-xs font-semibold cursor-pointer"
                            >
                              <PackageCheck className="w-3.5 h-3.5" />
                              Use Stock (-{orderQty})
                            </button>
                          )}
                        </div>
                      )}
                  </div>

                  {/* Detailed Calculation Breakdown */}
                  {!submittedRun && (
                    <div className="rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface-subtle)] p-3 text-xs text-[var(--text-secondary)]">
                      Click <strong className="text-[var(--text-primary)]">Find My Best Box</strong> above to run the optimization engine and view the full breakdown here.
                    </div>
                  )}

                  {submittedRun && result.valid && result.comparison && repeatBatch && (
                    <div className="space-y-3">
                      <div className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                        Calculation Details ({orderQty.toLocaleString()} orders)
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                        <div className="rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-default)] p-3">
                          <div className="text-[11px] text-[var(--text-secondary)]">Space Used</div>
                          <div className="mt-1 text-base font-bold font-mono text-[var(--text-primary)]">
                            {Math.round(result.recommended?.spaceUtilizationPct ?? 0)}%
                          </div>
                        </div>
                        <div className="rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-default)] p-3">
                          <div className="text-[11px] text-[var(--text-secondary)]">Area Saved</div>
                          <div className="mt-1 text-base font-bold font-mono text-[var(--brand-text)]">
                            {formatArea(Math.abs(repeatBatch.areaSavedCm2))}
                          </div>
                        </div>
                        <div className="rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-default)] p-3">
                          <div className="text-[11px] text-[var(--text-secondary)]">Box Volume Reduced</div>
                          <div className="mt-1 text-base font-bold font-mono text-[var(--text-primary)]">
                            {formatVolume(Math.abs(repeatBatch.volumeReducedCm3))}
                          </div>
                        </div>
                        <div className="rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-default)] p-3">
                          <div className="text-[11px] text-[var(--text-secondary)]">Empty Space Reduced</div>
                          <div className="mt-1 text-base font-bold font-mono text-[var(--text-primary)]">
                            {formatVolume(Math.abs(repeatBatch.emptyVoidReducedCm3))}
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  {submittedRun && result.valid && result.structuredExplanation && (
                    <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2 text-xs rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-default)] p-4">
                      <div>
                        <dt className="font-semibold text-[var(--text-primary)]">Why Selected</dt>
                        <dd className="text-[var(--text-secondary)]">{result.structuredExplanation.whySelected}</dd>
                      </div>
                      <div>
                        <dt className="font-semibold text-[var(--text-primary)]">Fit Check</dt>
                        <dd className="text-[var(--text-secondary)]">{result.structuredExplanation.productFits}</dd>
                      </div>
                      <div>
                        <dt className="font-semibold text-[var(--text-primary)]">Rotation</dt>
                        <dd className="text-[var(--text-secondary)]">{result.structuredExplanation.rotationRequired}</dd>
                      </div>
                      <div>
                        <dt className="font-semibold text-[var(--text-primary)]">Protection Space</dt>
                        <dd className="text-[var(--text-secondary)]">{result.structuredExplanation.clearanceSufficient}</dd>
                      </div>
                      <div>
                        <dt className="font-semibold text-[var(--text-primary)]">Stock Check</dt>
                        <dd className="text-[var(--text-secondary)]">{result.structuredExplanation.inventorySufficient}</dd>
                      </div>
                      <div>
                        <dt className="font-semibold text-[var(--text-primary)]">Material Comparison</dt>
                        <dd className="text-[var(--text-secondary)]">{result.structuredExplanation.materialComparison}</dd>
                      </div>
                      <div className="sm:col-span-2">
                        <dt className="font-semibold text-[var(--text-primary)]">Trade-Offs</dt>
                        <dd className="text-[var(--text-secondary)]">{result.structuredExplanation.tradeOffs}</dd>
                      </div>
                    </dl>
                  )}

                  {submittedRun && result.valid && result.alternatives.length > 0 && (
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                      {result.alternatives.map((alt) => (
                        <div
                          key={`${alt.role}-${alt.evaluation.box.id}`}
                          className={`rounded-lg border p-3 space-y-1.5 text-xs ${
                            alt.isUnsuitable
                              ? 'border-[var(--rose-border)] bg-[var(--rose-bg)]'
                              : 'border-[var(--border-default)] bg-[var(--bg-surface-subtle)]'
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-1.5">
                            <span
                              className={`text-[10px] font-bold uppercase tracking-wider ${
                                alt.isUnsuitable ? 'text-[var(--rose-text)]' : 'text-[var(--brand-text)]'
                              }`}
                            >
                              {alt.title}
                            </span>
                            {alt.isUnsuitable && (
                              <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-[var(--bg-surface)] border border-[var(--rose-border)] text-[var(--rose-text)]">
                                Not Suitable
                              </span>
                            )}
                          </div>
                          <div className="font-semibold text-[var(--text-primary)]">
                            {alt.evaluation.box.name}
                          </div>
                          <div className="text-[11px] font-mono text-[var(--text-secondary)]">
                            {alt.isUnsuitable
                              ? `Inside: ${formatDimsTriple(alt.evaluation.internalMm, product.dimensionUnit)} · ${formatMass(alt.evaluation.estimatedCardboardMassG)}`
                              : `${formatMass(alt.evaluation.estimatedCardboardMassG)} (${formatArea(alt.evaluation.externalSurfaceAreaCm2)})`}
                          </div>
                          <p
                            className={
                              alt.isUnsuitable
                                ? 'text-[var(--rose-text)]'
                                : 'text-[var(--text-secondary)]'
                            }
                          >
                            {alt.reason}
                          </p>
                          {alt.isUnsuitable && alt.tradeOff && (
                            <p className="pt-1 border-t border-[var(--rose-border)]/60 text-[11px] text-[var(--text-primary)]">
                              {alt.tradeOff}
                            </p>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  {submittedRun && result.valid && result.evaluations.length > 0 && (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="border-b border-[var(--border-default)] text-[var(--text-secondary)] uppercase tracking-wider">
                            <th className="py-2 pr-3 font-semibold">Box</th>
                            <th className="py-2 pr-3 font-semibold">Result</th>
                            <th className="py-2 pr-3 font-semibold">Inside ({product.dimensionUnit})</th>
                            <th className="py-2 pr-3 font-semibold">Est. Material</th>
                            <th className="py-2 pr-3 font-semibold">Notes</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--border-default)]">
                          {result.evaluations.map((ev) => (
                            <tr
                              key={ev.box.id}
                              className={ev.status === 'recommended' ? 'bg-[var(--bg-sage)]' : ''}
                            >
                              <td className="py-2 pr-3 font-medium text-[var(--text-primary)]">{ev.box.name}</td>
                              <td className="py-2 pr-3">
                                {ev.status === 'recommended' ? (
                                  <span className="inline-flex items-center gap-1 text-[var(--brand-text)] font-semibold">
                                    <CheckCircle2 className="w-3 h-3" /> Best Match
                                  </span>
                                ) : ev.status === 'suitable' ? (
                                  <span className="text-[var(--text-secondary)]">Fits</span>
                                ) : (
                                  <span className="inline-flex items-center gap-1 text-[var(--rose-text)]">
                                    <XCircle className="w-3 h-3" /> Does Not Fit
                                  </span>
                                )}
                              </td>
                              <td className="py-2 pr-3 font-mono whitespace-nowrap">
                                {formatDimsTriple(ev.internalMm, product.dimensionUnit).replace(
                                  ` ${product.dimensionUnit}`,
                                  ''
                                )}
                              </td>
                              <td className="py-2 pr-3 font-mono whitespace-nowrap">
                                {formatMass(ev.estimatedCardboardMassG)}
                              </td>
                              <td className="py-2 pr-3 max-w-xs text-[var(--text-secondary)]">
                                {ev.status === 'rejected'
                                  ? ev.rejectionReason
                                  : `${Math.round(ev.spaceUtilizationPct ?? 0)}% Space Used`}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}
            </section>
          </div>
        </div>
      )}
    </div>
  );
};
