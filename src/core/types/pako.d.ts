// pako 1 has no types of its own. Only what the type detection uses.
declare module 'pako' {
  export function inflateRaw(data: Uint8Array): Uint8Array;
}
