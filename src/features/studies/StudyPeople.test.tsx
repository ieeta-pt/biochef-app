// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { digest, keyCode, tokenClaims } from '../../core/signed';
import { ApiError } from '../../services/http';
import { realList, summary, V, view } from './fixtures';
import { settle } from './settle';
import StudiesPage from './StudiesPage';
import StudyPage from './StudyPage';
import { EVERY_MS } from './useLive';

const svc = vi.hoisted(() => ({
  narrow: false,
  list: [] as unknown[],
  views: new Map<string, unknown>(),
  mine: [] as unknown[],
  requests: [] as { digest: string }[],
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
  session: () => ({ person: { issuer: V.issuer, sub: 'b@example.org', email: 'me@example.org' }, idToken: 'x', expiresAt: Date.now() + 3600_000 }),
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
    myInvitations: async () => svc.mine,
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

const invitation = (change: object = {}) => ({ invitation_id: 'i1', email: 'researcher.c@example.org', role: 'runs_jobs', state: 'sent', sent_at: '2026-12-28T01:27:00Z', expires_at: '2027-01-04T01:27:00Z', used_at: null, join_request: null, ...change });
const request = async (join_request: object = V.join_request, change: object = {}) => ({ digest: await digest(join_request), role: 'runs_jobs', accepted: false, left_at: null, join_request, ...change });
const fakeToken = (claims: object) => `e30.${btoa(JSON.stringify(claims)).replace(/=+$/, '')}.c2ln`;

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

describe('the people of a study before version 1', () => {
  beforeEach(() => {
    svc.list = [summary({ role: 'proposer', latest_version: null })];
    svc.views.set(V.study_id, view([], { role: 'proposer' }));
  });
  const page = () => open(`/studies/${encodeURIComponent(V.study_id)}`);
  const people = () => screen.getByRole('region', { name: 'People' });

  it('shows each invitation with its email, its state and until when, and cancels one', async () => {
    svc.invitations = [invitation(), invitation({ invitation_id: 'i2', email: null, state: 'declined' })];
    await page();
    expect(people().textContent).toContain('researcher.c@example.org');
    expect(people().textContent).toContain('The link works once, until 4 Jan 2027');
    expect(people().textContent).toContain('Someone you invitedSaid no');
    expect(screen.queryByRole('button', { name: 'Cancel the invitation to this address' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel the invitation to researcher.c@example.org' }));
    await settle();
    expect(svc.calls).toContain('cancel i1');
  });

  it('says when the person accepted in the meantime, and shows their request with Refuse', async () => {
    svc.invitations = [invitation()];
    svc.cancel = new ApiError('The invitation was used already.', 409);
    await page();
    svc.invitations = [invitation({ state: 'used', join_request: V.join_request_digest })];
    svc.requests = [await request()];
    fireEvent.click(screen.getByRole('button', { name: 'Cancel the invitation to researcher.c@example.org' }));
    await settle();
    expect(people().textContent).toContain('researcher.c@example.org accepted already, so the invitation cannot be canceled. Refuse their request instead.');
    expect(await screen.findByRole('button', { name: 'It isn’t, refuse' }, { timeout: 5000 })).toBeTruthy();
  });

  it('invites one email at a time, and shows the link to send by hand when the email did not go', async () => {
    svc.emailed = false;
    await page();
    fireEvent.change(within(people()).getByRole('textbox', { name: /Add someone by email/ }), { target: { value: 'e@example.org' } });
    fireEvent.click(screen.getByRole('button', { name: 'Invite' }));
    svc.invitations = [invitation({ invitation_id: 'i-e@example.org', email: 'e@example.org', state: 'not_sent', sent_at: null })];
    await settle();
    expect(svc.calls).toEqual(['invite e@example.org']);
    expect(people().textContent).toContain('The email did not go. Send this link yourself. It works once.');
    expect((screen.getByRole('textbox', { name: 'The link' }) as HTMLInputElement).value).toBe('https://editor.example.org/#/invite/s/k-e@example.org');
    expect(screen.getByRole('button', { name: 'Copy the link' })).toBeTruthy();
    expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain('k-e@example.org');
  });

  it('says to invite again when the link that did not go was shown before', async () => {
    svc.invitations = [invitation({ invitation_id: 'i-from-another-day', state: 'not_sent' })];
    await page();
    expect(people().textContent).toContain('The email did not go, and the link was only shown once. Cancel this one and invite them again.');
  });

  it('shows whoever accepts by itself, while the page is open', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    await page();
    expect(screen.queryByRole('button', { name: 'It is the same, confirm' })).toBeNull();
    svc.requests = [await request()];
    act(() => void vi.advanceTimersByTime(EVERY_MS));
    await settle();
    expect(screen.getByRole('button', { name: 'It is the same, confirm' })).toBeTruthy();
    vi.useRealTimers();
  });

  it('takes out someone confirmed by mistake, and asks first', async () => {
    svc.requests = [await request(V.join_request, { accepted: true })];
    await page();
    fireEvent.click(screen.getByRole('button', { name: 'Take Researcher B out' }));
    await settle();
    expect(svc.calls).toEqual([]);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Take them out' }));
    await settle();
    expect(svc.calls).toEqual([`refuse ${V.join_request_digest}`]);
  });

  it('does not invite whoever created the study', async () => {
    await page();
    fireEvent.change(within(people()).getByRole('textbox', { name: /Add someone by email/ }), { target: { value: 'Me@example.org' } });
    fireEvent.click(screen.getByRole('button', { name: 'Invite' }));
    await settle();
    expect(svc.calls).toEqual([]);
    expect(people().textContent).toContain('They are in the list already.');
  });

  it('takes out an address that was not invited yet', async () => {
    localStorage.setItem(`biochef.study-plan.${V.issuer}#b@example.org.${V.study_id}`, JSON.stringify({ ends_at: '2027-06-30T23:59:59Z', output_rules: V.version.output_rules, emails: ['typo@example.ogr'] }));
    await page();
    expect(people().textContent).toContain('Not invited yet');
    fireEvent.click(screen.getByRole('button', { name: 'Take typo@example.ogr out' }));
    await settle();
    expect(people().textContent).not.toContain('typo@example.ogr');
    expect(localStorage.getItem(`biochef.study-plan.${V.issuer}#b@example.org.${V.study_id}`)).toContain('"emails":[]');
  });

  it('shows a request that checks with the invited email, the name, the sub and the key code, and confirms it', async () => {
    svc.invitations = [invitation({ state: 'used', email: 'researcher.b@example.org', join_request: V.join_request_digest })];
    svc.requests = [await request()];
    await page();
    const text = people().textContent!;
    expect(text).toContain('Researcher B (b@example.org)');
    expect(text).toContain('Accepted the invitation sent to researcher.b@example.org');
    expect(text).toContain('ask Researcher B for their key code, by phone or message, and compare it with this one.');
    expect(text).toContain(keyCode(String(tokenClaims(V.join_request.binding_token).nonce)));
    expect(screen.queryByRole('button', { name: /all/i })).toBeNull();
    expect(screen.getByText('Not signed yet, 1 person to confirm')).toBeTruthy();
    svc.requests = [await request(V.join_request, { accepted: true })];
    fireEvent.click(screen.getByRole('button', { name: 'It is the same, confirm' }));
    await settle();
    expect(svc.calls).toEqual([`accept ${V.join_request_digest}`]);
    // What is happening in the study changes at once, not half a minute later.
    expect(screen.queryByText('Not signed yet, 1 person to confirm')).toBeNull();
    // Version 1 takes only whoever was confirmed here, by the digest worked out from the request.
    expect(localStorage.getItem(`biochef.confirmed.${V.issuer}#b@example.org.${V.study_id}`)).toContain(await digest(V.join_request));
  });

  it('says what failed and only lets refuse a request that does not check', async () => {
    svc.requests = [await request({ ...V.join_request, study_id: 'sha256:' + '4'.repeat(64) })];
    await page();
    expect(people().textContent).toContain('BioChef could not check this request.');
    expect(screen.queryByRole('button', { name: 'It is the same, confirm' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Refuse' }));
    await settle();
    expect(svc.calls).toEqual([`refuse ${svc.requests[0].digest}`]);
  });

  it('shows the sub and the emails beside a name that imitates another person', async () => {
    const token = fakeToken({ ...tokenClaims(V.join_request.binding_token), name: 'Researcher A', email: 'other@example.org' });
    svc.invitations = [invitation({ state: 'used', email: 'researcher.b@example.org', join_request: V.join_request_digest })];
    svc.requests = [await request({ ...V.join_request, binding_token: token })];
    svc.invitations = [invitation({ state: 'used', email: 'researcher.b@example.org', join_request: svc.requests[0].digest })];
    await page();
    const text = people().textContent!;
    expect(text).toContain('Researcher A (b@example.org)');
    expect(text).toContain('Accepted the invitation sent to researcher.b@example.org. Their account’s email is other@example.org');
  });
});
