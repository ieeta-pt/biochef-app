import { useCallback, useEffect, useState } from 'react';
import { readSiteList, SiteListError } from './siteList';
import type { SiteList } from './siteList';

export type ListState =
  | { state: 'loading' }
  | { state: 'ready'; list: SiteList; expired: boolean }
  | { state: 'failed'; reason: string };

export function useSiteList(): { list: ListState; retry: () => void } {
  const [list, setList] = useState<ListState>({ state: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    // A list already on the page stays there while a newer one is read.
    setList((was) => (was.state === 'ready' ? was : { state: 'loading' }));
    readSiteList().then(
      ({ list: read, expired }) => current && setList({ state: 'ready', list: read, expired }),
      (error: unknown) => {
        if (!(error instanceof SiteListError)) console.error(error);
        if (current) setList({ state: 'failed', reason: error instanceof SiteListError ? error.message : 'The list of nodes could not be read. Try again in a moment.' });
      },
    );
    return () => {
      current = false;
    };
  }, [attempt]);

  return { list, retry: useCallback(() => setAttempt((n) => n + 1), []) };
}
