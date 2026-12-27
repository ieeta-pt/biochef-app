import { useCallback, useEffect, useState } from 'react';
import { getAllTools, loadToolIndex } from './registry/catalog';
import type { Tool } from './registry/types';

export type Catalogue =
  | { state: 'loading' }
  | { state: 'ready'; tools: Tool[] }
  // The registry did not answer, or did not have it.
  | { state: 'unreachable' }
  // It came, but its signature or an entry did not pass.
  | { state: 'refused'; reason: string };

export function useCatalogue(): { catalogue: Catalogue; retry: () => void } {
  const [catalogue, setCatalogue] = useState<Catalogue>({ state: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    setCatalogue({ state: 'loading' });
    loadToolIndex().then(
      (loaded) => current && setCatalogue(loaded ? { state: 'ready', tools: getAllTools() } : { state: 'unreachable' }),
      (error: unknown) => current && setCatalogue({ state: 'refused', reason: error instanceof Error ? error.message : String(error) }),
    );
    return () => {
      current = false;
    };
  }, [attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { catalogue, retry };
}
