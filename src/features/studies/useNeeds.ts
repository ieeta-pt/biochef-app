import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { byName, UNNAMED } from '../../core/approvals';
import { counted, needsOf, overWords, runningOf } from '../../core/needs';
import type { Going, Need, NeedsStudy } from '../../core/needs';
import { ended } from '../../core/studyNews';
import { versionsByName } from '../../core/workflow/studyForm';
import { NeedsLogin } from '../../services/http';
import { session, whenSignedOut } from '../../services/login/login';
import { forgetFeed, onReadAgain, SETTLE_MS } from '../../services/studiesFeed';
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
// Enough for every notice of many studies, so what is kept does not grow for ever.
const MOST_SEEN = 1000;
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
    localStorage.setItem(seenKey(sub), JSON.stringify([...seen].slice(-MOST_SEEN)));
  } catch {
    // Without storage the notices are seen until the page reloads.
  }
}

export function needsStudy(study: Study, now: Date): NeedsStudy {
  const ever = study.view?.workflows ?? [];
  const versions = versionsByName(ever);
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
    confirmed: study.confirmed ?? 0,
    invitationsOpen: study.facts.waiting?.notUsed ?? 0,
    joining: study.joining ?? [],
    versionCells: study.view ? study.nodes.map((c) => ({ node: c.node, state: c.state, at: c.at })) : [],
    held: study.held,
    workflows: byName(study.approvals ?? [], ever).map((n) => ({ digest: n.main.stored.digest, name: n.name, version: versions.get(n.main.stored.digest) ?? 1, withdrawn: n.main.stored.withdrawn, cells: n.main.cells })),
    names: new Map(ever.map((w) => [w.digest, `${w.about?.name ?? UNNAMED}, version ${versions.get(w.digest) ?? 1}`])),
    jobs: study.runs?.jobs ?? [],
    access: study.runs?.access ?? new Map(),
    checks: study.runs?.checks ?? new Map(),
  };
}

export type NeedsState = {
  // Whether the studies were read once: before that there is nothing to say.
  read: boolean;
  needs: Need[];
  going: Going[];
  // What the number in the bar counts.
  count: number;
  seen: Set<string>;
  see: (need: Need) => void;
  // Said in the panel: it is not updating, or the session ended.
  problem: string | null;
  signedOut: boolean;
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
  // Counted again when results are opened, so `Results are ready` goes without a new read.
  const [, setOpened] = useState(0);
  const reading = useRef(false);
  const waiting = useRef(false);
  const stopped = useRef(false);
  const goingBefore = useRef<Going[] | null>(null);

  // `after` is a read after something the person did. One already on its way may have asked before
  // that, so another follows it.
  const read = useCallback(async (after = false) => {
    const who = session()?.person.sub;
    if (!who || stopped.current) return;
    if (reading.current) {
      waiting.current ||= after;
      return;
    }
    reading.current = true;
    try {
      const next = await loadStudies(undefined, 'bar');
      // Signed out while it was on its way.
      if (session()?.person.sub !== who) return;
      setLoaded(next);
      setFails(0);
    } catch (error) {
      if (error instanceof NeedsLogin) {
        stopped.current = true;
        setSignedOut(true);
      } else setFails((n) => n + 1);
    } finally {
      reading.current = false;
      if (waiting.current) {
        waiting.current = false;
        void read();
      }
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
    let settling: ReturnType<typeof setTimeout> | undefined;
    const stopReading = onReadAgain(() => {
      clearTimeout(settling);
      settling = setTimeout(() => void read(true), SETTLE_MS);
    });
    const count = () => setOpened((n) => n + 1);
    window.addEventListener(OPENED, count);
    // Signing out, also in another tab, takes it all away.
    const out = whenSignedOut(() => {
      forgetFeed();
      setLoaded(null);
    });
    return () => {
      clearInterval(timer);
      clearTimeout(settling);
      document.removeEventListener('visibilitychange', again);
      stopReading();
      out();
      window.removeEventListener(OPENED, count);
    };
  }, [read, sub]);

  const now = new Date();
  const studies = (loaded?.studies ?? []).filter(isRead).map((s) => needsStudy(s, now));
  const needs = loaded ? needsOf(studies, loaded.invitations, openedRuns(sub), now) : [];
  const going = runningOf(studies);

  // A run that ended since the last read is said once, with what came of it and the way there.
  useEffect(() => {
    if (!loaded) return;
    const before = goingBefore.current;
    goingBefore.current = going;
    for (const run of before ?? []) {
      const words = overWords(studies.find((s) => s.id === run.studyId), run.jobId);
      if (words) toast({ title: words.title, body: words.body, kind: words.sent ? 'info' : 'warning', action: { label: words.way.label, onClick: () => navigate(words.way.to, { state: words.way.state }) } });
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
  return { read: loaded !== null, needs, going, count: counted(needs, seen).length, seen, see, problem: fails >= FAILS_TO_SAY ? NOT_UPDATING : null, signedOut };
}
