const DB_NAME = "biochef";
const DB_VERSION = 1;
const STORE = "blobs";

// A text is kept as text, anything else as bytes.
export type StoredBlob = { id: string; createdAt: number } & ({ type: 'text'; bytes: string } | { type: 'binary' | 'reference'; bytes: Uint8Array });

function openDB() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB is not available"));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function tx(db: IDBDatabase, mode: IDBTransactionMode = "readonly") {
  return db.transaction(STORE, mode).objectStore(STORE);
}

function genId() {
  return `b_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export async function putBlob(id: string, bytes: Uint8Array | string, type: StoredBlob["type"] = "binary") {
  const db = await openDB();
  return new Promise<string>((resolve, reject) => {
    const req = tx(db, "readwrite").put({ id, bytes, type, createdAt: Date.now() });
    req.onsuccess = () => resolve(id);
    req.onerror = () => reject(req.error);
  });
}

export async function getBlob(id: string) {
  const db = await openDB();
  return new Promise<StoredBlob | null>((resolve, reject) => {
    const req = tx(db).get(id);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

export async function deleteBlob(id: string) {
  const db = await openDB();
  return new Promise<void>((resolve, reject) => {
    const req = tx(db, "readwrite").delete(id);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

export async function listIds() {
  const db = await openDB();
  return new Promise<IDBValidKey[]>((resolve, reject) => {
    const req = tx(db).getAllKeys();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

export async function removeUnreferencedBlobs(keepIds: Iterable<string>) {
  const ids = await listIds();
  const keep = new Set<IDBValidKey>(keepIds);
  await Promise.all(ids.filter(id => !keep.has(id)).map(id => deleteBlob(String(id))));
}