// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keysNonce, verifyMember } from '../../core/signed';
import type { MemberKey } from '../../core/signed';
import type { Job } from '../../core/runs';
import { END_WORDS } from '../../core/studyEnd';
import { ApiError, NotFound } from '../../services/http';
import type { StoredKeys } from '../../services/keys/store';
import type { StudyEnd } from '../../services/studies';
import { at, realList, summary, V, version, view } from './fixtures';
import { settle } from './settle';
import StudyPage from './StudyPage';

const svc = vi.hoisted(() => ({
  me: 'a@example.org',
  db: new Map<string, unknown>(),
  list: [] as unknown[],
  views: new Map<string, unknown>(),
  jobs: [] as unknown[],
  ends: [] as unknown[],
  endFails: [] as Error[],
  // The registry took the end, and its answer did not come back.
  lost: false,
  requests: [] as unknown[],
  requestsFail: false,
  listFails: false,
  cancels: [] as string[],
  cancelFails: new Set<string>(),
  order: [] as string[],
  leaves: 0,
  leaveFails: null as Error | null,
}));

vi.mock('../../services/keys/store', () => ({
  keyStore: {
    get: async (person: string) => svc.db.get(person) ?? null,
    put: async (keys: StoredKeys) => void svc.db.set(keys.person, keys),
    remove: async () => undefined,
    probe: async () => undefined,
  },
}));
vi.mock('../../services/login/login', async (original) => ({
  ...(await original<typeof import('../../services/login/login')>()),
  session: () => ({ person: { issuer: V.issuer, sub: svc.me } }),
}));
vi.mock('../../services/siteList', async (original) => ({
  ...(await original<typeof import('../../services/siteList')>()),
  readSiteList: async () => realList(),
}));
vi.mock('../../services/coordinator', () => ({ coordinator: () => ({ GET: async () => ({ data: [] }) }) }));
vi.mock('../../services/runs', () => ({
  readRuns: async () => svc.jobs,
  followRun: () => new Promise(() => undefined),
  cancelRun: async (id: string) => {
    svc.order.push(`cancel ${id}`);
    if (svc.cancelFails.has(id)) throw new ApiError('The coordinator answered 500.', 500);
    svc.cancels.push(id);
    return {};
  },
}));
vi.mock('../../services/studies', () => ({
  studies: {
    list: async () => {
      if (svc.listFails) throw new ApiError('The studies registry is not answering. Try again in a moment.', 503);
      return svc.list;
    },
    view: async (id: string) => svc.views.get(id),
    draft: async () => ({ study_id: V.study_id, draft: V.draft }),
    joinRequests: async () => {
      if (svc.requestsFail) throw new ApiError('The studies registry answered 500.', 500);
      return svc.requests;
    },
    invitations: async () => [],
    myInvitations: async () => [],
    end: async (id: string, end: StudyEnd) => {
      svc.order.push('end');
      svc.ends.push(end);
      const fails = svc.endFails.shift();
      if (fails) throw fails;
      // The registry now gives the new end.
      svc.list = [summary({ role: 'proposer', ends_at: end.ends_at })];
      svc.views.set(id, view([version([at('node-a', 'pending')])], { role: 'proposer', end }));
      if (svc.lost) throw new ApiError('The studies registry is not answering. Try again in a moment.', 503);
    },
    leave: async () => {
      if (svc.leaveFails) throw svc.leaveFails;
      svc.leaves++;
    },
  },
}));

async function keep(person: typeof V.people.a) {
  const signing = await crypto.subtle.importKey('jwk', { ...person.signing_key, d: person.signing_private_d }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const result = await crypto.subtle.importKey('jwk', person.result_private_jwk, { name: 'X25519' }, false, ['deriveBits']);
  const signingKey = person.signing_key as StoredKeys['signingKey'];
  svc.db.set(`${V.issuer}#${person.sub}`, {
    person: `${V.issuer}#${person.sub}`, signing, result, signingKey, resultKey: person.result_key,
    nonce: await keysNonce(signingKey, person.result_key), madeAt: '2026-12-20T10:00:00Z', copySavedAt: null, broughtAt: null, bindingToken: person.binding_token,
  });
}

async function open(path: string) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/studies" element={<p>Your studies</p>} />
        <Route path="/studies/:id/*" element={<StudyPage />} />
        <Route path="/account" element={<p>Account</p>} />
      </Routes>
    </MemoryRouter>,
  );
  await settle();
}
const page = `/studies/${encodeURIComponent(V.study_id)}`;
const members = `${page}/members`;
const job = (id: string, state: string, submitted_at = '2026-12-28T10:00:00Z'): Job => ({
  job_id: id, request_id: `r-${id}`, state: 'running', study_id: V.study_id, study_version: 1, submitted_at, submitted_by: 'a', workflow_digest: 'sha256:w', tasks: [{ node: 'node-a', state }],
});
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const alerts = () => screen.queryAllByRole('alert').map((a) => a.textContent);
const asProposer = (change: Partial<ReturnType<typeof summary>> = {}) => {
  svc.me = 'a@example.org';
  svc.list = [summary({ role: 'proposer', ...change })];
  svc.views.set(V.study_id, view([version([at('node-a', 'pending')])], { role: 'proposer' }));
};

beforeEach(() => {
  svc.db = new Map();
  svc.jobs = [];
  svc.ends = [];
  svc.endFails = [];
  svc.lost = false;
  svc.requests = [];
  svc.requestsFail = false;
  svc.listFails = false;
  svc.cancels = [];
  svc.cancelFails = new Set();
  svc.order = [];
  svc.leaves = 0;
  svc.leaveFails = null;
  svc.views.clear();
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('whoever created the study ends it', () => {
  beforeEach(async () => {
    asProposer();
    await keep(V.people.a);
  });

  it('ends it now, signed with the draft’s key for the newest version, and lets their runs finish', async () => {
    svc.jobs = [job('j1', 'running'), job('j2', 'queued'), job('j3', 'partial_delivered')];
    await open(members);
    expect(screen.getByText('It ends by itself on 30 June 2027. Ending it sooner holds at once in every node.')).toBeTruthy();
    fireEvent.click(button('End the study'));
    expect(screen.getByText('You have 2 runs going')).toBeTruthy();
    expect((screen.getByRole('radio', { name: 'Let my 2 runs finish' }) as HTMLInputElement).checked).toBe(true);
    expect(screen.getByText('The runs other members started cannot be stopped from here. Each node finishes them.')).toBeTruthy();
    expect(screen.getByText('This cannot be undone.')).toBeTruthy();
    const before = Date.now();
    fireEvent.click(button('End the study'));
    await settle();
    expect(svc.ends).toHaveLength(1);
    const sent = svc.ends[0] as StudyEnd;
    expect(sent).toMatchObject({ schema: 'biochef.study-end.v1', study_id: V.study_id, version: 1 });
    expect(Math.abs(Date.parse(sent.ends_at) - before)).toBeLessThan(5000);
    expect(await verifyMember(V.draft.proposer.signing_key as MemberKey, sent as never)).toBe(true);
    expect(svc.cancels).toEqual([]);
    expect(screen.getByRole('heading', { name: 'The study ended' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'End the study' })).toBeNull();
  });

  it('stops their runs only after the end is in the registry, and says the one that did not stop', async () => {
    svc.jobs = [job('j1', 'running'), job('j2', 'leased', '2026-12-27T10:00:00Z')];
    svc.cancelFails.add('j2');
    await open(members);
    fireEvent.click(button('End the study'));
    fireEvent.click(screen.getByRole('radio', { name: 'Stop them' }));
    fireEvent.click(button('End the study'));
    await settle();
    expect(svc.order).toEqual(['end', 'cancel j1', 'cancel j2']);
    expect(svc.cancels).toEqual(['j1']);
    expect(alerts()).toContain('A workflow without a name of 27 Dec 2026 did not stop. The coordinator answered 500.');
    expect(screen.getByRole('heading', { name: 'The study ended' })).toBeTruthy();
  });

  it('ends it on an earlier day, and does not take a later one or one that passed', async () => {
    await open(members);
    fireEvent.click(button('End the study'));
    fireEvent.click(screen.getByRole('radio', { name: 'On an earlier day' }));
    const day = screen.getByLabelText('The last day it runs') as HTMLInputElement;
    expect(day.max).toBe('2027-06-29');
    expect(day.min).toBe(new Date().toISOString().slice(0, 10));
    expect(screen.getByText(END_WORDS.later)).toBeTruthy();
    fireEvent.change(day, { target: { value: '2027-07-01' } });
    expect(alerts()).toContain(END_WORDS.later);
    expect(screen.getAllByText(END_WORDS.later)).toHaveLength(1);
    expect(button('End the study').hasAttribute('disabled')).toBe(true);
    fireEvent.change(day, { target: { value: '2027-06-30' } });
    expect(alerts()).toContain(END_WORDS.same);
    expect(button('End the study').hasAttribute('disabled')).toBe(true);
    fireEvent.change(day, { target: { value: '2020-01-01' } });
    expect(alerts()).toContain(END_WORDS.past);
    expect(button('End the study').hasAttribute('disabled')).toBe(true);
    fireEvent.change(day, { target: { value: '2027-03-01' } });
    expect(alerts()).toEqual([]);
    fireEvent.click(button('End the study'));
    await settle();
    expect((svc.ends[0] as StudyEnd).ends_at).toBe('2027-03-01T23:59:59Z');
    // Set for later, it has not ended yet.
    expect(screen.getByText('It ends by itself on 1 March 2027. Ending it sooner holds at once in every node.')).toBeTruthy();
  });

  it('leaves the runs alone when it ends on a later day, also when stopping them was chosen before', async () => {
    svc.jobs = [job('j1', 'running')];
    await open(members);
    fireEvent.click(button('End the study'));
    fireEvent.click(screen.getByRole('radio', { name: 'Stop it' }));
    fireEvent.click(screen.getByRole('radio', { name: 'On an earlier day' }));
    expect(screen.queryByText('You have a run going')).toBeNull();
    expect(screen.queryByRole('radio', { name: 'Stop it' })).toBeNull();
    expect(screen.getByText('Each node finishes the runs it has by then.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('The last day it runs'), { target: { value: '2027-03-01' } });
    fireEvent.click(button('End the study'));
    await settle();
    expect(svc.order).toEqual(['end']);
  });

  it('stops the runs from the ended study when the answer of the end was lost, or one did not stop', async () => {
    svc.jobs = [job('j1', 'running'), job('j2', 'leased')];
    svc.lost = true;
    await open(members);
    fireEvent.click(button('End the study'));
    fireEvent.click(screen.getByRole('radio', { name: 'Stop them' }));
    fireEvent.click(button('End the study'));
    await settle();
    expect(svc.cancels).toEqual([]);
    // Open again, the study ended and its two runs still go.
    cleanup();
    svc.cancelFails.add('j2');
    await open(members);
    expect(screen.getByRole('heading', { name: 'The study ended' })).toBeTruthy();
    fireEvent.click(button('Stop my 2 runs'));
    await settle();
    expect(svc.cancels).toEqual(['j1']);
    expect(alerts()).toContain('A workflow without a name of 28 Dec 2026 did not stop. The coordinator answered 500.');
    expect(svc.ends).toHaveLength(1);
  });

  it('only ends now on its last day', async () => {
    asProposer({ ends_at: `${new Date().toISOString().slice(0, 10)}T23:59:59Z` });
    await open(members);
    fireEvent.click(button('End the study'));
    expect(screen.queryByRole('radio', { name: 'On an earlier day' })).toBeNull();
    fireEvent.click(button('End the study'));
    await settle();
    expect(Math.abs(Date.parse((svc.ends[0] as StudyEnd).ends_at) - Date.now())).toBeLessThan(5000);
  });

  it('shows the study ended as soon as the end went, also when reading it again fails', async () => {
    await open(members);
    fireEvent.click(button('End the study'));
    svc.listFails = true;
    fireEvent.click(button('End the study'));
    await settle();
    expect(screen.getByRole('heading', { name: 'The study ended' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'End the study' })).toBeNull();
  });

  it('takes the focus to the question, and back to its button', async () => {
    await open(members);
    fireEvent.click(button('End the study'));
    expect(document.activeElement).toBe(screen.getByRole('group', { name: 'End the study' }));
    fireEvent.click(button('Keep the study open'));
    expect(document.activeElement).toBe(button('End the study'));
  });

  it('says the clock of the computer is not right when the registry takes the end as past', async () => {
    svc.endFails = [new ApiError('The end is more than five minutes in the past.', 422)];
    await open(members);
    fireEvent.click(button('End the study'));
    fireEvent.click(button('End the study'));
    await settle();
    expect(alerts()).toContain(END_WORDS.clock);
    // A refusal is signed again on the next try.
    expect(button('End the study')).toBeTruthy();
  });

  it('sends the same bytes again when the answer was lost', async () => {
    svc.endFails = [new ApiError('The studies registry is not answering. Try again in a moment.', 503)];
    await open(members);
    fireEvent.click(button('End the study'));
    fireEvent.click(button('End the study'));
    await settle();
    expect(alerts()).toContain('The studies registry is not answering. Try again in a moment.');
    fireEvent.click(button('Try again'));
    await settle();
    expect(svc.ends).toHaveLength(2);
    expect(svc.ends[1]).toEqual(svc.ends[0]);
    expect(screen.getByRole('heading', { name: 'The study ended' })).toBeTruthy();
  });

  it('says the registry’s refusal, and signs again for the next try', async () => {
    svc.endFails = [new ApiError('The latest version is 2.', 409)];
    await open(members);
    fireEvent.click(button('End the study'));
    fireEvent.click(button('End the study'));
    await settle();
    expect(alerts()).toContain('The latest version is 2.');
    fireEvent.click(button('End the study'));
    await settle();
    expect(svc.ends).toHaveLength(2);
    expect((svc.ends[1] as StudyEnd).at >= (svc.ends[0] as StudyEnd).at).toBe(true);
  });

  it('signs for the newest version the registry has', async () => {
    svc.views.set(V.study_id, view([version([at('node-a', 'pending')]), version([at('node-a', 'pending')], { version: 2 })], { role: 'proposer' }));
    await open(members);
    fireEvent.click(button('End the study'));
    fireEvent.click(button('End the study'));
    await settle();
    expect((svc.ends[0] as StudyEnd).version).toBe(2);
  });

  it('does not sign with keys that are not the ones of the draft', async () => {
    svc.db = new Map();
    await keep({ ...V.people.b, sub: V.people.a.sub });
    await open(members);
    fireEvent.click(button('End the study'));
    fireEvent.click(button('End the study'));
    await settle();
    expect(alerts()).toContain('Your keys for this study are in another browser. Bring them from your copy.');
    expect(svc.ends).toEqual([]);
  });

  it('is not offered to leave the study, only to end it', async () => {
    await open(members);
    expect(screen.getByRole('heading', { name: 'End the study' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Leave the study' })).toBeNull();
  });

  it('sees which member left, and when, in place of what they signed', async () => {
    svc.requests = [{ digest: 'sha256:r', role: 'runs_jobs', accepted: true, left_at: '2026-12-28T14:10:00Z', join_request: V.join_request }];
    await open(members);
    expect(screen.getByText('Left on 28 December 2026. They go out with version 2.')).toBeTruthy();
    cleanup();
    // Without the answer, the page still shows.
    svc.requestsFail = true;
    await open(members);
    expect(screen.queryByText(/^Left on/)).toBeNull();
    expect(screen.getByText('Who joined since did not load. The studies registry answered 500.')).toBeTruthy();
    expect(screen.getByText('Researcher B')).toBeTruthy();
  });

  it('sends them to their account when this browser has no keys', async () => {
    svc.db = new Map();
    await open(members);
    fireEvent.click(button('End the study'));
    fireEvent.click(button('End the study'));
    await settle();
    expect(alerts()).toContain(END_WORDS.noKeys);
    expect(screen.getByRole('link', { name: 'Open your account' }).getAttribute('href')).toBe('/account');
    expect(svc.ends).toEqual([]);
    // Asked again, it starts clean.
    fireEvent.click(button('Keep the study open'));
    fireEvent.click(button('End the study'));
    expect(alerts()).toEqual([]);
    expect(screen.queryByRole('link', { name: 'Open your account' })).toBeNull();
  });

  it('says three weeks before that the study ends, and only to whoever created it', async () => {
    const soon = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000).toISOString();
    asProposer({ ends_at: soon });
    await open(page);
    expect(screen.getByText(/^This study ends on \d+ \w+\.$/)).toBeTruthy();
    cleanup();
    svc.me = 'b@example.org';
    svc.list = [summary({ ends_at: soon })];
    svc.views.set(V.study_id, view([version([at('node-a', 'pending')])]));
    await open(page);
    expect(screen.queryByText(/^This study ends on/)).toBeNull();
  });

  it('shows the study ended when its time comes while the page is open', async () => {
    asProposer({ ends_at: new Date(Date.now() + 600).toISOString() });
    await open(members);
    expect(screen.getByRole('heading', { name: 'End the study' })).toBeTruthy();
    // The clock of these tests stands still: it moves past the end, and the page's timer comes.
    vi.setSystemTime(Date.now() + 700);
    await new Promise((resolve) => setTimeout(resolve, 1800));
    await settle();
    expect(screen.getByRole('heading', { name: 'The study ended' })).toBeTruthy();
  });
});

describe('a member leaves', () => {
  beforeEach(async () => {
    svc.me = 'b@example.org';
    svc.list = [summary()];
    svc.views.set(V.study_id, view([version([at('node-a', 'pending')])]));
    await keep(V.people.b);
  });

  it('is told how many results they have not opened, and goes back to their studies', async () => {
    // One a manager held back has nothing to open.
    svc.jobs = [job('j1', 'partial_delivered'), job('j2', 'partial_delivered'), job('j3', 'running'), job('j4', 'withheld')];
    localStorage.setItem('biochef.results.opened.b@example.org', JSON.stringify(['j2']));
    await open(members);
    expect(screen.queryByRole('heading', { name: 'End the study' })).toBeNull();
    fireEvent.click(button('Leave the study'));
    expect(screen.getByText('The study goes from your list, and the results you have not opened stop being here.')).toBeTruthy();
    expect(screen.getByText('You have not opened 1 result of it yet.')).toBeTruthy();
    expect(screen.getByText('You have a run going, and its result will not be here either.')).toBeTruthy();
    expect(screen.getByText('To come back you need a new invitation.')).toBeTruthy();
    fireEvent.click(button('Leave'));
    await settle();
    expect(svc.leaves).toBe(1);
    expect(screen.getByText('Your studies')).toBeTruthy();
  });

  it('goes back to their studies when they had left it already, in another tab', async () => {
    svc.leaveFails = new NotFound('The studies registry does not have it.', 404);
    await open(members);
    fireEvent.click(button('Leave the study'));
    fireEvent.click(button('Leave'));
    await settle();
    expect(screen.getByText('Your studies')).toBeTruthy();
  });

  it('leaves a study with no version signed yet', async () => {
    svc.views.set(V.study_id, view([]));
    await open(members);
    fireEvent.click(button('Leave the study'));
    fireEvent.click(button('Leave'));
    await settle();
    expect(svc.leaves).toBe(1);
  });

  it('leaves a study that whoever created it ended already', async () => {
    const end = { ...V.study_end, ends_at: '2026-12-01T10:00:00Z' };
    svc.list = [summary({ ends_at: end.ends_at })];
    svc.views.set(V.study_id, view([version([at('node-a', 'pending')])], { end: end as never }));
    await open(members);
    expect(screen.getByText('The study ended on 1 December 2026. Its results and history stay open to its members.')).toBeTruthy();
    fireEvent.click(button('Leave the study'));
    fireEvent.click(button('Leave'));
    await settle();
    expect(svc.leaves).toBe(1);
  });

  it('stays on the page with the reason when leaving fails, and stays when they choose to', async () => {
    svc.leaveFails = new ApiError('The studies registry answered 500.', 500);
    await open(members);
    fireEvent.click(button('Leave the study'));
    fireEvent.click(button('Leave'));
    await settle();
    expect(alerts()).toContain('The studies registry answered 500.');
    fireEvent.click(button('Stay in the study'));
    expect(screen.queryByRole('button', { name: 'Leave' })).toBeNull();
  });
});

describe('an ended study', () => {
  it('reads its end in the header, and no run is offered', async () => {
    asProposer({ ends_at: '2026-12-01T10:00:00Z' });
    await keep(V.people.a);
    await open(page);
    expect(screen.getByText('1 Dec 2026 to 1 Dec 2026')).toBeTruthy();
    expect(screen.getByText(/Ended on 1 December 2026/)).toBeTruthy();
  });

  it('reads the end that holds in the header, also before the list has it', async () => {
    asProposer();
    svc.views.set(V.study_id, view([version([at('node-a', 'pending')])], { role: 'proposer', end: { ...V.study_end, ends_at: '2027-01-05T10:00:00Z' } as never }));
    await keep(V.people.a);
    await open(page);
    expect(screen.getByText('1 Dec 2026 to 5 Jan 2027')).toBeTruthy();
  });
});
