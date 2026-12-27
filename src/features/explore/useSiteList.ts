import { useCallback, useEffect, useState } from 'react';
import { coordinator } from '../../services/coordinator';
import { idToken, whenSignedOut } from '../../services/login/login';
import { readSiteList, SiteListError } from '../../services/siteList';
import type { SiteList } from '../../services/siteList';

export type ListState =
  | { state: 'loading' }
  | { state: 'ready'; list: SiteList; expired: boolean }
  | { state: 'failed'; reason: string };

export function useSiteList(): { list: ListState; retry: () => void } {
  const [list, setList] = useState<ListState>({ state: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    setList({ state: 'loading' });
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

export type NodeStatus = 'online' | 'degraded' | 'offline';

// Only the coordinator knows, and it only answers someone signed in. Without a usable token
// this says nothing, and it never leaves the page to get one.
export function useNodeStatus(): Map<string, NodeStatus> {
  const [statuses, setStatuses] = useState(new Map<string, NodeStatus>());
  useEffect(() => {
    let client;
    try {
      idToken();
      client = coordinator();
    } catch {
      return;
    }
    let current = true;
    client.GET('/api/v1/sites').then(
      ({ data }) => current && data && setStatuses(new Map(data.map((site) => [site.node, site.status]))),
      (error: unknown) => console.warn('The status of the nodes was not shown', error),
    );
    const stop = whenSignedOut(() => {
      current = false;
      setStatuses(new Map());
    });
    return () => {
      current = false;
      stop();
    };
  }, []);
  return statuses;
}
