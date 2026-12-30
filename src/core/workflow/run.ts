// What a step gave when it ran, kept on the canvas until the next run and never written down.
export interface StepRun {
  failed: boolean;
  // What the tool or the runner said went wrong.
  message: string;
  // All the tool wrote to stderr.
  log: string;
}

// Tools say what went wrong at the end, after lines about their version and progress.
const MESSAGE_LINES = 5;

const hasContent = (value: unknown) => {
  if (typeof value !== 'object' || value === null || !('data' in value)) return false;
  const data = (value as { data: unknown }).data;
  return typeof data === 'string' ? data !== '' : data instanceof Uint8Array && data.length > 0;
};

// A step failed when nothing came out of it and the tool or the runner said something. Nothing
// at all is a result too, as when no line matches what was looked for. A tool that ended with 0 did
// not fail for what it wrote: then only the runner can say it did, as when a file did not come out.
// Without a code, or with another one, what it wrote counts, because many tools end with 1 without
// an error, as grep does when no line matches. The message is the end of what the tool wrote, then
// what the runner said, and the log keeps all the tool wrote.
export function stepRun(outputs: Record<string, unknown> | undefined, messages: string[] | undefined, exitCode?: number): StepRun {
  const [stderr = '', ...said] = messages ?? [];
  const message = [stderr.trimEnd().split('\n').slice(-MESSAGE_LINES).join('\n'), ...said].filter(Boolean).join('\n');
  const counts = exitCode === 0 ? said.filter(Boolean).join('\n') : message;
  const failed = counts !== '' && !Object.values(outputs ?? {}).some(hasContent);
  return { failed, message, log: stderr };
}

export function thrownRun(error: unknown): StepRun {
  return { failed: true, message: error instanceof Error ? error.message : String(error), log: '' };
}

// How many bytes a value on the canvas holds. Counted once for each value, since the panel asks each
// time it is drawn.
const counted = new WeakMap<object, number>();
export function bytesOf(value: unknown): number {
  if (typeof value !== 'object' || value === null) return 0;
  let bytes = counted.get(value);
  if (bytes === undefined) {
    const { data } = value as { data?: unknown };
    bytes = typeof data === 'string' ? new TextEncoder().encode(data).length : data instanceof Uint8Array ? data.length : 0;
    counted.set(value, bytes);
  }
  return bytes;
}

// "820 B", "2.1 kB", "2.1 MB".
export function sizeOf(bytes: number): string {
  if (bytes < 1000) return `${bytes} B`;
  const units = ['kB', 'MB', 'GB'];
  let value = bytes / 1000;
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit += 1;
  }
  return `${value.toFixed(1)} ${units[unit]}`;
}

// The first lines of a text, without reading past what they need.
export function firstLines(text: string, count: number): string {
  let end = -1;
  for (let line = 0; line < count; line += 1) {
    end = text.indexOf('\n', end + 1);
    if (end === -1) return text;
  }
  return text.slice(0, end);
}

// "1.2 s", from milliseconds.
export const seconds = (milliseconds: number) => `${(milliseconds / 1000).toFixed(1)} s`;
