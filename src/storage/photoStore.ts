import { sanitizeId, sanitizePhotoDataUrl } from '../security/sanitize';
import {
  CaptureViewId,
  CapturedViewAnalysis,
  PersistedBoxCaptureSet,
} from '../types/packaging';

const DB_NAME = 'packless_photos_db';
const DB_VERSION = 2;
const STORE_NAME = 'box_photos';
const CAPTURE_STORE_NAME = 'box_capture_sets';

interface StoredPhotoRow {
  boxId: string;
  dataUrl: string;
  updatedAt: string;
}

export interface PhotoSaveOutcome {
  ok: boolean;
  error?: string;
}

// Safe session fallbacks when IndexedDB is unavailable (e.g. strict private mode or tests)
const memoryPhotoFallback = new Map<string, string>();
const memoryCaptureSetFallback = new Map<string, PersistedBoxCaptureSet>();

function hasIndexedDb(): boolean {
  return typeof window !== 'undefined' && typeof window.indexedDB !== 'undefined';
}

function openPhotoDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!hasIndexedDb()) {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = window.indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'boxId' });
      }
      if (!db.objectStoreNames.contains(CAPTURE_STORE_NAME)) {
        db.createObjectStore(CAPTURE_STORE_NAME, { keyPath: 'boxId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open photo storage'));
  });
}

function sanitizeCaptureSetForStorage(
  safeId: string,
  captureSet: PersistedBoxCaptureSet
): PersistedBoxCaptureSet | null {
  const orderedIds: CaptureViewId[] = ['front', 'side', 'top', 'angled'];
  const cleanViews: Partial<Record<CaptureViewId, CapturedViewAnalysis>> = {};
  let validPhotoCount = 0;

  for (const id of orderedIds) {
    const view = captureSet.views[id];
    if (!view) continue;
    const safePreview = sanitizePhotoDataUrl(view.previewDataUrl);
    if (!safePreview) continue;
    cleanViews[id] = {
      ...view,
      previewDataUrl: safePreview,
    };
    validPhotoCount++;
  }

  if (validPhotoCount === 0) return null;

  return {
    boxId: safeId,
    refSpec: captureSet.refSpec,
    views: cleanViews,
    reconstruction: captureSet.reconstruction,
    updatedAt: captureSet.updatedAt || new Date().toISOString(),
  };
}

/**
 * Stores a validated, compressed box photo in IndexedDB with explicit failure status.
 */
export async function saveBoxPhotoDetailed(
  boxId: string,
  rawDataUrl: string
): Promise<PhotoSaveOutcome> {
  const safeId = sanitizeId(boxId, 'box');
  const safeUrl = sanitizePhotoDataUrl(rawDataUrl);
  if (!safeUrl) {
    return { ok: false, error: 'Uploaded image data could not be validated for storage.' };
  }

  memoryPhotoFallback.set(safeId, safeUrl);

  if (!hasIndexedDb()) {
    return {
      ok: true,
    };
  }

  try {
    const db = await openPhotoDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const row: StoredPhotoRow = {
        boxId: safeId,
        dataUrl: safeUrl,
        updatedAt: new Date().toISOString(),
      };
      store.put(row);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Photo write failed'));
      tx.onabort = () => reject(tx.error ?? new Error('Photo storage transaction aborted'));
    });
    db.close();
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? `Could not save box photo permanently (${err.message}). Keeping session preview.`
          : 'Could not save box photo permanently in browser storage. Keeping session preview.',
    };
  }
}

/**
 * Stores a validated, compressed box photo in IndexedDB (never in localStorage).
 */
export async function saveBoxPhoto(boxId: string, rawDataUrl: string): Promise<boolean> {
  const outcome = await saveBoxPhotoDetailed(boxId, rawDataUrl);
  return outcome.ok;
}

export async function saveBoxCaptureSet(
  boxId: string,
  captureSet: PersistedBoxCaptureSet
): Promise<PhotoSaveOutcome> {
  const safeId = sanitizeId(boxId, 'box');
  const cleanSet = sanitizeCaptureSetForStorage(safeId, captureSet);
  if (!cleanSet) {
    await deleteBoxCaptureSet(safeId);
    return { ok: true };
  }

  memoryCaptureSetFallback.set(safeId, cleanSet);

  if (!hasIndexedDb()) {
    return { ok: true };
  }

  try {
    const db = await openPhotoDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(CAPTURE_STORE_NAME, 'readwrite');
      const store = tx.objectStore(CAPTURE_STORE_NAME);
      store.put(cleanSet);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Box capture set write failed'));
      tx.onabort = () => reject(tx.error ?? new Error('Box capture storage aborted'));
    });
    db.close();
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? `Could not persist multi-photo box measurements (${err.message}).`
          : 'Could not persist multi-photo box measurements to browser storage.',
    };
  }
}

export async function loadBoxCaptureSet(boxId: string): Promise<PersistedBoxCaptureSet | null> {
  const safeId = sanitizeId(boxId, 'box');
  if (!hasIndexedDb()) {
    return memoryCaptureSetFallback.get(safeId) ?? null;
  }

  try {
    const db = await openPhotoDb();
    const row = await new Promise<PersistedBoxCaptureSet | undefined>((resolve, reject) => {
      const tx = db.transaction(CAPTURE_STORE_NAME, 'readonly');
      const store = tx.objectStore(CAPTURE_STORE_NAME);
      const req = store.get(safeId);
      req.onsuccess = () => resolve(req.result as PersistedBoxCaptureSet | undefined);
      req.onerror = () => reject(req.error ?? new Error('Capture set read failed'));
    });
    db.close();

    if (row) {
      const clean = sanitizeCaptureSetForStorage(safeId, row);
      if (clean) {
        memoryCaptureSetFallback.set(safeId, clean);
        return clean;
      }
    }
    return memoryCaptureSetFallback.get(safeId) ?? null;
  } catch {
    return memoryCaptureSetFallback.get(safeId) ?? null;
  }
}

export async function loadAllBoxCaptureSets(
  boxIds: string[]
): Promise<Record<string, PersistedBoxCaptureSet>> {
  const results: Record<string, PersistedBoxCaptureSet> = {};
  if (boxIds.length === 0) return results;

  if (!hasIndexedDb()) {
    for (const id of boxIds) {
      const clean = memoryCaptureSetFallback.get(sanitizeId(id, 'box'));
      if (clean) results[id] = clean;
    }
    return results;
  }

  try {
    const db = await openPhotoDb();
    const rows = await new Promise<PersistedBoxCaptureSet[]>((resolve, reject) => {
      const tx = db.transaction(CAPTURE_STORE_NAME, 'readonly');
      const store = tx.objectStore(CAPTURE_STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => resolve((req.result as PersistedBoxCaptureSet[]) ?? []);
      req.onerror = () => reject(req.error ?? new Error('Capture set list failed'));
    });
    db.close();

    const idSet = new Set(boxIds);
    for (const row of rows) {
      if (!row || !idSet.has(row.boxId)) continue;
      const clean = sanitizeCaptureSetForStorage(row.boxId, row);
      if (clean) {
        results[row.boxId] = clean;
        memoryCaptureSetFallback.set(row.boxId, clean);
      }
    }
    return results;
  } catch {
    for (const id of boxIds) {
      const clean = memoryCaptureSetFallback.get(sanitizeId(id, 'box'));
      if (clean) results[id] = clean;
    }
    return results;
  }
}

export async function deleteBoxCaptureSet(boxId: string): Promise<void> {
  const safeId = sanitizeId(boxId, 'box');
  memoryCaptureSetFallback.delete(safeId);
  if (!hasIndexedDb()) return;

  try {
    const db = await openPhotoDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(CAPTURE_STORE_NAME, 'readwrite');
      const store = tx.objectStore(CAPTURE_STORE_NAME);
      store.delete(safeId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Capture set delete failed'));
    });
    db.close();
  } catch {
    // Ignore storage delete errors gracefully
  }
}

export async function loadBoxPhoto(boxId: string): Promise<string | null> {
  const safeId = sanitizeId(boxId, 'box');
  if (!hasIndexedDb()) {
    return memoryPhotoFallback.get(safeId) ?? null;
  }

  try {
    const db = await openPhotoDb();
    const row = await new Promise<StoredPhotoRow | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(safeId);
      req.onsuccess = () => resolve(req.result as StoredPhotoRow | undefined);
      req.onerror = () => reject(req.error ?? new Error('Photo read failed'));
    });
    db.close();

    const safe = sanitizePhotoDataUrl(row?.dataUrl);
    if (safe) {
      memoryPhotoFallback.set(safeId, safe);
      return safe;
    }
    return memoryPhotoFallback.get(safeId) ?? null;
  } catch {
    return memoryPhotoFallback.get(safeId) ?? null;
  }
}

export async function loadAllBoxPhotos(boxIds: string[]): Promise<Record<string, string>> {
  const results: Record<string, string> = {};
  if (boxIds.length === 0) return results;

  if (!hasIndexedDb()) {
    for (const id of boxIds) {
      const safe = memoryPhotoFallback.get(sanitizeId(id, 'box'));
      if (safe) results[id] = safe;
    }
    return results;
  }

  try {
    const db = await openPhotoDb();
    const rows = await new Promise<StoredPhotoRow[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => resolve((req.result as StoredPhotoRow[]) ?? []);
      req.onerror = () => reject(req.error ?? new Error('Photo list failed'));
    });
    db.close();

    const idSet = new Set(boxIds);
    for (const row of rows) {
      if (!row || !idSet.has(row.boxId)) continue;
      const safe = sanitizePhotoDataUrl(row.dataUrl);
      if (safe) {
        results[row.boxId] = safe;
        memoryPhotoFallback.set(row.boxId, safe);
      }
    }
    return results;
  } catch {
    for (const id of boxIds) {
      const safe = memoryPhotoFallback.get(sanitizeId(id, 'box'));
      if (safe) results[id] = safe;
    }
    return results;
  }
}

export async function deleteBoxPhoto(boxId: string): Promise<void> {
  const safeId = sanitizeId(boxId, 'box');
  memoryPhotoFallback.delete(safeId);
  if (!hasIndexedDb()) return;

  try {
    const db = await openPhotoDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.delete(safeId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Photo delete failed'));
    });
    db.close();
  } catch {
    // Ignore storage errors gracefully
  }
}

export async function clearAllBoxPhotos(): Promise<void> {
  memoryPhotoFallback.clear();
  memoryCaptureSetFallback.clear();
  if (!hasIndexedDb()) return;

  try {
    const db = await openPhotoDb();
    await new Promise<void>((resolve, reject) => {
      const storeNames = db.objectStoreNames.contains(CAPTURE_STORE_NAME)
        ? [STORE_NAME, CAPTURE_STORE_NAME]
        : [STORE_NAME];
      const tx = db.transaction(storeNames, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      if (db.objectStoreNames.contains(CAPTURE_STORE_NAME)) {
        tx.objectStore(CAPTURE_STORE_NAME).clear();
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Photo clear failed'));
    });
    db.close();
  } catch {
    // Ignore storage errors gracefully
  }
}
