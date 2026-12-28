// What the registry and the coordinator say of the person's studies, read once for the whole tab.
// The bar and the pages of the studies ask here, so a page that is open and the bar do not ask twice
// for the same thing. The registry does not say what changed, so each read asks again for all of it.

// Who reads: the bar, or a page. Each reads anew on its own turn, and takes what the other read a
// moment ago.
export type Reader = 'bar' | 'page';
type Entry = { at: number; by: Reader; done: boolean; read: Promise<unknown> };

// An answer the other reader had this recently is given again. One still on its way is shared. It only
// covers two that start together, so what one shows is never much older than its own turn.
export const FRESH_MS = 5_000;
// Something the person does can be several requests, one after the other. Whoever is told waits this
// long, and reads once for all of them.
export const SETTLE_MS = 400;

const entries = new Map<string, Entry>();
const listeners = new Set<() => void>();

export function shared<T>(key: string, load: () => Promise<T>, by: Reader = 'page', now = Date.now()): Promise<T> {
  const held = entries.get(key);
  if (held && (!held.done || (held.by !== by && now - held.at < FRESH_MS))) return held.read as Promise<T>;
  const read = load();
  const entry: Entry = { at: now, by, done: false, read };
  entries.set(key, entry);
  read.then(
    () => void (entry.done = true),
    // A read that failed is not given again.
    () => void (entries.get(key) === entry && entries.delete(key)),
  );
  return read;
}

// After something the person did, what was read is old: the next read asks again, and whoever shows
// the studies is told. The services say it after each thing they change, so no page has to remember to.
export function readAgain(): void {
  entries.clear();
  listeners.forEach((tell) => tell());
}

export function onReadAgain(tell: () => void): () => void {
  listeners.add(tell);
  return () => void listeners.delete(tell);
}

// When the person signs out nothing of theirs stays.
export function forgetFeed(): void {
  entries.clear();
}
