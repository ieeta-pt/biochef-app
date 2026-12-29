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

  it('says so when it ends in the middle or is damaged, and does not give the part that came out', () => {
    const words = Array.from({ length: 5000 }, (_, index) => `@r${index}\nACGT\n+\nIIII\n`).join('');
    const whole = gz(words);
    const twice = new Uint8Array([...whole, ...whole]);
    for (const cut of [whole.slice(0, whole.length / 2), whole.slice(0, -8), whole.slice(0, -1), twice.slice(0, -20)]) {
      expect(() => gunzip(cut, 1_000_000)).toThrow('ends in the middle');
    }
    const changed = (at: number) => whole.map((byte, index) => (index === at ? byte ^ 0xff : byte));
    expect(() => gunzip(changed(whole.length - 6), 1_000_000)).toThrow('damaged');
    expect(() => gunzip(changed(whole.length >> 1), 1_000_000)).toThrow();
    // What comes after the last member is not part of the file.
    expect(text(gunzip(new Uint8Array([...whole, 0, 0, 0]), 1_000_000))).toBe(words);
  });

  it('stops as soon as more than the limit came out', () => {
    expect(() => gunzip(gz('A'.repeat(100_000)), 50_000)).toThrow(TooLarge);
  });
});
