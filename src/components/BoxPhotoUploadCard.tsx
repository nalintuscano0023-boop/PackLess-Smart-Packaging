import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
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
import { MATERIAL_PRESETS, toMm } from '../engine/units';
import {
  DEFAULT_CALIBRATION_REFERENCES,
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
  reconstruction: MultiViewReconstructionResult | null;
}

interface BoxPhotoUploadCardProps {
  initialBox?: BoxOption | null;
  activeTargetBoxId?: string | null;
  initialPhotoUrl?: string | null;
  initialCaptureSet?: PersistedBoxCaptureSet | null;
  storageError?: string | null;
  defaultUnit?: DimensionUnit;
  compact?: boolean;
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
  onPhotoPresentChange,
  onBoxValidationChange,
  onPipelineStateChange,
  onStartNewBox,
  onSaveBoxWithPhoto,
  onCancel,
}) => {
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
  const getBoxPropSignature = (b: BoxOption | null): string =>
    b
      ? `${b.id}|${b.name}|${b.length}x${b.width}x${b.height}|${b.dimensionUnit}|${b.dimensionBasis}|${b.materialType}|${b.availableQty ?? 'any'}|${Boolean(b.isReusable)}|${b.condition ?? 'good'}|${b.hasPhoto ? 1 : 0}`
      : '';
  const lastSyncedBoxSigRef = useRef<string>(getBoxPropSignature(initialBox));
  const latestPipelineRef = useRef<BoxPipelineStatus>({
    targetBoxId: initialBox?.id ?? activeTargetBoxId ?? null,
    hasActiveViews: false,
    valid: false,
    rejected: false,
    pendingConfirm: false,
    isDemo: false,
    isAnalyzing: false,
    reconstruction: null,
  });

  const emitPipelineState = (next: BoxPipelineStatus) => {
    const merged: BoxPipelineStatus = { ...next, isAnalyzing: isBoxAnalyzing };
    latestPipelineRef.current = merged;
    onPipelineStateChange?.(merged);
  };

  useEffect(() => {
    const next = { ...latestPipelineRef.current, isAnalyzing: isBoxAnalyzing };
    latestPipelineRef.current = next;
    onPipelineStateChange?.(next);
  }, [isBoxAnalyzing]);

  const effectiveTargetBoxId = initialBox?.id ?? activeTargetBoxId ?? null;

  const hasRejectedBoxView = Object.values(boxViews).some(
    (v) => v && !v.valid && v.rejectedReason !== 'missing-reference'
  );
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
      if (initialBox && !hadPreviousViews) {
        setLength(String(initialBox.length));
        setWidth(String(initialBox.width));
        setHeight(String(initialBox.height));
      } else if (!initialBox || previousResult?.dimensionsCm) {
        setLength('');
        setWidth('');
        setHeight('');
        if (nameRef.current.startsWith('Calibrated Box (')) {
          nameRef.current = '';
          setName('');
        }
      }
      confirmedBoxResultVersionRef.current = null;
      onBoxValidationChange?.(baseValid, false);
      emitPipelineState({
        targetBoxId: effectiveTargetBoxId,
        hasActiveViews: false,
        valid: baseValid,
        rejected: false,
        pendingConfirm: Boolean(hadPreviousViews && effectiveTargetBoxId && previousResult?.dimensionsCm),
        isDemo: false,
        reconstruction: null,
      });
      return;
    }

    const hasHardRejected = viewList.some(
      (v) => !v.valid && v.rejectedReason !== 'missing-reference'
    );
    const hasMissingRefOnly =
      !hasHardRejected &&
      viewList.some((v) => v.rejectedReason === 'missing-reference') &&
      (reconstruction?.crossViewDiscrepancyPct ?? null) === null;
    onPhotoPresentChange?.(true);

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
        reconstruction,
      });
    } else if (reconstruction?.partialDimensionsCm && !hasHardRejected) {
      const partial = reconstruction.partialDimensionsCm;
      const hadMultiViewDims = Boolean(previousResult?.dimensionsCm);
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
        reconstruction,
      });
    } else if (hasMissingRefOnly) {
      const hadAutoDims = Boolean(previousResult?.dimensionsCm || previousResult?.partialDimensionsCm);
      if (hadAutoDims) {
        setLength('');
        setWidth('');
        setHeight('');
        confirmedBoxResultVersionRef.current = null;
      }
      onBoxValidationChange?.(true, false);
      emitPipelineState({
        targetBoxId: effectiveTargetBoxId,
        hasActiveViews: true,
        valid: !hadAutoDims,
        rejected: false,
        pendingConfirm: Boolean(effectiveTargetBoxId && hadAutoDims),
        isDemo: hasDemo,
        reconstruction,
      });
    } else {
      // Clear stale extracted dimensions immediately on invalid or conflicting multi-view replacement
      setLength('');
      setWidth('');
      setHeight('');
      onBoxValidationChange?.(false, hasHardRejected);
      emitPipelineState({
        targetBoxId: effectiveTargetBoxId,
        hasActiveViews: true,
        valid: false,
        rejected: hasHardRejected,
        pendingConfirm: false,
        isDemo: hasDemo,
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
    const hasInvalidRestored = Object.values(restoredViews).some((v) => v && !v.valid);
    const hasInitialValid = Boolean(
      !hasInvalidRestored && ((restoredThumb && initialBox?.hasPhoto) || hasRestoredViews)
    );
    onPhotoPresentChange?.(Boolean(restoredThumb || hasRestoredViews));
    onBoxValidationChange?.(hasInitialValid, hasInvalidRestored);
    emitPipelineState({
      targetBoxId: incomingId,
      hasActiveViews: hasRestoredViews,
      valid: hasInitialValid,
      rejected: hasInvalidRestored,
      pendingConfirm: false,
      isDemo: false,
      reconstruction: restoredRec,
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
    if (parsed.dimensionBasisHint !== null) {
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
    runBoxPipeline(
      { ...boxViewsRef.current, [viewId]: result },
      boxRefSpecRef.current,
      materialTypeRef.current,
      wallStrengthExplicitRef.current,
      [viewId]
    );
    if (
      (!result.rejectedReason || result.rejectedReason === 'missing-reference') &&
      result.ocrRawText
    ) {
      setStampInput(result.ocrRawText);
      applyParsedStamp(result.parsedStamp, true);
    }
  };

  const handleRemoveBoxView = (viewId: CaptureViewId) => {
    setErrorMsg(null);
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

  const handleConfirmSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (isBoxAnalyzing) {
      setErrorMsg('Box photo analysis is still running — wait a moment before saving.');
      return;
    }
    if (hasRejectedBoxView) {
      setErrorMsg('Replace or remove the rejected box view photo before saving.');
      return;
    }
    if (
      boxReconstruction &&
      boxReconstruction.status === 'insufficient-data' &&
      !boxReconstruction.partialDimensionsCm &&
      !onlyMissingBoxRef
    ) {
      setErrorMsg(boxReconstruction.cautionMessage);
      return;
    }
    const l = parseFloat(length);
    const w = parseFloat(width);
    const h = parseFloat(height);
    const qtyTrim = availableQty.trim();
    const qty = qtyTrim === '' ? null : parseInt(qtyTrim, 10);

    if (![l, w, h].every((v) => Number.isFinite(v) && v > 0)) {
      setErrorMsg('Please confirm length, width, and height (all greater than 0).');
      return;
    }
    if ([l, w, h].some((v) => toMm(v, unit) > SECURITY_LIMITS.MAX_DIM_MM)) {
      setErrorMsg('Each box dimension must be 10 meters or smaller.');
      return;
    }
    if (
      qty !== null &&
      (!Number.isFinite(qty) || qty < 0 || qty > SECURITY_LIMITS.MAX_QUANTITY)
    ) {
      setErrorMsg(`Stock quantity must be between 0 and ${SECURITY_LIMITS.MAX_QUANTITY.toLocaleString()}.`);
      return;
    }

    const preset = MATERIAL_PRESETS[materialType];
    const cleanName =
      sanitizeText(name, SECURITY_LIMITS.MAX_NAME_LENGTH) ||
      `Box ${l}×${w}×${h} ${unit}`;

    const boxId = initialBox?.id ?? activeTargetBoxId ?? `box-${Date.now()}`;
    const hasActivePhotos = Object.keys(boxViews).length > 0;
    const resolvedLineage =
      hasActivePhotos && boxReconstruction?.lineage && !hasRejectedBoxView
        ? {
            ...boxReconstruction.lineage,
            targetId: boxId,
            ...(boxReconstruction.dimensionsCm ? {} : { processingStatus: 'valid' as const }),
          }
        : undefined;

    const dimsMatchReconstruction = Boolean(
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
      hasPhoto: Boolean(activeThumbUrl) && !hasRejectedBoxView,
      dimensionsConfirmed: true,
      measurementStatus: boxMeasurementStatus,
      measurementVariancePct:
        boxMeasurementStatus === 'estimated'
          ? boxReconstruction?.crossViewDiscrepancyPct ?? null
          : null,
      ...(initialBox?.photoAssetPath ? { photoAssetPath: initialBox.photoAssetPath } : {}),
      ...(resolvedLineage ? { measurementLineage: resolvedLineage } : {}),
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
    if (activeThumbUrl) {
      setSavedPhotoUrl(activeThumbUrl);
    }
    setErrorMsg(null);
    setJustSavedBox(true);
    onBoxValidationChange?.(Boolean(activeThumbUrl), false);
    emitPipelineState({
      targetBoxId: boxId,
      hasActiveViews: hasActivePhotos,
      valid: true,
      rejected: false,
      pendingConfirm: false,
      isDemo: false,
      reconstruction: boxReconstruction,
    });
    onSaveBoxWithPhoto(box, activeThumbUrl, nextCaptureSet);
  };

  const missingLength = !length || parseFloat(length) <= 0;
  const missingWidth = !width || parseFloat(width) <= 0;
  const missingHeight = !height || parseFloat(height) <= 0;
  const detectedBadge = (fieldValue: string) => {
    if (!boxReconstruction) return null;
    if (boxReconstruction.status === 'verified' && fieldValue && parseFloat(fieldValue) > 0) {
      return <span className="ml-1 text-[10px] font-semibold text-[var(--brand-text)]">Verified</span>;
    }
    if (
      (boxReconstruction.status === 'estimated' || boxReconstruction.partialDimensionsCm) &&
      fieldValue &&
      parseFloat(fieldValue) > 0
    ) {
      return <span className="ml-1 text-[10px] font-semibold text-[var(--amber-text)]">Estimated</span>;
    }
    if (onlyMissingBoxRef && (!fieldValue || parseFloat(fieldValue) <= 0)) {
      return <span className="ml-1 text-[10px] font-semibold text-[var(--amber-text)]">Manual</span>;
    }
    return <span className="ml-1 text-[10px] font-semibold text-[var(--amber-text)]">Needs More Information</span>;
  };

  const isBrokenMultiView =
    boxReconstruction !== null &&
    boxReconstruction.status === 'insufficient-data' &&
    !boxReconstruction.partialDimensionsCm &&
    !onlyMissingBoxRef;
  const submitBlocked =
    isBoxAnalyzing ||
    hasRejectedBoxView ||
    isBrokenMultiView ||
    missingLength ||
    missingWidth ||
    missingHeight;

  return (
    <form onSubmit={handleConfirmSave} className="space-y-4">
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
        reconstruction={boxReconstruction}
        onProcessingChange={setIsBoxAnalyzing}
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
            className="px-2.5 py-1 rounded-md border border-[var(--border-default)] bg-[var(--bg-surface)] hover:bg-[var(--bg-sage)] disabled:opacity-40 text-xs font-semibold text-[var(--brand-text)] cursor-pointer shrink-0"
          >
            Extract
          </button>
        </div>
      </div>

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
              Confirm Box Dimensions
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
                Box Length {detectedBadge(length)}
              </label>
              <input
                type="number"
                step="any"
                min="0"
                placeholder="L"
                aria-label="Box length"
                value={length}
                onChange={(e) => {
                  setLength(e.target.value);
                  setJustSavedBox(false);
                }}
                className={`w-full rounded-lg border px-2.5 py-2 text-sm font-mono bg-[var(--bg-surface)] focus:border-[var(--brand-primary)] focus:outline-none ${
                  boxReconstruction && missingLength
                    ? 'border-[var(--amber-border)]'
                    : 'border-[var(--border-strong)]'
                }`}
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                Box Width {detectedBadge(width)}
              </label>
              <input
                type="number"
                step="any"
                min="0"
                placeholder="W"
                aria-label="Box width"
                value={width}
                onChange={(e) => {
                  setWidth(e.target.value);
                  setJustSavedBox(false);
                }}
                className={`w-full rounded-lg border px-2.5 py-2 text-sm font-mono bg-[var(--bg-surface)] focus:border-[var(--brand-primary)] focus:outline-none ${
                  boxReconstruction && missingWidth
                    ? 'border-[var(--amber-border)]'
                    : 'border-[var(--border-strong)]'
                }`}
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                Box Height {detectedBadge(height)}
              </label>
              <input
                type="number"
                step="any"
                min="0"
                placeholder="H"
                aria-label="Box height"
                value={height}
                onChange={(e) => {
                  setHeight(e.target.value);
                  setJustSavedBox(false);
                }}
                className={`w-full rounded-lg border px-2.5 py-2 text-sm font-mono bg-[var(--bg-surface)] focus:border-[var(--brand-primary)] focus:outline-none ${
                  boxReconstruction && missingHeight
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
                value={unit}
                onChange={(e) => setUnit(e.target.value as DimensionUnit)}
                className="w-full rounded-lg border border-[var(--border-strong)] px-2 py-2 text-sm bg-[var(--bg-surface)] focus:border-[var(--brand-primary)] focus:outline-none"
              >
                <option value="cm">cm</option>
                <option value="in">in</option>
                <option value="mm">mm</option>
              </select>
            </div>
          </div>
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
          <span>Box photo and dimensions saved cleanly to Available Boxes.</span>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 pt-1">
        <button
          type="submit"
          disabled={submitBlocked}
          className="flex-1 rounded-lg bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] disabled:opacity-40 text-white py-2.5 px-4 text-sm font-semibold shadow-xs transition-colors cursor-pointer"
        >
          {isBoxAnalyzing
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
