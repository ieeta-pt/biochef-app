import { useCallback, useEffect, useRef, useState } from 'react';
import { NeedsLogin } from '../../services/http';
import { onReadAgain, readAgain, SETTLE_MS } from '../../services/studiesFeed';
import { SIGN_IN_AGAIN } from './again';
import type { Again } from './again';
import { problemText } from './study';

export const EVERY_MS = 30_000;

export type Live<T> = {
  data?: T;
  // What went wrong the last time. With data, what is shown is from updatedAt.
  problem?: string;
  updatedAt?: Date;
  again: Again;
  // Reads now, after something the person did.
  reload: () => void;
};

// Reads when the page opens, when the person comes back to the tab, and every 30 seconds while
// the tab is in view, but never while it is still reading: a slow registry would never catch up.
// When a read fails, what was there stays. When the session ended it stops asking, until the person signs in.
export function useLive<T>(load: () => Promise<T>): Live<T> {
  const [state, setState] = useState<Omit<Live<T>, 'again' | 'reload'>>({});
  const [signedOut, setSignedOut] = useState(false);
  // Only the newest read is shown, so an old answer never covers a newer one.
  const asked = useRef(0);
  const reading = useRef(false);
  const stopped = useRef(false);
  const settling = useRef<ReturnType<typeof setTimeout>>(undefined);
  const loadRef = useRef(load);
  loadRef.current = load;

  const read = useCallback(async () => {
    const mine = ++asked.current;
    reading.current = true;
    try {
      const data = await loadRef.current();
      if (mine === asked.current) setState({ data, updatedAt: new Date() });
    } catch (error) {
      if (mine !== asked.current) return;
      stopped.current = error instanceof NeedsLogin;
      setSignedOut(stopped.current);
      setState((last) => ({ ...last, problem: problemText(error) }));
    } finally {
      if (mine === asked.current) reading.current = false;
    }
  }, []);

  useEffect(() => {
    setState({});
    read();
    const again = () => document.visibilityState === 'visible' && !reading.current && !stopped.current && read();
    const timer = setInterval(again, EVERY_MS);
    document.addEventListener('visibilitychange', again);
    // Something was changed from elsewhere, as from a notice of the bar over this page.
    const stop = onReadAgain(() => {
      clearTimeout(settling.current);
      settling.current = setTimeout(() => !stopped.current && read(), SETTLE_MS);
    });
    return () => {
      asked.current++;
      stop();
      clearTimeout(settling.current);
      clearInterval(timer);
      document.removeEventListener('visibilitychange', again);
    };
  }, [read, load]);

  // After something the person did, what the tab read is old, for the bar too.
  const reload = useCallback(() => {
    readAgain();
    clearTimeout(settling.current);
    void read();
  }, [read]);
  return { ...state, again: signedOut ? SIGN_IN_AGAIN : { label: 'Try again', go: reload }, reload };
}

export const timeText = (at: Date) => at.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
