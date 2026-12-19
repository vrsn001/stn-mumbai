export interface SavedTicketQr {
  dataUrl: string;
  label: string;
  savedAt: number;
}

const DB_NAME = 'stn-mumbai-wallet';
const STORE_NAME = 'qr';
const KEY_CURRENT = 'current-qr';

let memoryFallback: SavedTicketQr | null = null;

function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined' && indexedDB !== null;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB open failed'));
  });
}

/** Loads the locally stored QR ticket image (never leaves this device). */
export async function loadTicketQr(): Promise<SavedTicketQr | null> {
  if (!hasIndexedDb()) return memoryFallback;
  try {
    const db = await openDb();
    return await new Promise<SavedTicketQr | null>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(KEY_CURRENT);
      req.onsuccess = () => {
        const val = req.result as SavedTicketQr | undefined;
        resolve(val && typeof val.dataUrl === 'string' ? val : null);
      };
      req.onerror = () => resolve(null);
    });
  } catch {
    return memoryFallback;
  }
}

/** Persists a QR ticket image data URL locally in IndexedDB for zero-signal underground gates. */
export async function saveTicketQr(entry: SavedTicketQr): Promise<boolean> {
  memoryFallback = entry;
  if (!hasIndexedDb()) return true;
  try {
    const db = await openDb();
    return await new Promise<boolean>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(entry, KEY_CURRENT);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    });
  } catch {
    return false;
  }
}

/** Deletes the locally stored QR ticket image. */
export async function clearTicketQr(): Promise<void> {
  memoryFallback = null;
  if (!hasIndexedDb()) return;
  try {
    const db = await openDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(KEY_CURRENT);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore storage cleanup errors.
  }
}
