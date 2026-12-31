// A workflow of a study that a member opens in the builder, handed over in this tab only.
// `study` says which one it is of, and how it stands there.
export type ForBuilder = { name: string; drawing: unknown; workflow: unknown; digest: string; study?: { id: string; name: string; version: number; next: number; approved: string[] } };

const KEY = 'biochef.for-builder';

export function sendToBuilder(item: ForBuilder): void {
  sessionStorage.setItem(KEY, JSON.stringify(item));
}

export function waitsForBuilder(): boolean {
  try {
    return sessionStorage.getItem(KEY) !== null;
  } catch {
    return false;
  }
}

// Once: a reload of the builder does not bring it again.
export function takeForBuilder(): ForBuilder | null {
  try {
    const text = sessionStorage.getItem(KEY);
    sessionStorage.removeItem(KEY);
    const item = text ? (JSON.parse(text) as Partial<ForBuilder>) : null;
    return item && typeof item.name === 'string' && typeof item.digest === 'string' ? (item as ForBuilder) : null;
  } catch {
    return null;
  }
}
