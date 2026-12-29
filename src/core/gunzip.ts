import pako from 'pako';

export const isGzip = (bytes: Uint8Array) => bytes.length > 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;

export class TooLarge extends Error {}

// What a .gz holds, member after member as bgzip writes them. It stops as soon as more than `limit`
// bytes came out, and throws TooLarge. When a member does not get to its end, or is not what its
// checksum says, nothing is given, because what came out is only a part and would look whole.
export function gunzip(bytes: Uint8Array, limit: number): Uint8Array {
  const chunks: Uint8Array[] = [];
  let total = 0;
  let at = 0;
  while (at < bytes.length && isGzip(bytes.subarray(at))) {
    const inflator = new pako.Inflate();
    inflator.onData = (chunk: Uint8Array) => {
      total += chunk.length;
      if (total > limit) throw new TooLarge();
      chunks.push(chunk);
    };
    inflator.onEnd = (status: number) => {
      inflator.err = status;
    };
    // Not said to be the last bytes, so that pako ends only where the member does.
    inflator.push(bytes.subarray(at), false);
    if (!inflator.ended) throw new Error('It ends in the middle, as when a download stops halfway.');
    if (inflator.err) throw new Error('It is damaged.');
    at += inflator.strm.next_in;
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}
