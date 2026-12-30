// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useOnlyWindow } from './useOnlyWindow';

const saving = vi.hoisted(() => ({ done: Promise.resolve() as Promise<void> }));
vi.mock('../../services/drafts', () => ({ draftSaved: () => saving.done }));

// Web Locks as the browser gives them, for one name: one holder at a time, the others wait in turn,
// a steal takes it at once, and a holder that closes lets it go.
class Locks {
  holder: { reject: (error: unknown) => void } | null = null;
  queue: { grant: () => void; reject: (error: unknown) => void }[] = [];
  request(_name: string, options: { steal?: boolean; signal?: AbortSignal }, take: () => Promise<void> | undefined) {
    return new Promise<void>((resolve, reject) => {
      // The lock is given at once, and the callback runs a little later, as in the browser: a signal
      // that aborts in between changes nothing.
      const grant = () => {
        const mine = { reject };
        this.holder = mine;
        void Promise.resolve().then(take).then(() => {
          if (this.holder !== mine) return;
          this.holder = null;
          resolve();
          this.queue.shift()?.grant();
        });
      };
      if (options.steal) {
        this.holder?.reject(new DOMException('Stolen', 'AbortError'));
        return grant();
      }
      const waiting = { grant, reject };
      options.signal?.addEventListener('abort', () => {
        if (!this.queue.includes(waiting)) return;
        this.queue = this.queue.filter((each) => each !== waiting);
        reject(new DOMException('Aborted', 'AbortError'));
      });
      if (this.holder) this.queue.push(waiting);
      else grant();
    });
  }
}

const windows: Record<string, ReturnType<typeof useOnlyWindow>> = {};
function Window({ name }: { name: string }) {
  windows[name] = useOnlyWindow();
  return null;
}
const wait = (ms: number) => act(async () => void (await new Promise((resolve) => setTimeout(resolve, ms))));
const state = (name: string) => (windows[name].mine ? 'mine' : windows[name].elsewhere ? 'elsewhere' : 'waiting');

beforeEach(() => {
  saving.done = Promise.resolve();
  Object.defineProperty(navigator, 'locks', { value: new Locks(), configurable: true });
});
afterEach(() => {
  cleanup();
  Object.defineProperty(navigator, 'locks', { value: null, configurable: true });
});

describe('one window at a time', () => {
  it('gives the canvas to the first window, and says so in the second only after 400 ms', async () => {
    render(<Window name="one" />);
    await wait(0);
    render(<Window name="two" />);
    await wait(100);
    expect([state('one'), state('two')]).toEqual(['mine', 'waiting']);
    await wait(400);
    expect(state('two')).toBe('elsewhere');
  });

  it('passes it to the window that takes it, and back', async () => {
    render(<Window name="one" />);
    await wait(0);
    render(<Window name="two" />);
    await wait(450);
    act(() => windows.two.takeOver());
    await wait(0);
    expect([state('one'), state('two')]).toEqual(['elsewhere', 'mine']);
    act(() => windows.one.takeOver());
    await wait(0);
    expect([state('one'), state('two')]).toEqual(['mine', 'elsewhere']);
  });

  it('opens by itself in the window that waits when the one that has it closes, once the draft is written', async () => {
    let written: () => void = () => {};
    const first = render(<Window name="one" />);
    await wait(0);
    render(<Window name="two" />);
    await wait(450);
    saving.done = new Promise((done) => (written = done));
    first.unmount();
    await wait(50);
    expect(state('two')).toBe('elsewhere');
    written();
    await wait(0);
    expect(state('two')).toBe('mine');
  });

  it('goes back by itself to the window it was taken from, when the one that took it closes', async () => {
    render(<Window name="one" />);
    await wait(0);
    const second = render(<Window name="two" />);
    await wait(450);
    act(() => windows.two.takeOver());
    await wait(0);
    expect(state('one')).toBe('elsewhere');
    second.unmount();
    await wait(0);
    expect(state('one')).toBe('mine');
  });

  it('does not lock itself out when the page is mounted twice', async () => {
    const page = render(<Window name="one" />);
    page.unmount();
    render(<Window name="one" />);
    await wait(450);
    expect(state('one')).toBe('mine');
  });

  it('has the canvas at once where the browser has no locks', () => {
    Object.defineProperty(navigator, 'locks', { value: null, configurable: true });
    render(<Window name="one" />);
    expect(state('one')).toBe('mine');
  });
});
