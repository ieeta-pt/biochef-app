// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Job } from '../../core/runs';
import { ApiError, NeedsLogin } from '../../services/http';
import type { StudySummary, StudyView } from '../../services/studies';
import DataYouCanUse from './DataYouCanUse';
import { acceptanceOf, realList, summary, twoVersions, V, version, view } from './fixtures';
import { settle } from './settle';

const svc = vi.hoisted(() => ({ list: [] as unknown[] | Error, views: new Map<string, unknown>(), nodes: null as unknown, jobs: [] as unknown[] | Error, sub: 'a@example.org', logins: 0, nonce: null as string | null }));
vi.mock('../../services/login/login', async (original) => ({
  ...(await original<typeof import('../../services/login/login')>()),
  session: () => ({ person: { issuer: 'https://login.test/', sub: svc.sub } }),
  startLogin: async () => void svc.logins++,
}));
vi.mock('../../services/keys', () => ({ currentKeys: async () => svc.nonce && { nonce: svc.nonce } }));
vi.mock('../../services/siteList', async (original) => ({ ...(await original<typeof import('../../services/siteList')>()), readSiteList: async () => svc.nodes }));
vi.mock('../../services/runs', () => ({
  readRuns: async () => {
    if (svc.jobs instanceof Error) throw svc.jobs;
    return svc.jobs;
  },
}));
vi.mock('../../services/studies', () => ({
  studies: {
    list: async () => {
      if (svc.list instanceof Error) throw svc.list;
      return svc.list;
    },
    view: async (id: string) => {
      const found = svc.views.get(id);
      if (found instanceof Error) throw found;
      return found;
    },
    draft: async () => ({ study_id: V.study_id, draft: V.draft }),
    joinRequests: async () => [],
    invitations: async () => [],
    myInvitations: async () => [],
  },
}));

const study = (id: string, seen: StudyView | Error, change: Partial<StudySummary> = {}) => {
  svc.views.set(id, seen instanceof Error ? seen : { ...seen, study_id: id });
  (svc.list as unknown[]).push(summary({ study_id: id, role: 'proposer', name: id, ...change }));
};
async function show() {
  render(<MemoryRouter><DataYouCanUse /></MemoryRouter>);
  await settle();
}
// Each row as its node, dataset, study and what it says of until when.
const rows = () => screen.queryAllByRole('listitem').map((li) => [within(li).getByRole('img').getAttribute('aria-label'), li.children[1].textContent, within(li).getByRole('link').textContent, [...li.children[3].children].map((c) => c.textContent!.replace(/^Until /, ''))]);

beforeEach(() => {
  svc.list = [];
  svc.views.clear();
  svc.nodes = realList();
  svc.jobs = [];
  svc.sub = 'a@example.org';
  svc.logins = 0;
  svc.nonce = null;
});
afterEach(cleanup);

describe('the data a person can use', () => {
  it('has every dataset of every study they are in, with the node, the study and until when, and those of a study that ended last', async () => {
    const now = await twoVersions({ 'node-a': { two: 'approved' }, 'node-b': { one: 'pending', two: 'pending' }, 'node-c': { one: 'pending', two: 'refused' } });
    now.view.versions[1].acceptances = [acceptanceOf(now.two, 'm-01', '2027-01-09T10:05:00Z')];
    svc.nodes = now.list;
    study('Pilot', { ...now.view, end: { ...V.study_end, ends_at: '2027-01-08T10:00:00Z' } } as unknown as StudyView, { ends_at: '2027-01-08T10:00:00Z' });
    study('Rare variants', now.view);
    await show();
    expect(rows()).toEqual([
      ['node-a', 'Reads of node-a', 'Rare variants', ['30 Jun 2027']],
      ['node-b', 'Reads of node-b', 'Rare variants', ['Not approved yet', 'Asked on 9 Jan']],
      ['node-c', 'Reads of node-c', 'Rare variants', ['Refused']],
      ['node-a', 'Reads of node-a', 'Pilot', ['Ended 8 Jan 2027']],
      ['node-b', 'Reads of node-b', 'Pilot', ['Ended 8 Jan 2027']],
      ['node-c', 'Reads of node-c', 'Pilot', ['Ended 8 Jan 2027']],
    ]);
    expect(screen.getAllByRole('link')[0].getAttribute('href')).toBe('/studies/Rare%20variants');
    expect(screen.queryByText(/^In a study someone else created/)).toBeNull();
  });

  it('gives the end of the version each node is on, and tells who did not create the study that their own access may still be waiting', async () => {
    svc.sub = 'b@example.org';
    const both = await twoVersions({ 'node-a': { two: 'approved' }, 'node-b': {} }, { change: { ends_at: '2027-09-30T23:59:59Z' } });
    svc.nodes = both.list;
    study('Rare variants', both.view, { role: 'member', latest_version: 2, ends_at: '2027-09-30T23:59:59Z' });
    await show();
    expect(rows().map((r) => r[3])).toEqual([
      ['30 Sep 2027'],
      ['30 Jun 2027', 'With version 1. Asked on 9 Jan 2027 with version 2.'],
    ]);
    expect(screen.getByText(/^In a study someone else created, .* Your own access to its data may still be waiting\.$/)).toBeTruthy();
    // With other keys in this browser than the ones the study has for them.
    cleanup();
    svc.nonce = 'another';
    await show();
    expect(rows().map((r) => (r[3] as string[])[1])).toEqual(['Not with the keys in this browser', 'Not with the keys in this browser']);
    // Whoever created it too.
    cleanup();
    svc.sub = 'a@example.org';
    (svc.list as StudySummary[])[0].role = 'proposer';
    await show();
    expect(rows().map((r) => (r[3] as string[])[1])).toEqual(['Not with the keys in this browser', 'Not with the keys in this browser']);
  });

  it('says what a run was refused for, only when the node signed it, and that nothing is known of runs without the coordinator', async () => {
    const one = await twoVersions({ 'node-a': { two: 'approved' } });
    svc.nodes = one.list;
    study('Rare variants', one.view);
    const refused = async (subject: string): Promise<Job> => ({ job_id: 'j', request_id: 'r', state: 'finished', study_id: V.study_id, study_version: 2, submitted_at: '2027-01-10T10:00:00Z', submitted_by: 'a', workflow_digest: one.own, tasks: [{ node: 'node-a', state: 'refused', refusal: await one.sign('node-a', { subject_type: 'request', subject_id: subject, action: 'refuse', reason: 'access_revoked' }) }] });
    svc.jobs = [await refused('r')];
    await show();
    expect(rows()[0][3]).toEqual(['Your access was taken back']);
    cleanup();
    svc.jobs = [await refused('another')];
    await show();
    expect(rows()[0][3]).toEqual(['30 Jun 2027']);
    cleanup();
    svc.jobs = new ApiError('The coordinator is not answering.');
    await show();
    expect(rows()[0][3]).toEqual(['30 Jun 2027']);
    expect(screen.getByText('The coordinator did not answer, so what your last runs said about your access is not here.')).toBeTruthy();
  });

  it('shows no date when the list of nodes is past its own', async () => {
    const one = await twoVersions({ 'node-a': { two: 'approved' } });
    svc.nodes = { ...one.list, expired: true };
    study('Rare variants', one.view);
    await show();
    expect(rows()[0][3]).toEqual(['Not checked']);
    expect(screen.getByRole('status').textContent).toContain('list of nodes');
  });

  it('leaves out a study with no version yet, says one was not read, and nothing about one that ended long ago', async () => {
    study('Not signed', view([]), { latest_version: null });
    study('Broken', new ApiError('It is not answering.'));
    study('Old', view([version([])]), { ends_at: '2026-10-01T00:00:00Z' });
    await show();
    expect(rows()).toEqual([]);
    expect(screen.getByText(/^None yet\./)).toBeTruthy();
    expect(screen.getByText('One study could not be read, so its data is not here. It is tried again by itself.')).toBeTruthy();
  });

  it('says when nothing was read, with the way to try again or to sign in', async () => {
    svc.list = new ApiError('The studies registry is not answering.');
    await show();
    expect(screen.getByRole('alert').textContent).toContain('Your studies were not read. The studies registry is not answering.');
    svc.list = [];
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await settle();
    expect(screen.getByText(/^None yet\./)).toBeTruthy();
    cleanup();
    svc.list = new NeedsLogin();
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'Sign in again' }));
    expect(svc.logins).toBe(1);
  });
});
