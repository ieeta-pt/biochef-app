import { useEffect, useState } from 'react';
import { coordinator } from '../../services/coordinator';

type Status = 'online' | 'degraded' | 'offline';
// Who is online, from the coordinator, read each time `again` changes. Null while it reads, and false
// when it did not answer. Nothing is asked while `again` is undefined, which is before the page has read.
export function useSites(again: unknown): Map<string, Status> | null | false {
  const [sites, setSites] = useState<Map<string, Status> | null | false>(null);
  useEffect(() => {
    if (again === undefined) return;
    let live = true;
    Promise.resolve()
      .then(() => coordinator().GET('/api/v1/sites'))
      .then(({ data }) => {
        if (!data) throw new Error('The coordinator did not say who is online.');
        if (live) setSites(new Map(data.map((site) => [site.node, site.status])));
      })
      .catch((error: unknown) => {
        console.warn('The status of the nodes was not read', error);
        if (live) setSites(false);
      });
    return () => {
      live = false;
    };
  }, [again]);
  return sites;
}
