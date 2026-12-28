// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Job } from '../core/runs';
import { NeedsLogin } from '../services/http';
import { PHRASES } from '../services/login/login';
import { loadSettings } from '../services/settings';
import { readAgain } from '../services/studiesFeed';
import { at, realList, summary, V, version, view } from '../features/studies/fixtures';
import { settle } from '../features/studies/settle';
import StudyPage from '../features/studies/StudyPage';
import { FAILS_TO_SAY, NOT_UPDATING } from '../features/studies/useNeeds';
import { Bar } from './Bar';

const svc = vi.hoisted(() => ({
  session: { person: { issuer: 'https://login.test/', sub: 'a@example.org' } } as null | { person: { issuer: string; sub: string } },
  calls: { list: 0, view: 0, runs: 0, invitations: 0 },
  list: [] as unknown[],
  views: new Map<string, unknown>(),
  jobs: new Map<string, unknown[]>(),
  invitations: [] as unknown[],
  fail: null as Error | null,
  toasts: [] as { title: string }[],
}));

vi.mock('../services/login/login', async (original) => ({
  ...(await original<typeof import('../services/login/login')>()),
  session: () => svc.session,
}));
vi.mock('../services/siteList', async (original) => ({
  ...(await original<typeof import('../services/siteList')>()),
  readSiteList: async () => realList(),
}));
vi.mock('../services/coordinator', () => ({ coordinator: () => ({ GET: async () => ({ data: [] }) }) }));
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
      return svc.list;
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
  toast: (t: { title: string }) => void svc.toasts.push(t),
}));

const STUDIES = { studiesUrl: 'https://studies.test', coordinatorUrl: 'https://coordinator.test', loginIssuer: 'https://login.test/', loginClientId: 'biochef-editor' };
beforeEach(async () => {
  vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ registryUrl: 'https://registry.test', ...STUDIES })));
  await loadSettings();
  vi.unstubAllGlobals();
  svc.session = { person: { issuer: 'https://login.test/', sub: 'a@example.org' } };
  svc.calls = { list: 0, view: 0, runs: 0, invitations: 0 };
  svc.views.clear();
  svc.jobs.clear();
  svc.invitations = [];
  svc.fail = null;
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

function RunState() {
  const { state } = useLocation();
  return <p>Run page, only {JSON.stringify((state as { only?: string } | null)?.only ?? null)}</p>;
}

async function open(path = '/build') {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Bar />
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
const again = async () => {
  act(() => readAgain());
  await settle();
};

describe('Needs you, in the bar', () => {
  it('counts what needs the person, opens it beside the bar, and leads to where it is', async () => {
    svc.jobs.set(V.study_id, [job('j1', ['partial_delivered'])]);
    svc.invitations = [{ name: 'Allele study', invited_by: 'Researcher B', expires_at: '2027-01-17T10:00:00Z' }];
    await open();
    expect(needsButton().getAttribute('aria-label')).toBe('Needs you, 2 waiting');
    fireEvent.click(needsButton());
    const panel = screen.getByRole('dialog', { name: 'Needs you' });
    expect(within(panel).getByText('You have an invitation')).toBeTruthy();
    expect(within(panel).getByText('Researcher B invites you to Allele study. It can be answered until 17 January.')).toBeTruthy();
    expect(within(panel).getByText('Rare variants · Today at 09:00')).toBeTruthy();
    fireEvent.click(within(panel).getByRole('link', { name: 'Results are ready' }));
    await settle();
    expect(screen.queryByRole('dialog', { name: 'Needs you' })).toBeNull();
    // What only tells counts until it is opened. The invitation waits for an answer.
    expect(needsButton().getAttribute('aria-label')).toBe('Needs you, 1 waiting');
  });

  it('keeps what was seen after a reload, for that person only', async () => {
    svc.jobs.set(V.study_id, [job('j1', ['partial_delivered'])]);
    await open();
    fireEvent.click(needsButton());
    fireEvent.click(screen.getByRole('link', { name: 'Results are ready' }));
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

  it('runs again in a node from the notice of a run that failed', async () => {
    svc.jobs.set(V.study_id, [job('j1', ['failed'])]);
    await open();
    fireEvent.click(needsButton());
    const link = screen.getByRole('link', { name: 'Run again in node-a' });
    expect(link.getAttribute('href')).toBe(`/studies/${encodeURIComponent(V.study_id)}/run/sha256%3Aw`);
    fireEvent.click(link);
    await settle();
    // The run page takes only that node.
    expect(screen.getByText('Run page, only "node-a"')).toBeTruthy();
  });

  it('asks once a minute through one place: ten studies, one ended and one without a version, with the page of one open', async () => {
    const ids = Array.from({ length: 10 }, (_, i) => `sha256:s${i}`);
    svc.list = ids.map((id, i) =>
      summary({ study_id: id, name: `Study ${i}`, ...(i === 0 ? { ends_at: '2027-01-01T00:00:00Z' } : {}), ...(i === 1 ? { latest_version: null } : {}) }),
    );
    for (const [i, id] of ids.entries()) svc.views.set(id, view(i === 1 ? [] : [version([at('node-a', 'pending')])], { study_id: id }));
    await open(`/studies/${encodeURIComponent(ids[2])}`);
    expect(screen.getByRole('heading', { name: 'Study 2' })).toBeTruthy();
    // One for the list, one for each study that did not end, one for the runs of each with a version.
    expect(svc.calls).toEqual({ list: 1, view: 9, runs: 8, invitations: 1 });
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

  it('on a phone is in the menu, which shows the same number, and opens on the whole screen', async () => {
    vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => ({ matches: !query.includes('min-width'), media: query, addEventListener: () => undefined, removeEventListener: () => undefined }) as unknown as MediaQueryList);
    svc.jobs.set(V.study_id, [job('j1', ['partial_delivered']), job('j2', ['failed'], '2027-01-10T10:00:00Z')]);
    await open();
    const menu = screen.getByRole('button', { name: 'Menu, 2 need you' });
    fireEvent.click(menu);
    await settle();
    fireEvent.click(needsButton());
    await settle();
    expect(screen.getByRole('dialog', { name: 'Needs you' }).className).toContain('inset-0');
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
    svc.jobs.set(V.study_id, [job('j1', ['partial_delivered', 'running', 'queued'])]);
    await open();
    const running = screen.getByRole('button', { name: 'Running, 1 of 3 finished' });
    fireEvent.click(running);
    const panel = screen.getByRole('dialog', { name: 'Running' });
    expect(within(panel).getByText('A workflow')).toBeTruthy();
    expect(within(panel).getByText('Waiting for the node to take it')).toBeTruthy();
    expect(within(panel).getByText('Sent its result')).toBeTruthy();
    svc.jobs.set(V.study_id, [job('j1', ['partial_delivered', 'partial_delivered', 'partial_delivered'])]);
    await again();
    expect(svc.toasts.map((t) => t.title)).toEqual(['A workflow finished']);
    expect(screen.queryByRole('button', { name: /^Running/ })).toBeNull();
  });
});
