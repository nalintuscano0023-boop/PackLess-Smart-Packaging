import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Pencil,
  Plus,
  ScanText,
  Trash2,
} from 'lucide-react';
import {
  BoxOption,
  CalibrationReferenceSpec,
  CaptureViewId,
  CapturedViewAnalysis,
  DimensionUnit,
  MaterialType,
  MultiViewReconstructionResult,
  PackagingCondition,
  PersistedBoxCaptureSet,
} from '../types/packaging';
import { MATERIAL_PRESETS, parseStrictPositiveNumber, toMm } from '../engine/units';
import {
  DEFAULT_CALIBRATION_REFERENCES,
  isStageAPhotoAccepted,
  parsePrintedBoxText,
  reprocessMeasurementViews,
} from '../engine/boxPhotoAnalyzer';
import { SECURITY_LIMITS, sanitizeText } from '../security/sanitize';
import { MultiViewCaptureGrid } from './MultiViewCaptureGrid';

export interface BoxPipelineStatus {
  targetBoxId: string | null;
  hasActiveViews: boolean;
  valid: boolean;
  rejected: boolean;
  pendingConfirm: boolean;
  isDemo: boolean;
  isAnalyzing?: boolean;
  inputMode?: 'photo' | 'manual';
  reconstruction: MultiViewReconstructionResult | null;
}

const HARD_GEO_REJECT_REASONS = new Set([
  'perspective-tilt',
  'duplicate-view',
  'cross-view-mismatch',
  'extreme-reference-scale',
]);

function isHardBoxPhotoConflict(v: CapturedViewAnalysis | undefined | null): boolean {
  if (!v || v.valid) return false;
  if (!isStageAPhotoAccepted(v)) return true;
  return Boolean(v.rejectedReason && HARD_GEO_REJECT_REASONS.has(v.rejectedReason));
}

interface BoxPhotoUploadCardProps {
  initialBox?: BoxOption | null;
  activeTargetBoxId?: string | null;
  initialPhotoUrl?: string | null;
  initialCaptureSet?: PersistedBoxCaptureSet | null;
  storageError?: string | null;
  defaultUnit?: DimensionUnit;
  compact?: boolean;
  commitDraftRef?: React.MutableRefObject<(() => BoxOption | null) | null>;
  onPhotoPresentChange?: (present: boolean) => void;
  onBoxValidationChange?: (valid: boolean, rejected: boolean) => void;
  onPipelineStateChange?: (state: BoxPipelineStatus) => void;
  onStartNewBox?: () => void;
  onSaveBoxWithPhoto: (
    box: BoxOption,
    photoDataUrl: string | null,
    captureSet?: PersistedBoxCaptureSet | null
  ) => void;
  onCancel?: () => void;
}

export const BoxPhotoUploadCard: React.FC<BoxPhotoUploadCardProps> = ({
  initialBox = null,
  activeTargetBoxId = null,
  initialPhotoUrl = null,
  initialCaptureSet = null,
  storageError = null,
  defaultUnit = 'cm',
  commitDraftRef,
  onPhotoPresentChange,
  onBoxValidationChange,
  onPipelineStateChange,
  onStartNewBox,
  onSaveBoxWithPhoto,
  onCancel,
}) => {
  const resolveInitialBoxMode = (
    box?: BoxOption | null,
    captureSet?: PersistedBoxCaptureSet | null
  ): 'photo' | 'manual' =>
    box &&
    box.measurementStatus === 'manual' &&
    !box.hasPhoto &&
    Object.keys(captureSet?.views ?? {}).length === 0
      ? 'manual'
      : 'photo';

  const [boxInputMode, setBoxInputMode] = useState<'photo' | 'manual'>(() =>
    resolveInitialBoxMode(initialBox, initialCaptureSet)
  );
  const [name, setName] = useState(initialBox?.name ?? '');
  const [length, setLength] = useState(initialBox ? String(initialBox.length) : '');
  const [width, setWidth] = useState(initialBox ? String(initialBox.width) : '');
  const [height, setHeight] = useState(initialBox ? String(initialBox.height) : '');
  const [unit, setUnit] = useState<DimensionUnit>(initialBox?.dimensionUnit ?? defaultUnit);
  const [dimensionBasis, setDimensionBasis] = useState<'internal' | 'external'>(
    initialBox?.dimensionBasis ?? 'internal'
  );
  const [materialType, setMaterialType] = useState<MaterialType>(
    initialBox?.materialType ?? 'single-wall'
  );
  const [availableQty, setAvailableQty] = useState(
    initialBox?.availableQty === null || initialBox?.availableQty === undefined
      ? ''
      : String(initialBox.availableQty)
  );
  const [isReusable, setIsReusable] = useState(Boolean(initialBox?.isReusable));
  const [condition, setCondition] = useState<PackagingCondition>(
    initialBox?.condition ?? 'good'
  );
  const [showMoreOptions, setShowMoreOptions] = useState(false);

  const [savedPhotoUrl, setSavedPhotoUrl] = useState<string | null>(
    initialPhotoUrl ?? initialBox?.photoAssetPath ?? null
  );
  const [boxRefSpec, setBoxRefSpec] = useState<CalibrationReferenceSpec>(
    initialCaptureSet?.refSpec ?? DEFAULT_CALIBRATION_REFERENCES['credit-card']
  );
  const [boxViews, setBoxViews] = useState<Partial<Record<CaptureViewId, CapturedViewAnalysis>>>(
    initialCaptureSet?.views ?? {}
  );
  const [boxReconstruction, setBoxReconstruction] = useState<MultiViewReconstructionResult | null>(
    initialCaptureSet?.reconstruction ?? null
  );
  const [wallStrengthExplicit, setWallStrengthExplicit] = useState(Boolean(initialBox));
  const [justSavedBox, setJustSavedBox] = useState(false);
  const [stampInput, setStampInput] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isBoxAnalyzing, setIsBoxAnalyzing] = useState(false);

  const boxInputModeRef = useRef<'photo' | 'manual'>(boxInputMode);
  boxInputModeRef.current = boxInputMode;
  const manualEditEpochRef = useRef(0);
  const analysisStartManualEpochRef = useRef(0);
  const boxViewsRef = useRef(boxViews);
  boxViewsRef.current = boxViews;
  const boxRefSpecRef = useRef(boxRefSpec);
  boxRefSpecRef.current = boxRefSpec;
  const boxReconstructionRef = useRef(boxReconstruction);
  boxReconstructionRef.current = boxReconstruction;
  const materialTypeRef = useRef(materialType);
  materialTypeRef.current = materialType;
  const wallStrengthExplicitRef = useRef(wallStrengthExplicit);
  wallStrengthExplicitRef.current = wallStrengthExplicit;
  const nameRef = useRef(name);
  nameRef.current = name;
  const confirmedBoxResultVersionRef = useRef<string | null>(
    initialBox?.measurementLineage?.measurementResultVersion ?? null
  );
  const prevInitialBoxIdRef = useRef<string | null>(initialBox?.id ?? null);
  const savedJustNowBoxIdRef = useRef<string | null>(null);
  const replacedActiveMeasurementRef = useRef(false);
  const getBoxPropSignature = (b: BoxOption | null): string =>
    b
      ? `${b.id}|${b.name}|${b.length}x${b.width}x${b.height}|${b.dimensionUnit}|${b.dimensionBasis}|${b.materialType}|${b.availableQty ?? 'any'}|${Boolean(b.isReusable)}|${b.condition ?? 'good'}|${b.hasPhoto ? 1 : 0}|${b.measurementStatus ?? ''}`
      : '';
  const lastSyncedBoxSigRef = useRef<string>(getBoxPropSignature(initialBox));
  const latestPipelineRef = useRef<BoxPipelineStatus>({
    targetBoxId: initialBox?.id ?? activeTargetBoxId ?? null,
    hasActiveViews: false,
    valid: boxInputMode === 'manual',
    rejected: false,
    pendingConfirm: false,
    isDemo: false,
    isAnalyzing: false,
    inputMode: boxInputMode,
    reconstruction: null,
  });

  const emitPipelineState = (next: BoxPipelineStatus) => {
    const mode = next.inputMode ?? boxInputModeRef.current;
    const merged: BoxPipelineStatus = {
      ...next,
      inputMode: mode,
      isAnalyzing: mode === 'photo' ? isBoxAnalyzing : false,
    };
    latestPipelineRef.current = merged;
    onPipelineStateChange?.(merged);
  };

  useEffect(() => {
    const mode = boxInputModeRef.current;
    const next = {
      ...latestPipelineRef.current,
      inputMode: mode,
      isAnalyzing: mode === 'photo' ? isBoxAnalyzing : false,
    };
    latestPipelineRef.current = next;
    onPipelineStateChange?.(next);
  }, [isBoxAnalyzing, boxInputMode]);

  const effectiveTargetBoxId = initialBox?.id ?? activeTargetBoxId ?? null;

  const hasStageARejectedBoxView = Object.values(boxViews).some(
    (v) => v && !isStageAPhotoAccepted(v)
  );
  const hasRejectedBoxView = Object.values(boxViews).some((v) => isHardBoxPhotoConflict(v));
  const hasStageBUnreliableBoxView =
    !hasStageARejectedBoxView &&
    Object.values(boxViews).some((v) => v && !v.valid);
  const onlyMissingBoxRef =
    Object.values(boxViews).some((v) => v && v.rejectedReason === 'missing-reference') &&
    !hasRejectedBoxView &&
    (boxReconstruction?.crossViewDiscrepancyPct ?? null) === null &&
    !boxReconstruction?.dimensionsCm &&
    !boxReconstruction?.partialDimensionsCm;
  const activeThumbUrl =
    boxViews.front?.previewDataUrl ??
    boxViews.side?.previewDataUrl ??
    boxViews.top?.previewDataUrl ??
    boxViews.angled?.previewDataUrl ??
    Object.values(boxViews).find((v) => Boolean(v?.previewDataUrl))?.previewDataUrl ??
    savedPhotoUrl;

  const handleBoxProcessingChange = (processing: boolean) => {
    if (processing) {
      analysisStartManualEpochRef.current = manualEditEpochRef.current;
    }
    setIsBoxAnalyzing(processing);
  };

  const runBoxPipeline = (
    nextRawViews: Partial<Record<CaptureViewId, CapturedViewAnalysis>>,
    nextRefSpec: CalibrationReferenceSpec,
    nextMat: MaterialType,
    nextWallExplicit: boolean,
    changedIds?: CaptureViewId[],
    options?: { replaceAll?: boolean }
  ) => {
    setJustSavedBox(false);
    const previousViews = options?.replaceAll ? {} : boxViewsRef.current;
    const previousResult = options?.replaceAll ? null : boxReconstructionRef.current;
    const { views: resolvedViews, reconstruction } = reprocessMeasurementViews({
      targetKind: 'box',
      targetId: effectiveTargetBoxId ?? 'box-draft',
      previousViews,
      nextViews: nextRawViews,
      refSpec: nextRefSpec,
      materialType: nextMat,
      establishedWallThicknessMm: nextWallExplicit
        ? MATERIAL_PRESETS[nextMat].defaultWallThicknessMm
        : null,
      previousResult,
      changedViewIds: changedIds,
    });

    boxViewsRef.current = resolvedViews;
    boxReconstructionRef.current = reconstruction;
    setBoxViews(resolvedViews);
    setBoxReconstruction(reconstruction);

    // Prevent late async photo results or mode switches from overwriting newer manual dimensions
    const blockedByManualPriority =
      boxInputModeRef.current === 'manual' ||
      manualEditEpochRef.current > analysisStartManualEpochRef.current;

    const viewList = Object.values(resolvedViews).filter((v): v is CapturedViewAnalysis => Boolean(v));
    const hasDemo = viewList.some((v) => Boolean(v.isDemoExample));
    const hadPreviousViews = Object.keys(previousViews).length > 0;
    if (viewList.length === 0) {
      if (hadPreviousViews) {
        setSavedPhotoUrl(null);
      }
      const nextSavedThumb = hadPreviousViews ? null : savedPhotoUrl;
      onPhotoPresentChange?.(Boolean(nextSavedThumb));
      const baseValid = Boolean(nextSavedThumb && initialBox?.hasPhoto);
      if (!blockedByManualPriority) {
        if (initialBox && !hadPreviousViews) {
          setLength(String(initialBox.length));
          setWidth(String(initialBox.width));
          setHeight(String(initialBox.height));
        } else if (!initialBox || previousResult?.dimensionsCm || replacedActiveMeasurementRef.current) {
          setLength('');
          setWidth('');
          setHeight('');
          if (nameRef.current.startsWith('Calibrated Box (')) {
            nameRef.current = '';
            setName('');
          }
        }
      }
      replacedActiveMeasurementRef.current = false;
      confirmedBoxResultVersionRef.current = null;
      if (boxInputModeRef.current === 'manual') {
        const manValid =
          parseStrictPositiveNumber(length) !== null &&
          parseStrictPositiveNumber(width) !== null &&
          parseStrictPositiveNumber(height) !== null;
        onBoxValidationChange?.(manValid, false);
        emitPipelineState({
          targetBoxId: effectiveTargetBoxId,
          hasActiveViews: false,
          valid: manValid,
          rejected: false,
          pendingConfirm: false,
          isDemo: false,
          inputMode: 'manual',
          reconstruction: null,
        });
        return;
      }
      onBoxValidationChange?.(baseValid, false);
      emitPipelineState({
        targetBoxId: effectiveTargetBoxId,
        hasActiveViews: false,
        valid: baseValid,
        rejected: false,
        pendingConfirm: Boolean(hadPreviousViews && effectiveTargetBoxId && previousResult?.dimensionsCm),
        isDemo: false,
        inputMode: 'photo',
        reconstruction: null,
      });
      return;
    }

    if (blockedByManualPriority) {
      const manValid =
        parseStrictPositiveNumber(length) !== null &&
        parseStrictPositiveNumber(width) !== null &&
        parseStrictPositiveNumber(height) !== null;
      if (boxInputModeRef.current === 'manual') {
        onBoxValidationChange?.(manValid, false);
        emitPipelineState({
          targetBoxId: effectiveTargetBoxId,
          hasActiveViews: false,
          valid: manValid,
          rejected: false,
          pendingConfirm: false,
          isDemo: false,
          inputMode: 'manual',
          reconstruction: null,
        });
      }
      return;
    }

    const hasStageARejected = viewList.some((v) => !isStageAPhotoAccepted(v));
    const hasHardRejected = viewList.some((v) => isHardBoxPhotoConflict(v));
    const hasStageBIncomplete =
      !hasStageARejected && !reconstruction?.dimensionsCm && !reconstruction?.partialDimensionsCm;
    const hasMissingRefOnly =
      !hasHardRejected &&
      !hasStageARejected &&
      viewList.some((v) => v.rejectedReason === 'missing-reference') &&
      (reconstruction?.crossViewDiscrepancyPct ?? null) === null;
    onPhotoPresentChange?.(!hasStageARejected);

    if (reconstruction?.dimensionsCm && !hasHardRejected) {
      const dims = reconstruction.dimensionsCm;
      setLength(String(dims.length));
      setWidth(String(dims.width));
      setHeight(String(dims.height));
      setUnit('cm');
      setDimensionBasis('internal');
      if (!nameRef.current.trim() || nameRef.current.startsWith('Calibrated Box (')) {
        const autoName = `Calibrated Box (${dims.length}×${dims.width}×${dims.height} cm)`;
        nameRef.current = autoName;
        setName(autoName);
      }
      const nextResVer = reconstruction.lineage?.measurementResultVersion ?? null;
      const needsConfirm = nextResVer !== confirmedBoxResultVersionRef.current;
      onBoxValidationChange?.(true, false);
      emitPipelineState({
        targetBoxId: effectiveTargetBoxId,
        hasActiveViews: true,
        valid: true,
        rejected: false,
        pendingConfirm: Boolean(effectiveTargetBoxId && needsConfirm),
        isDemo: hasDemo,
        inputMode: 'photo',
        reconstruction,
      });
    } else if (reconstruction?.partialDimensionsCm && !hasHardRejected) {
      const partial = reconstruction.partialDimensionsCm;
      const hadMultiViewDims = Boolean(
        previousResult?.dimensionsCm ||
          (initialBox &&
            initialBox.measurementStatus !== 'manual' &&
            manualEditEpochRef.current === analysisStartManualEpochRef.current)
      );
      setLength(String(partial.axis1Cm));
      setWidth(String(partial.axis2Cm));
      if (hadMultiViewDims) {
        setHeight('');
        confirmedBoxResultVersionRef.current = null;
      }
      setUnit('cm');
      setDimensionBasis('internal');
      if (!nameRef.current.trim() || nameRef.current.startsWith('Calibrated Box (')) {
        const autoName = `Calibrated Box (${partial.axis1Cm}×${partial.axis2Cm}×? cm)`;
        nameRef.current = autoName;
        setName(autoName);
      }
      onBoxValidationChange?.(!hadMultiViewDims, false);
      emitPipelineState({
        targetBoxId: effectiveTargetBoxId,
        hasActiveViews: true,
        valid: !hadMultiViewDims,
        rejected: false,
        pendingConfirm: Boolean(effectiveTargetBoxId && hadMultiViewDims),
        isDemo: hasDemo,
        inputMode: 'photo',
        reconstruction,
      });
    } else if (hasMissingRefOnly || hasStageBIncomplete) {
      const hadAutoDims = Boolean(
        previousResult?.dimensionsCm ||
          previousResult?.partialDimensionsCm ||
          (initialBox &&
            (initialBox.measurementStatus === 'verified' ||
              initialBox.measurementStatus === 'estimated') &&
            manualEditEpochRef.current === analysisStartManualEpochRef.current)
      );
      if (hadAutoDims || hasHardRejected) {
        setLength('');
        setWidth('');
        setHeight('');
        confirmedBoxResultVersionRef.current = null;
      }
      onBoxValidationChange?.(true, hasHardRejected);
      emitPipelineState({
        targetBoxId: effectiveTargetBoxId,
        hasActiveViews: true,
        valid: !hasHardRejected && !hadAutoDims,
        rejected: hasHardRejected,
        pendingConfirm: Boolean(effectiveTargetBoxId && (hadAutoDims || hasHardRejected)),
        isDemo: hasDemo,
        inputMode: 'photo',
        reconstruction,
      });
    } else {
      // Stage A rejected (unreadable, severe blur, or wrong image type): clear stale dims and reject cleanly
      setLength('');
      setWidth('');
      setHeight('');
      onBoxValidationChange?.(false, true);
      emitPipelineState({
        targetBoxId: effectiveTargetBoxId,
        hasActiveViews: true,
        valid: false,
        rejected: true,
        pendingConfirm: false,
        isDemo: hasDemo,
        inputMode: 'photo',
        reconstruction,
      });
    }
  };

  // Preserve saved photos/measurements after Save Box; hydrate saved capture sets & sync external edits cleanly
  useEffect(() => {
    const incomingId = initialBox?.id ?? null;
    const incomingSig = getBoxPropSignature(initialBox);

    if (incomingId && savedJustNowBoxIdRef.current === incomingId) {
      savedJustNowBoxIdRef.current = null;
      prevInitialBoxIdRef.current = incomingId;
      lastSyncedBoxSigRef.current = incomingSig;
      return;
    }

    const externalBoxModified =
      incomingId !== null &&
      incomingId === prevInitialBoxIdRef.current &&
      incomingSig !== lastSyncedBoxSigRef.current;

    if (incomingId !== null && incomingId === prevInitialBoxIdRef.current && !externalBoxModified) {
      if (Object.keys(boxViewsRef.current).length === 0) {
        const hydratedViews = initialCaptureSet?.views ?? {};
        const hydratedThumb =
          initialPhotoUrl ??
          initialBox?.photoAssetPath ??
          hydratedViews.front?.previewDataUrl ??
          hydratedViews.side?.previewDataUrl ??
          hydratedViews.top?.previewDataUrl ??
          hydratedViews.angled?.previewDataUrl ??
          null;
        if (hydratedThumb) setSavedPhotoUrl(hydratedThumb);
        if (initialCaptureSet && Object.keys(hydratedViews).length > 0) {
          setBoxRefSpec(initialCaptureSet.refSpec);
          boxRefSpecRef.current = initialCaptureSet.refSpec;
          setBoxViews(hydratedViews);
          boxViewsRef.current = hydratedViews;
          setBoxReconstruction(initialCaptureSet.reconstruction);
          boxReconstructionRef.current = initialCaptureSet.reconstruction;
          onPhotoPresentChange?.(true);
          onBoxValidationChange?.(true, false);
          emitPipelineState({
            targetBoxId: incomingId,
            hasActiveViews: true,
            valid: true,
            rejected: false,
            pendingConfirm: false,
            isDemo: false,
            reconstruction: initialCaptureSet.reconstruction,
          });
        }
      }
      return;
    }

    const nextMode = resolveInitialBoxMode(initialBox, initialCaptureSet);
    boxInputModeRef.current = nextMode;
    setBoxInputMode(nextMode);
    analysisStartManualEpochRef.current = manualEditEpochRef.current;
    prevInitialBoxIdRef.current = incomingId;
    lastSyncedBoxSigRef.current = incomingSig;
    setJustSavedBox(false);
    setName(initialBox?.name ?? '');
    nameRef.current = initialBox?.name ?? '';
    setLength(initialBox ? String(initialBox.length) : '');
    setWidth(initialBox ? String(initialBox.width) : '');
    setHeight(initialBox ? String(initialBox.height) : '');
    setUnit(initialBox?.dimensionUnit ?? defaultUnit);
    setDimensionBasis(initialBox?.dimensionBasis ?? 'internal');
    setMaterialType(initialBox?.materialType ?? 'single-wall');
    materialTypeRef.current = initialBox?.materialType ?? 'single-wall';
    setAvailableQty(
      initialBox?.availableQty === null || initialBox?.availableQty === undefined
        ? ''
        : String(initialBox.availableQty)
    );
    setIsReusable(Boolean(initialBox?.isReusable));
    setCondition(initialBox?.condition ?? 'good');

    const restoredViews = initialBox ? (initialCaptureSet?.views ?? {}) : {};
    const restoredRefSpec =
      initialBox && initialCaptureSet?.refSpec
        ? initialCaptureSet.refSpec
        : boxRefSpecRef.current;
    const restoredRec = initialBox ? (initialCaptureSet?.reconstruction ?? null) : null;
    const restoredThumb =
      initialPhotoUrl ??
      initialBox?.photoAssetPath ??
      restoredViews.front?.previewDataUrl ??
      restoredViews.side?.previewDataUrl ??
      restoredViews.top?.previewDataUrl ??
      restoredViews.angled?.previewDataUrl ??
      null;

    setSavedPhotoUrl(restoredThumb);
    boxViewsRef.current = restoredViews;
    boxRefSpecRef.current = restoredRefSpec;
    boxReconstructionRef.current = restoredRec;
    setBoxRefSpec(restoredRefSpec);
    setBoxViews(restoredViews);
    setBoxReconstruction(restoredRec);
    setWallStrengthExplicit(Boolean(initialBox));
    wallStrengthExplicitRef.current = Boolean(initialBox);
    const ver = initialBox?.measurementLineage?.measurementResultVersion ?? null;
    confirmedBoxResultVersionRef.current = ver;

    const hasRestoredViews = Object.keys(restoredViews).length > 0;
    const hasInvalidRestored =
      nextMode === 'photo' && Object.values(restoredViews).some((v) => v && !isStageAPhotoAccepted(v));
    const hasInitialValid =
      nextMode === 'manual'
        ? Boolean(initialBox && initialBox.length > 0 && initialBox.width > 0 && initialBox.height > 0)
        : Boolean(
            !hasInvalidRestored &&
              ((restoredThumb && initialBox?.hasPhoto) ||
                initialBox?.dimensionsConfirmed ||
                hasRestoredViews)
          );
    onPhotoPresentChange?.(nextMode === 'photo' ? Boolean(restoredThumb || hasRestoredViews) : false);
    onBoxValidationChange?.(hasInitialValid, hasInvalidRestored);
    emitPipelineState({
      targetBoxId: incomingId,
      hasActiveViews: nextMode === 'photo' ? hasRestoredViews : false,
      valid: hasInitialValid,
      rejected: hasInvalidRestored,
      pendingConfirm: false,
      isDemo: false,
      inputMode: nextMode,
      reconstruction: nextMode === 'photo' ? restoredRec : null,
    });
    setStampInput('');
    setErrorMsg(null);
  }, [initialBox, initialCaptureSet, initialPhotoUrl]);

  useEffect(() => {
    if (!initialBox && Object.keys(boxViewsRef.current).length === 0) {
      setUnit(defaultUnit);
    }
  }, [defaultUnit, initialBox]);

  const applyParsedStamp = (parsed: ReturnType<typeof parsePrintedBoxText>, onlyFillMissing = true) => {
    if (parsed.length !== null && (!onlyFillMissing || !length)) {
      setLength(String(parsed.length));
    }
    if (parsed.width !== null && (!onlyFillMissing || !width)) {
      setWidth(String(parsed.width));
    }
    if (parsed.height !== null && (!onlyFillMissing || !height)) {
      setHeight(String(parsed.height));
    }
    if (parsed.unit !== null) {
      setUnit(parsed.unit);
    }
    if (
      parsed.dimensionBasisHint !== null &&
      !(
        onlyFillMissing &&
        (boxReconstructionRef.current?.dimensionsCm ||
          boxReconstructionRef.current?.partialDimensionsCm)
      )
    ) {
      setDimensionBasis(parsed.dimensionBasisHint);
    }
    if (parsed.materialHint !== null) {
      setMaterialType(parsed.materialHint);
      setWallStrengthExplicit(true);
    }
    if (parsed.reusableHint) {
      setIsReusable(true);
    }
  };

  const handleReplaceAllBoxViews = (
    nextViews: Partial<Record<CaptureViewId, CapturedViewAnalysis>>
  ) => {
    setErrorMsg(null);
    analysisStartManualEpochRef.current = manualEditEpochRef.current;
    runBoxPipeline(
      nextViews,
      boxRefSpecRef.current,
      materialTypeRef.current,
      wallStrengthExplicitRef.current,
      ['front', 'side', 'top', 'angled'],
      { replaceAll: true }
    );
  };

  const handleUpdateBoxView = (viewId: CaptureViewId, result: CapturedViewAnalysis) => {
    setErrorMsg(null);
    replacedActiveMeasurementRef.current = false;
    const blockedByManual =
      boxInputModeRef.current === 'manual' ||
      manualEditEpochRef.current > analysisStartManualEpochRef.current;
    runBoxPipeline(
      { ...boxViewsRef.current, [viewId]: result },
      boxRefSpecRef.current,
      materialTypeRef.current,
      wallStrengthExplicitRef.current,
      [viewId]
    );
    if (
      !blockedByManual &&
      (!result.rejectedReason || result.rejectedReason === 'missing-reference') &&
      result.ocrRawText
    ) {
      setStampInput(result.ocrRawText);
      applyParsedStamp(result.parsedStamp, true);
    }
  };

  const handleBeginReplaceBoxView = () => {
    setErrorMsg(null);
    setJustSavedBox(false);
    if (
      boxInputModeRef.current === 'manual' ||
      manualEditEpochRef.current > analysisStartManualEpochRef.current
    ) {
      return;
    }
    replacedActiveMeasurementRef.current = Boolean(
      boxReconstructionRef.current?.dimensionsCm || boxReconstructionRef.current?.partialDimensionsCm
    );
    boxReconstructionRef.current = null;
    setBoxReconstruction(null);
    confirmedBoxResultVersionRef.current = null;
    if (!initialBox || initialBox.measurementStatus !== 'manual') {
      setLength('');
      setWidth('');
      setHeight('');
    }
  };

  const handleRemoveBoxView = (viewId: CaptureViewId) => {
    setErrorMsg(null);
    analysisStartManualEpochRef.current = manualEditEpochRef.current;
    const next = { ...boxViewsRef.current };
    delete next[viewId];
    runBoxPipeline(
      next,
      boxRefSpecRef.current,
      materialTypeRef.current,
      wallStrengthExplicitRef.current,
      [viewId]
    );
  };

  const handleChangeBoxRefSpec = (nextSpec: CalibrationReferenceSpec) => {
    boxRefSpecRef.current = nextSpec;
    setBoxRefSpec(nextSpec);
    if (Object.keys(boxViewsRef.current).length > 0) {
      analysisStartManualEpochRef.current = manualEditEpochRef.current;
      runBoxPipeline(
        boxViewsRef.current,
        nextSpec,
        materialTypeRef.current,
        wallStrengthExplicitRef.current
      );
    }
  };

  const handleApplyManualStamp = () => {
    const parsed = parsePrintedBoxText(stampInput);
    if (
      parsed.length === null &&
      parsed.width === null &&
      parsed.height === null &&
      parsed.unit === null &&
      parsed.materialHint === null
    ) {
      setErrorMsg('No box dimensions found in that text. Try a format like "30 x 20 x 15 cm".');
      return;
    }
    setErrorMsg(null);
    applyParsedStamp(parsed, false);
  };

  const parsedLength = parseStrictPositiveNumber(length);
  const parsedWidth = parseStrictPositiveNumber(width);
  const parsedHeight = parseStrictPositiveNumber(height);
  const missingLength = parsedLength === null;
  const missingWidth = parsedWidth === null;
  const missingHeight = parsedHeight === null;
  const invalidLengthText = length.trim() !== '' && parsedLength === null;
  const invalidWidthText = width.trim() !== '' && parsedWidth === null;
  const invalidHeightText = height.trim() !== '' && parsedHeight === null;

  const isManualBoxMode = boxInputMode === 'manual';

  const handleSwitchBoxMode = (nextMode: 'photo' | 'manual') => {
    if (nextMode === boxInputModeRef.current) return;
    boxInputModeRef.current = nextMode;
    setBoxInputMode(nextMode);
    setErrorMsg(null);
    setJustSavedBox(false);
    if (nextMode === 'manual') {
      manualEditEpochRef.current += 1;
      onBoxValidationChange?.(
        parsedLength !== null && parsedWidth !== null && parsedHeight !== null,
        false
      );
      emitPipelineState({
        targetBoxId: effectiveTargetBoxId,
        hasActiveViews: false,
        valid: parsedLength !== null && parsedWidth !== null && parsedHeight !== null,
        rejected: false,
        pendingConfirm: false,
        isDemo: false,
        isAnalyzing: false,
        inputMode: 'manual',
        reconstruction: null,
      });
    } else {
      const views = boxViewsRef.current;
      const rec = boxReconstructionRef.current;
      const hasViews = Object.keys(views).length > 0;
      const viewList = Object.values(views).filter((v): v is CapturedViewAnalysis => Boolean(v));
      const rejected = viewList.some((v) => isHardBoxPhotoConflict(v));
      const hasManualValid =
        parsedLength !== null && parsedWidth !== null && parsedHeight !== null && !viewList.some((v) => !isStageAPhotoAccepted(v));
      const hasResValid = Boolean(
        !rejected && ((rec?.dimensionsCm || rec?.partialDimensionsCm) || hasManualValid || (savedPhotoUrl && initialBox?.hasPhoto))
      );
      onBoxValidationChange?.(hasResValid, rejected);
      emitPipelineState({
        targetBoxId: effectiveTargetBoxId,
        hasActiveViews: hasViews,
        valid: hasResValid,
        rejected,
        pendingConfirm: Boolean(
          hasViews &&
            effectiveTargetBoxId &&
            rec?.lineage?.measurementResultVersion &&
            rec.lineage.measurementResultVersion !== confirmedBoxResultVersionRef.current
        ),
        isDemo: viewList.some((v) => Boolean(v.isDemoExample)),
        inputMode: 'photo',
        reconstruction: rec,
      });
    }
  };

  const commitValidatedBox = (opts?: { silentErrors?: boolean }): BoxOption | null => {
    if (!isManualBoxMode) {
      if (isBoxAnalyzing) {
        if (!opts?.silentErrors) {
          setErrorMsg('Box photo analysis is still running — wait a moment before saving.');
        }
        return null;
      }
      if (hasStageARejectedBoxView) {
        if (!opts?.silentErrors) {
          setErrorMsg('Replace or remove the rejected box view photo before saving.');
        }
        return null;
      }
    }

    const l = parsedLength;
    const w = parsedWidth;
    const h = parsedHeight;
    const qtyTrim = availableQty.trim();
    const qtyNum = qtyTrim === '' ? null : Number(qtyTrim);

    if (l === null || w === null || h === null) {
      if (!opts?.silentErrors) {
        setErrorMsg(
          'Enter valid numeric internal Length, Width, and Height (all greater than 0).'
        );
      }
      return null;
    }
    if ([l, w, h].some((v) => toMm(v, unit) > SECURITY_LIMITS.MAX_DIM_MM)) {
      if (!opts?.silentErrors) {
        setErrorMsg('Each box dimension must be 10 meters or smaller.');
      }
      return null;
    }
    if (
      qtyNum !== null &&
      (!Number.isFinite(qtyNum) || !Number.isInteger(qtyNum) || qtyNum < 0 || qtyNum > SECURITY_LIMITS.MAX_QUANTITY)
    ) {
      if (!opts?.silentErrors) {
        setErrorMsg(`Stock quantity must be a whole number between 0 and ${SECURITY_LIMITS.MAX_QUANTITY.toLocaleString()}.`);
      }
      return null;
    }
    const qty = qtyNum;

    const preset = MATERIAL_PRESETS[materialType];
    const cleanName =
      sanitizeText(name, SECURITY_LIMITS.MAX_NAME_LENGTH) ||
      `Box ${l}×${w}×${h} ${unit}`;

    const boxId = initialBox?.id ?? activeTargetBoxId ?? `box-${Date.now()}`;
    const hasActivePhotos = !isManualBoxMode && Object.keys(boxViews).length > 0;
    const resolvedLineage =
      hasActivePhotos && boxReconstruction?.lineage && !hasRejectedBoxView
        ? {
            ...boxReconstruction.lineage,
            targetId: boxId,
            ...(boxReconstruction.dimensionsCm ? {} : { processingStatus: 'valid' as const }),
          }
        : undefined;

    const dimsMatchReconstruction = Boolean(
      !isManualBoxMode &&
        boxReconstruction?.dimensionsCm &&
        !hasRejectedBoxView &&
        unit === 'cm' &&
        Math.abs(l - boxReconstruction.dimensionsCm.length) < 0.05 &&
        Math.abs(w - boxReconstruction.dimensionsCm.width) < 0.05 &&
        Math.abs(h - boxReconstruction.dimensionsCm.height) < 0.05
    );
    const boxMeasurementStatus: BoxOption['measurementStatus'] = dimsMatchReconstruction
      ? boxReconstruction?.status === 'verified'
        ? 'verified'
        : 'estimated'
      : 'manual';

    const effectivePhotoUrl = isManualBoxMode ? null : activeThumbUrl;

    const box: BoxOption = {
      id: boxId,
      name: cleanName,
      length: l,
      width: w,
      height: h,
      dimensionUnit: unit,
      dimensionBasis,
      materialType,
      wallThicknessMm: initialBox?.wallThicknessMm ?? preset.defaultWallThicknessMm,
      boardGsm: initialBox?.boardGsm ?? preset.defaultBoardGsm,
      availableQty: qty,
      isReusable,
      condition,
      notes: initialBox?.notes,
      hasPhoto: Boolean(effectivePhotoUrl) && !hasStageARejectedBoxView,
      dimensionsConfirmed: true,
      measurementStatus: boxMeasurementStatus,
      measurementVariancePct:
        boxMeasurementStatus === 'estimated'
          ? boxReconstruction?.crossViewDiscrepancyPct ?? null
          : null,
      ...(!isManualBoxMode && initialBox?.photoAssetPath
        ? { photoAssetPath: initialBox.photoAssetPath }
        : {}),
      ...(resolvedLineage && (dimsMatchReconstruction || !hasStageBUnreliableBoxView)
        ? { measurementLineage: resolvedLineage }
        : {}),
    };

    const nextCaptureSet: PersistedBoxCaptureSet | null = hasActivePhotos
      ? {
          boxId,
          refSpec: boxRefSpec,
          views: boxViews,
          reconstruction: boxReconstruction,
          updatedAt: new Date().toISOString(),
        }
      : null;

    const nextVer = resolvedLineage?.measurementResultVersion ?? null;
    savedJustNowBoxIdRef.current = boxId;
    prevInitialBoxIdRef.current = boxId;
    lastSyncedBoxSigRef.current = getBoxPropSignature(box);
    confirmedBoxResultVersionRef.current = nextVer;
    if (effectivePhotoUrl) {
      setSavedPhotoUrl(effectivePhotoUrl);
    } else if (isManualBoxMode) {
      setSavedPhotoUrl(null);
    }
    setErrorMsg(null);
    setJustSavedBox(true);
    onBoxValidationChange?.(isManualBoxMode ? true : Boolean(effectivePhotoUrl || l > 0), false);
    emitPipelineState({
      targetBoxId: boxId,
      hasActiveViews: hasActivePhotos,
      valid: true,
      rejected: false,
      pendingConfirm: false,
      isDemo: false,
      isAnalyzing: false,
      inputMode: boxInputMode,
      reconstruction: isManualBoxMode ? null : boxReconstruction,
    });
    onSaveBoxWithPhoto(box, effectivePhotoUrl, nextCaptureSet);
    return box;
  };

  if (commitDraftRef) {
    commitDraftRef.current = () => {
      // Only auto-commit an unsaved new draft box (never bypass explicit Save Box Changes while editing an existing box)
      if (effectiveTargetBoxId) return null;
      return commitValidatedBox({ silentErrors: true });
    };
  }

  const handleConfirmSave = (e: React.FormEvent) => {
    e.preventDefault();
    commitValidatedBox();
  };

  const handleManualDimChange = (axis: 'length' | 'width' | 'height', value: string) => {
    manualEditEpochRef.current += 1;
    if (axis === 'length') setLength(value);
    else if (axis === 'width') setWidth(value);
    else setHeight(value);
    setJustSavedBox(false);
    setErrorMsg(null);
    const nextL = parseStrictPositiveNumber(axis === 'length' ? value : length);
    const nextW = parseStrictPositiveNumber(axis === 'width' ? value : width);
    const nextH = parseStrictPositiveNumber(axis === 'height' ? value : height);
    const manualReady = nextL !== null && nextW !== null && nextH !== null;
    if (!hasStageARejectedBoxView) {
      onBoxValidationChange?.(manualReady, false);
      emitPipelineState({
        targetBoxId: effectiveTargetBoxId,
        hasActiveViews: !isManualBoxMode && Object.keys(boxViewsRef.current).length > 0,
        valid: manualReady,
        rejected: false,
        pendingConfirm: Boolean(effectiveTargetBoxId),
        isDemo: false,
        isAnalyzing: false,
        inputMode: boxInputModeRef.current,
        reconstruction: isManualBoxMode ? null : boxReconstructionRef.current,
      });
    }
  };

  const detectedBadge = (fieldValue: string) => {
    const parsedVal = parseStrictPositiveNumber(fieldValue);
    if (isManualBoxMode || !boxReconstruction) {
      return parsedVal !== null ? (
        <span className="ml-1 text-[10px] font-medium text-[var(--text-secondary)]">User Entered</span>
      ) : null;
    }
    const matchesRec =
      boxReconstruction.dimensionsCm &&
      parsedVal !== null &&
      unit === 'cm' &&
      (Math.abs(parsedVal - boxReconstruction.dimensionsCm.length) < 0.05 ||
        Math.abs(parsedVal - boxReconstruction.dimensionsCm.width) < 0.05 ||
        Math.abs(parsedVal - boxReconstruction.dimensionsCm.height) < 0.05);
    if (boxReconstruction.status === 'verified' && parsedVal !== null && matchesRec) {
      return <span className="ml-1 text-[10px] font-semibold text-[var(--brand-text)]">Verified</span>;
    }
    if (
      (boxReconstruction.status === 'estimated' || boxReconstruction.partialDimensionsCm) &&
      parsedVal !== null
    ) {
      return <span className="ml-1 text-[10px] font-semibold text-[var(--amber-text)]">Estimated</span>;
    }
    if (onlyMissingBoxRef && parsedVal === null) {
      return <span className="ml-1 text-[10px] font-semibold text-[var(--amber-text)]">User Entered</span>;
    }
    return parsedVal !== null ? (
      <span className="ml-1 text-[10px] font-medium text-[var(--text-secondary)]">User Entered</span>
    ) : (
      <span className="ml-1 text-[10px] font-semibold text-[var(--amber-text)]">Needs More Information</span>
    );
  };

  const dimsMatchCurrentPhoto = Boolean(
    !isManualBoxMode &&
      boxReconstruction?.dimensionsCm &&
      parsedLength !== null &&
      parsedWidth !== null &&
      parsedHeight !== null &&
      unit === 'cm' &&
      Math.abs(parsedLength - boxReconstruction.dimensionsCm.length) < 0.05 &&
      Math.abs(parsedWidth - boxReconstruction.dimensionsCm.width) < 0.05 &&
      Math.abs(parsedHeight - boxReconstruction.dimensionsCm.height) < 0.05
  );
  const boxSourceLabel = dimsMatchCurrentPhoto
    ? boxReconstruction?.status === 'verified'
      ? 'Source: Photo (Verified)'
      : 'Source: Photo (Estimated)'
    : !isManualBoxMode && Object.keys(boxViews).length > 0 && (parsedLength !== null || parsedWidth !== null || parsedHeight !== null)
      ? 'Source: Photo + Manual'
      : 'Source: Manual (User-entered)';
  // Allow manual dimension confirmation whenever uploaded photos passed Stage A
  const submitBlocked =
    (!isManualBoxMode && (isBoxAnalyzing || hasStageARejectedBoxView)) ||
    missingLength ||
    missingWidth ||
    missingHeight;

  return (
    <form onSubmit={handleConfirmSave} className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          role="group"
          aria-label="Cardboard box input method"
          className="inline-flex w-full sm:w-auto rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface)] p-0.5"
        >
          <button
            type="button"
            aria-pressed={boxInputMode === 'photo'}
            onClick={() => handleSwitchBoxMode('photo')}
            className={`flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
              boxInputMode === 'photo'
                ? 'bg-[var(--bg-sage)] text-[var(--brand-text)] font-semibold shadow-xs'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Camera className="w-3.5 h-3.5 shrink-0" />
            <span>Upload Cardboard Box Photo</span>
          </button>
          <button
            type="button"
            aria-pressed={boxInputMode === 'manual'}
            onClick={() => handleSwitchBoxMode('manual')}
            className={`flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
              boxInputMode === 'manual'
                ? 'bg-[var(--bg-sage)] text-[var(--brand-text)] font-semibold shadow-xs'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Pencil className="w-3.5 h-3.5 shrink-0" />
            <span>Manual Dimensions</span>
          </button>
        </div>
        <span className="text-[11px] font-medium text-[var(--text-secondary)]">
          {boxSourceLabel}
        </span>
      </div>

      {boxInputMode === 'manual' ? (
        <div className="rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface)] px-3 py-2 text-xs text-[var(--text-secondary)] flex flex-wrap items-center justify-between gap-2">
          <span>
            Enter usable <strong className="text-[var(--text-primary)]">internal</strong> box dimensions (inside packing space). No box photo required.
          </span>
          {Object.keys(boxViews).length > 0 && boxReconstruction?.dimensionsCm && (
            <button
              type="button"
              onClick={() => {
                const d = boxReconstruction.dimensionsCm!;
                setLength(String(d.length));
                setWidth(String(d.width));
                setHeight(String(d.height));
                setUnit('cm');
                setDimensionBasis('internal');
                setJustSavedBox(false);
              }}
              className="text-[11px] font-semibold text-[var(--brand-text)] hover:underline cursor-pointer"
            >
              Use photo size ({boxReconstruction.dimensionsCm.length}×{boxReconstruction.dimensionsCm.width}×{boxReconstruction.dimensionsCm.height} cm)
            </button>
          )}
        </div>
      ) : (
        <>
          <div className="flex items-center justify-between text-[11px] font-medium text-[var(--brand-text)]">
            <span>Box Photos → Calibration → Internal Box Dimensions</span>
          </div>

          {savedPhotoUrl && Object.keys(boxViews).length === 0 && (
            <div className="rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface)] p-2.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <img
                  src={savedPhotoUrl}
                  alt="Saved packaging box preview"
                  className="w-12 h-10 object-cover rounded border border-[var(--border-default)] shrink-0"
                />
                <span className="text-xs text-[var(--text-secondary)] truncate">
                  Saved box image ready · Capture views below to re-measure.
                </span>
              </div>
              <button
                type="button"
                onClick={() => setSavedPhotoUrl(null)}
                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[var(--rose-border)] bg-[var(--rose-bg)] text-[11px] font-medium text-[var(--rose-text)] cursor-pointer shrink-0"
              >
                <Trash2 className="w-3 h-3" /> Remove
              </button>
            </div>
          )}

          <MultiViewCaptureGrid
            targetKind="box"
            refSpec={boxRefSpec}
            onChangeRefSpec={handleChangeBoxRefSpec}
            views={boxViews}
            onUpdateView={handleUpdateBoxView}
            onReplaceAllViews={handleReplaceAllBoxViews}
            onRemoveView={handleRemoveBoxView}
            onBeginReplaceView={handleBeginReplaceBoxView}
            reconstruction={boxReconstruction}
            onProcessingChange={handleBoxProcessingChange}
          />

          <div className="flex flex-col sm:flex-row gap-1.5 items-stretch sm:items-center pt-1">
            <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)] shrink-0">
              <ScanText className="w-3.5 h-3.5 text-[var(--brand-text)]" />
              <span>Box stamp text (optional):</span>
            </div>
            <div className="flex flex-1 gap-1.5">
              <input
                type="text"
                maxLength={120}
                value={stampInput}
                onChange={(e) => setStampInput(e.target.value)}
                placeholder='e.g., "30 x 20 x 15 cm"'
                className="flex-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs focus:border-[var(--brand-primary)] focus:outline-none"
              />
              <button
                type="button"
                onClick={handleApplyManualStamp}
                disabled={!stampInput.trim()}
                className="px-2.5 py-1 rounded-md border border-[var(--border-default)] bg-[var(--bg-surface)] hover:bg-[var(--bg-sage)] disabled:bg-[var(--bg-surface-subtle)] disabled:text-[var(--text-secondary)] disabled:cursor-not-allowed text-xs font-semibold text-[var(--brand-text)] cursor-pointer shrink-0"
              >
                Extract
              </button>
            </div>
          </div>
        </>
      )}

      {/* Simple Dimension Confirmation Fields */}
      <div className="space-y-3">
        <div>
          <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
            Box Name
          </label>
          <input
            type="text"
            maxLength={SECURITY_LIMITS.MAX_NAME_LENGTH}
            value={name}
            onChange={(e) => {
              const val = e.target.value;
              nameRef.current = val;
              setName(val);
              setJustSavedBox(false);
            }}
            placeholder="e.g., Medium Brown Box"
            className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-sm focus:border-[var(--brand-primary)] focus:outline-none"
          />
        </div>

        <div>
          <div className="flex items-center justify-between mb-1">
            <span className="text-xs font-medium text-[var(--text-secondary)]">
              {dimensionBasis === 'internal'
                ? isManualBoxMode
                  ? 'Internal Box Dimensions (cm / mm / in)'
                  : 'Confirm Internal Box Dimensions'
                : 'External Box Dimensions (auto-converts wall thickness)'}
            </span>
            <span className="text-[11px] text-[var(--text-secondary)]">
              {missingLength || missingWidth || missingHeight
                ? 'Fill in missing sizes'
                : 'Ready to save'}
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <div>
              <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                {dimensionBasis === 'internal' ? 'Internal Length' : 'External Length'} {detectedBadge(length)}
              </label>
              <input
                type="number"
                step="any"
                min="0"
                placeholder="L"
                aria-label="Box length"
                value={length}
                onChange={(e) => handleManualDimChange('length', e.target.value)}
                className={`w-full rounded-lg border px-2.5 py-2 text-sm font-mono bg-[var(--bg-surface)] focus:border-[var(--brand-primary)] focus:outline-none ${
                  invalidLengthText
                    ? 'border-[var(--rose-border)]'
                    : boxReconstruction && !isManualBoxMode && missingLength
                      ? 'border-[var(--amber-border)]'
                      : 'border-[var(--border-strong)]'
                }`}
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                {dimensionBasis === 'internal' ? 'Internal Width' : 'External Width'} {detectedBadge(width)}
              </label>
              <input
                type="number"
                step="any"
                min="0"
                placeholder="W"
                aria-label="Box width"
                value={width}
                onChange={(e) => handleManualDimChange('width', e.target.value)}
                className={`w-full rounded-lg border px-2.5 py-2 text-sm font-mono bg-[var(--bg-surface)] focus:border-[var(--brand-primary)] focus:outline-none ${
                  invalidWidthText
                    ? 'border-[var(--rose-border)]'
                    : boxReconstruction && !isManualBoxMode && missingWidth
                      ? 'border-[var(--amber-border)]'
                      : 'border-[var(--border-strong)]'
                }`}
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                {dimensionBasis === 'internal' ? 'Internal Height' : 'External Height'} {detectedBadge(height)}
              </label>
              <input
                type="number"
                step="any"
                min="0"
                placeholder="H"
                aria-label="Box height"
                value={height}
                onChange={(e) => handleManualDimChange('height', e.target.value)}
                className={`w-full rounded-lg border px-2.5 py-2 text-sm font-mono bg-[var(--bg-surface)] focus:border-[var(--brand-primary)] focus:outline-none ${
                  invalidHeightText
                    ? 'border-[var(--rose-border)]'
                    : boxReconstruction && !isManualBoxMode && missingHeight
                      ? 'border-[var(--amber-border)]'
                      : 'border-[var(--border-strong)]'
                }`}
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                Unit
              </label>
              <select
                aria-label="Box dimension unit"
                value={unit}
                onChange={(e) => {
                  manualEditEpochRef.current += 1;
                  setUnit(e.target.value as DimensionUnit);
                  setJustSavedBox(false);
                }}
                className="w-full rounded-lg border border-[var(--border-strong)] px-2 py-2 text-sm bg-[var(--bg-surface)] focus:border-[var(--brand-primary)] focus:outline-none"
              >
                <option value="cm">cm</option>
                <option value="in">in</option>
                <option value="mm">mm</option>
              </select>
            </div>
          </div>
          {(invalidLengthText || invalidWidthText || invalidHeightText) && (
            <p role="alert" className="mt-1 text-[11px] text-[var(--rose-text)] font-medium">
              All box dimensions must be numeric and greater than zero.
            </p>
          )}
        </div>

        {/* Optional Extra Packaging Fields */}
        <div className="border-t border-[var(--border-default)] pt-2">
          <button
            type="button"
            onClick={() => setShowMoreOptions((v) => !v)}
            className="inline-flex items-center gap-1 text-xs font-medium text-[var(--brand-text)] hover:underline cursor-pointer"
          >
            {showMoreOptions ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            More box options (material, stock, reusable)
          </button>

          {showMoreOptions && (
            <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2.5 rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface-subtle)] p-3 text-xs">
              <div>
                <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                  Dimensions measured
                </label>
                <select
                  value={dimensionBasis}
                  onChange={(e) => setDimensionBasis(e.target.value as 'internal' | 'external')}
                  className="w-full rounded-md border border-[var(--border-strong)] px-2.5 py-1.5 bg-[var(--bg-surface)]"
                >
                  <option value="internal">Inside (Usable space)</option>
                  <option value="external">Outside (Outer size)</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                  Cardboard strength
                </label>
                <select
                  value={materialType}
                  onChange={(e) => {
                    const nextMat = e.target.value as MaterialType;
                    materialTypeRef.current = nextMat;
                    wallStrengthExplicitRef.current = true;
                    setMaterialType(nextMat);
                    setWallStrengthExplicit(true);
                    if (Object.keys(boxViewsRef.current).length > 0) {
                      runBoxPipeline(boxViewsRef.current, boxRefSpecRef.current, nextMat, true);
                    }
                  }}
                  className="w-full rounded-md border border-[var(--border-strong)] px-2.5 py-1.5 bg-[var(--bg-surface)]"
                >
                  {Object.values(MATERIAL_PRESETS).map((m) => (
                    <option key={m.type} value={m.type}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                  Stock quantity (optional)
                </label>
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={availableQty}
                  onChange={(e) => setAvailableQty(e.target.value)}
                  placeholder="Unlimited"
                  className="w-full rounded-md border border-[var(--border-strong)] px-2.5 py-1.5 bg-[var(--bg-surface)] font-mono"
                />
              </div>
              <div className="flex items-end pb-1">
                <label className="flex items-center gap-2 cursor-pointer text-[var(--text-primary)]">
                  <input
                    type="checkbox"
                    checked={isReusable}
                    onChange={(e) => setIsReusable(e.target.checked)}
                    className="rounded border-[var(--border-strong)] accent-[var(--brand-primary)]"
                  />
                  <span>Reusable box</span>
                </label>
              </div>
            </div>
          )}
        </div>
      </div>

      {errorMsg && (
        <div role="alert" className="rounded-lg border border-[var(--rose-border)] bg-[var(--rose-bg)] px-3 py-2 text-xs text-[var(--rose-text)]">
          {errorMsg}
        </div>
      )}

      {storageError && (
        <div role="alert" className="rounded-lg border border-[var(--amber-border)] bg-[var(--amber-bg)] px-3 py-2 text-xs text-[var(--amber-text)]">
          {storageError}
        </div>
      )}

      {justSavedBox && effectiveTargetBoxId && !errorMsg && (
        <div className="rounded-lg border border-[var(--border-sage)] bg-[var(--bg-sage)]/55 px-3 py-1.5 text-xs text-[var(--brand-text)] flex items-center gap-1.5">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          <span>
            {isManualBoxMode || !activeThumbUrl
              ? 'Manual box dimensions saved cleanly to Available Boxes.'
              : 'Box photo and dimensions saved cleanly to Available Boxes.'}
          </span>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 pt-1">
        <button
          type="submit"
          disabled={submitBlocked}
          className="flex-1 rounded-lg border border-transparent bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] disabled:bg-[var(--bg-surface-subtle)] disabled:text-[var(--text-secondary)] disabled:border-[var(--border-strong)] disabled:shadow-none disabled:cursor-not-allowed text-[var(--brand-cta-text)] py-2.5 px-4 text-sm font-semibold shadow-xs transition-colors cursor-pointer"
        >
          {!isManualBoxMode && isBoxAnalyzing
            ? 'Analyzing Photo…'
            : effectiveTargetBoxId
              ? 'Save Box Changes'
              : 'Confirm & Save Box'}
        </button>
        {effectiveTargetBoxId && onStartNewBox && (
          <button
            type="button"
            onClick={() => {
              prevInitialBoxIdRef.current = null;
              lastSyncedBoxSigRef.current = '';
              savedJustNowBoxIdRef.current = null;
              boxViewsRef.current = {};
              replacedActiveMeasurementRef.current = Boolean(
      boxReconstructionRef.current?.dimensionsCm || boxReconstructionRef.current?.partialDimensionsCm
    );
    boxReconstructionRef.current = null;
              confirmedBoxResultVersionRef.current = null;
              nameRef.current = '';
              setBoxViews({});
              setBoxReconstruction(null);
              setName('');
              setLength('');
              setWidth('');
              setHeight('');
              setAvailableQty('');
              setSavedPhotoUrl(null);
              setJustSavedBox(false);
              setErrorMsg(null);
              onStartNewBox();
            }}
            className="inline-flex items-center gap-1 px-3 py-2.5 rounded-lg border border-[var(--border-default)] hover:bg-[var(--bg-surface-subtle)] text-xs font-medium text-[var(--brand-text)] cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" /> New box
          </button>
        )}
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            className="px-3.5 py-2.5 rounded-lg border border-[var(--border-default)] hover:bg-[var(--bg-surface-subtle)] text-xs font-medium text-[var(--text-secondary)] cursor-pointer"
          >
            Cancel
          </button>
        )}
      </div>
    </form>
  );
};
