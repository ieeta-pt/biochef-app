import { useCallback, useEffect, useRef, useState } from 'react';
import { draftSaved } from '../../services/drafts';

const NAME = 'biochef-canvas';
// The message waits this long, so that it does not flash while one page gives way to the next.
const SAY_AFTER = 400;

// Without Web Locks, as on an http address that is not localhost or in an old browser, each window
// has the canvas, as before. `'locks' in navigator` is not enough: the test browser says yes and gives null.
const hasLocks = () => Boolean(typeof navigator !== 'undefined' && navigator.locks);

// Which window of this browser has the canvas. Only one at a time can change it. Another one says
// so, and can take it. When the one that has it closes or goes to another page, the next one that
// waits takes it by itself. A window lets it go only once the draft is written, so that the next
// one does not open a file that is not there yet.
export function useOnlyWindow(): { mine: boolean; elsewhere: boolean; takeOver: () => void } {
  const [state, setState] = useState<'waiting' | 'mine' | 'elsewhere'>(hasLocks() ? 'waiting' : 'mine');
  // Lets go of the canvas, or of the wait for it.
  const leave = useRef<() => void>(() => {});

  const ask = useCallback((steal: boolean): (() => void) => {
    let gone = false;
    let letGo: () => void = () => {};
    const say = setTimeout(() => !gone && setState((now) => (now === 'waiting' ? 'elsewhere' : now)), SAY_AFTER);
    const stopWaiting = new AbortController();
    navigator.locks
      .request(NAME, steal ? { steal: true } : { signal: stopWaiting.signal }, () => {
        clearTimeout(say);
        // A page mounted twice, as React does in development, lets go at once of what it no longer needs.
        if (gone) return undefined;
        setState('mine');
        return new Promise<void>((done) => (letGo = () => void draftSaved().then(done)));
      })
      // Another window took it, or this one stopped waiting.
      .catch(() => {
        if (gone) return;
        setState('elsewhere');
        leave.current = ask(false);
      });
    return () => {
      gone = true;
      clearTimeout(say);
      stopWaiting.abort();
      letGo();
    };
  }, []);

  useEffect(() => {
    if (!hasLocks()) return;
    leave.current = ask(false);
    return () => leave.current();
  }, [ask]);

  const takeOver = useCallback(() => {
    leave.current();
    leave.current = ask(true);
  }, [ask]);

  return { mine: state === 'mine', elsewhere: state === 'elsewhere', takeOver };
}
