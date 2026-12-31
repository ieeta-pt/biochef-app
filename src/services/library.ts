import type { KeptWorkflow } from '../core/workflow/library';

// The workflows this browser keeps to open again. They are not sent anywhere.
const DB = 'biochef-library';
const STORE = 'workflows';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function run<T>(mode: IDBTransactionMode, make: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = make(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error('This browser did not keep the workflow.'));
    });
  } finally {
    db.close();
  }
}

export const library = {
  // The one changed last comes first.
  all: async () => (await run('readonly', (store) => store.getAll() as IDBRequest<KeptWorkflow[]>)).sort((a, b) => Date.parse(b.savedAt) - Date.parse(a.savedAt)),
  put: (workflow: KeptWorkflow) => run('readwrite', (store) => store.put(workflow)).then(() => undefined),
  remove: (id: string) => run('readwrite', (store) => store.delete(id)).then(() => undefined),
};
