// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CHECK } from '../../core/joinCheck';
import { digest, verifyMember } from '../../core/signed';
import V from '../../core/signed/vectors.json';
import type { StoredKeys } from '../../services/keys/store';
import { ApiError, NotFound } from '../../services/http';

const state = vi.hoisted(() => ({
  db: new Map<string, unknown>(),
  started: [] as unknown[],
  joined: [] as string[],
  join: null as null | (() => Promise<{ digest: string }>),
  opened: null as unknown,
  requests: [] as unknown[],
  invitations: [] as unknown[],
  trust: null as unknown,
  person: 'b@example.org',
  session: 'usable' as 'usable' | 'renewable',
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
  session: () => ({ person: { issuer: V.issuer, sub: state.person }, idToken: 'x', expiresAt: Date.now() + 3600_000 }),
  tokenForAction: async (then: unknown) => {
    if (state.session === 'usable') return 'x';
    state.started.push({ then });
    return null;
  },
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

const keys = await import('../../services/keys');
const inviting = await import('./inviting');
const { openedInvitation } = await import('../../services/studies/opened');

const B = `${V.issuer}#b@example.org`;
const TRUST = { issuer: V.issuer, audience: V.client_id, keys: V.jwks.keys };
const SECRET = 'the-secret-of-the-link';
const stash = () => openedInvitation.read()!;
const bind = () => {
  const stored = state.db.get(B) as StoredKeys;
  state.db.set(B, { ...stored, bindingToken: 'a.binding.token' });
};

beforeEach(() => {
  state.db = new Map();
  state.started = [];
  state.joined = [];
  state.join = null;
  state.opened = { study_id: V.study_id, draft: V.draft, role: 'runs_jobs', invited_by: 'Researcher A', expires_at: '2027-01-04T10:00:00Z' };
  state.requests = [];
  state.invitations = [];
  state.trust = TRUST;
  state.person = 'b@example.org';
  state.session = 'usable';
  sessionStorage.clear();
  localStorage.clear();
  openedInvitation.write({ id: V.study_id, secret: SECRET, signed: null });
});
afterEach(() => vi.restoreAllMocks());

describe('opening an invitation', () => {
  it('shows the draft once it is the study of the link, signed by whoever invites', async () => {
    const opening = await inviting.openInvitation(stash());
    expect(opening).toMatchObject({ kind: 'open', inviter: 'Researcher A' });
  });

  it('stops at a draft that does not give the ID of the link', async () => {
    openedInvitation.write({ id: 'sha256:' + '2'.repeat(64), secret: SECRET, signed: null });
    state.opened = { ...(state.opened as object), study_id: 'sha256:' + '2'.repeat(64) };
    expect(await inviting.openInvitation(stash())).toEqual({ kind: 'wrong', problem: CHECK.draftId });
  });

  it('stops when the registry sends another study than the link', async () => {
    state.opened = { ...(state.opened as object), study_id: 'sha256:' + '3'.repeat(64) };
    expect(await inviting.openInvitation(stash())).toEqual({ kind: 'wrong', problem: inviting.INVITE_WORDS.notTheStudy });
  });

  it('tells whoever created the study that the link is for the person they invited', async () => {
    state.person = 'a@example.org';
    expect(await inviting.openInvitation(stash())).toEqual({ kind: 'own' });
    expect(openedInvitation.read()).not.toBeNull();
  });

  it('says an invitation used, out of date or canceled is not valid', async () => {
    state.opened = new NotFound('The studies registry does not have it.', 404);
    expect(await inviting.openInvitation(stash())).toEqual({ kind: 'not-valid' });
  });
});

describe('accepting', () => {
  it('asks for keys first, then ties them to the login, then signs and sends the request with the secret', async () => {
    expect(await inviting.acceptInvitation(stash(), 'runs_jobs')).toEqual({ kind: 'needs-keys' });
    await keys.createKeys();
    expect(await inviting.acceptInvitation(stash(), 'runs_jobs')).toEqual({ kind: 'left' });
    expect(state.started).toMatchObject([{ then: { kind: 'bind-keys', note: inviting.ACCEPT_NOTE } }]);
    bind();
    expect(await inviting.acceptInvitation(stash(), 'runs_jobs', new Date('2026-12-28T10:43:00.123Z'))).toEqual({ kind: 'sent' });
    const { request, secret } = JSON.parse(state.joined[0]);
    expect(secret).toBe(SECRET);
    expect(request).toMatchObject({ schema: 'biochef.join-request.v1', study_id: V.study_id, role: 'runs_jobs', ls_aai_id: 'b@example.org', binding_token: 'a.binding.token', at: '2026-12-28T10:43:00Z' });
    expect(await verifyMember(request.signing_key, request)).toBe(true);
    expect(openedInvitation.read()).toBeNull();
  });

  it('renews a session that ended before it signs anything', async () => {
    await keys.createKeys();
    bind();
    state.session = 'renewable';
    expect(await inviting.acceptInvitation(stash(), 'runs_jobs')).toEqual({ kind: 'left' });
    expect(state.started).toEqual([{ then: { kind: inviting.RENEWED } }]);
    expect(stash().signed).toBeNull();
    expect(state.joined).toEqual([]);
  });

  it('after a refusal signs a new request, because the same one would be refused again', async () => {
    await keys.createKeys();
    bind();
    state.join = async () => {
      throw new ApiError('At: in the future.', 422, { detail: 'at: in the future' });
    };
    await expect(inviting.acceptInvitation(stash(), 'runs_jobs')).rejects.toThrow('The studies registry did not take what you signed. At: in the future.');
    expect(stash()).toMatchObject({ secret: SECRET, signed: null });
  });

  it('ties the keys again when LS Login changed its own since', async () => {
    await keys.createKeys();
    const stored = state.db.get(B) as StoredKeys;
    state.db.set(B, { ...stored, bindingToken: `e30.${btoa(JSON.stringify({ iat: Date.now() / 1000 - 3600 }))}.c2ln` });
    state.join = async () => {
      throw new ApiError('Binding_token: signed with no key the issuer publishes.', 422, { detail: 'binding_token: Signed with no key the issuer publishes.' });
    };
    expect(await inviting.acceptInvitation(stash(), 'runs_jobs')).toEqual({ kind: 'left' });
    expect(state.started).toMatchObject([{ then: { kind: 'bind-keys', note: inviting.ACCEPT_NOTE } }]);
  });

  it('uses the keys made for another study', async () => {
    await keys.createKeys();
    bind();
    const before = (await keys.currentKeys())!;
    await inviting.acceptInvitation(stash(), 'runs_jobs');
    expect(state.started).toEqual([]);
    expect(JSON.parse(state.joined[0]).request.signing_key).toEqual(before.signingKey);
  });

  it('sends the same request again after a reload in the middle, the first answer lost', async () => {
    await keys.createKeys();
    bind();
    state.join = async () => {
      throw new TypeError('Failed to fetch');
    };
    await expect(inviting.acceptInvitation(stash(), 'runs_jobs')).rejects.toThrow('Failed to fetch');
    expect(stash().signed).not.toBeNull();
    state.join = null;
    await inviting.acceptInvitation(stash(), 'runs_jobs');
    expect(state.joined[1]).toBe(state.joined[0]);
  });

  it('says the invitation is not valid when the registry refuses the secret', async () => {
    await keys.createKeys();
    bind();
    state.join = async () => {
      throw new NotFound('The studies registry does not have it.', 404);
    };
    expect(await inviting.acceptInvitation(stash(), 'runs_jobs')).toEqual({ kind: 'not-valid' });
    expect(openedInvitation.read()).toBeNull();
  });

  it('on a phone with a copy: the computer brings the same keys, and the request checks with them', async () => {
    const { copy } = await keys.createKeys({ copyPassword: 'a long phrase for the copy' });
    bind();
    await inviting.acceptInvitation(stash(), 'runs_jobs');
    const sent = JSON.parse(state.joined[0]).request;
    state.db = new Map();
    await keys.restoreKeys(new Blob([new Uint8Array(copy!.bytes)]), 'a long phrase for the copy');
    const computer = (await keys.currentKeys())!;
    expect(computer.signingKey).toEqual(sent.signing_key);
    expect(computer.code).toBe(await inviting.codeOf(sent));
    expect(await verifyMember(computer.signingKey, await keys.sign({ schema: 'test' }))).toBe(true);
    // Locking and opening the copy takes about a second each, and more on a busy machine.
  }, 30_000);

  it('never puts the secret in localStorage or in the console', async () => {
    const said: unknown[] = [];
    for (const kind of ['log', 'info', 'warn', 'error', 'debug'] as const) vi.spyOn(console, kind).mockImplementation((...args) => void said.push(...args));
    await keys.createKeys();
    bind();
    state.join = async () => {
      throw new TypeError('Failed to fetch');
    };
    await inviting.acceptInvitation(stash(), 'runs_jobs').catch(() => undefined);
    state.join = null;
    await inviting.openInvitation(stash());
    await inviting.acceptInvitation(stash(), 'runs_jobs');
    const local = Object.keys(localStorage).map((key) => `${key}=${localStorage.getItem(key)}`).join('\n');
    expect(local).not.toContain(SECRET);
    expect(JSON.stringify(said.map(String))).not.toContain(SECRET);
    expect(sessionStorage.getItem('biochef.invitation')).toBeNull();
  });

  it('declines and forgets the invitation', async () => {
    await inviting.declineInvitation(stash());
    expect(openedInvitation.read()).toBeNull();
  });
});
