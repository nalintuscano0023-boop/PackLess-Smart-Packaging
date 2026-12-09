import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  ChevronDown,
  ChevronUp,
  ImagePlus,
  RefreshCw,
  ScanText,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  BoxOption,
  BoxPhotoAnalysisResult,
  DimensionUnit,
  MaterialType,
  PackagingCondition,
} from '../types/packaging';
import { MATERIAL_PRESETS, toMm } from '../engine/units';
import { analyzeBoxPhoto, buildAnalysisMessages, parsePrintedBoxText } from '../engine/boxPhotoAnalyzer';
import { SECURITY_LIMITS, sanitizeText } from '../security/sanitize';

interface BoxPhotoUploadCardProps {
  initialBox?: BoxOption | null;
  initialPhotoUrl?: string | null;
  defaultUnit?: DimensionUnit;
  compact?: boolean;
  onPhotoPresentChange?: (present: boolean) => void;
  onBoxValidationChange?: (valid: boolean, rejected: boolean) => void;
  onSaveBoxWithPhoto: (box: BoxOption, photoDataUrl: string | null) => void;
  onCancel?: () => void;
}

export const BoxPhotoUploadCard: React.FC<BoxPhotoUploadCardProps> = ({
  initialBox = null,
  initialPhotoUrl = null,
  defaultUnit = 'cm',
  compact = false,
  onPhotoPresentChange,
  onBoxValidationChange,
  onSaveBoxWithPhoto,
  onCancel,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);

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

  const [photoDataUrl, setPhotoDataUrl] = useState<string | null>(
    initialPhotoUrl ?? initialBox?.photoAssetPath ?? null
  );
  const [analysis, setAnalysis] = useState<BoxPhotoAnalysisResult | null>(null);
  const [stampInput, setStampInput] = useState('');
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Sync if editing a different box
  useEffect(() => {
    setName(initialBox?.name ?? '');
    setLength(initialBox ? String(initialBox.length) : '');
    setWidth(initialBox ? String(initialBox.width) : '');
    setHeight(initialBox ? String(initialBox.height) : '');
    setUnit(initialBox?.dimensionUnit ?? defaultUnit);
    setDimensionBasis(initialBox?.dimensionBasis ?? 'internal');
    setMaterialType(initialBox?.materialType ?? 'single-wall');
    setAvailableQty(
      initialBox?.availableQty === null || initialBox?.availableQty === undefined
        ? ''
        : String(initialBox.availableQty)
    );
    setIsReusable(Boolean(initialBox?.isReusable));
    setCondition(initialBox?.condition ?? 'good');
    const nextPhoto = initialPhotoUrl ?? initialBox?.photoAssetPath ?? null;
    setPhotoDataUrl(nextPhoto);
    onPhotoPresentChange?.(Boolean(nextPhoto));
    onBoxValidationChange?.(Boolean(nextPhoto && initialBox?.hasPhoto), false);
    setAnalysis(null);
    setStampInput('');
    setErrorMsg(null);
  }, [initialBox, initialPhotoUrl, defaultUnit]);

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
    }
    if (parsed.reusableHint) {
      setIsReusable(true);
    }
  };

  const handleSelectedFile = async (file: File | undefined | null) => {
    if (!file) return;
    setErrorMsg(null);
    setIsAnalyzing(true);
    try {
      const result = await analyzeBoxPhoto(file);
      setPhotoDataUrl(result.previewDataUrl);
      onPhotoPresentChange?.(true);
      setAnalysis(result);
      if (!result.imageValidation.valid) {
        setStampInput('');
        setErrorMsg(result.imageValidation.message);
        onBoxValidationChange?.(false, true);
        return;
      }
      onBoxValidationChange?.(true, false);
      if (result.ocrRawText) {
        setStampInput(result.ocrRawText);
      }
      // Only fill fields detected directly from printed stamps on the box
      applyParsedStamp(result.parsed, false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to analyze this image.';
      setErrorMsg(msg);
      onBoxValidationChange?.(false, true);
    } finally {
      setIsAnalyzing(false);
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
    setAnalysis((prev) =>
      prev
        ? {
            ...prev,
            parsed,
            ...buildAnalysisMessages(
              parsed,
              prev.cardboardToneDetected,
              prev.boxShapeDetected,
              prev.ocrSupported
            ),
          }
        : prev
    );
  };

  const handleRemovePhoto = () => {
    setPhotoDataUrl(null);
    onPhotoPresentChange?.(false);
    onBoxValidationChange?.(false, false);
    setAnalysis(null);
    setStampInput('');
    setErrorMsg(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (cameraInputRef.current) cameraInputRef.current.value = '';
  };

  const isRejectedPhoto = Boolean(analysis && !analysis.imageValidation.valid);

  const handleConfirmSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (isRejectedPhoto && analysis) {
      setErrorMsg(analysis.imageValidation.message);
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

    const boxId = initialBox?.id ?? `box-${Date.now()}`;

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
      hasPhoto: Boolean(photoDataUrl) && !isRejectedPhoto,
      dimensionsConfirmed: true,
      ...(initialBox?.photoAssetPath ? { photoAssetPath: initialBox.photoAssetPath } : {}),
    };

    setErrorMsg(null);
    onSaveBoxWithPhoto(box, photoDataUrl);
  };

  const missingLength = !length || parseFloat(length) <= 0;
  const missingWidth = !width || parseFloat(width) <= 0;
  const missingHeight = !height || parseFloat(height) <= 0;
  const detectedBadge = (val: number | null) =>
    analysis && val !== null ? (
      <span className="ml-1 text-[10px] font-semibold text-[var(--brand-text)]">Verified</span>
    ) : analysis ? (
      <span className="ml-1 text-[10px] font-semibold text-[var(--amber-text)]">Needs confirmation</span>
    ) : null;

  return (
    <form onSubmit={handleConfirmSave} className="space-y-4">
      {/* Hidden File Inputs: Device Gallery + Mobile Camera */}
      <input
        ref={fileInputRef}
        type="file"
        aria-label="Upload cardboard box photo file"
        accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
        className="hidden"
        onChange={(e) => handleSelectedFile(e.target.files?.[0])}
      />
      <input
        ref={cameraInputRef}
        type="file"
        aria-label="Take cardboard box photo with camera"
        accept="image/jpeg,image/png,image/webp"
        capture="environment"
        className="hidden"
        onChange={(e) => handleSelectedFile(e.target.files?.[0])}
      />

      {/* Photo Upload / Preview Area */}
      {!photoDataUrl ? (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragging(false);
            handleSelectedFile(e.dataTransfer.files?.[0]);
          }}
          className={`rounded-xl border-2 border-dashed ${
            compact ? 'p-3.5 space-y-2' : 'p-5 space-y-3'
          } text-center transition-colors ${
            isDragging
              ? 'border-[var(--brand-primary)] bg-[var(--bg-sage)]'
              : 'border-[var(--border-sage)] bg-[var(--bg-sage)]/55'
          }`}
        >
          <div className="w-9 h-9 rounded-full bg-[var(--bg-surface)] border border-[var(--border-sage)] text-[var(--brand-text)] flex items-center justify-center mx-auto shadow-2xs">
            <ImagePlus className="w-4 h-4" />
          </div>
          <div className="space-y-0.5">
            <div className="text-xs font-semibold text-[var(--text-primary)]">
              Drop cardboard box photo here or choose a file
            </div>
            <p className="text-[11px] text-[var(--text-secondary)]">
              Cardboard shipping boxes only · Analysed automatically on upload
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            <button
              type="button"
              disabled={isAnalyzing || isRejectedPhoto}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] disabled:opacity-50 text-white text-xs font-semibold shadow-xs cursor-pointer"
            >
              <ImagePlus className="w-3.5 h-3.5" />
              {isAnalyzing ? 'Checking photo...' : 'Choose Photo'}
            </button>
            <button
              type="button"
              disabled={isAnalyzing || isRejectedPhoto}
              onClick={() => cameraInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-subtle)] disabled:opacity-50 text-[var(--text-primary)] text-xs font-semibold cursor-pointer"
            >
              <Camera className="w-3.5 h-3.5 text-[var(--brand-text)]" />
              Take Photo
            </button>
          </div>
        </div>
      ) : (
        <div className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface-subtle)] p-3 space-y-3">
          <div className="flex flex-col sm:flex-row gap-3 items-start">
            <img
              src={photoDataUrl}
              alt="Uploaded packaging box preview"
              className={`w-full sm:w-28 ${
                compact ? 'h-24' : 'h-28'
              } object-cover rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface)] shrink-0`}
            />
            <div className="flex-1 min-w-0 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[var(--text-primary)]">
                  Box Photo Preview
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={isAnalyzing || isRejectedPhoto}
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-[var(--border-default)] bg-[var(--bg-surface)] hover:bg-[var(--bg-sage)] text-[11px] font-medium text-[var(--text-primary)] cursor-pointer"
                  >
                    <RefreshCw className="w-3 h-3" />
                    Replace
                  </button>
                  <button
                    type="button"
                    onClick={handleRemovePhoto}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-[var(--rose-border)] bg-[var(--rose-bg)] text-[11px] font-medium text-[var(--rose-text)] cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                    Remove
                  </button>
                </div>
              </div>

              {analysis ? (
                !analysis.imageValidation.valid ? (
                  <div className="space-y-1.5 text-xs">
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--rose-bg)] text-[var(--rose-text)] border border-[var(--rose-border)] text-[11px] font-semibold">
                      <AlertTriangle className="w-3 h-3" />
                      Rejected — Box Photo Required
                    </span>
                    <p className="text-[var(--rose-text)] font-medium leading-snug">
                      {analysis.imageValidation.message}
                    </p>
                    <p className="text-[11px] text-[var(--text-secondary)] leading-snug">
                      Remove or replace this image with a clear photo of an actual cardboard shipping box.
                    </p>
                  </div>
                ) : (
                <div className="space-y-1.5 text-xs">
                  <div className="flex flex-wrap gap-1.5">
                    {analysis.structureState !== 'unknown' && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--bg-surface)] border border-[var(--border-default)] text-[var(--text-secondary)] text-[11px]">
                        {analysis.structureState === 'open' ? 'Open box view' : 'Closed box view'}
                      </span>
                    )}
                    {analysis.parsed.matchedText && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--bg-sage)] text-[var(--brand-text)] text-[11px] font-mono">
                        <Sparkles className="w-3 h-3" /> {analysis.parsed.matchedText}
                      </span>
                    )}
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium ${
                        analysis.dimensionStatus === 'verified'
                          ? 'bg-[var(--bg-sage)] text-[var(--brand-text)]'
                          : 'bg-[var(--amber-bg)] text-[var(--amber-text)] border border-[var(--amber-border)]'
                      }`}
                    >
                      {analysis.dimensionStatus === 'verified'
                        ? 'Verified label sizes'
                        : analysis.dimensionStatus === 'estimated'
                          ? 'Estimated · Confirm below'
                          : 'Needs confirmation'}
                    </span>
                  </div>
                  <p className="text-[var(--text-primary)] font-medium leading-snug">
                    {analysis.summaryMessage}
                  </p>
                  <p className="text-[11px] text-[var(--text-secondary)] leading-snug flex items-start gap-1">
                    <AlertTriangle className="w-3.5 h-3.5 text-[var(--amber-text)] shrink-0 mt-0.5" />
                    <span>{analysis.cautionMessage}</span>
                  </p>
                </div>
                )
              ) : (
                <p className="text-xs text-[var(--text-secondary)]">
                  Saved box photo ready. Confirm dimensions below.
                </p>
              )}
            </div>
          </div>

          {!isRejectedPhoto && (
          <div className="pt-2 border-t border-[var(--border-default)] flex flex-col sm:flex-row gap-1.5 items-stretch sm:items-center">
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
          )}
        </div>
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
            onChange={(e) => setName(e.target.value)}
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
                Box Length {detectedBadge(analysis?.parsed.length ?? null)}
              </label>
              <input
                type="number"
                step="any"
                min="0"
                placeholder="L"
                aria-label="Box length"
                value={length}
                onChange={(e) => setLength(e.target.value)}
                className={`w-full rounded-lg border px-2.5 py-2 text-sm font-mono bg-[var(--bg-surface)] focus:border-[var(--brand-primary)] focus:outline-none ${
                  analysis && missingLength
                    ? 'border-[var(--amber-border)]'
                    : 'border-[var(--border-strong)]'
                }`}
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                Box Width {detectedBadge(analysis?.parsed.width ?? null)}
              </label>
              <input
                type="number"
                step="any"
                min="0"
                placeholder="W"
                aria-label="Box width"
                value={width}
                onChange={(e) => setWidth(e.target.value)}
                className={`w-full rounded-lg border px-2.5 py-2 text-sm font-mono bg-[var(--bg-surface)] focus:border-[var(--brand-primary)] focus:outline-none ${
                  analysis && missingWidth
                    ? 'border-[var(--amber-border)]'
                    : 'border-[var(--border-strong)]'
                }`}
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                Box Height {detectedBadge(analysis?.parsed.height ?? null)}
              </label>
              <input
                type="number"
                step="any"
                min="0"
                placeholder="H"
                aria-label="Box height"
                value={height}
                onChange={(e) => setHeight(e.target.value)}
                className={`w-full rounded-lg border px-2.5 py-2 text-sm font-mono bg-[var(--bg-surface)] focus:border-[var(--brand-primary)] focus:outline-none ${
                  analysis && missingHeight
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
                  onChange={(e) => setMaterialType(e.target.value as MaterialType)}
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
        <div className="rounded-lg border border-[var(--rose-border)] bg-[var(--rose-bg)] px-3 py-2 text-xs text-[var(--rose-text)]">
          {errorMsg}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 pt-1">
        <button
          type="submit"
          disabled={isAnalyzing || isRejectedPhoto}
          className="flex-1 rounded-lg bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] disabled:opacity-40 text-white py-2.5 px-4 text-sm font-semibold shadow-xs transition-colors cursor-pointer"
        >
          {initialBox ? 'Save Box Changes' : 'Confirm & Save Box'}
        </button>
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
