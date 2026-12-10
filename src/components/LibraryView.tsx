import React, { useMemo, useState } from 'react';
import { Camera, Copy, Edit2, PackagePlus, Recycle, ShieldAlert, Trash2 } from 'lucide-react';
import { BoxPhotoUploadCard } from './BoxPhotoUploadCard';
import {
  BoxOption,
  DimensionUnit,
  MaterialType,
  PackagingCondition,
  PersistedBoxCaptureSet,
} from '../types/packaging';
import {
  MATERIAL_PRESETS,
  formatArea,
  formatDimsTriple,
  formatMass,
  formatVolume,
  toMm,
} from '../engine/units';
import { SECURITY_LIMITS, sanitizeText } from '../security/sanitize';
import {
  calcExternalSurfaceAreaCm2,
  calcVolumeCm3,
  resolveBoxDimensionsMm,
} from '../engine/optimizer';

interface LibraryViewProps {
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
}

interface BoxFormState {
  id: string | null;
  name: string;
  length: string;
  width: string;
  height: string;
  dimensionUnit: DimensionUnit;
  dimensionBasis: 'internal' | 'external';
  materialType: MaterialType;
  wallThicknessMm: string;
  boardGsm: string;
  availableQty: string;
  isReusable: boolean;
  condition: PackagingCondition;
  notes: string;
}

const EMPTY_FORM: BoxFormState = {
  id: null,
  name: '',
  length: '',
  width: '',
  height: '',
  dimensionUnit: 'cm',
  dimensionBasis: 'internal',
  materialType: 'single-wall',
  wallThicknessMm: String(MATERIAL_PRESETS['single-wall'].defaultWallThicknessMm),
  boardGsm: String(MATERIAL_PRESETS['single-wall'].defaultBoardGsm),
  availableQty: '',
  isReusable: false,
  condition: 'good',
  notes: '',
};

export const LibraryView: React.FC<LibraryViewProps> = ({
  boxes,
  boxPhotos = {},
  boxCaptureSets = {},
  photoStorageError = null,
  onSaveBox,
  onDeleteBox,
}) => {
  const [entryMode, setEntryMode] = useState<'photo' | 'manual'>('photo');
  const [editingBoxId, setEditingBoxId] = useState<string | null>(null);
  const editingBox = useMemo(
    () => (editingBoxId ? boxes.find((b) => b.id === editingBoxId) ?? null : null),
    [editingBoxId, boxes]
  );
  const [form, setForm] = useState<BoxFormState>(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);

  const handleMaterialChange = (materialType: MaterialType) => {
    const preset = MATERIAL_PRESETS[materialType];
    setForm((prev) => ({
      ...prev,
      materialType,
      wallThicknessMm: String(preset.defaultWallThicknessMm),
      boardGsm: String(preset.defaultBoardGsm),
    }));
  };

  const previewMetrics = useMemo(() => {
    const l = parseFloat(form.length);
    const w = parseFloat(form.width);
    const h = parseFloat(form.height);
    const wall = parseFloat(form.wallThicknessMm) || 0;
    const gsm = parseFloat(form.boardGsm) || 0;

    if (!Number.isFinite(l) || !Number.isFinite(w) || !Number.isFinite(h) || l <= 0 || w <= 0 || h <= 0) {
      return null;
    }

    const tempBox: BoxOption = {
      id: 'preview',
      name: form.name || 'Preview',
      length: l,
      width: w,
      height: h,
      dimensionUnit: form.dimensionUnit,
      dimensionBasis: form.dimensionBasis,
      materialType: form.materialType,
      wallThicknessMm: Math.max(0, wall),
      boardGsm: Math.max(0, gsm),
      availableQty: null,
    };

    const { internalMm, externalMm } = resolveBoxDimensionsMm(tempBox);
    const internalValid =
      internalMm.length > 0 && internalMm.width > 0 && internalMm.height > 0;
    const surfaceCm2 = calcExternalSurfaceAreaCm2(externalMm);
    const massG = (surfaceCm2 / 10000) * Math.max(0, gsm);
    const volCm3 = internalValid ? calcVolumeCm3(internalMm) : 0;

    return { internalMm, externalMm, internalValid, surfaceCm2, massG, volCm3 };
  }, [form]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const l = parseFloat(form.length);
    const w = parseFloat(form.width);
    const h = parseFloat(form.height);
    const wall = parseFloat(form.wallThicknessMm);
    const gsm = parseFloat(form.boardGsm);
    const qtyRaw = form.availableQty.trim();
    const qty = qtyRaw === '' ? null : parseInt(qtyRaw, 10);

    const cleanName = sanitizeText(form.name, SECURITY_LIMITS.MAX_NAME_LENGTH);
    if (!cleanName) {
      setFormError('Please enter a box name.');
      return;
    }
    if (![l, w, h].every((v) => Number.isFinite(v) && v > 0)) {
      setFormError('Length, width, and height must be positive numbers.');
      return;
    }
    if (
      [l, w, h].some((v) => {
        const mm = toMm(v, form.dimensionUnit);
        return !Number.isFinite(mm) || mm > SECURITY_LIMITS.MAX_DIM_MM;
      })
    ) {
      setFormError('Box dimensions cannot exceed 10 meters (10,000 mm) per side.');
      return;
    }
    if (!Number.isFinite(wall) || wall < 0 || wall > SECURITY_LIMITS.MAX_WALL_MM) {
      setFormError(`Wall thickness must be between 0 and ${SECURITY_LIMITS.MAX_WALL_MM} mm.`);
      return;
    }
    if (
      !Number.isFinite(gsm) ||
      gsm < SECURITY_LIMITS.MIN_BOARD_GSM ||
      gsm > SECURITY_LIMITS.MAX_BOARD_GSM
    ) {
      setFormError(
        `Board weight (GSM) must be between ${SECURITY_LIMITS.MIN_BOARD_GSM} and ${SECURITY_LIMITS.MAX_BOARD_GSM}.`
      );
      return;
    }
    if (
      qty !== null &&
      (!Number.isFinite(qty) || qty < 0 || qty > SECURITY_LIMITS.MAX_QUANTITY)
    ) {
      setFormError(
        `Available quantity must be between 0 and ${SECURITY_LIMITS.MAX_QUANTITY.toLocaleString()} (or leave blank).`
      );
      return;
    }
    if (previewMetrics && !previewMetrics.internalValid) {
      setFormError('Wall thickness is too large for these external dimensions.');
      return;
    }

    const cleanNotes = sanitizeText(form.notes, SECURITY_LIMITS.MAX_NOTES_LENGTH);
    const savedId = form.id ?? `box-${Date.now()}`;
    const existingSet = form.id ? boxCaptureSets[form.id] : undefined;
    const syncedCaptureSet: PersistedBoxCaptureSet | null | undefined = existingSet
      ? {
          ...existingSet,
          reconstruction: null,
          updatedAt: new Date().toISOString(),
        }
      : undefined;
    setFormError(null);
    onSaveBox(
      {
        id: savedId,
        name: cleanName,
        length: l,
        width: w,
        height: h,
        dimensionUnit: form.dimensionUnit,
        dimensionBasis: form.dimensionBasis,
        materialType: form.materialType,
        wallThicknessMm: wall,
        boardGsm: gsm,
        availableQty: qty,
        isReusable: form.isReusable,
        condition: form.condition,
        notes: cleanNotes || undefined,
        hasPhoto: Boolean(editingBox?.hasPhoto || boxPhotos[savedId] || editingBox?.photoAssetPath),
        dimensionsConfirmed: true,
        ...(editingBox?.photoAssetPath ? { photoAssetPath: editingBox.photoAssetPath } : {}),
      },
      undefined,
      syncedCaptureSet
    );
    setEditingBoxId(null);
    setForm(EMPTY_FORM);
  };

  const startEdit = (box: BoxOption) => {
    setFormError(null);
    setEditingBoxId(box.id);
    setEntryMode(boxPhotos[box.id] || box.hasPhoto ? 'photo' : 'manual');
    setForm({
      id: box.id,
      name: box.name,
      length: String(box.length),
      width: String(box.width),
      height: String(box.height),
      dimensionUnit: box.dimensionUnit,
      dimensionBasis: box.dimensionBasis,
      materialType: box.materialType,
      wallThicknessMm: String(box.wallThicknessMm),
      boardGsm: String(box.boardGsm),
      availableQty: box.availableQty === null ? '' : String(box.availableQty),
      isReusable: Boolean(box.isReusable),
      condition: box.condition ?? 'good',
      notes: box.notes ?? '',
    });
  };

  const duplicateBox = (box: BoxOption) => {
    const copyId = `box-${Date.now()}`;
    const existingSet = boxCaptureSets[box.id];
    const copiedSet: PersistedBoxCaptureSet | undefined = existingSet
      ? {
          ...existingSet,
          boxId: copyId,
          updatedAt: new Date().toISOString(),
        }
      : undefined;
    onSaveBox(
      {
        ...box,
        id: copyId,
        name: `${box.name} (Copy)`,
      },
      boxPhotos[box.id],
      copiedSet
    );
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Add / Edit Box Form (Upload Box Photo as Primary Option) */}
      <div className="lg:col-span-4 bg-[var(--bg-surface)] rounded-xl border border-[var(--border-default)] p-5 shadow-xs space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-[var(--text-primary)] flex items-center gap-2">
            {entryMode === 'photo' ? (
              <Camera className="w-4 h-4 text-[var(--brand-text)]" />
            ) : (
              <PackagePlus className="w-4 h-4 text-[var(--brand-text)]" />
            )}
            {editingBox || form.id ? 'Edit Box' : 'Add Packaging'}
          </h2>
          {(editingBox || form.id) && (
            <button
              type="button"
              onClick={() => {
                setEditingBoxId(null);
                setForm(EMPTY_FORM);
                setFormError(null);
              }}
              className="text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              Cancel Edit
            </button>
          )}
        </div>

        <div className="grid grid-cols-2 rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface-subtle)] p-0.5 text-xs">
          <button
            type="button"
            onClick={() => setEntryMode('photo')}
            className={`inline-flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-md font-semibold transition-colors cursor-pointer ${
              entryMode === 'photo'
                ? 'bg-[var(--bg-surface)] text-[var(--brand-text)] shadow-xs'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Camera className="w-3.5 h-3.5" />
            Upload Box Photo
          </button>
          <button
            type="button"
            onClick={() => setEntryMode('manual')}
            className={`inline-flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-md font-medium transition-colors cursor-pointer ${
              entryMode === 'manual'
                ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs font-semibold'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            Manual Entry
          </button>
        </div>

        {entryMode === 'photo' ? (
          <BoxPhotoUploadCard
            initialBox={editingBox}
            initialPhotoUrl={editingBox ? (boxPhotos[editingBox.id] ?? null) : null}
            initialCaptureSet={editingBox ? (boxCaptureSets[editingBox.id] ?? null) : null}
            storageError={photoStorageError}
            onStartNewBox={() => {
              setEditingBoxId(null);
              setForm(EMPTY_FORM);
            }}
            onSaveBoxWithPhoto={(savedBox, photoUrl, captureSet) => {
              onSaveBox(savedBox, photoUrl, captureSet);
              setEditingBoxId(savedBox.id);
            }}
            onCancel={
              editingBox
                ? () => {
                    setEditingBoxId(null);
                    setForm(EMPTY_FORM);
                  }
                : undefined
            }
          />
        ) : (
        <form onSubmit={handleSubmit} className="space-y-3.5">
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">Box Name</label>
            <input
              type="text"
              maxLength={SECURITY_LIMITS.MAX_NAME_LENGTH}
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="e.g., Medium E-Commerce Carton"
              className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-sm focus:border-[var(--brand-primary)] focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">Unit</label>
              <select
                value={form.dimensionUnit}
                onChange={(e) =>
                  setForm({ ...form, dimensionUnit: e.target.value as DimensionUnit })
                }
                className="w-full rounded-lg border border-[var(--border-strong)] px-3 py-2 text-sm bg-[var(--bg-surface)] focus:border-[var(--brand-primary)] focus:outline-none"
              >
                <option value="cm">Centimeters (cm)</option>
                <option value="mm">Millimeters (mm)</option>
                <option value="in">Inches (in)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                Dimensions Are
              </label>
              <select
                value={form.dimensionBasis}
                onChange={(e) =>
                  setForm({
                    ...form,
                    dimensionBasis: e.target.value as 'internal' | 'external',
                  })
                }
                className="w-full rounded-lg border border-[var(--border-strong)] px-3 py-2 text-sm bg-[var(--bg-surface)] focus:border-[var(--brand-primary)] focus:outline-none"
              >
                <option value="internal">Internal (Usable)</option>
                <option value="external">External (Outer)</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                Length ({form.dimensionUnit})
              </label>
              <input
                type="number"
                step="any"
                min="0"
                value={form.length}
                onChange={(e) => setForm({ ...form, length: e.target.value })}
                className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-2 text-sm font-mono focus:border-[var(--brand-primary)] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                Width ({form.dimensionUnit})
              </label>
              <input
                type="number"
                step="any"
                min="0"
                value={form.width}
                onChange={(e) => setForm({ ...form, width: e.target.value })}
                className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-2 text-sm font-mono focus:border-[var(--brand-primary)] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                Height ({form.dimensionUnit})
              </label>
              <input
                type="number"
                step="any"
                min="0"
                value={form.height}
                onChange={(e) => setForm({ ...form, height: e.target.value })}
                className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-2 text-sm font-mono focus:border-[var(--brand-primary)] focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">Material Type</label>
            <select
              value={form.materialType}
              onChange={(e) => handleMaterialChange(e.target.value as MaterialType)}
              className="w-full rounded-lg border border-[var(--border-strong)] px-3 py-2 text-sm bg-[var(--bg-surface)] focus:border-[var(--brand-primary)] focus:outline-none"
            >
              {Object.values(MATERIAL_PRESETS).map((preset) => (
                <option key={preset.type} value={preset.type}>
                  {preset.label}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                Wall (mm)
              </label>
              <input
                type="number"
                step="0.5"
                min="0"
                value={form.wallThicknessMm}
                onChange={(e) => setForm({ ...form, wallThicknessMm: e.target.value })}
                className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-2 text-sm font-mono focus:border-[var(--brand-primary)] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                Board (gsm)
              </label>
              <input
                type="number"
                step="10"
                min="50"
                value={form.boardGsm}
                onChange={(e) => setForm({ ...form, boardGsm: e.target.value })}
                className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-2 text-sm font-mono focus:border-[var(--brand-primary)] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                Stock Qty
              </label>
              <input
                type="number"
                step="1"
                min="0"
                value={form.availableQty}
                onChange={(e) => setForm({ ...form, availableQty: e.target.value })}
                placeholder="Any"
                className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-2 text-sm font-mono focus:border-[var(--brand-primary)] focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 pt-1">
            <label className="flex items-center gap-2 text-xs text-[var(--text-primary)] cursor-pointer pt-5">
              <input
                type="checkbox"
                checked={form.isReusable}
                onChange={(e) => setForm({ ...form, isReusable: e.target.checked })}
                className="rounded border-[var(--border-strong)] accent-[var(--brand-primary)]"
              />
              <span className="font-medium">Reusable Packaging</span>
            </label>
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">Condition</label>
              <select
                value={form.condition}
                onChange={(e) =>
                  setForm({ ...form, condition: e.target.value as PackagingCondition })
                }
                className="w-full rounded-lg border border-[var(--border-strong)] px-2.5 py-2 text-xs bg-[var(--bg-surface)] focus:border-[var(--brand-primary)] focus:outline-none"
              >
                <option value="good">Good (Safe)</option>
                <option value="fair">Fair (Usable)</option>
                <option value="damaged">Damaged (Exclude)</option>
                <option value="contaminated">Contaminated (Exclude)</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
              Notes (optional)
            </label>
            <input
              type="text"
              maxLength={SECURITY_LIMITS.MAX_NOTES_LENGTH}
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              placeholder="e.g., Supplier SKU or best use case"
              className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-sm focus:border-[var(--brand-primary)] focus:outline-none"
            />
          </div>

          {previewMetrics && (
            <div className="rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-default)] p-3 text-xs space-y-1">
              <div className="font-semibold text-[var(--text-primary)]">Live Box Preview</div>
              <div className="flex justify-between text-[var(--text-secondary)]">
                <span>Inside Size:</span>
                <span className="font-mono text-[var(--text-primary)]">
                  {previewMetrics.internalValid
                    ? formatDimsTriple(previewMetrics.internalMm, form.dimensionUnit)
                    : 'Invalid'}
                </span>
              </div>
              <div className="flex justify-between text-[var(--text-secondary)]">
                <span>Estimated Material Used:</span>
                <span className="font-mono text-[var(--text-primary)]">
                  {formatMass(previewMetrics.massG)} ({formatArea(previewMetrics.surfaceCm2)})
                </span>
              </div>
            </div>
          )}

          {formError && (
            <div className="rounded-lg bg-[var(--rose-bg)] border border-[var(--rose-border)] px-3 py-2 text-xs text-[var(--rose-text)]">
              {formError}
            </div>
          )}

          <button
            type="submit"
            className="w-full rounded-lg bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-cta-text)] py-2.5 text-sm font-semibold transition-colors cursor-pointer"
          >
            {form.id ? 'Update Box in Library' : 'Add Box to Library'}
          </button>
        </form>
        )}
      </div>

      {/* Saved Packaging Library List */}
      <div className="lg:col-span-8 bg-[var(--bg-surface)] rounded-xl border border-[var(--border-default)] p-5 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-[var(--text-primary)]">
              Available Boxes ({boxes.length})
            </h2>
            <p className="text-xs text-[var(--text-secondary)]">
              Saved locally in your browser.
            </p>
          </div>
        </div>

        {boxes.length === 0 ? (
          <div className="rounded-lg border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface-subtle)] p-10 text-center space-y-1.5">
            <div className="text-sm font-medium text-[var(--text-primary)]">No boxes added yet.</div>
            <p className="text-xs text-[var(--text-secondary)]">
              Add your available shipping boxes to begin.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {boxes.map((box) => {
              const { internalMm } = resolveBoxDimensionsMm(box);
              const { externalMm } = resolveBoxDimensionsMm(box);
              const area = calcExternalSurfaceAreaCm2(externalMm);
              const mass = (area / 10000) * box.boardGsm;
              const vol = calcVolumeCm3(internalMm);
              const preset = MATERIAL_PRESETS[box.materialType];

              return (
                <div
                  key={box.id}
                  className="rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface)] p-4 hover:border-[var(--border-strong)] transition-colors flex flex-col justify-between gap-3"
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-start gap-2.5 min-w-0">
                        {(boxPhotos[box.id] ?? box.photoAssetPath) && (
                          <img
                            src={boxPhotos[box.id] ?? box.photoAssetPath}
                            alt={`${box.name} photo`}
                            className="w-12 h-12 rounded-md object-cover border border-[var(--border-default)] shrink-0 bg-[var(--bg-surface-subtle)]"
                          />
                        )}
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <h3 className="text-sm font-semibold text-[var(--text-primary)]">{box.name}</h3>
                          {box.isReusable && (
                            <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-[var(--bg-sage)] text-[var(--brand-text)]">
                              <Recycle className="w-2.5 h-2.5" /> Reusable
                            </span>
                          )}
                          {(box.condition === 'damaged' || box.condition === 'contaminated') && (
                            <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-[var(--rose-bg)] text-[var(--rose-text)]">
                              <ShieldAlert className="w-2.5 h-2.5" /> {box.condition}
                            </span>
                          )}
                        </div>
                        <span className="text-[11px] text-[var(--text-secondary)]">{preset.label}</span>
                        </div>
                      </div>
                      {box.availableQty !== null && (
                        <span
                          className={`text-[11px] font-medium px-2 py-0.5 rounded-full shrink-0 ${
                            box.availableQty === 0
                              ? 'bg-[var(--rose-bg)] text-[var(--rose-text)]'
                              : 'bg-[var(--bg-surface-subtle)] text-[var(--text-secondary)]'
                          }`}
                        >
                          {box.availableQty === 0 ? 'Out of stock' : `${box.availableQty} in stock`}
                        </span>
                      )}
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-xs bg-[var(--bg-surface-subtle)] rounded-md p-2.5 border border-[var(--border-default)]">
                      <div>
                        <div className="text-[11px] text-[var(--text-secondary)]">Inside Size</div>
                        <div className="font-mono font-medium text-[var(--text-primary)]">
                          {formatDimsTriple(internalMm, box.dimensionUnit)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-[var(--text-secondary)]">Space Inside</div>
                        <div className="font-mono font-medium text-[var(--text-primary)]">
                          {formatVolume(vol)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-[var(--text-secondary)]">Est. Material Used</div>
                        <div className="font-mono font-medium text-[var(--text-primary)]">
                          {formatMass(mass)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-[var(--text-secondary)]">Surface Area</div>
                        <div className="font-mono font-medium text-[var(--text-primary)]">
                          {formatArea(area)}
                        </div>
                      </div>
                    </div>

                    {box.notes && (
                      <p className="text-xs text-[var(--text-secondary)] leading-snug">{box.notes}</p>
                    )}
                  </div>

                  <div className="flex items-center justify-end gap-1.5 pt-2 border-t border-[var(--border-default)]">
                    <button
                      type="button"
                      onClick={() => startEdit(box)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-subtle)] cursor-pointer"
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => duplicateBox(box)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-subtle)] cursor-pointer"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      Duplicate
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (editingBoxId === box.id) {
                          setEditingBoxId(null);
                          setForm(EMPTY_FORM);
                        }
                        onDeleteBox(box.id);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium text-[var(--rose-text)] hover:bg-[var(--rose-bg)] cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Delete
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
