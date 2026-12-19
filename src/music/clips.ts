"use client";

/**
 * The mixer's own tracks, kept on this device only (IndexedDB), so a recording survives a reload.
 * Nothing is uploaded. Safari may clear site data after a long time without visits; the page says so.
 */

const DB = "promptplay-mix";
const STORE = "clips";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const req = fn(db.transaction(STORE, mode).objectStore(STORE));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  } finally {
    db.close();
  }
}

export const saveClip = (id: string, blob: Blob) => run("readwrite", (s) => s.put(blob, id)).then(() => true).catch(() => false);
export const loadClip = (id: string) => run<Blob | undefined>("readonly", (s) => s.get(id)).catch(() => undefined);
export const deleteClip = (id: string) => run("readwrite", (s) => s.delete(id)).then(() => true).catch(() => false);
export const clearClips = () => run("readwrite", (s) => s.clear()).then(() => true).catch(() => false);
