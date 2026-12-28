// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CHECK, joinRequestProblem } from '../../core/joinCheck';
import type { SignedRequest } from '../../core/joinCheck';
import { digest, keyCode } from '../../core/signed';
import V from '../../core/signed/vectors.json';
import type { StoredKeys } from '../../services/keys/store';

const state = vi.hoisted(() => ({
  db: new Map<string, unknown>(),
  started: [] as unknown[],
  joined: [] as string[],
  join: null as null | (() => Promise<{ digest: string }>),
  opened: null as unknown,
  requests: [] as unknown[],
  invitations: [] as unknown[],
  trust: null as unknown,
}));

vi.mock('../../services/keys/store', () => ({
  keyStore: {
    get: async (person: string) => state.db.get(person) ?? null,
    put: async (keys: StoredKeys) => void state.db.set(keys.person, keys),
    remove: async (person: string) => void state.db.delete(person),
    probe: async () => undefined,
  },
}));
vi.mock('../../services/login/login', () => ({
  PHRASES: { ended: 'Your session ended. Sign in again to go on.' },
  session: () => ({ person: { issuer: V.issuer, sub: 'b@example.org' }, idToken: 'x', expiresAt: Date.now() + 3600_000 }),
  startLogin: async (options: unknown) => void state.started.push(options),
  takeReturn: () => null,
  loginTrust: async () => {
    if (state.trust instanceof Error) throw state.trust;
    return state.trust;
  },
}));
vi.mock('../../services/studies', () => ({
  studies: {
    invite: async (_id: string, email: string) => ({ invitation_id: `inv-${email}`, expires_at: '2027-01-04T10:00:00Z', link: `https://editor.example.org/#/invite/x/secret-${email}`, emailed: !email.startsWith('nomail') }),
    openInvitation: async () => {
      if (state.opened instanceof Error) throw state.opened;
      return state.opened;
    },
    declineInvitation: async () => undefined,
    join: async (_id: string, request: unknown, secret: string) => {
      state.joined.push(JSON.stringify({ request, secret }));
      return state.join ? state.join() : { digest: await digest(request) };
    },
    joinRequests: async () => state.requests,
    invitations: async () => state.invitations,
  },
}));

const inviting = await import('./inviting');
const P = await import('./people');
const { openedInvitation } = await import('../../services/studies/opened');

const TRUST = { issuer: V.issuer, audience: V.client_id, keys: V.jwks.keys };
const SECRET = 'the-secret-of-the-link';

beforeEach(() => {
  state.db = new Map();
  state.started = [];
  state.joined = [];
  state.join = null;
  state.opened = { study_id: V.study_id, draft: V.draft, role: 'runs_jobs', invited_by: 'Researcher A', expires_at: '2027-01-04T10:00:00Z' };
  state.requests = [];
  state.invitations = [];
  state.trust = TRUST;
  sessionStorage.clear();
  localStorage.clear();
  openedInvitation.write({ id: V.study_id, secret: SECRET, signed: null });
});
afterEach(() => vi.restoreAllMocks());

describe('inviting', () => {
  it('sends one request for each person, and keeps the link only when the email did not go', async () => {
    const { left } = await P.inviteAll(V.study_id, ['c@example.org', 'nomail@example.org']);
    expect(left).toEqual([]);
    expect(P.unsentLink('inv-c@example.org')).toBeNull();
    expect(P.unsentLink('inv-nomail@example.org')).toBe('https://editor.example.org/#/invite/x/secret-nomail@example.org');
    expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain('secret-nomail');
  });
});

describe('the requests to confirm', () => {
  const stored = async (join_request: unknown, change: object = {}) => ({ digest: await digest(join_request), role: 'runs_jobs', accepted: false, left_at: null, join_request, ...change });

  it('puts the invited email, the name, the sub and the key code beside a request that checks', async () => {
    state.requests = [await stored(V.join_request)];
    state.invitations = [{ invitation_id: 'i0', email: 'someone.else@example.org', role: 'runs_jobs', state: 'sent', sent_at: null, expires_at: '2027-01-04T10:00:00Z', used_at: null, join_request: null }, { invitation_id: 'i1', email: 'researcher.b@example.org', role: 'runs_jobs', state: 'used', sent_at: null, expires_at: '2027-01-04T10:00:00Z', used_at: '2026-12-28T10:43:00Z', join_request: V.join_request_digest }];
    const people = await P.loadPeople(V.study_id);
    expect(people.asking).toHaveLength(1);
    const [b] = people.asking;
    expect(b).toMatchObject({ invited: 'researcher.b@example.org', name: 'Researcher B', sub: 'b@example.org', problem: null });
    expect(b.code).toBe(keyCode(V.join_request.binding_token ? (await import('../../core/signed')).tokenClaims(V.join_request.binding_token).nonce as string : ''));
    expect(await joinRequestProblem(V.join_request as SignedRequest, V.study_id, TRUST)).toBeNull();
  });

  it('says what failed in a request that does not check', async () => {
    state.requests = [await stored({ ...V.join_request, role: 'receives_results' })];
    expect((await P.loadPeople(V.study_id)).asking[0].problem).toBe(CHECK.signature);
  });

  it('says when the registry shows one request with the digest of another, because confirming sends the digest', async () => {
    state.requests = [await stored(V.join_request, { digest: 'sha256:' + '5'.repeat(64) })];
    expect((await P.loadPeople(V.study_id)).asking[0].problem).toBe(CHECK.digest);
  });

  it('only lets refuse when LS Login cannot be asked for its keys', async () => {
    state.requests = [await stored(V.join_request, {})];
    state.trust = new Error('LS Login is not answering.');
    expect((await P.loadPeople('sha256:not-checked-before')).asking[0].problem).toBe(inviting.INVITE_WORDS.cannotCheck);
  });

  it('asks LS Login once for a request that passed, and again for the same request in another study', async () => {
    state.requests = [await stored(V.join_request)];
    await P.loadPeople(V.study_id);
    state.trust = new Error('LS Login is not answering.');
    expect((await P.loadPeople(V.study_id)).asking[0].problem).toBeNull();
    state.trust = TRUST;
    expect((await P.loadPeople('sha256:' + '4'.repeat(64))).asking[0].problem).toBe(CHECK.study);
  });

  it('keeps who is confirmed apart, and leaves out who left', async () => {
    state.requests = [await stored(V.join_request, { accepted: true }), await stored(V.join_request, { digest: 'sha256:x', left_at: '2026-12-28T11:00:00Z' })];
    const people = await P.loadPeople(V.study_id);
    expect(people.confirmed).toHaveLength(1);
    expect(people.asking).toHaveLength(0);
  });
});
