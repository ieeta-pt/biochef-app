import { useCallback, useState } from 'react';

// What the person chose on the page to run, kept in this tab, so it is there again after signing in.
// `version` is the version of the study it runs with, while the nodes are not all on the same.
export type RunChoices = { where?: string; picked?: number; version?: number; unticked: string[]; datasets: Record<string, string> };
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
  // From the builder, the page opens before it knows the digest of the workflow, which is in the key.
  // When the key changes, what was kept with the new one is read.
  const [held, setHeld] = useState(() => ({ key, choices: read(key) }));
  const now = held.key === key ? held : { key, choices: read(key) };
  if (now !== held) setHeld(now);
  const change = useCallback(
    (next: (now: RunChoices) => RunChoices) =>
      setHeld((last) => {
        const after = next(last.choices);
        try {
          sessionStorage.setItem(PREFIX + key, JSON.stringify(after));
        } catch {
          // Without storage the choices last as long as the page.
        }
        return { key, choices: after };
      }),
    [key],
  );
  return [now.choices, change];
}

export const datasetKey = (node: string, input: string) => `${node}\n${input}`;
