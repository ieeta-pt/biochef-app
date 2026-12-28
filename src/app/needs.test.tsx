// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Job } from '../core/runs';
import { digest } from '../core/signed';
import { NeedsLogin } from '../services/http';
import { PHRASES } from '../services/login/login';
import { loadSettings } from '../services/settings';
import { readAgain, SETTLE_MS } from '../services/studiesFeed';
import { at, nodeKeys, realList, summary, V, version, view } from '../features/studies/fixtures';
import { settle } from '../features/studies/settle';
import StudyPage from '../features/studies/StudyPage';
import { FAILS_TO_SAY, NOT_UPDATING } from '../features/studies/useNeeds';
import { Bar } from './Bar';

const svc = vi.hoisted(() => ({
  session: { person: { issuer: 'https://login.test/', sub: 'a@example.org' } } as null | { person: { issuer: string; sub: string } },
  calls: { list: 0, view: 0, runs: 0, invitations: 0, sites: 0 },
  list: [] as unknown[],
  views: new Map<string, unknown>(),
  jobs: new Map<string, unknown[]>(),
  invitations: [] as unknown[],
  sites: null as unknown,
  fail: null as Error | null,
  // While it is set, the list waits for it.
  slow: null as Promise<void> | null,
  toasts: [] as { title: string; body?: string; action?: { label: string; onClick: () => void } }[],
}));

vi.mock('../services/login/login', async (original) => ({
  ...(await original<typeof import('../services/login/login')>()),
  session: () => svc.session,
}));
vi.mock('../services/siteList', async (original) => ({
  ...(await original<typeof import('../services/siteList')>()),
  readSiteList: async () => svc.sites ?? realList(),
}));
vi.mock('../services/coordinator', () => ({ coordinator: () => ({ GET: async () => (svc.calls.sites++, { data: [] }) }) }));
vi.mock('../services/runs', () => ({
  readRuns: async (id: string) => {
    svc.calls.runs++;
    if (svc.fail) throw svc.fail;
    return svc.jobs.get(id) ?? [];
  },
  followRun: () => new Promise(() => undefined),
}));
vi.mock('../services/studies', () => ({
  studies: {
    list: async () => {
      svc.calls.list++;
      if (svc.fail) throw svc.fail;
      const list = svc.list;
      await svc.slow;
      return list;
    },
    view: async (id: string) => {
      svc.calls.view++;
      return svc.views.get(id);
    },
    myInvitations: async () => {
      svc.calls.invitations++;
      return svc.invitations;
    },
    joinRequests: async () => [],
    invitations: async () => [],
    draft: async () => ({ study_id: V.study_id, draft: V.draft }),
  },
}));
vi.mock('../ui/Toasts', async (original) => ({
  ...(await original<typeof import('../ui/Toasts')>()),
  toast: (t: (typeof svc.toasts)[number]) => void svc.toasts.push(t),
}));

const STUDIES = { studiesUrl: 'https://studies.test', coordinatorUrl: 'https://coordinator.test', loginIssuer: 'https://login.test/', loginClientId: 'biochef-editor' };
beforeEach(async () => {
  vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ registryUrl: 'https://registry.test', ...STUDIES })));
  await loadSettings();
  vi.unstubAllGlobals();
  svc.session = { person: { issuer: 'https://login.test/', sub: 'a@example.org' } };
  svc.calls = { list: 0, view: 0, runs: 0, invitations: 0, sites: 0 };
  svc.views.clear();
  svc.jobs.clear();
  svc.invitations = [];
  svc.sites = null;
  svc.fail = null;
  svc.slow = null;
  svc.toasts = [];
  localStorage.clear();
  svc.list = [summary({ role: 'proposer' })];
  svc.views.set(V.study_id, view([version([at('node-a', 'pending')])], { role: 'proposer' }));
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const job = (id: string, states: string[], at = '2027-01-10T09:00:00Z'): Job => ({
  job_id: id, request_id: `r-${id}`, state: 'running', study_id: V.study_id, study_version: 1, submitted_at: at, submitted_by: 'a', workflow_digest: 'sha256:w', tasks: states.map((state, i) => ({ node: `node-${'abc'[i]}`, state })),
});

// The page behind, with where it is, and the browser's back button.
function Where() {
  const { pathname, state } = useLocation();
  const navigate = useNavigate();
  return (
    <>
      <p data-testid="where">{pathname} {JSON.stringify(state)}</p>
      <button type="button" onClick={() => navigate(-1)}>Browser back</button>
    </>
  );
}
const where = () => screen.getByTestId('where').textContent;
const back = async () => {
  fireEvent.click(screen.getByRole('button', { name: 'Browser back', hidden: true }));
  await settle();
};

function RunState() {
  const { state } = useLocation();
  return <p>Run page, only {JSON.stringify((state as { only?: string } | null)?.only ?? null)}</p>;
}

async function open(path = '/build') {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Bar />
      <Where />
      <Routes>
        <Route path="/build" element={<p>The builder</p>} />
        <Route path="/studies" element={<p>Your studies</p>} />
        <Route path="/studies/:id/run/:digest" element={<RunState />} />
        <Route path="/studies/:id/*" element={<StudyPage />} />
      </Routes>
    </MemoryRouter>,
  );
  await settle();
}
// A panel that is open hides the rest of the page from a screen reader, the bar too.
const needsButton = () => screen.getByRole('button', { name: /^Needs you/, hidden: true });
const settled = async () => {
  await act(() => new Promise((resolve) => setTimeout(resolve, SETTLE_MS + 20)));
  await settle();
};
// Something changed, and the bar read again after a moment.
const again = async () => {
  act(() => readAgain());
  await settled();
};
const phone = () => vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => ({ matches: !query.includes('min-width'), media: query, addEventListener: () => undefined, removeEventListener: () => undefined }) as unknown as MediaQueryList);
const study = `/studies/${encodeURIComponent(V.study_id)}`;
const shared = { digest: 'sha256:w', study_version: 1, withdrawn: false, workflow: { nodes: [], edges: [] }, about: { name: 'Counts', canvas: null }, added_by: 'a', added_at: '2027-01-05T10:00:00Z', asked_at: null, nodes: [] };
const withWorkflow = () => svc.views.set(V.study_id, view([version([at('node-a', 'pending')])], { role: 'proposer', workflows: [shared] as never }));

describe('Needs you, in the bar', () => {
  beforeEach(withWorkflow);

  it('counts what needs the person, opens it beside the bar, and leads to where it is', async () => {
    svc.jobs.set(V.study_id, [job('j1', ['partial_delivered'])]);
    svc.invitations = [{ name: 'Allele study', invited_by: 'Researcher B', expires_at: '2027-01-17T10:00:00Z' }];
    await open();
    expect(needsButton().getAttribute('aria-label')).toBe('Needs you, 2 waiting');
    fireEvent.click(needsButton());
    const panel = screen.getByRole('dialog', { name: 'Needs you' });
    expect(within(panel).getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['You have an invitation', 'Results are ready']);
    expect(within(panel).getByText('Researcher B invites you to Allele study. Open the link in your email, until 17 January.')).toBeTruthy();
    // The coordinator says when it was sent, and not when it came.
    expect(within(panel).getByText('Rare variants. Sent today at 09:00')).toBeTruthy();
    fireEvent.click(within(panel).getByRole('link', { name: 'See the results' }));
    await settle();
    expect(where()).toBe(`${study}/results {"result":"sha256:w"}`);
    expect(screen.queryByRole('dialog', { name: 'Needs you' })).toBeNull();
    // What only tells counts until it is opened. The invitation waits for an answer.
    expect(needsButton().getAttribute('aria-label')).toBe('Needs you, 1 waiting');
  });

  it('keeps what was seen after a reload, for that person only', async () => {
    svc.jobs.set(V.study_id, [job('j1', ['partial_delivered'])]);
    await open();
    fireEvent.click(needsButton());
    fireEvent.click(screen.getByRole('link', { name: 'See the results' }));
    await settle();
    expect(needsButton().getAttribute('aria-label')).toBe('Needs you');
    cleanup();
    await open();
    expect(needsButton().getAttribute('aria-label')).toBe('Needs you');
    cleanup();
    svc.session = { person: { issuer: 'https://login.test/', sub: 'b@example.org' } };
    await open();
    expect(needsButton().getAttribute('aria-label')).toBe('Needs you, 1 waiting');
  });

  it('runs again in a node from the notice of a run that failed there, while the node approves it', async () => {
    const failed = [{ ...job('j1', ['failed']), tasks: [{ node: 'node-a', state: 'failed', reason: 'system_error' }] }];
    svc.jobs.set(V.study_id, failed);
    await open();
    fireEvent.click(needsButton());
    // Nothing the node signed approves it here.
    expect(screen.queryByRole('link', { name: 'Run again in node-a' })).toBeNull();
    cleanup();
    const keys = await nodeKeys(['node-a']);
    svc.sites = keys.list;
    const own = await digest(shared.workflow);
    const approves = await keys.sign('node-a', { ...V.decisions[1].decision, node: 'node-a', subject_hash: own, study_digest: V.version_digest, action: 'approve' });
    const accepts = await keys.sign('node-a', { subject_hash: V.version_digest, action: 'approve' });
    svc.views.set(V.study_id, view([version([at('node-a', 'approved', [accepts])])], { role: 'proposer', workflows: [{ ...shared, digest: own, asked_at: shared.added_at, nodes: [at('node-a', 'approved', [approves])] }] as never }));
    svc.jobs.set(V.study_id, failed.map((j) => ({ ...j, workflow_digest: own })));
    await open();
    fireEvent.click(needsButton());
    fireEvent.click(screen.getByRole('link', { name: 'Run again in node-a' }));
    await settle();
    // The run page takes only that node.
    expect(where()).toContain(`/run/${encodeURIComponent(own)}`);
    expect(screen.getByText('Run page, only "node-a"')).toBeTruthy();
  });

  it('opens the study on what the node says of the run, and closing it stays closed', async () => {
    svc.jobs.set(V.study_id, [job('j1', ['failed'])]);
    await open();
    fireEvent.click(needsButton());
    fireEvent.click(screen.getByRole('link', { name: 'See the run' }));
    await settle();
    expect(where()).toBe(`${study} {"cell":{"digest":"sha256:w","node":"node-a"}}`);
    expect(screen.getByRole('region', { name: 'The run' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^Close/ }));
    await settle();
    expect(screen.queryByRole('region', { name: 'The run' })).toBeNull();
    expect(where()).toBe(`${study} null`);
  });

  it('asks once a minute through one place, and not for a study whose runs are no longer kept', async () => {
    const ids = Array.from({ length: 10 }, (_, i) => `sha256:s${i}`);
    // The first ended 40 days ago, the second has no version, and the third ended nine days ago.
    const change = [{ ends_at: '2026-12-01T00:00:00Z' }, { latest_version: null }, { ends_at: '2027-01-01T00:00:00Z' }];
    svc.list = ids.map((id, i) => summary({ study_id: id, name: `Study ${i}`, ...change[i] }));
    for (const [i, id] of ids.entries()) svc.views.set(id, view(i === 1 ? [] : [version([at('node-a', 'pending')])], { study_id: id }));
    await open(`/studies/${encodeURIComponent(ids[3])}`);
    expect(screen.getByRole('heading', { name: 'Study 3' })).toBeTruthy();
    // One for the list, one for each study that is read, one for the runs of each with a version, and
    // the page asks once who is online.
    expect(svc.calls).toEqual({ list: 1, view: 9, runs: 8, invitations: 1, sites: 1 });
  });

  it('says a result that comes after the study ended', async () => {
    svc.list = [summary({ role: 'proposer', ends_at: '2027-01-08T10:00:00Z' })];
    svc.jobs.set(V.study_id, [job('j1', ['partial_delivered'], '2027-01-08T09:00:00Z')]);
    await open();
    fireEvent.click(needsButton());
    expect(screen.getByRole('link', { name: 'See the results' })).toBeTruthy();
  });

  it('reads once for several changes, and again when something changed while it was reading', async () => {
    await open();
    const before = svc.calls.list;
    act(() => (readAgain(), readAgain(), readAgain()));
    await settled();
    expect(svc.calls.list).toBe(before + 1);
    // This read asks before the change, and answers after it.
    let answer = () => {};
    svc.slow = new Promise((resolve) => (answer = resolve));
    act(() => readAgain());
    await settled();
    svc.list = [];
    act(() => readAgain());
    await settled();
    expect(svc.calls.list).toBe(before + 2);
    svc.slow = null;
    act(() => answer());
    await settle();
    expect(svc.calls.list).toBe(before + 3);
  });

  it('says it is reading before the first answer, and not that nothing needs the person', async () => {
    svc.slow = new Promise(() => {});
    await open();
    fireEvent.click(needsButton());
    expect(screen.getByText('Reading your studies')).toBeTruthy();
    expect(screen.queryByText(/^Nothing needs you now/)).toBeNull();
  });

  it('says it is not updating after three reads that failed, and keeps the number', async () => {
    svc.jobs.set(V.study_id, [job('j1', ['partial_delivered'])]);
    await open();
    svc.fail = new Error('The studies registry answered 500.');
    expect(FAILS_TO_SAY).toBe(3);
    await again();
    await again();
    fireEvent.click(needsButton());
    expect(screen.queryByText(NOT_UPDATING)).toBeNull();
    await again();
    expect(screen.getByText(NOT_UPDATING)).toBeTruthy();
    expect(needsButton().getAttribute('aria-label')).toBe('Needs you, 1 waiting');
  });

  it('stops asking when the session ends, says so with the way to sign in, and keeps the number', async () => {
    svc.jobs.set(V.study_id, [job('j1', ['partial_delivered'])]);
    await open();
    svc.fail = new NeedsLogin();
    await again();
    const asked = svc.calls.list;
    await again();
    expect(svc.calls.list).toBe(asked);
    fireEvent.click(needsButton());
    expect(screen.getByText(PHRASES.ended)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sign in again' })).toBeTruthy();
    expect(needsButton().getAttribute('aria-label')).toBe('Needs you, 1 waiting');
  });

  it('takes it all away on Sign out in another tab, and has nothing without a session', async () => {
    await open();
    expect(needsButton()).toBeTruthy();
    svc.session = null;
    act(() => void window.dispatchEvent(new StorageEvent('storage', { key: 'biochef.signed-in-before', newValue: null })));
    await settle();
    expect(screen.queryByRole('button', { name: /^Needs you/ })).toBeNull();
    cleanup();
    const before = svc.calls.list;
    await open();
    expect(screen.queryByRole('button', { name: /^Needs you/ })).toBeNull();
    expect(svc.calls.list).toBe(before);
  });

  it('on a phone is in the menu, which shows the same number, opens on the whole screen, and closes with the back button', async () => {
    phone();
    svc.jobs.set(V.study_id, [job('j1', ['partial_delivered']), job('j2', ['failed'], '2027-01-10T10:00:00Z')]);
    await open();
    // The later run took the place of the first in that node.
    fireEvent.click(screen.getByRole('button', { name: 'Menu, 1 need you' }));
    await settle();
    fireEvent.click(needsButton());
    await settle();
    expect(screen.queryByRole('dialog', { name: 'Menu', hidden: true })).toBeNull();
    expect(screen.getByRole('dialog', { name: 'Needs you' }).className).toContain('inset-0');
    // Back from where a notice led comes back to the notices, and then to the page.
    fireEvent.click(screen.getByRole('link', { name: 'See the run' }));
    await settle();
    expect(where()).toContain(study);
    expect(screen.queryByRole('dialog', { name: 'Needs you' })).toBeNull();
    await back();
    expect(screen.getByRole('dialog', { name: 'Needs you' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await settle();
    expect(screen.queryByRole('dialog', { name: 'Needs you' })).toBeNull();
    expect(where()).toBe('/build null');
  });
});

describe('when the bar asks', () => {
  it('asks again every minute while the tab is in view, and not while it is hidden', async () => {
    const every = vi.spyOn(window, 'setInterval');
    await open();
    const minute = every.mock.calls.find(([, ms]) => ms === 60_000);
    expect(minute).toBeTruthy();
    const tick = minute![0] as () => void;
    const before = svc.calls.list;
    const shown = vi.spyOn(document, 'visibilityState', 'get');
    shown.mockReturnValue('hidden');
    act(() => tick());
    await settle();
    expect(svc.calls.list).toBe(before);
    shown.mockReturnValue('visible');
    act(() => tick());
    await settle();
    expect(svc.calls.list).toBe(before + 1);
  });

  it('asks nothing in a BioChef without studies', async () => {
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ registryUrl: 'https://registry.test' })));
    await loadSettings();
    vi.unstubAllGlobals();
    await open();
    expect(svc.calls.list).toBe(0);
    expect(screen.queryByRole('button', { name: /^Needs you/, hidden: true })).toBeNull();
  });
});

describe('Running, in the bar', () => {
  it('shows only while something runs, with a ring read as text, each node and its step, and says when it finishes', async () => {
    await open();
    expect(screen.queryByRole('button', { name: /^Running/ })).toBeNull();
    cleanup();
    withWorkflow();
    svc.jobs.set(V.study_id, [job('j1', ['partial_delivered', 'running', 'queued'])]);
    await open();
    const running = screen.getByRole('button', { name: 'Running, 1 of 3 finished' });
    fireEvent.click(running);
    const panel = screen.getByRole('dialog', { name: 'Running' });
    expect(within(panel).getByText('Counts, version 1')).toBeTruthy();
    expect(within(panel).getByText('Has not taken it yet')).toBeTruthy();
    expect(within(panel).getByText('Sent its result')).toBeTruthy();
    svc.jobs.set(V.study_id, [job('j1', ['partial_delivered', 'partial_delivered', 'partial_delivered'])]);
    await again();
    expect(svc.toasts).toMatchObject([{ title: 'Results are ready', body: 'Of Counts, version 1, from node-a, node-b and node-c, in Rare variants.' }]);
    expect(screen.queryByRole('button', { name: /^Running/ })).toBeNull();
    expect(screen.getByText('Nothing is running now.')).toBeTruthy();
    act(() => svc.toasts[0].action!.onClick());
    await settle();
    expect(where()).toBe(`${study}/results {"result":"sha256:w"}`);
    expect(screen.queryByRole('dialog', { name: 'Running' })).toBeNull();
    // Said once.
    await again();
    expect(svc.toasts).toHaveLength(1);
  });

  it('says nothing of a run the person stopped, or of a study that is no longer theirs', async () => {
    withWorkflow();
    svc.jobs.set(V.study_id, [job('j1', ['running'])]);
    await open();
    svc.jobs.set(V.study_id, [job('j1', ['canceled'])]);
    await again();
    svc.jobs.set(V.study_id, [job('j2', ['running'])]);
    await again();
    expect(screen.getByRole('button', { name: 'Running, 0 of 1 finished' })).toBeTruthy();
    svc.list = [];
    await again();
    expect(svc.toasts).toEqual([]);
  });
});
