// Which runs' results this person opened in this browser. The page of the results writes it.
const key = (sub: string) => `biochef.results.opened.${sub}`;

export function openedRuns(sub: string | undefined): Set<string> {
  if (!sub) return new Set();
  try {
    return new Set(JSON.parse(localStorage.getItem(key(sub)) ?? '[]') as string[]);
  } catch {
    return new Set();
  }
}

// Said to the page of the study, which takes `Results are ready` away without waiting for its next read.
export const OPENED = 'biochef:results-opened';

export function markOpened(sub: string, jobId: string): void {
  const all = openedRuns(sub);
  if (all.has(jobId)) return;
  all.add(jobId);
  try {
    localStorage.setItem(key(sub), JSON.stringify([...all]));
  } catch {
    // Without storage the page says again that there are results, and nothing else.
  }
  window.dispatchEvent(new Event(OPENED));
}
