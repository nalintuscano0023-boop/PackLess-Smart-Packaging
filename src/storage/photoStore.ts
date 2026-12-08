import { sanitizeId, sanitizePhotoDataUrl } from '../security/sanitize';

const DB_NAME = 'packless_photos_db';
const DB_VERSION = 1;
const STORE_NAME = 'box_photos';

interface StoredPhotoRow {
  boxId: string;
  dataUrl: string;
  updatedAt: string;
}

// Safe session fallback when IndexedDB is unavailable (e.g. strict private mode or tests)
const memoryPhotoFallback = new Map<string, string>();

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
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open photo storage'));
  });
}

/**
 * Stores a validated, compressed box photo in IndexedDB (never in localStorage).
 */
export async function saveBoxPhoto(boxId: string, rawDataUrl: string): Promise<boolean> {
  const safeId = sanitizeId(boxId, 'box');
  const safeUrl = sanitizePhotoDataUrl(rawDataUrl);
  if (!safeUrl) return false;

  memoryPhotoFallback.set(safeId, safeUrl);

  if (!hasIndexedDb()) return true;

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
    });
    db.close();
    return true;
  } catch {
    return false;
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
  if (!hasIndexedDb()) return;

  try {
    const db = await openPhotoDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Photo clear failed'));
    });
    db.close();
  } catch {
    // Ignore storage errors gracefully
  }
}
