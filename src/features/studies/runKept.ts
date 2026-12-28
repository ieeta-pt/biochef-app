import { useCallback, useState } from 'react';

// What the person chose on the page to run, kept in this tab, so it is there again after signing in.
export type RunChoices = { where?: string; picked?: number; unticked: string[]; datasets: Record<string, string> };
const EMPTY: RunChoices = { unticked: [], datasets: {} };
const PREFIX = 'biochef.run.';

function read(key: string): RunChoices {
  try {
    const kept = JSON.parse(sessionStorage.getItem(PREFIX + key) ?? 'null') as Partial<RunChoices> | null;
    return kept && Array.isArray(kept.unticked) && typeof kept.datasets === 'object' && kept.datasets !== null ? { ...EMPTY, ...kept } as RunChoices : EMPTY;
  } catch {
    return EMPTY;
  }
}

export function useRunChoices(key: string): [RunChoices, (change: (now: RunChoices) => RunChoices) => void] {
  const [choices, setChoices] = useState(() => read(key));
  const change = useCallback(
    (next: (now: RunChoices) => RunChoices) =>
      setChoices((now) => {
        const after = next(now);
        try {
          sessionStorage.setItem(PREFIX + key, JSON.stringify(after));
        } catch {
          // Without storage the choices last as long as the page.
        }
        return after;
      }),
    [key],
  );
  return [choices, change];
}

export const datasetKey = (node: string, input: string) => `${node}\n${input}`;
