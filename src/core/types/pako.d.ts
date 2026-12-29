// pako 1 has no types of its own. Only what the type detection and the .gz files use.
declare module 'pako' {
  export function inflateRaw(data: Uint8Array): Uint8Array;
  export class Inflate {
    err: number;
    ended: boolean;
    strm: { next_in: number };
    onData: (chunk: Uint8Array) => void;
    onEnd: (status: number) => void;
    push(data: Uint8Array, last: boolean): boolean;
  }
}
