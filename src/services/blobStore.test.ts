import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getBlob, putBlob } from './blobStore';

// A store in memory with what this file uses of IndexedDB. `refuses` says what it does not keep.
const kept = new Map<string, { bytes: unknown }>();
let refuses: (value: unknown) => boolean = () => false;
const later = (what: () => void) => queueMicrotask(what);
const answer = (result: unknown) => {
  const req = { result, onsuccess: null as null | (() => void), onerror: null };
  later(() => req.onsuccess?.());
  return req;
};
const transaction = () => {
  const tx = { error: null as Error | null, oncomplete: null as null | (() => void), onabort: null as null | (() => void), objectStore: () => store };
  const store = {
    transaction: tx,
    put: (each: { id: string; bytes: unknown }) => {
      const no = refuses(each.bytes);
      if (no) tx.error = new Error('not kept');
      else kept.set(each.id, each);
      later(() => (no ? tx.onabort?.() : tx.oncomplete?.()));
    },
    get: (id: string) => answer(kept.get(id)),
  };
  return tx;
};

beforeEach(() => {
  kept.clear();
  refuses = () => false;
  vi.stubGlobal('indexedDB', { open: () => answer({ transaction }) });
});
afterEach(() => vi.unstubAllGlobals());

describe('the files this browser keeps', () => {
  it('come back as they were, a text as text and the rest as bytes, and are kept apart as a Blob', async () => {
    await putBlob('a', 'chr1\t101\n', 'text');
    await putBlob('b', new Uint8Array([31, 139, 0]));
    expect([...kept.values()].every(({ bytes }) => bytes instanceof Blob)).toBe(true);
    expect(await getBlob('a')).toMatchObject({ type: 'text', bytes: 'chr1\t101\n' });
    expect((await getBlob('b'))!.bytes).toEqual(new Uint8Array([31, 139, 0]));
    expect(await getBlob('c')).toBeNull();
  });

  it('come back when they were kept as they are, by an earlier version or by a browser that keeps no Blob', async () => {
    refuses = (value) => value instanceof Blob;
    await putBlob('a', 'chr1\t101\n', 'text');
    expect(kept.get('a')!.bytes).toBe('chr1\t101\n');
    expect((await getBlob('a'))!.bytes).toBe('chr1\t101\n');
  });

  it('say so when there is no room, which the browser says after the request', async () => {
    refuses = () => true;
    await expect(putBlob('a', 'chr1')).rejects.toThrow('not kept');
  });
});
