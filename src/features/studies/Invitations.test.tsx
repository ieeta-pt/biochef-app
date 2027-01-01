// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keyCode, tokenClaims } from '../../core/signed';
import { NeedsLogin, NotFound } from '../../services/http';
import { openedInvitation } from '../../services/studies/opened';
import { realList, summary, V, view } from './fixtures';
import { settle } from './settle';
import StudiesPage from './StudiesPage';
import StudyPage from './StudyPage';

const svc = vi.hoisted(() => ({
  narrow: false,
  list: [] as unknown[],
  views: new Map<string, unknown>(),
  mine: [] as unknown[] | Error,
  requests: [] as unknown[],
  invitations: [] as unknown[],
  calls: [] as string[],
  keys: null as unknown,
  opened: null as unknown,
  cancel: null as null | Error,
  emailed: true,
}));

vi.mock('../../ui/screen', async (original) => ({ ...(await original<typeof import('../../ui/screen')>()), useNarrow: () => svc.narrow }));
vi.mock('../../services/login/login', async (original) => ({
  ...(await original<typeof import('../../services/login/login')>()),
  session: () => ({ person: { issuer: V.issuer, sub: 'b@example.org' }, idToken: 'x', expiresAt: Date.now() + 3600_000 }),
  loginTrust: async () => ({ issuer: V.issuer, audience: V.client_id, keys: V.jwks.keys }),
  tokenForAction: async () => 'x',
}));
vi.mock('../../services/siteList', async (original) => ({ ...(await original<typeof import('../../services/siteList')>()), readSiteList: async () => realList() }));
vi.mock('../../services/keys', () => ({
  currentKeys: async () => svc.keys,
  keysWarning: () => null,
  passwordProblem: () => null,
  createKeys: async () => ({ copy: null }),
  bindKeys: async () => undefined,
  finishBinding: async () => null,
  tieAgain: async () => false,
  sign: async (doc: object) => ({ ...doc, signature: { alg: 'ES256', sig: 'c2ln' } }),
}));
vi.mock('../../services/studies', () => ({
  studies: {
    list: async () => svc.list,
    view: async (id: string) => svc.views.get(id),
    draft: async () => ({ study_id: V.study_id, draft: V.draft }),
    myInvitations: async () => {
      if (svc.mine instanceof Error) throw svc.mine;
      return svc.mine;
    },
    joinRequests: async () => svc.requests,
    invitations: async () => svc.invitations,
    openInvitation: async () => {
      if (svc.opened instanceof Error) throw svc.opened;
      return svc.opened;
    },
    declineInvitation: async () => void svc.calls.push('decline'),
    join: async (_id: string, _request: unknown, secret: string) => {
      svc.calls.push(`join ${secret}`);
      return { digest: 'sha256:j' };
    },
    withdrawJoinRequest: async () => void svc.calls.push('withdraw'),
    invite: async (_id: string, email: string) => {
      svc.calls.push(`invite ${email}`);
      return { invitation_id: `i-${email}`, expires_at: '2027-01-04T10:00:00Z', link: `https://editor.example.org/#/invite/s/k-${email}`, emailed: svc.emailed };
    },
    cancelInvitation: async (_id: string, invitation: string) => {
      svc.calls.push(`cancel ${invitation}`);
      if (svc.cancel) throw svc.cancel;
    },
    acceptJoinRequest: async (_id: string, digest: string) => void svc.calls.push(`accept ${digest}`),
    refuseJoinRequest: async (_id: string, digest: string) => void svc.calls.push(`refuse ${digest}`),
  },
}));

async function open(path: string) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/studies" element={<StudiesPage />} />
        <Route path="/studies/:id/*" element={<StudyPage />} />
      </Routes>
    </MemoryRouter>,
  );
  await settle();
}

const NONCE = String(tokenClaims(V.join_request.binding_token).nonce);
const BOUND = { signingKey: V.join_request.signing_key, resultKey: V.join_request.result_key, bindingToken: 'a.b.c', nonce: NONCE, code: keyCode(NONCE) };
const request = (join_request: object = V.join_request, change: object = {}) => ({ digest: V.join_request_digest, role: 'runs_jobs', accepted: false, left_at: null, join_request, ...change });

beforeEach(() => {
  svc.narrow = false;
  svc.list = [];
  svc.views.clear();
  svc.mine = [];
  svc.requests = [];
  svc.invitations = [];
  svc.calls = [];
  svc.keys = null;
  svc.cancel = null;
  svc.emailed = true;
  svc.opened = { study_id: V.study_id, draft: { ...V.draft }, role: 'runs_jobs', invited_by: 'Researcher A', expires_at: '2027-01-04T10:00:00Z' };
  sessionStorage.clear();
  localStorage.clear();
});
afterEach(() => cleanup());

describe('an invitation opened from its link', () => {
  beforeEach(() => openedInvitation.write({ id: V.study_id, secret: 'the-secret', signed: null }));

  it('shows the study, who invites, the nodes with their data, the role and until when', async () => {
    await open('/studies');
    const card = screen.getByRole('region', { name: /Allele frequencies|node-a|/ });
    expect(card.textContent).toContain('Researcher A invites you. The link works until 4 Jan 2027.');
    expect(card.textContent).toContain(V.draft.goal);
    expect(card.textContent).toContain('node-a');
    expect(card.textContent).toContain('Runs workflows');
    expect(card.textContent).not.toContain('Gets results');
    const more = screen.getByRole('button', { name: 'What happens when you accept' });
    fireEvent.click(more);
    expect(screen.getByRole('heading', { name: 'What happens when you accept' })).toBeTruthy();
    expect(screen.getByText(/Researcher A asks you for your key code/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Hide what happens next' }).getAttribute('aria-expanded')).toBe('true');
  });

  it('makes the keys first, and says on a phone that they stay in its browser', async () => {
    svc.narrow = true;
    await open('/studies');
    fireEvent.click(screen.getByRole('button', { name: 'Accept' }));
    await settle();
    expect(screen.getByRole('dialog', { name: 'Your keys' }).textContent).toContain("Your keys stay in this phone's browser. If you work on a computer, open the link there, or save a copy to bring them.");
  });

  it('sends the request with the secret, and then shows the list again', async () => {
    svc.keys = BOUND;
    await open('/studies');
    fireEvent.click(screen.getByRole('button', { name: 'Accept' }));
    await settle();
    expect(svc.calls).toEqual(['join the-secret']);
    expect(screen.queryByRole('button', { name: 'Accept' })).toBeNull();
    expect(openedInvitation.read()).toBeNull();
  });

  it('shows the role that is signed', async () => {
    svc.opened = { ...(svc.opened as object), role: 'receives_results' };
    await open('/studies');
    expect(screen.getByText('Your role: Gets results. You get the results of what others run, and run nothing.')).toBeTruthy();
  });

  it('has the button that signs in when the session ended', async () => {
    svc.opened = new NeedsLogin();
    await open('/studies');
    expect(screen.getByRole('alert').textContent).toBe('The invitation did not open. Your session ended. Sign in again to go on.');
    expect(screen.getByRole('button', { name: 'Sign in again' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  it('asks before declining', async () => {
    await open('/studies');
    fireEvent.click(screen.getByRole('button', { name: 'Decline' }));
    await settle();
    const ask = screen.getByRole('dialog');
    expect(ask.textContent).toContain('Researcher A sees that you said no');
    expect(svc.calls).toEqual([]);
    fireEvent.click(within(ask).getByRole('button', { name: 'Decline' }));
    await settle();
    expect(svc.calls).toEqual(['decline']);
  });

  it('does not repeat it as an invitation in the email while the link is open', async () => {
    svc.mine = [{ name: 'Glucose and age', invited_by: 'Researcher A', expires_at: '2027-01-04T10:00:00Z' }];
    await open('/studies');
    expect(screen.queryByText(/Open the link in your email/)).toBeNull();
  });

  it('says when it is not valid any more', async () => {
    svc.opened = new NotFound('The studies registry does not have it.', 404);
    await open('/studies');
    expect(screen.getByRole('alert').textContent).toBe('This invitation is not valid any more. Ask who sent it for a new one.');
    expect(screen.queryByRole('button', { name: 'Accept' })).toBeNull();
  });

  it('shows nothing of a draft that does not give the ID of the link, and cannot be accepted', async () => {
    svc.opened = { ...(svc.opened as object), draft: { ...V.draft, goal: 'Changed after it was signed' } };
    await open('/studies');
    expect(screen.getByRole('alert').textContent).toContain('The study in the link is not the draft the registry sent.');
    expect(screen.queryByText('Changed after it was signed')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Accept' })).toBeNull();
  });
});

describe('after accepting', () => {
  it('shows that the confirmation is missing, the key code and Withdraw', async () => {
    svc.list = [summary({ role: 'pending', latest_version: null })];
    svc.requests = [request()];
    svc.keys = BOUND;
    await open('/studies');
    const card = screen.getByRole('region', { name: 'You accepted Rare variants' });
    expect(card.textContent).toContain('Waiting for Researcher A to confirm it is you.');
    expect(card.textContent).toContain(BOUND.code);
    fireEvent.click(within(card).getByRole('button', { name: 'Withdraw' }));
    await settle();
    expect(svc.calls).toEqual([]);
    const ask = screen.getByRole('dialog');
    expect(ask.textContent).toContain('To come back you need a new invitation.');
    fireEvent.click(within(ask).getByRole('button', { name: 'Withdraw' }));
    await settle();
    expect(svc.calls).toEqual(['withdraw']);
  });

  it('says that new keys wait to be confirmed, when they were sent from this browser', async () => {
    svc.list = [summary({ role: 'pending' })];
    svc.requests = [request()];
    svc.keys = BOUND;
    localStorage.setItem(`biochef.new-keys.${V.issuer}#b@example.org.${V.study_id}`, JSON.stringify(BOUND.nonce));
    await open('/studies');
    const card = screen.getByRole('region', { name: 'Your new keys for Rare variants' });
    expect(card.textContent).toContain('You sent your new keys at');
    expect(card.textContent).toContain('You see the study again once you are confirmed.');
    expect(screen.getByRole('link', { name: /Rare variants/ }).textContent).toContain('Waiting for Researcher A to confirm your new keys');
  });

  it('never shows a key code that is not of the keys in this browser, because a registry that swapped them would show its own', async () => {
    svc.list = [summary({ role: 'pending', latest_version: null })];
    svc.requests = [request()];
    svc.keys = { ...BOUND, nonce: 'other-keys', code: 'othe rkey sher eabc' };
    await open('/studies');
    const card = screen.getByRole('region', { name: 'You accepted Rare variants' });
    expect(card.textContent).not.toContain(keyCode(NONCE));
    expect(card.textContent).not.toContain('othe rkey');
    expect(card.textContent).toContain('If you accepted here, tell Researcher A not to confirm it.');
  });

  it('shows the studies when the invitations cannot be read', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    svc.mine = new Error('The studies registry answered 500.');
    svc.list = [summary({ latest_version: null })];
    svc.views.set(V.study_id, view([]));
    await open('/studies');
    expect(screen.getByRole('link', { name: /Rare variants/ }).textContent).toContain('Waiting for Researcher A to sign version 1');
  });

  it('says there is an invitation in the email, without a way to accept it here', async () => {
    svc.mine = [{ name: 'Glucose and age', invited_by: 'Researcher D', expires_at: '2027-01-04T10:00:00Z' }];
    await open('/studies');
    expect(screen.getByText('You have an invitation to “Glucose and age” from Researcher D. Open the link in your email.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Accept' })).toBeNull();
  });
});
