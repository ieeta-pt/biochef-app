// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, NeedsLogin } from '../../services/http';
import { at, nodeKeys, realList, summary, twoVersions, V, version, view } from './fixtures';
import { settle } from './settle';
import StudiesPage from './StudiesPage';
import StudyPage from './StudyPage';
import { readAgain, SETTLE_MS } from '../../services/studiesFeed';
import { EVERY_MS } from './useLive';

const svc = vi.hoisted(() => ({
  list: [] as unknown[] | Error,
  views: new Map<string, unknown>(),
  nodes: null as unknown,
  reads: 0,
  logins: 0,
  runs: [] as unknown[] | Error,
  sites: 0,
}));

vi.mock('../../services/login/login', async (original) => ({
  ...(await original<typeof import('../../services/login/login')>()),
  session: () => ({ person: { issuer: 'https://login.test/', sub: 'b@example.org' } }),
  startLogin: async () => void svc.logins++,
}));
vi.mock('../../services/siteList', async (original) => ({
  ...(await original<typeof import('../../services/siteList')>()),
  readSiteList: async () => svc.nodes,
}));
vi.mock('../../services/coordinator', () => ({
  coordinator: () => ({
    GET: async (path: string) => {
      if (path === '/api/v1/sites') svc.sites += 1;
      return { data: [] };
    },
  }),
}));
vi.mock('../../services/runs', () => ({
  readRuns: async () => {
    if (svc.runs instanceof Error) throw svc.runs;
    return svc.runs;
  },
  followRun: () => new Promise(() => undefined),
  cancelRun: async () => ({}),
}));
vi.mock('../../services/studies', () => ({
  studies: {
    list: async () => {
      svc.reads++;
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

function Where() {
  return <output data-testid="where">{useLocation().pathname}</output>;
}

async function open(path: string) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/studies" element={<StudiesPage />} />
        <Route path="/studies/new" element={<p>New study</p>} />
        <Route path="/studies/:id/*" element={<StudyPage />} />
      </Routes>
      <Where />
    </MemoryRouter>,
  );
  await settle();
}
const NOT_ANSWERING = new ApiError('The studies registry is not answering.');

beforeEach(() => {
  svc.runs = [];
  svc.sites = 0;
  svc.nodes = realList();
  svc.views.clear();
  svc.views.set(V.study_id, view([version([at('node-a', 'approved', [V.decisions[0]])])]));
  svc.list = [summary()];
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('the list of studies', () => {
  it('has a row for each study, with what is happening, the role, the nodes and the end', async () => {
    await open('/studies');
    const row = screen.getByRole('link', { name: /Rare variants/ });
    expect(row.textContent).toContain('Ready for a workflow');
    expect(row.textContent).toContain('Runs workflows');
    expect(row.textContent).toContain('30 Jun 2027');
    expect(screen.getByRole('img', { name: 'node-a' })).toBeTruthy();
    expect(screen.getByText('1 study')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'New study' }).getAttribute('href')).toBe('/studies/new');
    fireEvent.click(row);
    await settle();
    expect(screen.getByTestId('where').textContent).toBe(`/studies/${encodeURIComponent(V.study_id)}`);
  });

  it('never shows a decision with a swapped signature as accepted', async () => {
    const { list, sign } = await nodeKeys(['node-a']);
    svc.nodes = list;
    const good = await sign('node-a');
    const swapped = { ...good, signature: (await sign('node-a', { comment: 'x' })).signature };
    svc.views.set(V.study_id, view([version([at('node-a', 'approved', [swapped])])]));
    await open('/studies');
    const row = screen.getByRole('link', { name: /Rare variants/ });
    expect(row.textContent).toContain("Not verified. node-a's signature does not match the list of nodes.");
    expect(row.textContent).not.toMatch(/Accepted|Ready/);
  });

  it('shows what the registry says when the coordinator does not answer, with a line that the runs did not come', async () => {
    svc.runs = new Error('The coordinator is not answering.');
    await open('/studies');
    expect(screen.getByRole('link', { name: /Rare variants/ }).textContent).toContain('Ready for a workflow');
    expect(screen.getByText('The runs did not come, because the coordinator did not answer. What the studies registry says is here.')).toBeTruthy();
    cleanup();
    svc.runs = [];
    await open('/studies');
    expect(screen.queryByText(/The runs did not come/)).toBeNull();
  });

  it('explains what a study is when there are none', async () => {
    svc.list = [];
    await open('/studies');
    expect(screen.getByRole('heading', { name: 'You are not in a study yet' })).toBeTruthy();
    expect(screen.getByText(/A study is a group of researchers/)).toBeTruthy();
  });

  it('says when the registry does not answer, and tries again', async () => {
    svc.list = NOT_ANSWERING;
    await open('/studies');
    expect(screen.getByRole('alert').textContent).toContain('The studies registry is not answering.');
    svc.list = [summary()];
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await settle();
    expect(screen.getByRole('link', { name: /Rare variants/ })).toBeTruthy();
  });

  it('shows the row of a study that could not be read, and the others as they are', async () => {
    svc.list = [summary(), summary({ study_id: 'sha256:2', name: 'QC across sites' })];
    svc.views.set('sha256:2', new ApiError('The studies registry answered 500.', 500));
    await open('/studies');
    expect(screen.getByRole('link', { name: /QC across sites/ }).textContent).toContain('This study could not be read now.');
    expect(screen.getByRole('link', { name: /Rare variants/ }).textContent).toContain('Ready for a workflow');
  });

  it('does not start again while it still reads, so a slow registry gets to answer', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    let answer = (_view: unknown) => {};
    const slow = new Promise((resolve) => (answer = resolve));
    svc.views.set(V.study_id, slow);
    svc.reads = 0;
    await open('/studies');
    act(() => void vi.advanceTimersByTime(EVERY_MS * 3));
    await settle();
    expect(svc.reads).toBe(1);
    svc.list = [];
    answer(view([version([at('node-a', 'approved', [V.decisions[0]])])]));
    await settle();
    expect(screen.getByRole('link', { name: /Rare variants/ })).toBeTruthy();
    act(() => void vi.advanceTimersByTime(EVERY_MS));
    await settle();
    expect(screen.queryByRole('link', { name: /Rare variants/ })).toBeNull();
  });

  it('reads again every 30 seconds and when the tab comes back, and keeps what it had when that fails', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    vi.setSystemTime(new Date('2027-01-10T10:42:00'));
    await open('/studies');
    svc.list = [summary(), summary({ study_id: 'sha256:2', name: 'QC across sites' })];
    svc.views.set('sha256:2', view([]));
    act(() => void vi.advanceTimersByTime(EVERY_MS));
    await settle();
    expect(screen.getByRole('link', { name: /QC across sites/ })).toBeTruthy();

    svc.list = NOT_ANSWERING;
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    await settle();
    expect(screen.getByRole('link', { name: /QC across sites/ })).toBeTruthy();
    expect(screen.getByText('Not updated since 10:42')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  it('reads again, once, when something changed from elsewhere, as from a notice of the bar over the page', async () => {
    await open('/studies');
    expect(screen.getByRole('link', { name: /Rare variants/ })).toBeTruthy();
    svc.list = [];
    act(() => (readAgain(), readAgain()));
    await settle();
    expect(screen.getByRole('link', { name: /Rare variants/ })).toBeTruthy();
    await act(() => new Promise((resolve) => setTimeout(resolve, SETTLE_MS + 20)));
    await settle();
    expect(screen.queryByRole('link', { name: /Rare variants/ })).toBeNull();
  });

  it('when the session ends, stops asking and has the button that signs in, with what it had still there', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    await open('/studies');
    svc.list = new NeedsLogin();
    svc.logins = 0;
    act(() => void vi.advanceTimersByTime(EVERY_MS));
    await settle();
    expect(screen.getByRole('link', { name: /Rare variants/ })).toBeTruthy();
    expect(screen.getByText('Sign in again to keep this page up to date.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    svc.reads = 0;
    act(() => void vi.advanceTimersByTime(EVERY_MS * 3));
    await settle();
    expect(svc.reads).toBe(0);
    fireEvent.click(screen.getByRole('button', { name: 'Sign in again' }));
    expect(svc.logins).toBe(1);
  });

  it('has the same button when nothing was read yet', async () => {
    svc.list = new NeedsLogin();
    svc.logins = 0;
    await open('/studies');
    fireEvent.click(screen.getByRole('button', { name: 'Sign in again' }));
    expect(svc.logins).toBe(1);
  });
});

describe('the page of a study', () => {
  const page = `/studies/${encodeURIComponent(V.study_id)}`;

  it('has the name, who created it, the dates and the version', async () => {
    await open(page);
    expect(screen.getByRole('heading', { level: 1, name: 'Rare variants' })).toBeTruthy();
    expect(screen.getByText('Researcher A')).toBeTruthy();
    expect(screen.getByText('1 Dec 2026 to 30 Jun 2027')).toBeTruthy();
    expect(screen.getByText('1, accepted by its node')).toBeTruthy();
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Status', 'Versions and members', 'Results', 'History']);
    fireEvent.click(screen.getByRole('tab', { name: 'History' }));
    await settle();
    expect(screen.getByTestId('where').textContent).toBe(`${page}/history`);
    expect(screen.getByText('Researcher A created the study.')).toBeTruthy();
    expect(screen.getByText('node-a approved version 1 of the study.')).toBeTruthy();
  });

  it('reads who is online again each time it reads the study, so a node that stops shows as offline', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    vi.setSystemTime(new Date('2027-01-10T10:42:00'));
    await open(page);
    const first = svc.sites;
    expect(first).toBeGreaterThan(0);
    act(() => void vi.advanceTimersByTime(EVERY_MS));
    await settle();
    expect(svc.sites).toBeGreaterThan(first);
  });

  it('shows what each node decided, and a decision that does not check in red', async () => {
    // Once every node has approved, it is only with the version.
    await open(page);
    expect(screen.queryByText('Approved on 23 Dec 2026')).toBeNull();
    cleanup();
    await open(`${page}/members`);
    expect(screen.getByText('Approved on 23 Dec 2026')).toBeTruthy();
    const { list, sign } = await nodeKeys(['node-a']);
    svc.nodes = list;
    const no = await sign('node-a', { action: 'refuse', comment: 'Only for cancer research' });
    svc.views.set(V.study_id, view([version([at('node-a', 'approved', [no])])]));
    cleanup();
    await open(page);
    const bad = screen.getAllByText("Not verified. node-a's signature does not match the list of nodes.");
    expect(bad.some((el) => el.className.includes('text-bad'))).toBe(true);
    expect(screen.queryByText(/Approved|accepted by/)).toBeNull();
    expect(screen.queryByText(/Only for cancer research/)).toBeNull();
    expect(screen.getByText('1, not accepted yet')).toBeTruthy();
  });

  it('asks a member to sign the version, and does not once the study has ended', async () => {
    const missing = () => view([version([at('node-a', 'pending')], { acceptances: [{ ...V.acceptance, member: 'm-01' }] as never })]);
    svc.views.set(V.study_id, missing());
    await open(page);
    expect(screen.getByRole('region', { name: 'Sign version 1 of Rare variants' })).toBeTruthy();
    cleanup();
    vi.setSystemTime(new Date('2027-07-01T00:00:00Z'));
    await open(page);
    expect(screen.getByText('Ended on 30 June 2027')).toBeTruthy();
    expect(screen.queryByRole('region', { name: /Sign version 1/ })).toBeNull();
  });

  it('shows a node that left the list of nodes by its name', async () => {
    svc.views.set(V.study_id, view([version([at('node-a', 'approved', [V.decisions[0]]), at('node-z', 'approved', [V.decisions[0]])])]));
    await open(page);
    expect(screen.getByText(', no longer in the list of nodes')).toBeTruthy();
  });

  it('has each tab at its own address, with the members and the version', async () => {
    await open(`${page}/members`);
    expect(screen.getByRole('tab', { name: 'Versions and members' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByText('Researcher B')).toBeTruthy();
    expect(screen.getByText('Created it, runs workflows')).toBeTruthy();
    expect(screen.getAllByText('Signed version 1')).toHaveLength(2);
    expect(screen.getByText('Only counts and summaries may leave a node, each from at least 10 people, as TEXT, NUM, LIST and JSON, up to 10 MB. Single records may not.')).toBeTruthy();
    expect(screen.getByText('30 June 2027')).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'Status' }));
    await settle();
    expect(screen.getByTestId('where').textContent).toBe(page);
    fireEvent.click(screen.getByRole('tab', { name: 'Results' }));
    await settle();
    expect(screen.getByTestId('where').textContent).toBe(`${page}/results`);
  });

  it('says so for a study the person is not in, or an address that is wrong', async () => {
    await open('/studies/sha256:not-mine');
    expect(screen.getByRole('heading', { name: 'This study is not in your list' })).toBeTruthy();
    cleanup();
    await open(`${page}/nowhere`);
    expect(screen.getByTestId('where').textContent).toBe(page);
  });

  it('says when the registry does not answer', async () => {
    svc.list = NOT_ANSWERING;
    await open(page);
    expect(screen.getByRole('alert').textContent).toContain('The studies registry is not answering.');
  });
});

describe('a study whose nodes change version one by one', () => {
  const open2 = async (by: Parameters<typeof twoVersions>[0], more: Parameters<typeof twoVersions>[1] = {}, tab = '') => {
    const made = await twoVersions(by, { change: { ends_at: '2027-09-30T23:59:59Z' }, ...more });
    svc.nodes = made.list;
    svc.views.set(V.study_id, made.view);
    svc.list = [summary({ nodes: Object.keys(by), latest_version: 2 })];
    await open(`/studies/${encodeURIComponent(V.study_id)}${tab}`);
    return made;
  };
  const box = (node: string) => screen.getByRole('button', { name: new RegExp(`^Counts, version 1, ${node}: `) });

  it('says which version holds in each node, and that the workflow goes on there', async () => {
    const { own } = await open2({ 'node-a': { two: 'approved', inTwo: 'approved' }, 'node-b': {}, 'node-c': { two: 'refused' }, 'node-d': { one: 'pending' } });
    const decided = screen.getByRole('heading', { name: 'What each node decided about version 2' }).parentElement!;
    expect(within(decided).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      expect.stringContaining('node-aApproved on 23 Dec 2026'),
      expect.stringContaining('node-bHas not decided yet, so version 1 holds there'),
      expect.stringContaining('node-cRefused on 23 Dec 2026, so version 1 holds there'),
      expect.stringMatching(/node-dHas not decided yet$/),
    ]);
    expect(['node-a', 'node-b', 'node-c', 'node-d'].map((n) => box(n).textContent)).toEqual(['Approved on 23 Dec 2026', 'Runs with version 1', 'Runs with version 1', 'Waiting for approval']);
    fireEvent.click(box('node-b'));
    await settle();
    expect(screen.getByText('Its manager approved it on 23 Dec 2026, in version 1 of the study. It runs in node-b with version 1 until node-b approves the newer one.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Run Counts, version 1' }).getAttribute('href')).toContain(encodeURIComponent(own));
    const access = screen.getByRole('heading', { name: 'Access to data' }).parentElement!;
    expect(within(access).getAllByRole('listitem')[1].textContent).toContain('Approved until 30 Jun 2027node-b approved the study. Your own access may still be waiting. With version 1. Asked on 9 Jan 2027 with version 2.');
  });

  it('keeps the boxes of one that no node was asked about again, with the way to ask', async () => {
    await open2({ 'node-a': { two: 'approved' }, 'node-b': {} }, { asked: false });
    expect(['node-a', 'node-b'].map((n) => box(n).textContent)).toEqual(['Not sent to the nodes yet', 'Runs with version 1']);
    expect(screen.queryByText(/Shared, not sent/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'More for Counts, version 1' }));
    await act(async () => fireEvent.click(await screen.findByRole('menuitem', { name: 'Ask the nodes to approve it' })));
    expect(screen.getByRole('dialog').textContent).toContain('node-b decides about version 2 of the study first.');
  });

  it('asks for it again in its place once no node runs it', async () => {
    await open2({ 'node-a': { two: 'approved' }, 'node-b': { two: 'approved' } }, { asked: false });
    expect(screen.getByText('Shared, not sent to the nodes yet')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Ask the nodes to approve it' })).toBeTruthy();
  });
});

describe('a study without version 1, for whoever created it', () => {
  const KEPT = 'biochef.new-study.https://login.test/#b@example.org';
  beforeEach(() => {
    localStorage.clear();
    svc.list = [summary({ role: 'proposer', latest_version: null, ends_at: null })];
    svc.views.set(V.study_id, view([], { role: 'proposer' }));
  });

  it('has the people not invited yet, and version 1 with the end this browser kept', async () => {
    const rules = { aggregates_only: true, min_count: 10, types: ['TEXT', 'NUM', 'LIST', 'JSON'], max_bytes: 10485760 };
    localStorage.setItem(`biochef.study-plan.https://login.test/#b@example.org.${V.study_id}`, JSON.stringify({ ends_at: '2027-06-30T23:59:59Z', output_rules: rules, emails: ['c@lab.example'] }));
    await open(`/studies/${encodeURIComponent(V.study_id)}`);
    // The people not invited yet wait in People, with the button that sends them.
    const people = screen.getByRole('heading', { name: 'People' }).parentElement!;
    expect(people.textContent).toContain('c@lab.exampleNot invited yet');
    expect(screen.getByRole('button', { name: 'Send the invitation' })).toBeTruthy();
    expect(screen.getByText('It runs until the end of 30 June 2027, in UTC.')).toBeTruthy();
    // Before version 1 there is no end yet, only the start the draft says.
    expect(screen.getByText('From 1 Dec 2026')).toBeTruthy();
  });

  it('starts a new draft with the same values, and the signed one stays as it is', async () => {
    await open(`/studies/${encodeURIComponent(V.study_id)}`);
    expect(screen.getByText(/so it cannot change\. Start a new study with the same values/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Start over from this one' }));
    await settle();
    expect(screen.getByTestId('where').textContent).toBe('/studies/new');
    const kept = JSON.parse(localStorage.getItem(KEPT)!);
    expect(kept.signed).toBeNull();
    expect(kept.form.goal).toBe(V.draft.goal);
    expect(kept.form.data).toEqual({ 'node-a': ['node-a-reads'] });
  });

  it('says each node decides now only while one has not decided', async () => {
    const both = [{ ...V.acceptance, member: 'm-01' }, V.acceptance] as never;
    svc.list = [summary()];
    svc.views.set(V.study_id, view([version([at('node-a', 'pending')], { acceptances: both })]));
    await open(`/studies/${encodeURIComponent(V.study_id)}`);
    expect(screen.getByText(/The node decides now\./)).toBeTruthy();
    cleanup();
    svc.views.set(V.study_id, view([version([at('node-a', 'approved', [V.decisions[0]])], { acceptances: both })]));
    await open(`/studies/${encodeURIComponent(V.study_id)}/members`);
    expect(screen.getByText('2 of 2 signed')).toBeTruthy();
    expect(screen.queryByText(/decides now/)).toBeNull();
  });

  it('is not shown to a member, nor once there is a version', async () => {
    svc.views.set(V.study_id, view([version([at('node-a', 'approved', [V.decisions[0]])])], { role: 'proposer' }));
    svc.list = [summary({ role: 'proposer' })];
    await open(`/studies/${encodeURIComponent(V.study_id)}`);
    expect(screen.queryByRole('button', { name: 'Start over from this one' })).toBeNull();
  });
});
