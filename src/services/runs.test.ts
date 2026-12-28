// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Job } from '../core/runs';

vi.mock('./login/login', () => ({ idToken: () => 'id-token', NeedsLogin: class NeedsLogin extends Error {} }));
vi.mock('./studiesConfig', () => ({ studiesSettings: () => ({ coordinatorUrl: 'https://coordinator.test' }) }));
const listed = vi.hoisted(() => ({ jobs: [] as { job_id: string; submitted_at: string }[], asked: [] as unknown[] }));
vi.mock('./coordinator', () => ({
  coordinator: () => ({
    GET: async (_path: string, { params }: { params: { query: { limit: number; before?: string } } }) => {
      listed.asked.push(params.query);
      const { limit, before } = params.query;
      return { data: listed.jobs.filter((j) => before === undefined || j.submitted_at < before).slice(0, limit) };
    },
    POST: async () => ({ data: { job_id: 'j1', state: 'canceled' } }),
  }),
}));
const { cancelRun, followRun, readRuns } = await import('./runs');
const { onReadAgain } = await import('./studiesFeed');
const { NeedsLogin } = await import('./http');

const state = (s: string) => JSON.stringify({ job_id: 'j1', state: s, tasks: [] });
const stream = (chunks: string[]) =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk));
      controller.close();
    },
  });

afterEach(() => vi.unstubAllGlobals());

describe('the runs of a study', () => {
  it('reads every page the coordinator has, and asks once when they fit in one', async () => {
    listed.jobs = Array.from({ length: 230 }, (_, i) => ({ job_id: `j${i}`, submitted_at: new Date(Date.UTC(2027, 0, 20) - i * 60_000).toISOString() }));
    const all = await readRuns('s1');
    expect(all.map((j) => j.job_id)).toEqual(listed.jobs.map((j) => j.job_id));
    expect(listed.asked).toEqual([{ limit: 100, before: undefined }, { limit: 100, before: listed.jobs[99].submitted_at }, { limit: 100, before: listed.jobs[199].submitted_at }]);
    listed.asked = [];
    listed.jobs = listed.jobs.slice(0, 3);
    expect(await readRuns('s1')).toHaveLength(3);
    expect(listed.asked).toHaveLength(1);
  });
});

describe('cancelling a run', () => {
  it('tells whoever shows the studies that something changed', async () => {
    const told = vi.fn();
    const stop = onReadAgain(told);
    await readRuns('s1');
    expect(told).not.toHaveBeenCalled();
    expect((await cancelRun('j1')).state).toBe('canceled');
    expect(told).toHaveBeenCalledTimes(1);
    stop();
  });
});

describe('following a run', () => {
  it('reads an event cut in half, two in one piece, and leaves a comment out', async () => {
    const first = `data: ${state('running')}\n\n`;
    const chunks = [first.slice(0, 15), first.slice(15), ': still here\n\n', `data: ${state('running')}\n\ndata: ${state('complete')}\n\n`];
    const asked: Request[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      asked.push(new Request(url, init));
      return new Response(stream(chunks), { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
    });
    const seen: Job[] = [];
    await followRun('j1', (job) => seen.push(job), new AbortController().signal);
    expect(seen.map((j) => j.state)).toEqual(['running', 'running', 'complete']);
    expect(asked[0].url).toBe('https://coordinator.test/api/v1/jobs/j1/events');
    expect(asked[0].headers.get('Authorization')).toBe('Bearer id-token');
  });

  it('stops when the session ends, and throws when the stream breaks', async () => {
    vi.stubGlobal('fetch', async () => new Response('', { status: 401 }));
    await expect(followRun('j1', () => undefined, new AbortController().signal)).rejects.toBeInstanceOf(NeedsLogin);
    vi.stubGlobal('fetch', async () =>
      new Response(new ReadableStream({ start: (c) => (c.enqueue(new TextEncoder().encode(`data: ${state('running')}\n\n`)), c.error(new TypeError('network'))) }), { status: 200 }),
    );
    await expect(followRun('j1', () => undefined, new AbortController().signal)).rejects.toThrow('network');
  });
});
