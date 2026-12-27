import type { MemberKey } from '../../core/signed';

export interface StoredKeys {
  // issuer#sub
  person: string;
  // Neither private key can be exported: the browser keeps them and only uses them.
  signing: CryptoKey;
  result: CryptoKey;
  signingKey: MemberKey;
  resultKey: string;
  nonce: string;
  madeAt: string;
  copySavedAt: string | null;
  broughtAt: string | null;
  bindingToken: string | null;
}

const DB = 'biochef-keys';
const STORE = 'keys';

function request<T>(make: () => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const req = make();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'person' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('Another tab is using the keys of this browser.'));
  });
}

async function withStore<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    const tx = db.transaction(STORE, mode);
    const done = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error('The browser did not keep the keys.'));
    });
    // A failed request also aborts the transaction, and that is already thrown below.
    done.catch(() => undefined);
    const result = await request(() => run(tx.objectStore(STORE)));
    await done;
    return result;
  } finally {
    db.close();
  }
}

export const keyStore = {
  get: async (person: string) => ((await withStore('readonly', (s) => s.get(person))) as StoredKeys | undefined) ?? null,
  put: async (keys: StoredKeys) => void (await withStore('readwrite', (s) => s.put(keys))),
  remove: async (person: string) => void (await withStore('readwrite', (s) => s.delete(person))),
  // Writes and removes a record, to know before making keys whether they can be kept here.
  probe: async () => {
    await withStore('readwrite', (s) => s.put({ person: '#probe' }));
    await withStore('readwrite', (s) => s.delete('#probe'));
  },
};
