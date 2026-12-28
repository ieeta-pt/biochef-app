// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../services/http';
import { at, nodeKeys, realList, summary, V, version, view } from './fixtures';
import StudiesPage from './StudiesPage';
import StudyPage from './StudyPage';
import { EVERY_MS } from './useLive';

const svc = vi.hoisted(() => ({
  list: [] as unknown[] | Error,
  views: new Map<string, unknown>(),
  nodes: null as unknown,
}));

vi.mock('../../services/login/login', async (original) => ({
  ...(await original<typeof import('../../services/login/login')>()),
  session: () => ({ person: { issuer: 'https://login.test/', sub: 'b@example.org' } }),
}));
vi.mock('../../services/siteList', async (original) => ({
  ...(await original<typeof import('../../services/siteList')>()),
  readSiteList: async () => svc.nodes,
}));
vi.mock('../../services/studies', () => ({
  studies: {
    list: async () => {
      if (svc.list instanceof Error) throw svc.list;
      return svc.list;
    },
    view: async (id: string) => svc.views.get(id),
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
// The page of a study checks signatures and digests with Web Crypto, which answers on its own time.
const settle = () => act(async () => {
  for (let i = 0; i < 20; i++) await new Promise((resolve) => setTimeout(resolve, 1));
});
const NOT_ANSWERING = new ApiError('The studies registry is not answering.');

beforeEach(() => {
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
});

describe('the page of a study', () => {
  const page = `/studies/${encodeURIComponent(V.study_id)}`;

  it('has the name, who created it, the dates and the version', async () => {
    await open(page);
    expect(screen.getByRole('heading', { level: 1, name: 'Rare variants' })).toBeTruthy();
    expect(screen.getByText('Researcher A')).toBeTruthy();
    expect(screen.getByText('1 Dec 2026 to 30 Jun 2027')).toBeTruthy();
    expect(screen.getByText('1, accepted by all 1 node')).toBeTruthy();
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Status', 'Versions and members', 'Results']);
    expect(screen.queryByText('History')).toBeNull();
  });

  it('shows what each node decided, and a decision that does not check in red', async () => {
    await open(page);
    expect(screen.getByText('Approved on 23 Dec 2026')).toBeTruthy();
    const { list, sign } = await nodeKeys(['node-a']);
    svc.nodes = list;
    const no = await sign('node-a', { action: 'refuse', comment: 'Only for cancer research' });
    svc.views.set(V.study_id, view([version([at('node-a', 'approved', [no])])]));
    cleanup();
    await open(page);
    const bad = screen.getAllByText("Not verified. node-a's signature does not match the list of nodes.");
    expect(bad.some((el) => el.className.includes('text-bad'))).toBe(true);
    expect(screen.queryByText(/Approved|accepted by all/)).toBeNull();
    expect(screen.getByText('1, accepted by 0 of 1 node')).toBeTruthy();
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
    expect(screen.getByText('Only counts and summaries, each from at least 10 people, can leave a node, as TEXT, NUM, LIST and JSON, up to 10 MB. Single records never leave.')).toBeTruthy();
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

describe('a study without version 1, for whoever created it', () => {
  const KEPT = 'biochef.new-study.https://login.test/#b@example.org';
  beforeEach(() => {
    localStorage.clear();
    svc.list = [summary({ role: 'proposer', latest_version: null, ends_at: null })];
    svc.views.set(V.study_id, view([], { role: 'proposer' }));
  });

  it('says what is left, from what this browser kept when it was signed', async () => {
    const rules = { aggregates_only: true, min_count: 10, types: ['TEXT', 'NUM', 'LIST', 'JSON'], max_bytes: 10485760 };
    localStorage.setItem(`biochef.study-plan.https://login.test/#b@example.org.${V.study_id}`, JSON.stringify({ ends_at: '2027-06-30T23:59:59Z', output_rules: rules, emails: ['c@lab.example'] }));
    await open(`/studies/${encodeURIComponent(V.study_id)}`);
    const left = screen.getByRole('heading', { name: 'What is left' }).parentElement!;
    // The people not invited yet wait in People, with the button that sends them.
    const people = screen.getByRole('heading', { name: 'People' }).parentElement!;
    expect(people.textContent).toContain('c@lab.exampleNot invited yet');
    expect(screen.getByRole('button', { name: 'Send the invitation' })).toBeTruthy();
    expect(left.textContent).toContain('It ends at the end of 30 June 2027, in UTC.');
    // Before version 1 there is no end yet, only the start the draft says.
    expect(screen.getByText('From 1 Dec 2026')).toBeTruthy();
  });

  it('starts a new draft with the same values, and the signed one stays as it is', async () => {
    await open(`/studies/${encodeURIComponent(V.study_id)}`);
    expect(screen.getByText(/This browser does not have the end and what may leave/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Start over from this one' }));
    await settle();
    expect(screen.getByTestId('where').textContent).toBe('/studies/new');
    const kept = JSON.parse(localStorage.getItem(KEPT)!);
    expect(kept.signed).toBeNull();
    expect(kept.form.goal).toBe(V.draft.goal);
    expect(kept.form.data).toEqual({ 'node-a': ['node-a-reads'] });
  });

  it('is not shown to a member, nor once there is a version', async () => {
    svc.views.set(V.study_id, view([version([at('node-a', 'approved', [V.decisions[0]])])], { role: 'proposer' }));
    svc.list = [summary({ role: 'proposer' })];
    await open(`/studies/${encodeURIComponent(V.study_id)}`);
    expect(screen.queryByRole('heading', { name: 'What is left' })).toBeNull();
  });
});
