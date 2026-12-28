import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { byName } from '../../core/approvals';
import { counted, needsOf, runningOf } from '../../core/needs';
import type { Going, Need, NeedsStudy } from '../../core/needs';
import { ended } from '../../core/studyNews';
import { NeedsLogin } from '../../services/http';
import { session, whenSignedOut } from '../../services/login/login';
import { forgetFeed, onReadAgain } from '../../services/studiesFeed';
import { toast } from '../../ui/Toasts';
import { openedRuns, OPENED } from './opened';
import { isRead, latest, loadStudies, studyName } from './study';
import type { Loaded, Study } from './study';

// The bar asks when the page opens, and then every minute while the tab is in view.
export const NEEDS_EVERY_MS = 60_000;
// After this many reads in a row that failed, the panel says it is not updating.
export const FAILS_TO_SAY = 3;
export const NOT_UPDATING = 'The notices are not updating, because the studies could not be read. What is here is from before. It tries again by itself.';

const seenKey = (sub: string) => `biochef.needs.seen.${sub}`;
export function seenBy(sub: string | undefined): Set<string> {
  if (!sub) return new Set();
  try {
    return new Set(JSON.parse(localStorage.getItem(seenKey(sub)) ?? '[]') as string[]);
  } catch {
    return new Set();
  }
}
function keepSeen(sub: string, seen: Set<string>) {
  try {
    localStorage.setItem(seenKey(sub), JSON.stringify([...seen]));
  } catch {
    // Without storage the notices are seen until the page reloads.
  }
}

export function needsStudy(study: Study, now: Date): NeedsStudy {
  const named = byName(study.approvals ?? []);
  return {
    id: study.summary.study_id,
    name: studyName(study.summary),
    role: study.summary.role,
    endsAt: study.facts.endsAt,
    ended: ended(study.facts, now),
    version: study.facts.version,
    versionAt: latest(study.view)?.stored_at ?? null,
    signedByMe: study.facts.signedByMe,
    asking: study.asking ?? [],
    invitationsOpen: study.view && study.facts.version === null ? (study.facts.waiting?.notUsed ?? 0) : 0,
    versionCells: study.view ? study.nodes.map((c) => ({ node: c.node, state: c.state, at: c.at })) : [],
    workflows: named.map((n) => ({ digest: n.main.stored.digest, name: n.name, version: n.versionOf(n.main), withdrawn: n.main.stored.withdrawn, cells: n.main.cells })),
    jobs: study.runs?.jobs ?? [],
    signedRefusals: new Set([...(study.runs?.checks ?? new Map()).entries()].filter(([, check]) => check === 'signed').map(([key]) => key)),
  };
}

export type NeedsState = {
  needs: Need[];
  going: Going[];
  // What the number in the bar counts.
  count: number;
  seen: Set<string>;
  see: (need: Need) => void;
  // Said in the panel: it is not updating, or the session ended.
  problem: string | null;
  signedOut: boolean;
  readNow: () => void;
};

// What needs the person, and what runs, for the bar. Null without a session, and in a BioChef
// without studies, where it asks nothing.
export function useNeeds(on = true): NeedsState | null {
  const sub = on ? session()?.person.sub : undefined;
  const navigate = useNavigate();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [fails, setFails] = useState(0);
  const [signedOut, setSignedOut] = useState(false);
  const [seen, setSeen] = useState(() => seenBy(sub));
  const [opened, setOpened] = useState(0);
  const reading = useRef(false);
  const stopped = useRef(false);
  const goingBefore = useRef<Going[] | null>(null);

  const read = useCallback(async () => {
    if (!session() || reading.current || stopped.current) return;
    reading.current = true;
    try {
      setLoaded(await loadStudies(undefined, 'bar'));
      setFails(0);
    } catch (error) {
      if (error instanceof NeedsLogin) {
        stopped.current = true;
        setSignedOut(true);
      } else setFails((n) => n + 1);
    } finally {
      reading.current = false;
    }
  }, []);

  // Another account in the same browser has its own notices.
  useEffect(() => {
    setLoaded(null);
    setFails(0);
    setSignedOut(false);
    stopped.current = false;
    goingBefore.current = null;
    setSeen(seenBy(sub));
  }, [sub]);

  useEffect(() => {
    if (!sub) return;
    void read();
    const again = () => document.visibilityState === 'visible' && void read();
    const timer = setInterval(again, NEEDS_EVERY_MS);
    document.addEventListener('visibilitychange', again);
    const stopReading = onReadAgain(() => void read());
    const count = () => setOpened((n) => n + 1);
    window.addEventListener(OPENED, count);
    // Signing out, also in another tab, takes it all away.
    const out = whenSignedOut(() => {
      forgetFeed();
      setLoaded(null);
    });
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', again);
      stopReading();
      out();
      window.removeEventListener(OPENED, count);
    };
  }, [read, sub]);

  const now = new Date();
  const studies = (loaded?.studies ?? []).filter(isRead).map((s) => needsStudy(s, now));
  const needs = loaded ? needsOf(studies, loaded.invitations, openedRuns(sub), now) : [];
  const going = loaded ? runningOf(studies) : [];
  // Read again when results are opened, so `Results are ready` goes.
  void opened;

  // A run that ended since the last read is said once, with the way to it.
  useEffect(() => {
    if (!loaded) return;
    const before = goingBefore.current;
    goingBefore.current = going;
    if (!before) return;
    for (const run of before)
      if (!going.some((g) => g.jobId === run.jobId)) {
        const to = `/studies/${encodeURIComponent(run.studyId)}`;
        toast({ title: `${run.workflow} finished`, body: `In ${run.study}.`, action: { label: 'Open the study', onClick: () => navigate(to) } });
      }
  }, [loaded]);

  const see = useCallback(
    (need: Need) => {
      if (!sub) return;
      setSeen((last) => {
        if (last.has(need.id)) return last;
        const next = new Set(last).add(need.id);
        keepSeen(sub, next);
        return next;
      });
    },
    [sub],
  );

  if (!sub || !session()) return null;
  return {
    needs,
    going,
    count: counted(needs, seen).length,
    seen,
    see,
    problem: fails >= FAILS_TO_SAY ? NOT_UPDATING : null,
    signedOut,
    readNow: () => void read(),
  };
}
