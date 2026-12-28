import { useEffect, useMemo, useState } from 'react';
import { changing } from '../../core/runs';
import type { Job } from '../../core/runs';
import { NeedsLogin } from '../../services/http';
import { session } from '../../services/login/login';
import { followRun } from '../../services/runs';
import type { ReadList } from '../../services/siteList';
import { readAgain } from '../../services/studiesFeed';
import { OPENED } from './opened';
import { runFacts, runsFrom } from './study';
import type { Runs, Study } from './study';

// At most this many runs are followed live. The others come with the list, every 30 seconds.
export const LIVE_AT_ONCE = 4;
export const MAX_WAIT_MS = 60_000;

export type Followed = {
  // The newest state of each run followed, by its id.
  jobs: Map<string, Job>;
  // Since when nothing came, while a connection is down.
  since: Date | null;
  signedOut: boolean;
};

const wait = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => (clearTimeout(timer), resolve()), { once: true });
  });

// A connection for each run that still changes, up to four. One that drops connects again, waiting
// longer each time up to a minute. They close while the tab is hidden, and stop when the session ends.
export function useFollow(jobs: Job[] | undefined): Followed {
  const ids = useMemo(() => (jobs ?? []).filter(changing).slice(0, LIVE_AT_ONCE).map((j) => j.job_id), [jobs]);
  const key = ids.join(' ');
  const [followed, setFollowed] = useState<Map<string, Job>>(new Map());
  const [since, setSince] = useState<Date | null>(null);
  const [signedOut, setSignedOut] = useState(false);
  const [visible, setVisible] = useState(() => document.visibilityState === 'visible');

  useEffect(() => {
    const seen = () => setVisible(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', seen);
    return () => document.removeEventListener('visibilitychange', seen);
  }, []);

  useEffect(() => {
    if (!visible || signedOut || !key) return;
    const stop = new AbortController();
    const one = async (id: string) => {
      let tries = 0;
      let last = new Date();
      while (!stop.signal.aborted) {
        try {
          await followRun(
            id,
            (job) => {
              tries = 0;
              last = new Date();
              setSince(null);
              setFollowed((all) => new Map(all).set(id, job));
            },
            stop.signal,
          );
          // It is over. The bar says so now, and not at its next turn.
          readAgain();
          return;
        } catch (error) {
          if (stop.signal.aborted) return;
          if (error instanceof NeedsLogin) {
            setSignedOut(true);
            stop.abort();
            return;
          }
          console.warn('A run stopped being followed live', error);
          setSince((was) => was ?? last);
          await wait(Math.min(MAX_WAIT_MS, 1000 * 2 ** tries++), stop.signal);
        }
      }
    };
    key.split(' ').forEach((id) => void one(id));
    return () => stop.abort();
  }, [key, visible, signedOut]);

  return { jobs: followed, since, signedOut };
}

// The list with what came live in place of what the list said. A run the list gives as ended has
// ended, whatever came live before, as when it was cancelled after its stream closed.
export const withFollowed = (jobs: Job[], followed: Map<string, Job>) => jobs.map((job) => (changing(job) ? followed.get(job.job_id) ?? job : job));

// The study with what came live in its runs, and the phrase of the study made again with them.
export function useLiveStudy(study: Study, list: ReadList): { study: Study; followed: Followed } {
  const followed = useFollow(study.runs?.jobs);
  const [runs, setRuns] = useState<Runs | null | undefined>(study.runs);
  useEffect(() => {
    // What is shown stays until what came live is put on the new read, so a box never goes back a step.
    if (!study.runs || followed.jobs.size === 0) {
      setRuns(study.runs);
      return;
    }
    let on = true;
    const base = study.runs;
    runsFrom(withFollowed(base.jobs, followed.jobs), [...base.latest.keys()], { nodes: list.list.nodes, expired: list.expired }, base.checks).then(
      (next) => on && setRuns(next),
      (error: unknown) => console.warn('What came live was not shown', error),
    );
    return () => {
      on = false;
    };
  }, [study.runs, followed.jobs, list]);
  // What was opened is read again with each read and each run that opens, so `Results are ready` goes away once seen.
  const [seen, setSeen] = useState(0);
  useEffect(() => {
    const opened = () => setSeen((n) => n + 1);
    window.addEventListener(OPENED, opened);
    return () => window.removeEventListener(OPENED, opened);
  }, []);
  const live = useMemo(() => ({ ...study, runs, facts: { ...study.facts, runs: runs ? runFacts(runs, session()?.person.sub) : undefined } }), [study, runs, seen]); // eslint-disable-line react-hooks/exhaustive-deps
  return { study: live, followed };
}
