import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { gunzip, isGzip, TooLarge } from './gunzip';

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const gz = (words: string) => new Uint8Array(gzipSync(Buffer.from(words)));

describe('a .gz file', () => {
  it('opens to what it holds, also when it has several members, as bgzip writes them', () => {
    expect(isGzip(gz('@r1\nACGT\n+\nIIII\n'))).toBe(true);
    expect(text(gunzip(gz('@r1\nACGT\n+\nIIII\n'), 1000))).toBe('@r1\nACGT\n+\nIIII\n');
    const one = gz('@r1\nACGT\n+\nIIII\n');
    const two = gz('@r2\nTTTT\n+\nIIII\n');
    const both = new Uint8Array([...one, ...two]);
    expect(text(gunzip(both, 1000))).toBe('@r1\nACGT\n+\nIIII\n@r2\nTTTT\n+\nIIII\n');
  });

  it('stops as soon as more than the limit came out', () => {
    expect(() => gunzip(gz('A'.repeat(100_000)), 50_000)).toThrow(TooLarge);
  });
});
