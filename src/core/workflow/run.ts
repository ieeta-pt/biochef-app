// What a step gave when it ran, kept on the canvas until the next run and never written down.
export interface StepRun {
  failed: boolean;
  // What the tool or the runner said went wrong.
  message: string;
  // All the tool wrote to stderr.
  log: string;
}

const MESSAGE_LINES = 10;

const hasContent = (value: unknown) => {
  if (typeof value !== 'object' || value === null || !('data' in value)) return false;
  const data = (value as { data: unknown }).data;
  return typeof data === 'string' ? data !== '' : data instanceof Uint8Array && data.length > 0;
};

// A step failed when none of its outputs has anything in it. Its message is what the runner said,
// or the end of what the tool wrote, and the log keeps all of it.
export function stepRun(outputs: Record<string, unknown> | undefined, messages: string[] | undefined): StepRun {
  const [stderr = '', ...said] = messages ?? [];
  const failed = !Object.values(outputs ?? {}).some(hasContent);
  const end = stderr.trimEnd().split('\n').slice(-MESSAGE_LINES).join('\n');
  const message = said.filter(Boolean).join('\n') || end || (failed ? 'It gave nothing, and said nothing.' : '');
  return { failed, message, log: stderr };
}

export function thrownRun(error: unknown): StepRun {
  return { failed: true, message: error instanceof Error ? error.message : String(error), log: '' };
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
