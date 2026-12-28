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

export function markOpened(sub: string, jobId: string): void {
  const all = openedRuns(sub);
  all.add(jobId);
  localStorage.setItem(key(sub), JSON.stringify([...all]));
}
