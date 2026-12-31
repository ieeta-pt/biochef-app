import { useEffect, useRef } from 'react';

// A block of the workflow the person was last in: the one chosen last, or one of what came in since,
// which whoever brings it in writes here. Running and sharing open with that workflow.
export function useRecent(chosen: string | null) {
  const recent = useRef<string | null>(null);
  // Only when it changes: a block goes on being chosen for a moment after another workflow came in.
  useEffect(() => {
    if (chosen) recent.current = chosen;
  }, [chosen]);
  return recent;
}
