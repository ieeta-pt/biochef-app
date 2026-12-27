import { useEffect, useState } from 'react';

// Below this width the page is laid out for a phone: the bar becomes a row at the top and the
// builder opens its sides over the whole screen. The CSS has the same width as the `narrow` variant.
export const NARROW_WIDTH = 760;

export function useWideEnough(width: number): boolean {
  const query = `(min-width: ${width}px)`;
  const [matches, setMatches] = useState(() => window.matchMedia?.(query).matches ?? true);
  useEffect(() => {
    const list = window.matchMedia?.(query);
    if (!list) return;
    const update = () => setMatches(list.matches);
    update();
    list.addEventListener('change', update);
    return () => list.removeEventListener('change', update);
  }, [query]);
  return matches;
}

export function useNarrow(): boolean {
  return !useWideEnough(NARROW_WIDTH + 1);
}
