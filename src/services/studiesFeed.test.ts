import { beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetFeed, FRESH_MS, onReadAgain, readAgain, shared } from './studiesFeed';

beforeEach(() => forgetFeed());

const counter = () => {
  let n = 0;
  const load = vi.fn(async () => ++n);
  return load;
};

describe('the studies, read once for the tab', () => {
  it('shares a read still on its way with whoever asks', async () => {
    const load = counter();
    const [one, two] = [shared('list', load, 'bar', 0), shared('list', load, 'bar', 1)];
    expect(await one).toBe(1);
    expect(await two).toBe(1);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('gives what the bar read a moment ago to a page, and the other way, but not past the window', async () => {
    const load = counter();
    await shared('list', load, 'bar', 0);
    expect(await shared('list', load, 'page', FRESH_MS - 1)).toBe(1);
    expect(load).toHaveBeenCalledTimes(1);
    expect(await shared('list', load, 'bar', FRESH_MS + 1)).toBe(2);
    expect(await shared('list', load, 'page', FRESH_MS + 2)).toBe(2);
    expect(await shared('list', load, 'page', 2 * FRESH_MS + 2)).toBe(3);
  });

  it('reads anew for the same reader, on its own turn', async () => {
    const load = counter();
    await shared('list', load, 'bar', 0);
    expect(await shared('list', load, 'bar', 1)).toBe(2);
  });

  it('keeps each key apart', async () => {
    const load = counter();
    await shared('list', load, 'bar', 0);
    expect(await shared('sites', load, 'page', 1)).toBe(2);
  });

  it('does not give again a read that failed', async () => {
    const load = vi.fn().mockRejectedValueOnce(new Error('500')).mockResolvedValueOnce('ok');
    await expect(shared('list', load, 'bar', 0)).rejects.toThrow('500');
    await Promise.resolve();
    expect(await shared('list', load, 'page', 1)).toBe('ok');
  });

  it('asks again after something the person did, and tells whoever shows the studies', async () => {
    const load = counter();
    const tell = vi.fn();
    const stop = onReadAgain(tell);
    await shared('list', load, 'bar', 0);
    readAgain();
    expect(tell).toHaveBeenCalledTimes(1);
    expect(await shared('list', load, 'page', 1)).toBe(2);
    stop();
    readAgain();
    expect(tell).toHaveBeenCalledTimes(1);
  });

  it('forgets everything when the person signs out', async () => {
    const load = counter();
    await shared('list', load, 'bar', 0);
    forgetFeed();
    expect(await shared('list', load, 'page', 1)).toBe(2);
  });
});
