import { whenSignedOut } from './login/login';

// What this browser keeps of the runs a person sends, by person: the exact bytes of a run until the
// coordinator answers, and which dataset went to each input, which the coordinator does not say.

// A run that is signed and sealed, kept before it is sent, so sending it again sends the same bytes.
export type Unsent = { key: string; person: string; studyId: string; digest: string; requestId: string; nodes: string[]; body: string; at: string };
// The datasets of each input in each node, for running it again with the same.
export type SentRun = { key: string; person: string; studyId: string; digest: string; requestId: string; inputs: Record<string, Record<string, string>>; at: string };

// A send that is going on, in this tab, across the logins it needs.
export const SENDING = 'biochef.sending';
const DB = 'biochef-runs';
const UNSENT = 'unsent';
const SENT = 'sent';
// As long as the coordinator keeps a run.
export const KEEP_MS = 30 * 24 * 3600_000;

export const keyOf = (person: string, requestId: string) => `${person}\n${requestId}`;

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(UNSENT, { keyPath: 'key' });
      req.result.createObjectStore(SENT, { keyPath: 'key' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function run<T>(store: string, mode: IDBTransactionMode, make: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(store, mode);
      const req = make(tx.objectStore(store));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error('This browser did not keep the run.'));
    });
  } finally {
    db.close();
  }
}

const all = <T>(store: string) => run(store, 'readonly', (s) => s.getAll() as IDBRequest<T[]>);

export const unsentRuns = {
  put: (item: Unsent) => run(UNSENT, 'readwrite', (s) => s.put(item)).then(() => undefined),
  remove: (key: string) => run(UNSENT, 'readwrite', (s) => s.delete(key)).then(() => undefined),
  of: async (person: string, studyId: string) => (await all<Unsent>(UNSENT)).filter((u) => u.person === person && u.studyId === studyId),
  clear: () => run(UNSENT, 'readwrite', (s) => s.clear()).then(() => undefined),
};

// At Sign out, no run signed and not sent stays, of anyone. The app itself listens, because the pages
// that send are loaded only when they open, and a person can sign out from any other.
export const dropUnsentAtSignOut = (): (() => void) =>
  whenSignedOut(() => {
    sessionStorage.removeItem(SENDING);
    unsentRuns.clear().catch((error: unknown) => console.warn('The runs not sent were not cleared', error));
  });

export const sentRuns = {
  put: (item: SentRun) => run(SENT, 'readwrite', (s) => s.put(item)).then(() => undefined),
  remove: (key: string) => run(SENT, 'readwrite', (s) => s.delete(key)).then(() => undefined),
  get: async (person: string, requestId: string, now = Date.now()): Promise<SentRun | null> => {
    const item = (await run(SENT, 'readonly', (s) => s.get(keyOf(person, requestId)) as IDBRequest<SentRun | undefined>)) ?? null;
    return item && now - Date.parse(item.at) <= KEEP_MS ? item : null;
  },
  // The newest run of a workflow that this browser sent, for running it again.
  latest: async (person: string, studyId: string, digest: string, now = Date.now()): Promise<SentRun | null> => {
    const mine = (await all<SentRun>(SENT)).filter((r) => r.person === person && r.studyId === studyId && r.digest === digest && now - Date.parse(r.at) <= KEEP_MS);
    return mine.sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0] ?? null;
  },
  forgetOld: async (now = Date.now()) => {
    for (const item of await all<SentRun>(SENT)) if (now - Date.parse(item.at) > KEEP_MS) await run(SENT, 'readwrite', (s) => s.delete(item.key));
  },
};
