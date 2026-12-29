import { useEffect } from 'react';

// Names the tab after what the page has open, and gives it back its own name when that closes.
export function usePageTitle(name: string | null | undefined): void {
  useEffect(() => {
    if (!name) return;
    const before = document.title;
    document.title = `${name} · BioChef`;
    return () => {
      document.title = before;
    };
  }, [name]);
}
