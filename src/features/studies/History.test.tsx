// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Job, Task } from '../../core/runs';
import type { StoredVersion, StudyView } from '../../services/studies';
import type { ReadList } from '../../services/siteList';
import { acceptanceOf, at, nodeKeys, realList, summary, twoVersions, V, version, versionAfter, view } from './fixtures';
import { History } from './History';
import { settle } from './settle';
import type { Study } from './study';

const svc = vi.hoisted(() => ({ sub: 'b@example.org', requests: [] as unknown[] | Error, invitations: [] as unknown[] }));
vi.mock('../../services/login/login', async (original) => ({
  ...(await original<typeof import('../../services/login/login')>()),
  session: () => ({ person: { issuer: 'https://login.test/', sub: svc.sub } }),
}));
vi.mock('../../services/studies', () => ({
  studies: {
    joinRequests: async () => {
      if (svc.requests instanceof Error) throw svc.requests;
      return svc.requests;
    },
    invitations: async () => svc.invitations,
  },
}));

const token = (name: string) => `x.${btoa(JSON.stringify({ name })).replace(/=+$/, '')}.x`;
const [a, b] = V.version.members;
const c = { ...b, member: 'm-03', ls_aai_id: 'c@example.org', binding_token: token('Researcher C') };
const task = (node: string, state: string, more: Partial<Task> = {}): Task => ({ node, state, ...more });
const run = (id: string, when: string, tasks: Task[], change: Partial<Job> = {}): Job => ({ job_id: id, request_id: id, state: 'finished', study_id: V.study_id, study_version: 1, submitted_at: when, submitted_by: 'b@example.org', workflow_digest: 'sha256:1', tasks, ...change });

function Where() {
  const { pathname, state } = useLocation();
  return <output data-testid="where">{JSON.stringify({ pathname, state })}</output>;
}

async function show(seen: StudyView, list: ReadList = realList(), { role = 'member', jobs = [] as Job[] | null }: { role?: 'member' | 'proposer'; jobs?: Job[] | null } = {}) {
  svc.sub = role === 'proposer' ? 'a@example.org' : 'b@example.org';
  const study = { summary: summary({ role }), view: seen, runs: jobs === null ? null : { jobs, latest: new Map(), access: new Map(), checks: new Map() } } as unknown as Study;
  render(
    <MemoryRouter initialEntries={['/history']}>
      <Routes>
        <Route path="/history" element={<History study={study} list={list} />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  );
  await settle();
}
// Each day with its lines, as "17 December: Version, You signed …".
const lines = () => screen.queryAllByRole('region').flatMap((day) => within(day).getAllByRole('listitem').map((li) => `${day.getAttribute('aria-label')}: ${[...li.querySelectorAll('div > span')].slice(0, 2).map((s) => s.textContent).join(', ')}`));
const texts = () => lines().map((line) => line.replace(/^[^:]*: \w+, /, ''));
const choose = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const flow = (digest: string, when: string, change: object = {}) => ({ digest, study_version: 1, withdrawn: false, workflow: V.workflow, about: { name: 'Counts', canvas: null }, added_by: 'm-02', added_at: when, asked_at: when, nodes: [], ...change }) as unknown as StudyView['workflows'][number];
const first = (change: Partial<StoredVersion> = {}) => version([at('node-a', 'pending')], change);

beforeEach(() => {
  svc.requests = [];
  svc.invitations = [];
});
afterEach(cleanup);

describe('the history of a study', () => {
  it('says who did what on each day, the newest first, for whoever created the study', async () => {
    const both = await twoVersions({ 'node-a': { two: 'approved' }, 'node-b': { two: 'refused' } }, { change: { ends_at: '2027-09-30T23:59:59Z', members: [a, b, c] } });
    const [one, two] = both.view.versions;
    one.stored_at = '2026-12-23T10:10:00Z';
    one.acceptances = [acceptanceOf(one, 'm-01', '2026-12-23T10:10:00Z'), acceptanceOf(one, 'm-02', '2026-12-23T12:00:00Z')];
    two.acceptances = [acceptanceOf(two, 'm-01', '2027-01-09T10:00:00Z'), acceptanceOf(two, 'm-03', '2027-01-09T11:00:00Z'), acceptanceOf(two, 'm-02', '2027-01-09T12:00:00Z')];
    const decided = async (v: StoredVersion, when: string, comment: string | null = null) =>
      Promise.all(v.nodes.map(async (n) => ({ ...n, decisions: await Promise.all(n.decisions.map((d) => both.sign(n.node, { ...d.decision, at: when, comment: n.state === 'refused' ? comment : null }))) })));
    one.nodes = await decided(one, '2026-12-23T15:00:00Z');
    two.nodes = await decided(two, '2027-01-10T09:00:00Z', 'Too long for us');
    svc.invitations = [
      { invitation_id: 1, email: null, role: 'runs_jobs', state: 'used', sent_at: '2026-12-23T10:01:00Z', expires_at: '', used_at: '2026-12-23T10:05:00Z', join_request: 'sha256:b' },
      { invitation_id: 2, email: 'c@example.org', role: 'runs_jobs', state: 'used', sent_at: '2027-01-08T09:00:00Z', expires_at: '', used_at: '2027-01-08T10:00:00Z', join_request: 'sha256:c' },
      { invitation_id: 3, email: null, role: 'runs_jobs', state: 'declined', sent_at: '2027-01-08T09:01:00Z', expires_at: '', used_at: null, join_request: null },
    ];
    svc.requests = [
      { digest: 'sha256:b', role: 'runs_jobs', accepted: true, left_at: null, join_request: { ...b, at: '2026-12-23T10:05:00Z' } },
      { digest: 'sha256:c', role: 'runs_jobs', accepted: true, left_at: null, join_request: { ...c, at: '2027-01-08T10:00:00Z' } },
    ];
    await show({ ...both.view, workflows: [] }, both.list, { role: 'proposer' });
    expect(lines()).toEqual([
      '10 January: Approval, node-b refused version 2 of the study, and wrote “Too long for us”.',
      '10 January: Approval, node-a approved version 2 of the study.',
      '9 January: Version, Researcher C and Researcher B signed version 2 of the study.',
      '9 January: Version, You signed version 2 of the study. Researcher C joins and the study ends on 30 Sep 2027.',
      '8 January: Version, Researcher C accepted your invitation, and you confirmed them.',
      '8 January: Version, You invited someone. They said no.',
      '8 January: Version, You invited Researcher C.',
      '23 December 2026: Approval, node-a and node-b approved version 1 of the study.',
      '23 December 2026: Version, Researcher B signed version 1 of the study.',
      '23 December 2026: Version, You signed version 1 of the study. Researcher B is in it, and it ends on 30 Jun 2027.',
      '23 December 2026: Version, Researcher B accepted your invitation, and you confirmed them.',
      '23 December 2026: Version, You invited Researcher B.',
      '23 December 2026: Version, You created the study.',
    ]);
    expect(screen.getByText('13 events since 23 December 2026')).toBeTruthy();
    // What a version changed opens under it, as it was read before it was signed.
    fireEvent.click(screen.getByRole('button', { name: 'What changed' }));
    expect(screen.getByText('Before, on 30 Jun 2027')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Hide what changed' }));
    expect(screen.queryByText('Before, on 30 Jun 2027')).toBeNull();
  });

  it('names the person who looks as You, and says nothing of invitations to a member', async () => {
    svc.requests = new Error('Only whoever created the study reads these.');
    // One that names another version says nothing about this one.
    const other = { ...acceptanceOf(first(), 'm-02', '2026-12-25T10:20:00Z'), digest: `sha256:${'0'.repeat(64)}` };
    await show(view([first({ acceptances: [acceptanceOf(first(), 'm-01'), acceptanceOf(first(), 'm-02', '2026-12-23T10:20:00Z'), other] })]));
    expect(texts()).toEqual(['You signed version 1 of the study.', 'Researcher A signed version 1 of the study. You are in it, and it ends on 30 Jun 2027.', 'Researcher A created the study.']);
    expect(screen.queryByText(/registry did not answer/)).toBeNull();
    cleanup();
    await show(view([first()]), realList(), { role: 'proposer' });
    expect(screen.getByText('Who was invited and who left is not here, because the registry did not answer.')).toBeTruthy();
    expect(texts()).toContain('You created the study.');
  });

  it('has only what a node signed, and says what is left out and why', async () => {
    const { list, sign } = await nodeKeys(['node-a', 'node-b', 'node-c']);
    const said = async (node: string, change: object = {}) => sign(node, { subject_hash: V.version_digest, ...change });
    const swapped = { ...(await said('node-b')), signature: (await said('node-b', { comment: 'x' })).signature };
    const other = await said('node-a', { subject_hash: `sha256:${'0'.repeat(64)}` });
    const seen = view([first({ nodes: [at('node-a', 'withdrawn', [await said('node-a', { at: '2026-12-24T09:00:00Z' }), await said('node-a', { action: 'withdraw', at: '2026-12-26T09:00:00Z' })]), at('node-b', 'approved', [swapped]), at('node-c', 'superseded', [await said('node-c', { at: '2026-12-24T10:00:00Z' }), await said('node-c', { action: 'withdraw', reason: 'superseded', at: '2027-01-02T09:00:00Z' })])] })]);
    await show(seen, list);
    expect(texts().slice(0, 2)).toEqual(['node-a took back its approval of version 1 of the study.', 'node-a and node-c approved version 1 of the study.']);
    expect(screen.getByText('What node-b decided about version 1 of the study is not verified, so it is not here.')).toBeTruthy();
    cleanup();
    await show(view([first({ nodes: [at('node-a', 'approved', [other])] })]), list);
    expect(texts().some((t) => t.includes('approved'))).toBe(false);
    cleanup();
    await show(view([first({ nodes: [at('node-a', 'refused', [])] })]), list);
    expect(screen.getByText('What node-a decided about version 1 of the study is not verified, so it is not here.')).toBeTruthy();
    cleanup();
    await show(seen, { ...list, list: { ...list.list, nodes: list.list.nodes.filter((n) => n.node === 'node-b') } });
    expect(screen.getByText('What node-a and node-c decided is not here, because they are no longer in the list of nodes.')).toBeTruthy();
    cleanup();
    await show(seen, { ...list, expired: true });
    expect(texts().some((t) => t.includes('approved'))).toBe(false);
    expect(screen.getByText('What the nodes decided is not here, because the list of nodes is past its date.')).toBeTruthy();
  });

  it('has each version of a workflow, when the nodes were asked, and what they decided in each version of the study', async () => {
    const both = await twoVersions({ 'node-a': { inTwo: 'approved' }, 'node-b': {} });
    both.view.versions[0].stored_at = '2026-12-23T10:10:00Z';
    const [one, two] = both.view.workflows;
    const older = flow('sha256:0', '2026-12-23T18:00:00Z', { asked_at: null, withdrawn: true });
    await show({ ...both.view, workflows: [older, { ...one, asked_at: '2026-12-26T10:00:00Z' }, two] }, both.list);
    expect(texts().filter((t) => t.includes('Counts'))).toEqual([
      'The nodes were asked to approve Counts, version 2, in version 2 of the study.',
      'The nodes were asked to approve Counts, version 2.',
      'Researcher A made Counts, version 2.',
      'You made Counts, version 1. It was taken back since.',
      'node-a approved Counts, version 2, in version 2 of the study.',
      'node-a and node-b approved Counts, version 2.',
    ]);
    // The one with another before it leads to the two side by side.
    fireEvent.click(within(screen.getByText('Researcher A made Counts, version 2.').closest('li')!).getByRole('link', { name: 'What changed' }));
    expect(JSON.parse(screen.getByTestId('where').textContent!)).toEqual({ pathname: `/studies/${encodeURIComponent(V.study_id)}/members`, state: { compare: { name: 'Counts', digests: ['sha256:0', both.own] } } });
    cleanup();
    await show(view([first()], { workflows: [flow('sha256:1', '2026-12-24T10:00:00Z')] }));
    expect(texts()[0]).toBe('You made Counts, version 1, and asked the nodes to approve it.');
    expect(screen.queryByRole('link', { name: 'What changed' })).toBeNull();
  });

  it('has the runs of the person, where each did not go or did not work, and leads to the results', async () => {
    const nodes = ['node-a', 'node-b', 'node-c'].map((node) => ({ ...V.version.nodes[0], node }));
    const seen = view([first({ study_version: { ...V.version, nodes } as never })], { workflows: [flow('sha256:1', '2026-12-24T10:00:00Z')] });
    const { list, sign } = await nodeKeys(['node-a', 'node-b', 'node-c']);
    const refusal = async (id: string) => sign('node-b', { subject_type: 'request', subject_id: id, action: 'refuse', reason: 'expired' });
    await show(seen, list, {
      jobs: [
        run('one', '2027-01-04T10:00:00Z', [task('node-a', 'partial_delivered'), task('node-c', 'partial_delivered')]),
        run('two', '2027-01-05T10:00:00Z', [task('node-a', 'withheld'), task('node-b', 'refused', { refusal: await refusal('two') }), task('node-c', 'failed')]),
        run('three', '2027-01-06T10:00:00Z', [task('node-a', 'canceled'), task('node-b', 'refused', { refusal: await refusal('another') }), task('node-c', 'partial_delivered')]),
        run('four', '2027-01-07T10:00:00Z', [task('node-a', 'canceled'), task('node-b', 'canceled'), task('node-c', 'canceled')]),
      ],
    });
    choose('Runs');
    expect(texts()).toEqual([
      'You ran Counts, version 1, in node-a, node-b and node-c. You canceled it.',
      'You ran Counts, version 1, in node-a, node-b and node-c. You canceled it in node-a. A refusal in the name of node-b is not verified.',
      'You ran Counts, version 1, in node-a, node-b and node-c. node-b refused it. It failed in node-c. node-a held back the result.',
      'You ran Counts, version 1, in node-a and node-c. It did not go to node-b.',
    ]);
    choose('Results');
    expect(texts()).toEqual(['Counts, version 1, sent results from node-c.', 'Counts, version 1, sent results from node-a and node-c.']);
    expect(screen.getByText(/The coordinator keeps each for 30 days/)).toBeTruthy();
    fireEvent.click(screen.getAllByRole('link', { name: 'See them' })[1]);
    expect(JSON.parse(screen.getByTestId('where').textContent!)).toEqual({ pathname: `/studies/${encodeURIComponent(V.study_id)}/results`, state: { result: 'sha256:1' } });
    cleanup();
    await show(seen, list, { jobs: null });
    expect(screen.getByText('Your runs are not here, because the coordinator did not answer.')).toBeTruthy();
    choose('Results');
    expect(screen.getByText('No results here.')).toBeTruthy();
  });

  it('keeps the older weeks closed until they are asked for, in all and in each choice', async () => {
    const day = (n: number) => `2026-12-${String(n).padStart(2, '0')}T10:00:00Z`;
    // The day is Sunday 10 January: six in its week, one in the last, two in a week of December and one in November.
    const jobs = [
      ...[4, 5, 6, 7, 8, 9].map((n) => run(`w${n}`, `2027-01-0${n}T10:00:00Z`, [task('node-a', 'running')])),
      run('l', '2027-01-01T10:00:00Z', [task('node-a', 'running')]),
      run('d1', day(7), [task('node-a', 'running')]),
      run('d2', day(13), [task('node-a', 'running')]),
    ];
    const seen = view([], { workflows: [flow('sha256:1', '2026-12-02T10:00:00Z')], draft: { ...V.draft, created_at: '2026-11-30T10:00:00Z' } as never });
    await show(seen, realList(), { jobs });
    const earlier = () => within(screen.getByRole('group', { name: 'Earlier' })).getAllByRole('button').map((x) => x.textContent);
    expect(screen.getByText('11 events since 30 November 2026')).toBeTruthy();
    expect(lines()).toHaveLength(9);
    expect(earlier()).toEqual(['30 November to 6 December 2026 2 events']);
    choose('Runs');
    expect(lines()).toHaveLength(9);
    expect(screen.queryByRole('group', { name: 'Earlier' })).toBeNull();
    choose('Versions');
    expect(lines()).toHaveLength(2);
    choose('All');
    fireEvent.click(screen.getByRole('button', { name: /^30 November to 6 December/ }));
    expect(lines()).toHaveLength(11);
    expect(screen.queryByRole('group', { name: 'Earlier' })).toBeNull();
  });

  it('says when the study ended, by itself or because someone ended it, and when it opened again', async () => {
    const one = first({ study_version: { ...V.version, ends_at: '2026-12-28T23:59:59Z' } as never });
    const again = await versionAfter(one, { ends_at: '2027-06-30T23:59:59Z' }, { stored_at: '2027-01-04T10:00:00Z' });
    await show(view([one, again]));
    expect(texts()).toEqual(['Researcher A signed version 2 of the study. The study ends on 30 Jun 2027.', 'The study ended.', 'You signed version 1 of the study.', 'Researcher A signed version 1 of the study. You are in it, and it ends on 28 Dec 2026.', 'Researcher A created the study.']);
    cleanup();
    const end = (ends_at: string, when: string) => first({ end: { ...V.study_end, ends_at, at: when } as never });
    await show(view([end('2027-01-08T10:00:00Z', '2027-01-08T10:00:00Z')]));
    expect(texts()[0]).toBe('Researcher A ended the study.');
    expect(texts()).not.toContain('The study ended.');
    cleanup();
    await show(view([end('2027-01-09T23:59:59Z', '2027-01-08T10:00:00Z')]));
    expect(texts().slice(0, 2)).toEqual(['The study ended.', 'Researcher A made the study end sooner, on 9 Jan 2027.']);
    cleanup();
    await show(view([end('2027-02-09T23:59:59Z', '2027-01-08T10:00:00Z')]));
    expect(texts()[0]).toBe('Researcher A made the study end sooner, on 9 Feb 2027.');
  });

  it('says who has new keys and who left, only when it was so', async () => {
    const request = (person: typeof b, change: object = {}) => ({ digest: `sha256:${person.ls_aai_id}`, role: 'runs_jobs', accepted: true, left_at: null, join_request: { ...person, at: '2027-01-08T10:00:00Z' }, ...change });
    svc.requests = [request({ ...b, result_key: 'age1new' }, { accepted: false }), request(c, { left_at: '2027-01-09T10:00:00Z' })];
    await show(view([first()]), realList(), { role: 'proposer' });
    expect(texts().slice(0, 2)).toEqual(['Researcher C left the study.', 'Researcher B sent new keys. You have not confirmed them yet.']);
    cleanup();
    svc.requests = [request(b)];
    await show(view([first()]), realList(), { role: 'proposer' });
    expect(texts().some((t) => t.includes('new keys'))).toBe(false);
  });

  it('shows once the person is in the study', async () => {
    const study = { summary: summary({ role: 'pending' }), view: null } as unknown as Study;
    render(<MemoryRouter><History study={study} list={realList()} /></MemoryRouter>);
    await settle();
    expect(screen.getByText('What happened in the study shows here once you are in it.')).toBeTruthy();
  });
});
