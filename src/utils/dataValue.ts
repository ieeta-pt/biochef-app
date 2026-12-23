export type TextDataValue = { kind: 'text'; data: string };
export type BinaryDataValue = { kind: 'binary'; data: Uint8Array };
/** The data is kept in IndexedDB, under this id */
export type ReferenceDataValue = { kind: 'reference'; data: string };

/** What goes in and out of a node: a file's content, or where to find it */
export type DataValue = TextDataValue | BinaryDataValue | ReferenceDataValue;

export function makeTextDataValue(data?: string | null): TextDataValue {
  return { kind: 'text', data: data ?? '' };
}

export function makeBinaryDataValue(data: Uint8Array): BinaryDataValue {
  return { kind: 'binary', data };
}

export function makeReferenceDataValue(data: string): ReferenceDataValue {
  return { kind: 'reference', data };
}

export function isDataValue(value: unknown): value is DataValue {
  return typeof value === 'object' && value !== null && 'kind' in value && 'data' in value;
}

export function dataValueToString(value: unknown): string {
  if (!isDataValue(value)) return '';
  if (value.kind === 'binary') return `[binary ${value.data.length ?? 0} bytes]`;
  return value.kind === 'text' ? value.data : '';
}
