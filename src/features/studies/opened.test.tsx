// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Job } from '../../core/runs';
import { markOpened } from './opened';
import { useLiveStudy } from './useFollow';

vi.mock('../../services/login/login', async (original) => ({
  ...(await original<typeof import('../../services/login/login')>()),
  session: () => ({ person: { issuer: 'https://login.test/', sub: 'a@example.org' } }),
}));
vi.mock('../../services/runs', () => ({ followRun: () => new Promise(() => undefined) }));

const job: Job = { job_id: 'j1', request_id: 'r1', state: 'complete', study_id: 's', study_version: 1, submitted_at: '2027-01-10T11:00:00Z', submitted_by: 'a', workflow_digest: 'w', tasks: [{ node: 'n', state: 'partial_delivered' }] };
const runs = { jobs: [job], latest: new Map([['w', new Map([['n', { job, task: job.tasks[0] }]])]]), checks: new Map() };
// The facts as the read made them, before anything was opened.
const study = { facts: { runs: { failed: [], running: [], unopened: true } }, runs } as never;
const list = { list: { nodes: [] }, expired: false } as never;

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe('results are ready', () => {
  it('goes away as soon as the results of the run open, without waiting for the next read', () => {
    const { result } = renderHook(() => useLiveStudy(study, list));
    expect(result.current.study.facts.runs?.unopened).toBe(true);
    act(() => markOpened('a@example.org', 'j1'));
    expect(result.current.study.facts.runs?.unopened).toBe(false);
  });

  it('is not said on a page that opens after the results were seen, though the read still says it', () => {
    markOpened('a@example.org', 'j1');
    const { result } = renderHook(() => useLiveStudy(study, list));
    expect(result.current.study.facts.runs?.unopened).toBe(false);
  });
});
