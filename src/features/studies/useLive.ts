import { useCallback, useEffect, useRef, useState } from 'react';
import { problemText } from './study';

export const EVERY_MS = 30_000;

export type Live<T> = {
  data?: T;
  // What went wrong the last time. With data, what is shown is from updatedAt.
  problem?: string;
  updatedAt?: Date;
  retry: () => void;
};

// Reads when the page opens, when the person comes back to the tab, and every 30 seconds while
// the tab is in view. When a read fails, what was there stays.
export function useLive<T>(load: () => Promise<T>): Live<T> {
  const [state, setState] = useState<Omit<Live<T>, 'retry'>>({});
  // Only the newest read is shown, so an old answer never covers a newer one.
  const asked = useRef(0);
  const loadRef = useRef(load);
  loadRef.current = load;

  const read = useCallback(async () => {
    const mine = ++asked.current;
    try {
      const data = await loadRef.current();
      if (mine === asked.current) setState({ data, updatedAt: new Date() });
    } catch (error) {
      if (mine === asked.current) setState((last) => ({ ...last, problem: problemText(error) }));
    }
  }, []);

  useEffect(() => {
    setState({});
    read();
    const back = () => document.visibilityState === 'visible' && read();
    const timer = setInterval(() => document.visibilityState === 'visible' && read(), EVERY_MS);
    document.addEventListener('visibilitychange', back);
    return () => {
      asked.current++;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', back);
    };
  }, [read, load]);

  return { ...state, retry: read };
}

export const timeText = (at: Date) => at.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
