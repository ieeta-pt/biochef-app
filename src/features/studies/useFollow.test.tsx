// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Job } from '../../core/runs';
import { NeedsLogin } from '../../services/http';

const calls = vi.hoisted(() => ({ list: [] as { id: string; signal: AbortSignal; onState: (job: Job) => void; settle: { ok: () => void; fail: (e: unknown) => void } }[] }));
const merging = vi.hoisted(() => ({ done: [] as ((runs: unknown) => void)[] }));
vi.mock('./study', () => ({
  runsFrom: () => new Promise((ok) => merging.done.push(ok)),
  runFacts: () => ({ failed: [], running: [], unopened: 0 }),
}));
vi.mock('../../services/runs', () => ({
  followRun: (id: string, onState: (job: Job) => void, signal: AbortSignal) =>
    new Promise<void>((ok, fail) => {
      calls.list.push({ id, signal, onState, settle: { ok, fail } });
    }),
}));
const { useFollow, useLiveStudy, LIVE_AT_ONCE, withFollowed } = await import('./useFollow');
const { onReadAgain } = await import('../../services/studiesFeed');

const job = (id: string, state = 'running', task = 'running'): Job => ({ job_id: id, request_id: id, state, study_id: 's', study_version: 1, submitted_at: '2027-01-10T11:00:00Z', submitted_by: 'a', workflow_digest: 'w', tasks: [{ node: 'n', state: task }] });
const open = () => calls.list.filter((c) => !c.signal.aborted);

beforeEach(() => {
  calls.list = [];
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], now: new Date('2027-01-10T12:00:00Z') });
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('following runs live', () => {
  it('follows only the runs that still change, at most four', async () => {
    const jobs = [job('a'), job('b'), job('c'), job('d'), job('e'), job('done', 'complete', 'partial_delivered'), job('f', 'running', 'partial_delivered')];
    renderHook(() => useFollow(jobs));
    await act(async () => undefined);
    expect(open().map((c) => c.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(LIVE_AT_ONCE).toBe(4);
  });

  it('tells the bar when a run it follows is over, and not when a connection drops or the page closes', async () => {
    const told = vi.fn();
    const stop = onReadAgain(told);
    const { unmount } = renderHook(() => useFollow([job('a'), job('b')].slice(0)));
    await act(async () => undefined);
    await act(async () => calls.list[0].settle.fail(new Error('gone')));
    expect(told).not.toHaveBeenCalled();
    await act(async () => calls.list[1].settle.ok());
    expect(told).toHaveBeenCalledTimes(1);
    unmount();
    expect(told).toHaveBeenCalledTimes(1);
    stop();
  });

  it('shows what comes, and after a drop says since when and connects again, waiting longer each time up to a minute', async () => {
    const jobs = [job('a')];
    const { result } = renderHook(() => useFollow(jobs));
    await act(async () => undefined);
    await act(async () => open()[0].onState(job('a', 'running', 'barrier_1')));
    expect(result.current.jobs.get('a')?.tasks[0].state).toBe('barrier_1');
    await act(async () => open()[0].settle.fail(new TypeError('network')));
    expect(result.current.since).toEqual(new Date('2027-01-10T12:00:00Z'));
    const waits: number[] = [];
    for (let i = 0; i < 8; i++) {
      const before = calls.list.length;
      let waited = 0;
      while (calls.list.length === before) {
        await act(async () => void vi.advanceTimersByTime(1000));
        waited += 1000;
      }
      waits.push(waited);
      await act(async () => calls.list[calls.list.length - 1].settle.fail(new TypeError('network')));
    }
    expect(waits).toEqual([1000, 2000, 4000, 8000, 16000, 32000, 60000, 60000]);
    await act(async () => void vi.advanceTimersByTime(60_000));
    await act(async () => calls.list[calls.list.length - 1].onState(job('a')));
    expect(result.current.since).toBeNull();
  });

  it('closes while the tab is hidden, and stops when the session ends', async () => {
    const jobs = [job('a')];
    const { result } = renderHook(() => useFollow(jobs));
    await act(async () => undefined);
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    await act(async () => void document.dispatchEvent(new Event('visibilitychange')));
    expect(open()).toEqual([]);
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    await act(async () => void document.dispatchEvent(new Event('visibilitychange')));
    expect(open()).toHaveLength(1);
    await act(async () => open()[0].settle.fail(new NeedsLogin()));
    expect(result.current.signedOut).toBe(true);
    await act(async () => void vi.advanceTimersByTime(120_000));
    expect(open()).toEqual([]);
  });

  it('takes what came live over the list, unless the list gives the run as ended', () => {
    const followed = new Map([['a', job('a', 'running', 'barrier_1')], ['b', job('b', 'running', 'queued')]]);
    const merged = withFollowed([job('a', 'running', 'running'), job('b', 'canceled', 'canceled')], followed);
    expect(merged.map((j) => j.tasks[0].state)).toEqual(['barrier_1', 'canceled']);
  });

  it('keeps what it shows until what came live is put on a new read, so a box never goes back a step', async () => {
    const runs = (name: string, jobs: Job[]) => ({ name, jobs, latest: new Map(), checks: new Map() });
    const list = { list: { nodes: [] }, expired: false } as never;
    const first = { facts: {}, runs: runs('first read', [job('a')]) } as never;
    const { result, rerender } = renderHook(({ study }) => useLiveStudy(study, list), { initialProps: { study: first } });
    await act(async () => undefined);
    await act(async () => open()[0].onState(job('a', 'running', 'failed')));
    await act(async () => merging.done.shift()!(runs('merged', [job('a', 'running', 'failed')])));
    expect((result.current.study.runs as unknown as { name: string }).name).toBe('merged');
    // The list is read again, still without the failure.
    rerender({ study: { facts: {}, runs: runs('second read', [job('a')]) } as never });
    await act(async () => undefined);
    expect((result.current.study.runs as unknown as { name: string }).name).toBe('merged');
    await act(async () => merging.done.shift()!(runs('merged again', [job('a', 'running', 'failed')])));
    expect((result.current.study.runs as unknown as { name: string }).name).toBe('merged again');
  });
});
