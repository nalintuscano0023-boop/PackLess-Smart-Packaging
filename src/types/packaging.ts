export type DimensionUnit = 'cm' | 'mm' | 'in';
export type WeightUnit = 'g' | 'kg' | 'lb';

export type MaterialType =
  | 'single-wall'
  | 'double-wall'
  | 'heavy-duty'
  | 'kraft-mailer';

export interface MaterialPreset {
  type: MaterialType;
  label: string;
  shortLabel: string;
  defaultWallThicknessMm: number;
  defaultBoardGsm: number;
  description: string;
}

export interface ProductSpec {
  name: string;
  length: number;
  width: number;
  height: number;
  dimensionUnit: DimensionUnit;
  weight: number;
  weightUnit: WeightUnit;
  fragile: boolean;
  allowRotation: boolean;
  keepUpright: boolean;
  category?: ProductCategoryId;
  hasPhoto?: boolean;
  photoAssetPath?: string;
  measurementLineage?: MeasurementLineage;
  measurementStatus?: 'verified' | 'estimated' | 'manual';
  measurementVariancePct?: number | null;
}

export type DecisionMode = 'balanced' | 'material-savings' | 'max-protection';
export type PackagingCondition = 'good' | 'fair' | 'damaged' | 'contaminated';

export interface BoxOption {
  id: string;
  name: string;
  length: number;
  width: number;
  height: number;
  dimensionUnit: DimensionUnit;
  dimensionBasis: 'internal' | 'external';
  materialType: MaterialType;
  wallThicknessMm: number;
  boardGsm: number;
  availableQty: number | null;
  isReusable?: boolean;
  condition?: PackagingCondition;
  notes?: string;
  hasPhoto?: boolean;
  dimensionsConfirmed?: boolean;
  isDemo?: boolean;
  photoAssetPath?: string;
  measurementLineage?: MeasurementLineage;
  measurementStatus?: 'verified' | 'estimated' | 'manual';
  measurementVariancePct?: number | null;
}

export interface DemoBoxPreset {
  id: string;
  label: string;
  subtitle: string;
  imagePath: string;
  box: BoxOption;
}

export type PhotoAnalysisStatus =
  | 'printed-complete'
  | 'printed-partial'
  | 'needs-confirmation';

export type DimensionSourceStatus =
  | 'verified'
  | 'estimated'
  | 'insufficient-data';

export type ImageValidationReason =
  | 'valid'
  | 'wrong-type-box'
  | 'wrong-type-product'
  | 'unrelated'
  | 'unclear'
  | 'uncertain';

export interface ImageContentValidation {
  valid: boolean;
  reason: ImageValidationReason;
  message: string | null;
}

export type CaptureViewId = 'front' | 'side' | 'top' | 'angled';

export type CalibrationReferenceType =
  | 'credit-card'
  | 'a4-sheet'
  | 'checkerboard'
  | 'ruler'
  | 'custom';

export interface CalibrationReferenceSpec {
  type: CalibrationReferenceType;
  widthCm: number;
  heightCm: number;
  label: string;
}

export type PipelineProcessingStatus =
  | 'idle'
  | 'processing'
  | 'valid'
  | 'invalidated'
  | 'failed';

export interface MeasurementLineage {
  targetKind: 'product' | 'box';
  targetId: string;
  imageSetVersion: string;
  calibrationVersion: string;
  reconstructionVersion: string;
  measurementResultVersion: string;
  processingStatus: PipelineProcessingStatus;
  reusedViewIds: CaptureViewId[];
  recomputedViewIds: CaptureViewId[];
  invalidatedAt: string | null;
}

export interface CapturedViewAnalysis {
  viewId: CaptureViewId;
  valid: boolean;
  /** Stage A: file readable, decoded, sufficient visual quality & expected object type */
  photoAccepted?: boolean;
  /** Stage B: view supports reliable physical calibration & uncropped geometry */
  measurementReliable?: boolean;
  rejectedReason:
    | ImageValidationReason
    | 'cropped'
    | 'missing-reference'
    | 'closed-interior'
    | 'perspective-tilt'
    | 'invalid-calibration'
    | null;
  errorMessage: string | null;
  previewDataUrl: string;
  foregroundPx: { width: number; height: number } | null;
  edgeClipped: boolean;
  imageQualityOk: boolean;
  calibrationDetected: {
    label: string;
    pixelsPerCm: number;
    kind: CalibrationReferenceType;
    skewPct?: number;
    solidity?: number;
    cameraCalibrated?: boolean;
  } | null;
  checkerboardDetected: boolean;
  structureState: 'open' | 'closed' | 'unknown';
  ocrRawText: string;
  parsedStamp: ParsedBoxStamp;
  categoryHint?: ProductCategoryId;
  suggestedName?: string;
  suggestedFragile?: boolean;
  suggestedKeepUpright?: boolean;
  matchedSpec?: {
    name: string;
    lengthCm: number;
    widthCm: number;
    heightCm: number;
    source: 'verified-model' | 'printed-spec';
    dimensionBasis?: 'internal' | 'external';
  } | null;
  imageFingerprint?: string;
  calibrationInputFingerprint?: string;
  calibrationVersion?: string;
  rawPixelsPerCmBase?: number | null;
  rawMarkerKind?: CalibrationReferenceType | null;
  rawMarkerRectSpanPx?: number | null;
  isDemoExample?: boolean;
  viewIdentificationSummary?: string;
  detectedViewRole?: CaptureViewId;
  detectedViewLabel?: string;
  measuredPlaneCm?: { widthCm: number; heightCm: number } | null;
}

export interface MultiViewReconstructionResult {
  status: DimensionSourceStatus;
  /** Stage A: accepted uploaded images even when Stage B lacks sufficient measurement data */
  photoAccepted?: boolean;
  stageAMessage?: string;
  dimensionsCm: { length: number; width: number; height: number } | null;
  partialDimensionsCm?: {
    axis1Cm: number;
    axis2Cm: number;
    axis3Cm: number | null;
    note: string;
  } | null;
  isInternalBox: boolean;
  wallDeductionMm: number;
  crossViewDiscrepancyPct: number | null;
  cameraCalibrated: boolean;
  summaryMessage: string;
  cautionMessage: string;
  missingViews: CaptureViewId[];
  lineage?: MeasurementLineage;
}

export interface PersistedBoxCaptureSet {
  boxId: string;
  refSpec: CalibrationReferenceSpec;
  views: Partial<Record<CaptureViewId, CapturedViewAnalysis>>;
  reconstruction: MultiViewReconstructionResult | null;
  updatedAt: string;
}

export interface ParsedBoxStamp {
  length: number | null;
  width: number | null;
  height: number | null;
  unit: DimensionUnit | null;
  dimensionBasisHint: 'internal' | 'external' | null;
  materialHint: MaterialType | null;
  reusableHint: boolean;
  fragileHint: boolean;
  matchedText: string | null;
  missingFields: Array<'length' | 'width' | 'height' | 'unit'>;
  confidence: 'high' | 'partial' | 'manual-needed';
  detectedFieldsCount: number;
}

export type ProductCategoryId =
  | 'footwear'
  | 'drinkware'
  | 'glassware-ceramics'
  | 'electronics'
  | 'apparel'
  | 'books-media'
  | 'cosmetics'
  | 'general';

export type ProductMeasurementMethod =
  | 'saved-library'
  | 'printed-spec'
  | 'verified-model'
  | 'calibrated-dual-view'
  | 'calibrated-single-view'
  | 'insufficient-data';

export type BoxMeasurementMethod =
  | 'printed-internal'
  | 'printed-external-converted'
  | 'calibrated-dual-view'
  | 'calibrated-single-view'
  | 'insufficient-data';

export interface ProductPhotoSuggestion {
  category: ProductCategoryId;
  categoryLabel: string;
  suggestedName: string;
  suggestedFragile: boolean;
  suggestedKeepUpright: boolean;
  dimensionStatus: DimensionSourceStatus;
  measurementMethod: ProductMeasurementMethod;
  estimatedDimensions: {
    length: number;
    width: number;
    height: number;
    unit: DimensionUnit;
  } | null;
  calibratedPartialAxes: {
    lengthCm: number;
    heightCm: number;
    depthCm: number | null;
    pixelsPerCm: number;
    sourceLabel: string;
  } | null;
  foregroundPx: { width: number; height: number } | null;
  calibrationDetected: { label: string; pixelsPerCm: number } | null;
  shapeAspectRatio: number | null;
  imageQualityOk: boolean;
  qualityIssue: string | null;
  confidenceNote: string;
  dimensionsWarning: string;
  previewDataUrl: string;
  ocrRawText: string;
  printedDims: ParsedBoxStamp | null;
  matchedSavedProduct: SavedProduct | null;
  aspectHint: string | null;
  imageValidation: ImageContentValidation;
}

export interface BoxPhotoAnalysisResult {
  status: PhotoAnalysisStatus;
  dimensionStatus: DimensionSourceStatus;
  measurementMethod: BoxMeasurementMethod;
  structureState: 'open' | 'closed' | 'unknown';
  shapeAspectRatio: number | null;
  foregroundPx: { width: number; height: number } | null;
  calibrationDetected: { label: string; pixelsPerCm: number } | null;
  estimatedInternalDims: {
    length: number;
    width: number;
    height: number;
    unit: DimensionUnit;
    wallDeductionMm: number;
  } | null;
  calibratedPartialAxes: {
    lengthCm: number;
    heightCm: number;
    depthCm: number | null;
    pixelsPerCm: number;
    wallDeductionMm: number;
    sourceLabel: string;
  } | null;
  imageQualityOk: boolean;
  qualityIssue: string | null;
  imageValidation: ImageContentValidation;
  previewDataUrl: string;
  imageWidthPx: number;
  imageHeightPx: number;
  compressedBytes: number;
  boxShapeDetected: boolean;
  cardboardToneDetected: boolean;
  aspectHint: string | null;
  ocrSupported: boolean;
  ocrRawText: string;
  parsed: ParsedBoxStamp;
  summaryMessage: string;
  cautionMessage: string;
}

export interface SavedProduct extends ProductSpec {
  id: string;
  preferredBaselineBoxId: string;
  defaultOrderQty: number;
  updatedAt: string;
}

export interface UserPreferences {
  defaultDimensionUnit: DimensionUnit;
  defaultWeightUnit: WeightUnit;
  defaultDecisionMode: DecisionMode;
}

export type OptimizationObjective = 'surface-area' | 'cardboard-mass';

export interface OptimizationSettings {
  decisionMode: DecisionMode;
  preferReusable: boolean;
  nonFragileClearanceMm: number;
  fragileClearanceMm: number;
  optimizeBy: OptimizationObjective;
  ignoreOutOfStock: boolean;
}

export interface DimensionsMm {
  length: number;
  width: number;
  height: number;
}

export interface OrientedProduct {
  dimsMm: DimensionsMm;
  orientationLabel: string;
  wasRotated: boolean;
  axesMapping: [string, string, string];
}

export interface BoxEvaluation {
  box: BoxOption;
  internalMm: DimensionsMm;
  externalMm: DimensionsMm;
  internalVolumeCm3: number;
  externalVolumeCm3: number;
  externalSurfaceAreaCm2: number;
  estimatedCardboardMassG: number;
  status: 'recommended' | 'suitable' | 'rejected';
  rejectionReason?: string;
  bestOrientation?: OrientedProduct;
  totalSlackMm?: DimensionsMm;
  sideClearanceMm?: DimensionsMm;
  emptyVoidVolumeCm3?: number;
  cushioningVolumeCm3?: number;
  unfilledVoidVolumeCm3?: number;
  spaceUtilizationPct?: number;
  packedUtilizationPct?: number;
  closestDeficitMm?: number;
  warnings: string[];
}

export interface OptimizationComparison {
  baselineEval: BoxEvaluation;
  recommendedEval: BoxEvaluation;
  surfaceAreaSavedCm2: number;
  surfaceAreaSavedPct: number;
  cardboardMassSavedG: number;
  cardboardMassSavedPct: number;
  volumeReducedCm3: number;
  volumeReducedPct: number;
  emptySpaceReducedCm3: number;
  emptySpaceReducedPct: number;
}

export type SmartAlternativeRole =
  | 'material-efficiency'
  | 'product-protection'
  | 'available-inventory'
  | 'unsuitable-closest';

export interface SmartAlternative {
  role: SmartAlternativeRole;
  title: string;
  evaluation: BoxEvaluation;
  reason: string;
  tradeOff: string;
  isReusableMatch: boolean;
  isUnsuitable?: boolean;
}

export type SmartAlertCategory =
  | 'oversized'
  | 'no-fit'
  | 'low-clearance'
  | 'insufficient-stock'
  | 'low-stock'
  | 'unreasonable-dims'
  | 'inconsistent-data';

export interface SmartAlert {
  id: string;
  severity: 'error' | 'warning' | 'info';
  category: SmartAlertCategory;
  title: string;
  problem: string;
  correction: string;
}

export interface StructuredExplanation {
  whySelected: string;
  productFits: string;
  rotationRequired: string;
  clearanceSufficient: string;
  inventorySufficient: string;
  materialComparison: string;
  tradeOffs: string;
}

export interface AllocationDeduction {
  boxId: string;
  boxName: string;
  qty: number;
}

export interface AllocationRecord {
  id: string;
  createdAt: string;
  summary: string;
  orderCount: number;
  deductions: AllocationDeduction[];
  sourceInventory?: 'demo' | 'library';
}

export interface OptimizerInputAudit {
  productTargetId: string;
  productName: string;
  productMeasurementVersion: string | null;
  productImageSetVersion: string | null;
  productDimsCm: { length: number; width: number; height: number };
  boxes: Array<{
    boxId: string;
    boxName: string;
    measurementVersion: string | null;
    imageSetVersion: string | null;
    internalDimsMm: DimensionsMm;
  }>;
}

export interface OptimizationResult {
  valid: boolean;
  validationErrors: string[];
  productDimsMm: DimensionsMm;
  productWeightG: number;
  productVolumeCm3: number;
  requiredClearancePerSideMm: number;
  requiredEnvelopeMm: DimensionsMm;
  evaluations: BoxEvaluation[];
  recommended: BoxEvaluation | null;
  alternatives: SmartAlternative[];
  alerts: SmartAlert[];
  structuredExplanation: StructuredExplanation | null;
  baseline: BoxEvaluation | null;
  comparison: OptimizationComparison | null;
  explanation: string[];
  minimumNeededInternalMm: DimensionsMm;
  inputAudit?: OptimizerInputAudit;
}

export interface BatchItemInput {
  id: string;
  product: ProductSpec;
  baselineBoxId: string;
  orderQty: number;
}

export interface ShortageFallbackDetail {
  box: BoxEvaluation;
  qty: number;
  additionalAreaPerUnitCm2: number;
  additionalMassPerUnitG: number;
}

export interface InventoryShortageInfo {
  boxId: string;
  boxName: string;
  initialStockQty: number;
  requiredQty: number;
  availableQty: number;
  consumedQty: number;
  remainingQty: number;
  shortfallQty: number;
  unfulfilledAfterFallbackQty: number;
  alternativeBox: BoxEvaluation | null;
  additionalAreaPerUnitCm2: number;
  additionalMassPerUnitG: number;
  fallbackBoxes: ShortageFallbackDetail[];
}

export interface BatchFallbackAllocation {
  box: BoxEvaluation;
  qty: number;
}

export interface BatchBoxInventorySummary {
  boxId: string;
  boxName: string;
  initialQty: number | null;
  consumedQty: number;
  remainingQty: number | null;
  requestedAsPrimaryQty: number;
  shortfallQty: number;
}

export interface BatchItemResult {
  input: BatchItemInput;
  optimization: OptimizationResult;
  primaryBox: BoxEvaluation | null;
  fulfilledByPrimaryQty: number;
  shortfallQty: number;
  fallbackBox: BoxEvaluation | null;
  fallbackQty: number;
  fallbackAllocations: BatchFallbackAllocation[];
  unfulfilledQty: number;
  reusableUnitsUsed: number;
  newUnitsUsed: number;
  baselineAreaTotalCm2: number;
  optimizedAreaTotalCm2: number;
  baselineMassTotalG: number;
  optimizedMassTotalG: number;
  baselineVolumeTotalCm3: number;
  optimizedVolumeTotalCm3: number;
  emptyVoidReducedTotalCm3: number;
  shortage: InventoryShortageInfo | null;
}

export interface ProductGroup {
  groupId: string;
  label: string;
  boxId: string | null;
  boxName: string;
  fragile: boolean;
  isReusable: boolean;
  totalOrders: number;
  itemIds: string[];
  combinedAreaSavedCm2: number;
  combinedMassSavedG: number;
}

export interface BatchOptimizationResult {
  items: BatchItemResult[];
  groups: ProductGroup[];
  shortages: InventoryShortageInfo[];
  boxInventorySummary: BatchBoxInventorySummary[];
  totalOrders: number;
  fulfilledOrders: number;
  unfulfilledOrders: number;
  invalidItemCount: number;
  reusableUnitsUsed: number;
  newUnitsUsed: number;
  totalBaselineAreaCm2: number;
  totalOptimizedAreaCm2: number;
  areaSavedCm2: number;
  areaSavedPct: number;
  totalBaselineMassG: number;
  totalOptimizedMassG: number;
  massSavedG: number;
  massSavedPct: number;
  totalBaselineVolumeCm3: number;
  totalOptimizedVolumeCm3: number;
  volumeReducedCm3: number;
  volumeReducedPct: number;
  emptyVoidReducedCm3: number;
}

export interface SavedOptimization {
  id: string;
  createdAt: string;
  product: ProductSpec;
  settings: OptimizationSettings;
  baselineBoxId: string;
  recommendedBoxId: string;
  baselineBoxName: string;
  recommendedBoxName: string;
  productVolumeCm3: number;
  baselineSurfaceAreaCm2: number;
  recommendedSurfaceAreaCm2: number;
  baselineCardboardMassG: number;
  recommendedCardboardMassG: number;
  baselineInternalVolumeCm3: number;
  recommendedInternalVolumeCm3: number;
  surfaceAreaSavedCm2: number;
  cardboardMassSavedG: number;
  volumeReducedCm3: number;
  emptySpaceReducedCm3: number;
  explanationSummary: string;
  orderQty?: number;
  isDemo?: boolean;
}

export type AppTab = 'overview' | 'optimize' | 'impact' | 'about';
