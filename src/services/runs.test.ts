// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Job } from '../core/runs';

vi.mock('./login/login', () => ({ idToken: () => 'id-token', NeedsLogin: class NeedsLogin extends Error {} }));
vi.mock('./studiesConfig', () => ({ studiesSettings: () => ({ coordinatorUrl: 'https://coordinator.test' }) }));
const { followRun } = await import('./runs');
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
