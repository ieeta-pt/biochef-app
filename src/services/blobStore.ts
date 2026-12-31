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

// Kept as a Blob, which the browser writes apart: a text or bytes written as they are can have 133 MB
// in Chrome, and a longer one is not kept.
export async function putBlob(id: string, bytes: Uint8Array | string, type: StoredBlob["type"] = "binary") {
  const db = await openDB();
  const put = (value: Blob | Uint8Array | string) =>
    new Promise<string>((resolve, reject) => {
      const store = tx(db, "readwrite");
      store.put({ id, bytes: value, type, createdAt: Date.now() });
      // What does not fit is refused after the request itself went well.
      store.transaction.oncomplete = () => resolve(id);
      store.transaction.onabort = () => reject(store.transaction.error);
    });
  // A browser that keeps no Blob, as some do not in a private window, gets it as it is.
  return put(new Blob([bytes as BlobPart])).catch(() => put(bytes));
}

export async function getBlob(id: string) {
  const db = await openDB();
  const found = await new Promise<(StoredBlob & { bytes: unknown }) | null>((resolve, reject) => {
    const req = tx(db).get(id);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
  // One kept by an earlier version is as it was.
  if (!found || !((found.bytes as unknown) instanceof Blob)) return found;
  const blob = found.bytes as unknown as Blob;
  return { ...found, bytes: found.type === 'text' ? await blob.text() : new Uint8Array(await blob.arrayBuffer()) } as StoredBlob;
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