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
  Info,
  Layers,
  Loader2,
  Package,
  PackageCheck,
  PackagePlus,
  Pencil,
  Printer,
  Recycle,
  RotateCw,
  Shield,
  SlidersHorizontal,
  Trash2,
  Undo2,
  XCircle,
} from 'lucide-react';
import {
  AllocationRecord,
  BatchOptimizationResult,
  BoxOption,
  CalibrationReferenceSpec,
  CaptureViewId,
  CapturedViewAnalysis,
  DecisionMode,
  DimensionUnit,
  MultiViewReconstructionResult,
  OptimizationObjective,
  OptimizationResult,
  OptimizationSettings,
  PersistedBoxCaptureSet,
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
  DEFAULT_CALIBRATION_REFERENCES,
  isStageAPhotoAccepted,
  reprocessMeasurementViews,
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
  parseStrictPositiveNumber,
} from '../engine/units';
import { SECURITY_LIMITS, sanitizeExportFilename } from '../security/sanitize';
import { BoxComparisonVisual } from './BoxComparisonVisual';
import { BatchOptimizePanel } from './BatchOptimizePanel';
import { BoxPhotoUploadCard, BoxPipelineStatus } from './BoxPhotoUploadCard';
import { LibraryView } from './LibraryView';
import { MultiViewCaptureGrid } from './MultiViewCaptureGrid';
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
  onSaveProduct: (
    item: SavedProduct,
    photoDataUrl?: string | null,
    captureSet?: PersistedBoxCaptureSet | null
  ) => void;
  onDeleteSavedProduct?: (id: string) => void;
  onDuplicateProduct: (item: SavedProduct) => void;
  onNewBlankProduct: () => void;
  onDetachSavedSelection?: () => void;
  boxes: BoxOption[];
  boxPhotos?: Record<string, string>;
  boxCaptureSets?: Record<string, PersistedBoxCaptureSet>;
  photoStorageError?: string | null;
  onSaveBox: (
    box: BoxOption,
    photoDataUrl?: string | null,
    captureSet?: PersistedBoxCaptureSet | null
  ) => void;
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
  onDetachSavedSelection,
  boxes,
  boxPhotos = {},
  boxCaptureSets = {},
  photoStorageError = null,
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
  const [editingQuickBoxId, setEditingQuickBoxId] = useState<string | null>(null);
  const editingQuickBox = useMemo(
    () => (editingQuickBoxId ? boxes.find((b) => b.id === editingQuickBoxId) ?? null : null),
    [editingQuickBoxId, boxes]
  );
  const resolveInitialProductMode = (p: ProductSpec): 'photo' | 'manual' =>
    p.measurementStatus === 'manual' && !p.hasPhoto && p.length > 0 && p.width > 0 && p.height > 0
      ? 'manual'
      : 'photo';

  const [productInputMode, setProductInputMode] = useState<'photo' | 'manual'>(() =>
    resolveInitialProductMode(product)
  );
  const [dimText, setDimText] = useState<{ length: string; width: string; height: string }>(() => ({
    length: product.length > 0 ? String(product.length) : '',
    width: product.width > 0 ? String(product.width) : '',
    height: product.height > 0 ? String(product.height) : '',
  }));
  const [showMoreDetails, setShowMoreDetails] = useState(false);
  const [productPhotoUrl, setProductPhotoUrl] = useState<string | null>(null);
  const [productRefSpec, setProductRefSpec] = useState<CalibrationReferenceSpec>(
    DEFAULT_CALIBRATION_REFERENCES['credit-card']
  );
  const [productViews, setProductViews] = useState<
    Partial<Record<CaptureViewId, CapturedViewAnalysis>>
  >({});
  const [productReconstruction, setProductReconstruction] =
    useState<MultiViewReconstructionResult | null>(null);
  const [productPhotoValid, setProductPhotoValid] = useState(false);
  const [hasEstimatedDims, setHasEstimatedDims] = useState(false);
  const [isProductAnalyzing, setIsProductAnalyzing] = useState(false);
  const [boxUploadValid, setBoxUploadValid] = useState(false);
  const [boxUploadRejected, setBoxUploadRejected] = useState(false);
  const [activeMeasuredBoxId, setActiveMeasuredBoxId] = useState<string | null>(null);
  const [boxPipelineState, setBoxPipelineState] = useState<BoxPipelineStatus>({
    targetBoxId: null,
    hasActiveViews: false,
    valid: false,
    rejected: false,
    pendingConfirm: false,
    isDemo: false,
    inputMode: 'photo',
    reconstruction: null,
  });

  const productInputModeRef = useRef<'photo' | 'manual'>(productInputMode);
  productInputModeRef.current = productInputMode;
  const productManualEditEpochRef = useRef(0);
  const productAnalysisStartEpochRef = useRef(0);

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
  const isCalculatingRef = useRef(false);
  const commitBoxDraftRef = useRef<(() => BoxOption | null) | null>(null);
  const resultSectionRef = useRef<HTMLDivElement | null>(null);
  const boxUploadSectionRef = useRef<HTMLElement | null>(null);

  const productViewsRef = useRef(productViews);
  productViewsRef.current = productViews;
  const productRefSpecRef = useRef(productRefSpec);
  productRefSpecRef.current = productRefSpec;
  const productReconstructionRef = useRef(productReconstruction);
  productReconstructionRef.current = productReconstruction;
  const productRef = useRef(product);
  productRef.current = product;

  useEffect(() => {
    setDimText((prev) => ({
      length:
        product.length > 0
          ? parseStrictPositiveNumber(prev.length) === product.length
            ? prev.length
            : String(product.length)
          : product.length < 0
            ? String(product.length)
            : prev.length === '0' || (prev.length.trim() !== '' && parseStrictPositiveNumber(prev.length) === null)
              ? prev.length
              : '',
      width:
        product.width > 0
          ? parseStrictPositiveNumber(prev.width) === product.width
            ? prev.width
            : String(product.width)
          : product.width < 0
            ? String(product.width)
            : prev.width === '0' || (prev.width.trim() !== '' && parseStrictPositiveNumber(prev.width) === null)
              ? prev.width
              : '',
      height:
        product.height > 0
          ? parseStrictPositiveNumber(prev.height) === product.height
            ? prev.height
            : String(product.height)
          : product.height < 0
            ? String(product.height)
            : prev.height === '0' || (prev.height.trim() !== '' && parseStrictPositiveNumber(prev.height) === null)
              ? prev.height
              : '',
    }));
  }, [product.length, product.width, product.height]);

  useEffect(() => {
    // Sync stored product thumbnail and any saved multi-view captures when no newer in-progress views exist
    if (selectedProductId && Object.keys(productViewsRef.current).length === 0) {
      const savedEntry = savedProducts.find((p) => p.id === selectedProductId);
      const savedPhoto = boxPhotos[selectedProductId] ?? savedEntry?.photoAssetPath ?? null;
      setProductPhotoUrl(savedPhoto);
      setProductPhotoValid(Boolean(savedPhoto && savedEntry?.hasPhoto !== false));
      const storedSet = boxCaptureSets[selectedProductId];
      if (storedSet && Object.keys(storedSet.views).length > 0 && productInputModeRef.current === 'photo') {
        productViewsRef.current = storedSet.views;
        productRefSpecRef.current = storedSet.refSpec;
        productReconstructionRef.current = storedSet.reconstruction;
        setProductViews(storedSet.views);
        setProductRefSpec(storedSet.refSpec);
        setProductReconstruction(storedSet.reconstruction);
        setProductPhotoValid(true);
      }
    }
  }, [selectedProductId, boxPhotos, boxCaptureSets, savedProducts]);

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

  const handleProductProcessingChange = (processing: boolean) => {
    if (processing) {
      productAnalysisStartEpochRef.current = productManualEditEpochRef.current;
    }
    setIsProductAnalyzing(processing);
  };

  const runProductPipeline = (
    nextRawViews: Partial<Record<CaptureViewId, CapturedViewAnalysis>>,
    nextRefSpec: CalibrationReferenceSpec,
    changedIds?: CaptureViewId[],
    options?: { replaceAll?: boolean }
  ) => {
    const previousViews = options?.replaceAll ? {} : productViewsRef.current;
    const previousResult = options?.replaceAll ? null : productReconstructionRef.current;
    const currentProduct = productRef.current;
    const nextIsDemo = Object.values(nextRawViews).some((v) => Boolean(v?.isDemoExample));
    if (nextIsDemo && selectedProductId) {
      onDetachSavedSelection?.();
    }

    const { views: resolvedViews, reconstruction } = reprocessMeasurementViews({
      targetKind: 'product',
      targetId: nextIsDemo ? 'demo-product' : selectedProductId || 'current-product',
      previousViews,
      nextViews: nextRawViews,
      refSpec: nextRefSpec,
      previousResult,
      changedViewIds: changedIds,
    });

    productViewsRef.current = resolvedViews;
    productReconstructionRef.current = reconstruction;
    setProductViews(resolvedViews);
    setProductReconstruction(reconstruction);

    // Prevent late async photo results or mode switches from overwriting newer manual dimensions
    const blockedByManualPriority =
      productInputModeRef.current === 'manual' ||
      productManualEditEpochRef.current > productAnalysisStartEpochRef.current;

    const viewList = Object.values(resolvedViews).filter((v): v is CapturedViewAnalysis => Boolean(v));
    if (viewList.length === 0) {
      setProductPhotoUrl(null);
      setProductPhotoValid(false);
      setHasEstimatedDims(false);
      if (!blockedByManualPriority) {
        setSubmittedRun(null);
        if (currentProduct.hasPhoto || currentProduct.photoAssetPath || currentProduct.measurementLineage) {
          onChangeProduct({
            ...currentProduct,
            length: 0,
            width: 0,
            height: 0,
            hasPhoto: false,
            photoAssetPath: undefined,
            measurementLineage: undefined,
          });
        }
      }
      return;
    }

    if (blockedByManualPriority) {
      const frontPreview =
        resolvedViews.front?.previewDataUrl ??
        resolvedViews.top?.previewDataUrl ??
        resolvedViews.side?.previewDataUrl ??
        null;
      setProductPhotoUrl(frontPreview);
      return;
    }

    const stageARejected = viewList.some((v) => !isStageAPhotoAccepted(v));
    const hasStageBIncomplete =
      !stageARejected && !reconstruction?.dimensionsCm && !reconstruction?.partialDimensionsCm;
    const hasHardRejected = viewList.some(
      (v) =>
        !v.valid &&
        v.rejectedReason !== 'missing-reference' &&
        v.rejectedReason !== 'invalid-calibration'
    );
    const hasMissingRefOnly =
      !hasHardRejected &&
      viewList.some(
        (v) =>
          v.rejectedReason === 'missing-reference' ||
          v.rejectedReason === 'invalid-calibration'
      ) &&
      (reconstruction?.crossViewDiscrepancyPct ?? null) === null;
    const frontPreview =
      resolvedViews.front?.previewDataUrl ??
      resolvedViews.top?.previewDataUrl ??
      resolvedViews.side?.previewDataUrl ??
      null;
    setProductPhotoUrl(frontPreview);

    const applyProductUpdate = (nextProd: ProductSpec) => {
      productRef.current = nextProd;
      onChangeProduct(nextProd);
    };

    const metaView =
      resolvedViews.front ?? resolvedViews.side ?? resolvedViews.top ?? resolvedViews.angled;

    if (reconstruction?.dimensionsCm && !hasHardRejected) {
      const dims = reconstruction.dimensionsCm;
      setProductPhotoValid(true);
      setHasEstimatedDims(reconstruction.status !== 'verified');
      setSubmitError(null);
      const nextName = nextIsDemo
        ? metaView?.suggestedName || currentProduct.name || 'Measured Product'
        : !currentProduct.name.trim() && metaView?.suggestedName
          ? metaView.suggestedName
          : currentProduct.name || 'Measured Product';
      applyProductUpdate({
        ...currentProduct,
        name: nextName,
        category: metaView?.categoryHint ?? currentProduct.category ?? 'general',
        length: dims.length,
        width: dims.width,
        height: dims.height,
        dimensionUnit: 'cm',
        hasPhoto: true,
        photoAssetPath: undefined,
        measurementLineage: reconstruction.lineage,
        measurementStatus: reconstruction.status === 'verified' ? 'verified' : 'estimated',
        measurementVariancePct: reconstruction.crossViewDiscrepancyPct ?? null,
        ...(metaView && (nextIsDemo || !currentProduct.name.trim())
          ? {
              fragile: Boolean(metaView.suggestedFragile),
              keepUpright: Boolean(metaView.suggestedKeepUpright),
            }
          : {}),
      });
    } else if (!hasHardRejected && reconstruction?.partialDimensionsCm) {
      const partial = reconstruction.partialDimensionsCm;
      setProductPhotoValid(true);
      setHasEstimatedDims(false);
      setSubmittedRun(null);
      setSubmitError(null);
      const nextName = nextIsDemo
        ? metaView?.suggestedName || currentProduct.name || 'Measured Product'
        : !currentProduct.name.trim() && metaView?.suggestedName
          ? metaView.suggestedName
          : currentProduct.name || 'Measured Product';
      applyProductUpdate({
        ...currentProduct,
        name: nextName,
        category: metaView?.categoryHint ?? currentProduct.category ?? 'general',
        length: partial.axis1Cm,
        width: partial.axis2Cm,
        height:
          previousResult?.dimensionsCm ||
          currentProduct.measurementStatus === 'verified' ||
          currentProduct.measurementStatus === 'estimated'
            ? 0
            : currentProduct.height,
        dimensionUnit: 'cm',
        hasPhoto: true,
        photoAssetPath: undefined,
        measurementLineage: undefined,
        measurementStatus: 'manual',
        measurementVariancePct: null,
        ...(metaView && (nextIsDemo || !currentProduct.name.trim())
          ? {
              fragile: Boolean(metaView.suggestedFragile),
              keepUpright: Boolean(metaView.suggestedKeepUpright),
            }
          : {}),
      });
    } else if (hasMissingRefOnly || hasStageBIncomplete) {
      // Stage A passed (photo is accepted and classified cleanly), Stage B could not compute full 3D dims:
      // preserve accepted photo preview, inferred product/view classification, and allow manual dimension entry
      const hadAutoDims = Boolean(
        previousResult?.dimensionsCm ||
          previousResult?.partialDimensionsCm ||
          ((currentProduct.measurementStatus === 'verified' ||
            currentProduct.measurementStatus === 'estimated') &&
            productManualEditEpochRef.current === productAnalysisStartEpochRef.current)
      );
      setProductPhotoValid(true);
      setHasEstimatedDims(false);
      setSubmittedRun(null);
      setSubmitError(null);
      const nextName =
        !currentProduct.name.trim() && metaView?.suggestedName
          ? metaView.suggestedName
          : currentProduct.name;
      applyProductUpdate({
        ...currentProduct,
        name: nextName,
        category: metaView?.categoryHint ?? currentProduct.category ?? 'general',
        length: hadAutoDims || hasHardRejected ? 0 : currentProduct.length,
        width: hadAutoDims || hasHardRejected ? 0 : currentProduct.width,
        height: hadAutoDims || hasHardRejected ? 0 : currentProduct.height,
        hasPhoto: true,
        photoAssetPath: undefined,
        measurementLineage: undefined,
        measurementStatus: 'manual',
        measurementVariancePct: null,
        ...(metaView && !currentProduct.name.trim()
          ? {
              fragile: Boolean(metaView.suggestedFragile),
              keepUpright: Boolean(metaView.suggestedKeepUpright),
            }
          : {}),
      });
    } else {
      // Stage A rejected: clear stale dimensions cleanly until photo is replaced or removed
      setProductPhotoValid(false);
      setHasEstimatedDims(false);
      setSubmittedRun(null);
      applyProductUpdate({
        ...currentProduct,
        ...(nextIsDemo && metaView?.suggestedName ? { name: metaView.suggestedName } : {}),
        ...(nextIsDemo && metaView?.categoryHint ? { category: metaView.categoryHint } : {}),
        length: 0,
        width: 0,
        height: 0,
        hasPhoto: false,
        photoAssetPath: undefined,
        measurementLineage: reconstruction?.lineage,
        measurementStatus: undefined,
        measurementVariancePct: null,
      });
    }
  };

  const handleReplaceAllProductViews = (
    nextViews: Partial<Record<CaptureViewId, CapturedViewAnalysis>>
  ) => {
    setJustSavedOpt(false);
    setJustSavedProduct(false);
    productAnalysisStartEpochRef.current = productManualEditEpochRef.current;
    runProductPipeline(nextViews, productRefSpecRef.current, ['front', 'side', 'top', 'angled'], {
      replaceAll: true,
    });
  };

  const handleUpdateProductView = (viewId: CaptureViewId, result: CapturedViewAnalysis) => {
    setJustSavedOpt(false);
    setJustSavedProduct(false);
    runProductPipeline(
      { ...productViewsRef.current, [viewId]: result },
      productRefSpecRef.current,
      [viewId]
    );
  };

  const handleBeginReplaceProductView = () => {
    setJustSavedOpt(false);
    setJustSavedProduct(false);
    setHasEstimatedDims(false);
    setSubmittedRun(null);
    if (
      productInputModeRef.current === 'manual' ||
      productManualEditEpochRef.current > productAnalysisStartEpochRef.current ||
      productRef.current.measurementStatus === 'manual'
    ) {
      return;
    }
    productReconstructionRef.current = null;
    setProductReconstruction(null);
    setProductPhotoValid(false);
    setDimText({ length: '', width: '', height: '' });
    const clearedProduct: ProductSpec = {
      ...productRef.current,
      length: 0,
      width: 0,
      height: 0,
      measurementLineage: undefined,
      measurementStatus: undefined,
      measurementVariancePct: null,
    };
    productRef.current = clearedProduct;
    onChangeProduct(clearedProduct);
  };

  const handleRemoveProductView = (viewId: CaptureViewId) => {
    setJustSavedOpt(false);
    setJustSavedProduct(false);
    productAnalysisStartEpochRef.current = productManualEditEpochRef.current;
    const next = { ...productViewsRef.current };
    delete next[viewId];
    runProductPipeline(next, productRefSpecRef.current, [viewId]);
  };

  const handleChangeProductRefSpec = (nextSpec: CalibrationReferenceSpec) => {
    productRefSpecRef.current = nextSpec;
    setProductRefSpec(nextSpec);
    if (Object.keys(productViewsRef.current).length > 0) {
      productAnalysisStartEpochRef.current = productManualEditEpochRef.current;
      runProductPipeline(productViewsRef.current, nextSpec);
    }
  };

  const handleClearProductPhoto = () => {
    productAnalysisStartEpochRef.current = productManualEditEpochRef.current;
    productViewsRef.current = {};
    productReconstructionRef.current = null;
    setProductPhotoUrl(null);
    setProductViews({});
    setProductReconstruction(null);
    setProductPhotoValid(false);
    setHasEstimatedDims(false);
    setSubmittedRun(null);
    if (product.hasPhoto || product.photoAssetPath || product.measurementLineage) {
      onChangeProduct({
        ...product,
        length: 0,
        width: 0,
        height: 0,
        hasPhoto: false,
        photoAssetPath: undefined,
        measurementLineage: undefined,
      });
    }
  };

  useEffect(() => {
    return () => {
      isCalculatingRef.current = false;
      if (calcTimerRef.current !== null) {
        window.clearTimeout(calcTimerRef.current);
      }
    };
  }, []);

  const activeBoxes = useMemo(
    () => boxes.filter((b) => selectedBoxIds[b.id] !== false),
    [boxes, selectedBoxIds]
  );

  const isManualProductMode = productInputMode === 'manual';
  const isManualBoxMode = boxPipelineState.inputMode === 'manual';

  const hasActiveProductViews = !isManualProductMode && Object.keys(productViews).length > 0;
  const rejectedProductView = !isManualProductMode
    ? Object.values(productViews).find((v) => v && !isStageAPhotoAccepted(v))
    : undefined;
  const stageBIncompleteProductView = !isManualProductMode
    ? Object.values(productViews).find((v) => v && isStageAPhotoAccepted(v) && !v.valid)
    : undefined;
  const missingRefProductView = !isManualProductMode
    ? Object.values(productViews).find(
        (v) => v && isStageAPhotoAccepted(v) && !v.valid && v.rejectedReason === 'missing-reference'
      )
    : undefined;
  const isProductPhotoRejected = Boolean(rejectedProductView);
  const productPhotoError = rejectedProductView?.errorMessage ?? null;
  const isProductPartialOneView =
    hasActiveProductViews &&
    !isProductPhotoRejected &&
    Boolean(productReconstruction?.partialDimensionsCm) &&
    !productReconstruction?.dimensionsCm;
  const isProductCalibrationMissingOnly =
    hasActiveProductViews &&
    !isProductPhotoRejected &&
    !productReconstruction?.dimensionsCm &&
    !isProductPartialOneView &&
    Boolean(stageBIncompleteProductView || missingRefProductView || productReconstruction?.status === 'insufficient-data');
  const productLineageBroken =
    !isManualProductMode &&
    (product.measurementLineage?.processingStatus === 'failed' ||
      product.measurementLineage?.processingStatus === 'invalidated');

  const effectiveProduct = useMemo<ProductSpec>(
    () =>
      isManualProductMode
        ? {
            ...product,
            measurementLineage: undefined,
            measurementStatus: 'manual',
            measurementVariancePct: null,
          }
        : product,
    [product, isManualProductMode]
  );

  const liveValidationErrors = useMemo(() => validateProduct(effectiveProduct), [effectiveProduct]);
  const isAnalyzingPhotos =
    (!isManualProductMode && isProductAnalyzing) ||
    (!isManualBoxMode && Boolean(boxPipelineState.isAnalyzing));
  const hasConfirmedBoxWithValidDims =
    Boolean(editingQuickBox?.dimensionsConfirmed) &&
    (isManualBoxMode || (!boxUploadRejected && !boxPipelineState.rejected && !boxPipelineState.pendingConfirm));

  const isBoxDraftBrokenOrPending =
    !isManualBoxMode &&
    (Boolean(editingQuickBoxId) || activeBoxes.length === 0) &&
    (boxUploadRejected ||
      boxPipelineState.rejected ||
      boxPipelineState.pendingConfirm ||
      (!hasConfirmedBoxWithValidDims &&
        boxPipelineState.hasActiveViews &&
        (activeBoxes.length === 0 || boxPipelineState.targetBoxId === editingQuickBox?.id) &&
        (!boxPipelineState.valid ||
          (!boxPipelineState.reconstruction?.dimensionsCm &&
            !boxPipelineState.reconstruction?.partialDimensionsCm))));

  const isPhotoGateBlocked =
    (!isManualProductMode &&
      (isProductPhotoRejected ||
        (productLineageBroken &&
          !isProductPartialOneView &&
          !(isProductCalibrationMissingOnly && liveValidationErrors.length === 0)) ||
        (hasActiveProductViews &&
          !isProductPartialOneView &&
          !(isProductCalibrationMissingOnly && liveValidationErrors.length === 0) &&
          (!productPhotoValid || !productReconstruction?.dimensionsCm)))) ||
    isBoxDraftBrokenOrPending;

  const canOptimize =
    !isAnalyzingPhotos &&
    !isPhotoGateBlocked &&
    liveValidationErrors.length === 0 &&
    activeBoxes.length > 0;

  const buildInputSignature = (
    prod: ProductSpec,
    availBoxes: BoxOption[],
    baseId: string,
    qty: number,
    sett: OptimizationSettings
  ): string => {
    const boxSig = availBoxes
      .map(
        (b) =>
          `${b.id}:${b.length}x${b.width}x${b.height}:${b.dimensionUnit}:${b.dimensionBasis}:${b.materialType}:${b.availableQty ?? 'any'}:${b.condition ?? 'good'}:${b.measurementLineage?.measurementResultVersion ?? ''}`
      )
      .join('|');
    const prodSig = `${prod.name}|${prod.length}x${prod.width}x${prod.height}:${prod.dimensionUnit}|${prod.weight}${prod.weightUnit}|${prod.fragile}|${prod.allowRotation}|${prod.keepUpright}|${prod.measurementLineage?.measurementResultVersion ?? ''}`;
    const setSig = `${sett.decisionMode}|${sett.preferReusable}|${sett.nonFragileClearanceMm}|${sett.fragileClearanceMm}|${sett.optimizeBy}|${sett.ignoreOutOfStock}`;
    return `${prodSig}__${boxSig}__${baseId}__${qty}__${setSig}`;
  };

  const currentInputSignature = useMemo(
    () => buildInputSignature(product, activeBoxes, baselineBoxId, orderQty, settings),
    [activeBoxes, product, baselineBoxId, orderQty, settings]
  );

  const computeBatchSummary = (
    workflowOpt: OptimizationResult,
    safeQty: number,
    resolvedProduct: ProductSpec = effectiveProduct,
    availBoxes: BoxOption[] = activeBoxes
  ): BatchOptimizationResult | null => {
    if (!workflowOpt.valid) return null;
    const batch = runBatchOptimization(
      [
        {
          id: selectedProductId || 'current-product',
          product: resolvedProduct,
          baselineBoxId,
          orderQty: safeQty,
        },
      ],
      availBoxes,
      settings
    );
    if (
      workflowOpt.comparison &&
      workflowOpt.baseline &&
      !availBoxes.some((b) => b.id === workflowOpt.baseline?.box.id)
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
        effectiveProduct,
        activeBoxes,
        boxes,
        settings,
        baselineBoxId || null,
        orderQty
      ),
    [effectiveProduct, activeBoxes, boxes, settings, baselineBoxId, orderQty]
  );

  const result = submittedRun ? submittedRun.result : liveWorkflow.optimization;
  const repeatBatch = submittedRun ? submittedRun.repeatBatch : null;
  const hasStaleResults = Boolean(
    submittedRun && submittedRun.signature !== currentInputSignature
  );

  const updateField = <K extends keyof ProductSpec>(key: K, value: ProductSpec[K]) => {
    setJustSavedOpt(false);
    setJustSavedProduct(false);
    setSubmitError(null);
    if (key === 'length' || key === 'width' || key === 'height' || key === 'dimensionUnit') {
      productManualEditEpochRef.current += 1;
      setHasEstimatedDims(false);
      onChangeProduct({
        ...product,
        [key]: value,
        measurementLineage: undefined,
        measurementStatus: 'manual',
        measurementVariancePct: null,
      });
      return;
    }
    onChangeProduct({ ...product, [key]: value });
  };

  const handleDimInputChange = (axis: 'length' | 'width' | 'height', raw: string) => {
    setDimText((prev) => ({ ...prev, [axis]: raw }));
    const parsed = parseStrictPositiveNumber(raw);
    const trimmed = raw.trim();
    const numericVal =
      parsed !== null
        ? parsed
        : trimmed !== '' && Number.isFinite(Number(trimmed))
          ? Number(trimmed)
          : 0;
    updateField(axis, numericVal);
  };

  const handleSwitchProductMode = (nextMode: 'photo' | 'manual') => {
    if (nextMode === productInputModeRef.current) return;
    productInputModeRef.current = nextMode;
    setProductInputMode(nextMode);
    setSubmitError(null);
    setJustSavedOpt(false);
    setJustSavedProduct(false);
    if (nextMode === 'manual') {
      productManualEditEpochRef.current += 1;
      setHasEstimatedDims(false);
      if (product.measurementLineage?.processingStatus === 'failed' || product.measurementLineage?.processingStatus === 'invalidated') {
        onChangeProduct({
          ...product,
          measurementLineage: undefined,
          measurementStatus: 'manual',
          measurementVariancePct: null,
        });
      }
    }
  };

  const handleSelectSaved = (id: string) => {
    const found = savedProducts.find((p) => p.id === id);
    if (!found) return;
    setJustSavedOpt(false);
    setJustSavedProduct(false);
    setHasEstimatedDims(false);
    const savedPhoto = boxPhotos[found.id] ?? null;
    const storedCapture = boxCaptureSets[found.id] ?? null;
    const hasSavedViews = Boolean(storedCapture && Object.keys(storedCapture.views).length > 0);
    const hasSavedPhoto = Boolean(found.hasPhoto && (savedPhoto ?? found.photoAssetPath ?? hasSavedViews));
    const nextMode: 'photo' | 'manual' =
      !hasSavedPhoto && found.measurementStatus === 'manual' ? 'manual' : 'photo';
    productInputModeRef.current = nextMode;
    setProductInputMode(nextMode);
    if (nextMode === 'photo' && storedCapture && Object.keys(storedCapture.views).length > 0) {
      productViewsRef.current = storedCapture.views;
      productRefSpecRef.current = storedCapture.refSpec;
      productReconstructionRef.current = storedCapture.reconstruction;
      setProductViews(storedCapture.views);
      setProductRefSpec(storedCapture.refSpec);
      setProductReconstruction(storedCapture.reconstruction);
    } else {
      productViewsRef.current = {};
      productReconstructionRef.current = null;
      setProductViews({});
      setProductReconstruction(null);
    }
    setProductPhotoUrl(savedPhoto);
    setProductPhotoValid(hasSavedPhoto);
    setDimText({
      length: found.length > 0 ? String(found.length) : '',
      width: found.width > 0 ? String(found.width) : '',
      height: found.height > 0 ? String(found.height) : '',
    });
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
    const hasActiveViews = !isManualProductMode && Object.keys(productViews).length > 0;
    const primaryViewThumb =
      productViews.front?.previewDataUrl ??
      productViews.side?.previewDataUrl ??
      productViews.top?.previewDataUrl ??
      productViews.angled?.previewDataUrl ??
      Object.values(productViews).find((v) => Boolean(v?.previewDataUrl))?.previewDataUrl ??
      null;
    const uploadedDataUrl =
      !isManualProductMode && productPhotoValid && (primaryViewThumb ?? productPhotoUrl)?.startsWith('data:image/')
        ? (primaryViewThumb ?? productPhotoUrl)!
        : null;
    const presetAssetPath = isManualProductMode
      ? undefined
      : uploadedDataUrl
        ? undefined
        : productPhotoValid
          ? (product.photoAssetPath ?? undefined)
          : undefined;
    const hasAnyPhoto = !isManualProductMode && Boolean(uploadedDataUrl || presetAssetPath);
    const nextCaptureSet: PersistedBoxCaptureSet | null = hasActiveViews
      ? {
          boxId: id,
          refSpec: productRefSpec,
          views: productViews,
          reconstruction: productReconstruction,
          updatedAt: now,
        }
      : null;

    const savedPayload: SavedProduct = {
      ...product,
      id,
      hasPhoto: hasAnyPhoto,
      ...(presetAssetPath ? { photoAssetPath: presetAssetPath } : { photoAssetPath: undefined }),
      ...(isManualProductMode
        ? {
            measurementLineage: undefined,
            measurementStatus: 'manual' as const,
            measurementVariancePct: null,
          }
        : {
            measurementStatus: product.measurementStatus ?? (hasAnyPhoto ? 'estimated' : 'manual'),
          }),
      preferredBaselineBoxId: baselineBoxId,
      defaultOrderQty: Math.max(1, orderQty),
      updatedAt: now,
    };

    onSaveProduct(
      savedPayload,
      isManualProductMode ? null : (uploadedDataUrl ?? (presetAssetPath ? undefined : null)),
      nextCaptureSet
    );
    setHasEstimatedDims(false);
    setJustSavedProduct(true);
  };

  const handleOneClickOptimize = () => {
    if (isCalculating || isCalculatingRef.current) return;
    if (isAnalyzingPhotos) {
      setSubmitError('Photo calibration is still analyzing. Wait a moment before optimizing.');
      return;
    }
    if (
      !isManualProductMode &&
      (isProductPhotoRejected ||
        (productLineageBroken &&
          !isProductPartialOneView &&
          !(isProductCalibrationMissingOnly && validateProduct(productRef.current).length === 0)) ||
        (hasActiveProductViews &&
          !isProductPartialOneView &&
          !(isProductCalibrationMissingOnly && validateProduct(productRef.current).length === 0) &&
          (!productPhotoValid || !productReconstruction?.dimensionsCm)))
    ) {
      setSubmitError(
        isProductPhotoRejected && productPhotoError
          ? productPhotoError
          : isProductCalibrationMissingOnly
            ? stageBIncompleteProductView?.rejectedReason &&
              stageBIncompleteProductView.rejectedReason !== 'missing-reference'
              ? 'Photo accepted. Upload another clear angle above or enter Product Length, Width, and Height manually below.'
              : 'Photo accepted, but physical scale is missing. Add a known-size reference above or enter Product Length, Width, and Height manually below.'
            : 'Complete or replace invalid product photos above before optimizing.'
      );
      return;
    }
    if (isBoxDraftBrokenOrPending) {
      setSubmitError(
        boxUploadRejected
          ? 'Replace or remove the invalid box upload image, or switch Box Details to Manual Dimensions.'
          : boxPipelineState.pendingConfirm
            ? 'Box images updated — click "Save Box Changes" in Step 2 before optimizing.'
            : 'Complete or fix box photo calibration in Step 2, or enter Internal Box Dimensions manually.'
      );
      return;
    }

    const rawProduct = productRef.current;
    const latestProduct: ProductSpec = isManualProductMode
      ? {
          ...rawProduct,
          measurementLineage: undefined,
          measurementStatus: 'manual',
          measurementVariancePct: null,
        }
      : rawProduct;
    const productErrors = validateProduct(latestProduct);
    if (productErrors.length > 0) {
      setSubmitError(productErrors[0]);
      return;
    }

    if (!isManualProductMode && hasEstimatedDims) {
      setHasEstimatedDims(false);
    }

    let boxesToOptimize = activeBoxes;
    let allBoxesForRun = boxes;
    if (boxesToOptimize.length === 0 && commitBoxDraftRef.current) {
      const committedDraft = commitBoxDraftRef.current();
      if (committedDraft) {
        boxesToOptimize = [committedDraft];
        allBoxesForRun = boxes.some((b) => b.id === committedDraft.id)
          ? boxes.map((b) => (b.id === committedDraft.id ? committedDraft : b))
          : [committedDraft, ...boxes];
      }
    }

    if (boxesToOptimize.length === 0) {
      setSubmitError(
        boxUploadValid
          ? 'Click "Confirm & Save Box" in Step 2 to add your measured box to Available Boxes before optimizing.'
          : boxes.length === 0
            ? 'Box dimensions are missing. Add or confirm a box in Step 2 before optimizing.'
            : 'Select at least one available box in Step 2 before optimizing.'
      );
      return;
    }

    let workflowCheck: ReturnType<typeof evaluatePackagingWorkflow>;
    let computedBatch: BatchOptimizationResult | null = null;
    const runSignature = buildInputSignature(
      latestProduct,
      boxesToOptimize,
      baselineBoxId,
      orderQty,
      settings
    );
    try {
      workflowCheck = evaluatePackagingWorkflow(
        latestProduct,
        boxesToOptimize,
        allBoxesForRun,
        settings,
        baselineBoxId || null,
        orderQty
      );

      if (!workflowCheck.ready) {
        setSubmitError(workflowCheck.errorMessage ?? 'Please fix product or box inputs.');
        resultSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        return;
      }

      const safeQty = Math.max(1, orderQty);
      computedBatch = computeBatchSummary(
        workflowCheck.optimization,
        safeQty,
        latestProduct,
        boxesToOptimize
      );
    } catch (err) {
      setSubmitError(
        err instanceof Error ? err.message : 'Unable to run packaging optimization. Check your inputs.'
      );
      isCalculatingRef.current = false;
      setIsCalculating(false);
      return;
    }

    setSubmitError(null);
    setJustSavedOpt(false);
    isCalculatingRef.current = true;
    setIsCalculating(true);

    if (calcTimerRef.current !== null) {
      window.clearTimeout(calcTimerRef.current);
    }

    calcTimerRef.current = window.setTimeout(() => {
      try {
        setSubmittedRun((prev) => ({
          runId: (prev?.runId ?? 0) + 1,
          signature: runSignature,
          result: workflowCheck.optimization,
          repeatBatch: computedBatch,
        }));
        resultSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      } finally {
        isCalculatingRef.current = false;
        setIsCalculating(false);
        calcTimerRef.current = null;
      }
    }, 180);
  };

  const toggleAvailableBox = (id: string) => {
    setJustSavedOpt(false);
    setSubmitError(null);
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
            onClick={() => {
              setSubmitError(null);
              if (!editingQuickBoxId) {
                setBoxUploadRejected(false);
                setBoxPipelineState({
                  targetBoxId: null,
                  hasActiveViews: false,
                  valid: false,
                  rejected: false,
                  pendingConfirm: false,
                  isDemo: false,
                  reconstruction: null,
                });
              }
              onChangeSubTab('single');
            }}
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
          boxCaptureSets={boxCaptureSets}
          photoStorageError={photoStorageError}
          onSaveBox={(savedBox, photoUrl, captureSet) => {
            onSaveBox(savedBox, photoUrl, captureSet);
            setSelectedBoxIds((prev) => ({ ...prev, [savedBox.id]: prev[savedBox.id] !== false }));
            setSubmitError(null);
            setBoxUploadRejected(false);
            setBoxPipelineState((prev) => ({
              ...prev,
              rejected: false,
              pendingConfirm: false,
              isAnalyzing: false,
            }));
          }}
          onDeleteBox={(id) => {
            if (editingQuickBoxId === id || activeMeasuredBoxId === id) {
              setEditingQuickBoxId(null);
              setActiveMeasuredBoxId(null);
            }
            onDeleteBox(id);
          }}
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
            {/* SECTION 1 — PRODUCT DETAILS (PHOTO UPLOAD OR MANUAL ENTRY) */}
            <section
              aria-label="Upload Product Photo"
              className="bg-[var(--bg-surface)] rounded-xl border border-[var(--border-default)] p-4 shadow-xs space-y-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-base font-semibold text-[var(--text-primary)]">
                    Product Details
                  </h2>
                  <p className="text-xs text-[var(--text-secondary)]">
                    {isManualProductMode
                      ? 'Manual Dimensions → Confirmation → Best Box'
                      : 'Product Photos → Calibration → Product Dimensions'}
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
                    setDimText({ length: '', width: '', height: '' });
                    setOrderQty(1);
                    handleClearProductPhoto();
                    onNewBlankProduct();
                  }}
                  className="text-xs font-medium text-[var(--brand-text)] hover:underline cursor-pointer shrink-0"
                >
                  Clear
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div
                  role="group"
                  aria-label="Product input method"
                  className="inline-flex w-full sm:w-auto rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface-subtle)] p-0.5"
                >
                  <button
                    type="button"
                    aria-pressed={productInputMode === 'photo'}
                    onClick={() => handleSwitchProductMode('photo')}
                    className={`flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                      productInputMode === 'photo'
                        ? 'bg-[var(--bg-surface)] text-[var(--brand-text)] font-semibold shadow-xs'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <Camera className="w-3.5 h-3.5 shrink-0" />
                    <span>Upload Product Photo</span>
                  </button>
                  <button
                    type="button"
                    aria-pressed={productInputMode === 'manual'}
                    onClick={() => handleSwitchProductMode('manual')}
                    className={`flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                      productInputMode === 'manual'
                        ? 'bg-[var(--bg-surface)] text-[var(--brand-text)] font-semibold shadow-xs'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <Pencil className="w-3.5 h-3.5 shrink-0" />
                    <span>Manual Dimensions</span>
                  </button>
                </div>
                <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                  {!isManualProductMode && product.measurementStatus === 'verified'
                    ? 'Source: Photo (Verified)'
                    : !isManualProductMode && product.measurementStatus === 'estimated'
                      ? 'Source: Photo (Estimated)'
                      : !isManualProductMode && hasActiveProductViews
                        ? 'Source: Photo + Manual'
                        : 'Source: Manual (User-entered)'}
                </span>
              </div>

              {isManualProductMode ? (
                <div className="rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface-subtle)] px-3 py-2 text-xs text-[var(--text-secondary)] flex flex-wrap items-center justify-between gap-2">
                  <span>
                    Enter actual <strong className="text-[var(--text-primary)]">Length × Breadth × Height</strong> below. No product photo required.
                  </span>
                  {Object.keys(productViews).length > 0 && productReconstruction?.dimensionsCm && (
                    <button
                      type="button"
                      onClick={() => {
                        const d = productReconstruction.dimensionsCm!;
                        setDimText({
                          length: String(d.length),
                          width: String(d.width),
                          height: String(d.height),
                        });
                        setHasEstimatedDims(false);
                        onChangeProduct({
                          ...product,
                          length: d.length,
                          width: d.width,
                          height: d.height,
                          dimensionUnit: 'cm',
                          measurementLineage: productReconstruction.lineage,
                          measurementStatus:
                            productReconstruction.status === 'verified' ? 'verified' : 'estimated',
                          measurementVariancePct: productReconstruction.crossViewDiscrepancyPct ?? null,
                        });
                      }}
                      className="text-[11px] font-semibold text-[var(--brand-text)] hover:underline cursor-pointer"
                    >
                      Use photo size ({productReconstruction.dimensionsCm.length}×{productReconstruction.dimensionsCm.width}×{productReconstruction.dimensionsCm.height} cm)
                    </button>
                  )}
                </div>
              ) : (
                <MultiViewCaptureGrid
                  targetKind="product"
                  refSpec={productRefSpec}
                  onChangeRefSpec={handleChangeProductRefSpec}
                  views={productViews}
                  onUpdateView={handleUpdateProductView}
                  onReplaceAllViews={handleReplaceAllProductViews}
                  onRemoveView={handleRemoveProductView}
                  onBeginReplaceView={handleBeginReplaceProductView}
                  reconstruction={productReconstruction}
                  onProcessingChange={handleProductProcessingChange}
                />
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
                  <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                    {isManualProductMode
                      ? liveValidationErrors.length === 0
                        ? 'User Entered · Manual'
                        : 'Enter positive L × W × H'
                      : productReconstruction
                        ? hasEstimatedDims
                          ? 'Estimated'
                          : productReconstruction.status === 'verified'
                            ? 'Verified'
                            : isProductCalibrationMissingOnly
                              ? liveValidationErrors.length === 0
                                ? 'User Entered · Manual Confirmed'
                                : 'Needs More Information'
                              : productReconstruction.status === 'insufficient-data' &&
                                  liveValidationErrors.length > 0
                                ? 'Needs More Information'
                                : product.measurementStatus === 'manual'
                                  ? 'User Entered · Manual Confirmed'
                                  : 'Confirmed'
                        : product.measurementStatus === 'verified'
                          ? 'Photo (Verified)'
                          : product.measurementStatus === 'estimated'
                            ? 'Photo (Estimated)'
                            : 'User Entered · Manual'}
                  </span>
                </div>
                {!isManualProductMode && hasEstimatedDims && (
                  <div className="mb-1.5 rounded-md border border-[var(--amber-border)] bg-[var(--amber-bg)] px-2.5 py-1.5 text-[11px] text-[var(--amber-text)] flex flex-wrap items-center justify-between gap-2">
                    <span>Estimated dimensions from photos — review values or click Find My Best Box.</span>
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
                      value={dimText.length}
                      onChange={(e) => handleDimInputChange('length', e.target.value)}
                      className={`w-full rounded-lg border bg-[var(--bg-surface)] px-2.5 py-1.5 text-sm font-mono focus:border-[var(--brand-primary)] focus:outline-none ${
                        dimText.length.trim() !== '' && parseStrictPositiveNumber(dimText.length) === null
                          ? 'border-[var(--rose-border)]'
                          : 'border-[var(--border-strong)]'
                      }`}
                    />
                    <span className="text-[10px] text-[var(--text-secondary)] block mt-0.5">Product Length</span>
                  </div>
                  <div>
                    <input
                      type="number"
                      step="any"
                      min="0"
                      placeholder="Breadth / Width"
                      aria-label="Product width"
                      value={dimText.width}
                      onChange={(e) => handleDimInputChange('width', e.target.value)}
                      className={`w-full rounded-lg border bg-[var(--bg-surface)] px-2.5 py-1.5 text-sm font-mono focus:border-[var(--brand-primary)] focus:outline-none ${
                        dimText.width.trim() !== '' && parseStrictPositiveNumber(dimText.width) === null
                          ? 'border-[var(--rose-border)]'
                          : 'border-[var(--border-strong)]'
                      }`}
                    />
                    <span className="text-[10px] text-[var(--text-secondary)] block mt-0.5">Product Breadth / Width</span>
                  </div>
                  <div>
                    <input
                      type="number"
                      step="any"
                      min="0"
                      placeholder="Height"
                      aria-label="Product height"
                      value={dimText.height}
                      onChange={(e) => handleDimInputChange('height', e.target.value)}
                      className={`w-full rounded-lg border bg-[var(--bg-surface)] px-2.5 py-1.5 text-sm font-mono focus:border-[var(--brand-primary)] focus:outline-none ${
                        dimText.height.trim() !== '' && parseStrictPositiveNumber(dimText.height) === null
                          ? 'border-[var(--rose-border)]'
                          : 'border-[var(--border-strong)]'
                      }`}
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
                {(dimText.length.trim() !== '' && parseStrictPositiveNumber(dimText.length) === null ||
                  dimText.width.trim() !== '' && parseStrictPositiveNumber(dimText.width) === null ||
                  dimText.height.trim() !== '' && parseStrictPositiveNumber(dimText.height) === null) && (
                  <p role="alert" className="mt-1 text-[11px] text-[var(--rose-text)] font-medium">
                    Product Length, Width, and Height must be numeric values greater than zero.
                  </p>
                )}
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
                  disabled={liveValidationErrors.length > 0 || (!isManualProductMode && isProductPhotoRejected)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[var(--brand-text)] hover:underline disabled:text-[var(--text-secondary)] disabled:no-underline disabled:cursor-not-allowed cursor-pointer"
                >
                  <PackagePlus className="w-3.5 h-3.5" />
                  {justSavedProduct ? 'Saved' : 'Save product'}
                </button>
              </div>
            </section>

            {/* SECTION 2 — CARDBOARD BOX DETAILS (PHOTO UPLOAD OR MANUAL INTERNAL DIMS) */}
            <section
              ref={boxUploadSectionRef}
              aria-label="Upload Cardboard Box Photo"
              className="bg-[var(--bg-surface)] rounded-xl border border-[var(--border-default)] p-4 shadow-xs space-y-3"
            >
              <div>
                <h2 className="text-base font-semibold text-[var(--text-primary)]">
                  Cardboard Box Details
                </h2>
                <p className="text-xs text-[var(--text-secondary)]">
                  Provide usable internal box dimensions via photo upload or manual entry (separate from product above).
                </p>
              </div>

              <div className="rounded-xl border border-[var(--border-sage)] bg-[var(--bg-surface-subtle)] p-3">
                <BoxPhotoUploadCard
                  compact
                  initialBox={editingQuickBox}
                  activeTargetBoxId={activeMeasuredBoxId}
                  initialPhotoUrl={editingQuickBox ? getBoxThumb(editingQuickBox) ?? null : null}
                  initialCaptureSet={editingQuickBox ? (boxCaptureSets[editingQuickBox.id] ?? null) : null}
                  storageError={photoStorageError}
                  defaultUnit={product.dimensionUnit}
                  commitDraftRef={commitBoxDraftRef}
                  onBoxValidationChange={(valid, rejected) => {
                    setBoxUploadValid(valid);
                    setBoxUploadRejected(rejected);
                  }}
                  onPipelineStateChange={(nextState) => {
                    setBoxPipelineState(nextState);
                    const hasCriticalPhotoConflict = Boolean(nextState.rejected);
                    if (
                      nextState.hasActiveViews &&
                      (nextState.rejected || nextState.pendingConfirm || hasCriticalPhotoConflict)
                    ) {
                      setSubmittedRun(null);
                      const targetId = nextState.targetBoxId;
                      // Invalidate an existing saved box only on true photo conflict / Stage-A rejection
                      if (!nextState.isDemo && targetId && hasCriticalPhotoConflict) {
                        const existingBox = boxes.find((b) => b.id === targetId);
                        if (
                          existingBox &&
                          existingBox.measurementLineage?.processingStatus !== 'failed' &&
                          existingBox.measurementLineage?.processingStatus !== 'invalidated'
                        ) {
                          onSaveBox({
                            ...existingBox,
                            dimensionsConfirmed: false,
                            measurementLineage: nextState.reconstruction?.lineage
                              ? { ...nextState.reconstruction.lineage, targetId }
                              : {
                                  targetKind: 'box',
                                  targetId,
                                  imageSetVersion: 'invalidated',
                                  calibrationVersion: 'invalidated',
                                  reconstructionVersion: 'invalidated',
                                  measurementResultVersion: 'invalidated',
                                  processingStatus: nextState.rejected ? 'failed' : 'invalidated',
                                  reusedViewIds: [],
                                  recomputedViewIds: [],
                                  invalidatedAt: new Date().toISOString(),
                                },
                          });
                        }
                      }
                    }
                  }}
                  onStartNewBox={() => {
                    setEditingQuickBoxId(null);
                    setActiveMeasuredBoxId(null);
                    setBoxPipelineState({
                      targetBoxId: null,
                      hasActiveViews: false,
                      valid: false,
                      rejected: false,
                      pendingConfirm: false,
                      isDemo: false,
                      reconstruction: null,
                    });
                    setBoxUploadValid(false);
                    setBoxUploadRejected(false);
                  }}
                  onSaveBoxWithPhoto={(newBox, photoUrl, captureSet) => {
                    onSaveBox(newBox, photoUrl, captureSet);
                    setSelectedBoxIds((prev) => ({ ...prev, [newBox.id]: true }));
                    setSubmitError(null);
                    setActiveMeasuredBoxId(newBox.id);
                    setEditingQuickBoxId(newBox.id);
                    setBoxUploadValid(Boolean(photoUrl || captureSet || newBox.hasPhoto || newBox.dimensionsConfirmed));
                    setBoxUploadRejected(false);
                    setBoxPipelineState({
                      targetBoxId: newBox.id,
                      hasActiveViews: Boolean(captureSet && Object.keys(captureSet.views).length > 0),
                      valid: true,
                      rejected: false,
                      pendingConfirm: false,
                      isDemo: false,
                      isAnalyzing: false,
                      inputMode: newBox.hasPhoto || captureSet ? 'photo' : 'manual',
                      reconstruction: captureSet?.reconstruction ?? null,
                    });
                  }}
                  onCancel={
                    editingQuickBox
                      ? () => {
                          setEditingQuickBoxId(null);
                          setActiveMeasuredBoxId(null);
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
                            className="w-7 h-6 rounded object-cover border border-[var(--border-default)] shrink-0 bg-[var(--bg-surface-subtle)]"
                          />
                        )}
                        <span className="font-medium text-[var(--text-primary)] truncate">
                          {box.name}
                        </span>
                        <span className="shrink-0 text-[10px] px-1.5 py-0.5 rounded border border-[var(--border-default)] bg-[var(--bg-surface)] text-[var(--text-secondary)]">
                          {box.hasPhoto ? 'Photo' : 'Manual'}
                        </span>
                      </label>
                      <div className="flex items-center gap-1 shrink-0">
                        <span className="font-mono text-[11px] text-[var(--text-secondary)] mr-0.5">
                          {box.length}×{box.width}×{box.height} {box.dimensionUnit}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingQuickBoxId(box.id);
                            setActiveMeasuredBoxId(box.id);
                          }}
                          aria-label={`Edit ${box.name}`}
                          title="Edit saved box"
                          className="p-1 rounded hover:bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--brand-text)] cursor-pointer"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (activeMeasuredBoxId === box.id || editingQuickBoxId === box.id) {
                              setActiveMeasuredBoxId(null);
                              setEditingQuickBoxId(null);
                            }
                            onDeleteBox(box.id);
                          }}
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
                disabled={isCalculating || isAnalyzingPhotos}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl border border-transparent bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] disabled:bg-[var(--bg-surface-subtle)] disabled:text-[var(--text-secondary)] disabled:border-[var(--border-strong)] disabled:shadow-none disabled:cursor-not-allowed text-[var(--brand-cta-text)] py-3.5 px-5 text-base font-semibold shadow-sm transition-colors cursor-pointer"
              >
                {isCalculating ? (
                  <>
                    <Loader2 className="w-5 h-5 animate-spin" />
                    Finding Best Box...
                  </>
                ) : isAnalyzingPhotos ? (
                  <>
                    <Loader2 className="w-5 h-5 animate-spin" />
                    Analyzing Photos...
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
                      (isAnalyzingPhotos
                        ? 'Photo calibration is still analyzing. Wait a moment before optimizing.'
                        : !isManualProductMode && isProductPhotoRejected && productPhotoError
                          ? productPhotoError
                          : !isManualProductMode &&
                              hasActiveProductViews &&
                              !isProductPartialOneView &&
                              isProductCalibrationMissingOnly &&
                              liveValidationErrors.length > 0
                            ? stageBIncompleteProductView?.rejectedReason &&
                              stageBIncompleteProductView.rejectedReason !== 'missing-reference'
                              ? 'Photo accepted. Upload another clear angle above or enter Product Length, Width, and Height manually.'
                              : 'Photo accepted, but physical scale is missing. Add a known-size reference above or enter Product Length, Width, and Height manually.'
                            : !isManualProductMode &&
                                hasActiveProductViews &&
                                !isProductPartialOneView &&
                                !(isProductCalibrationMissingOnly && liveValidationErrors.length === 0) &&
                                (!productPhotoValid || !productReconstruction?.dimensionsCm)
                              ? 'Add another product angle or remove conflicting photos to compute L × W × H.'
                            : !isManualBoxMode && boxUploadRejected
                              ? 'Replace or remove the rejected box upload image before optimizing.'
                              : !isManualBoxMode && boxPipelineState.pendingConfirm
                                ? 'Box images updated — click "Save Box Changes" above before optimizing.'
                                : isBoxDraftBrokenOrPending
                                  ? 'Add another box angle, enter dimensions manually, or click "Confirm & Save Box".'
                                  : activeBoxes.length === 0
                                    ? boxUploadValid
                                      ? 'Click "Find My Best Box" or "Confirm & Save Box" above to include your box.'
                                      : 'No boxes added yet. Add and save your available shipping boxes in Step 2.'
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
                      selected · Product:{' '}
                      {!isManualProductMode && product.hasPhoto
                        ? product.measurementStatus === 'verified'
                          ? 'Photo (Verified)'
                          : product.measurementStatus === 'estimated'
                            ? 'Photo (Estimated)'
                            : 'Photo + Manual'
                        : 'Manual (User-entered)'}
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
                  className="px-3 py-1 rounded-md bg-[var(--brand-primary)] text-[var(--brand-cta-text)] font-semibold cursor-pointer"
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
                        className="w-16 h-16 rounded-lg object-cover border border-[var(--border-sage)] shrink-0 bg-[var(--bg-surface-subtle)]"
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
                        <span className="ml-2 text-[11px] text-[var(--text-secondary)]">
                          · Box source:{' '}
                          {result.recommended.box.hasPhoto
                            ? result.recommended.box.measurementStatus === 'verified'
                              ? 'Photo (Verified)'
                              : result.recommended.box.measurementStatus === 'estimated'
                                ? 'Photo (Estimated)'
                                : 'Photo + Manual'
                            : 'Manual (User-entered)'}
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
                        : 'bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-cta-text)] shadow-xs'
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
                            className="h-full rounded-full bg-[#244C70] dark:bg-[#2E5D88] transition-all"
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
                      setEditingQuickBoxId(null);
                      boxUploadSectionRef.current?.scrollIntoView({
                        behavior: 'smooth',
                        block: 'center',
                      });
                    }}
                    className="px-3 py-1.5 rounded-lg bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-cta-text)] text-xs font-semibold cursor-pointer"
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
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[var(--brand-primary)] text-[var(--brand-cta-text)] text-xs font-semibold cursor-pointer"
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
                      {result.inputAudit && (
                        <div className="sm:col-span-2 pt-1 border-t border-[var(--border-default)] font-mono text-[10px] text-[var(--text-secondary)]">
                          Input Version Trace · Product ({result.inputAudit.productDimsCm.length}×{result.inputAudit.productDimsCm.width}×{result.inputAudit.productDimsCm.height} cm):{' '}
                          {result.inputAudit.productMeasurementVersion ?? 'manual'} · Active boxes:{' '}
                          {result.inputAudit.boxes
                            .map((b) => `${b.boxName}=${b.measurementVersion ?? 'library'}`)
                            .join(', ')}
                        </div>
                      )}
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
