// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import V from '../core/signed/vectors.json';
import { ApiError, NeedsLogin } from './http';

const svc = vi.hoisted(() => ({
  keys: null as unknown,
  list: [] as unknown[],
  drafts: new Map<string, unknown>(),
  requests: new Map<string, unknown>(),
  asked: 0,
  joined: [] as unknown[][],
  joinFails: null as Error | null,
  tied: false,
}));
vi.mock('./login/login', async (original) => ({ ...(await original<typeof import('./login/login')>()), session: () => ({ person: { issuer: V.issuer, sub: 'b@example.org' } }) }));
vi.mock('./keys', () => ({
  currentKeys: async () => svc.keys,
  sign: async (doc: object) => ({ ...doc, signature: { alg: 'ES256', sig: 'signed' } }),
  tieAgain: async () => svc.tied,
}));
vi.mock('./studies', () => ({
  studies: {
    list: async () => svc.list,
    draft: async (id: string) => ({ draft: svc.drafts.get(id) }),
    joinRequests: async (id: string) => {
      svc.asked++;
      const found = svc.requests.get(id);
      if (found instanceof Error) throw found;
      return found ?? [];
    },
    join: async (...sent: unknown[]) => {
      if (svc.joinFails) throw svc.joinFails;
      svc.joined.push(sent);
      return { digest: 'sha256:j' };
    },
  },
}));
const { GONE, keysIn, sendNewKeys, studiesWithOtherKeys } = await import('./newKeys');
const { keptNewKeys } = await import('./studies/kept');

type Person = typeof V.people.a;
const keysOf = (p: Person, change = {}) => ({ signingKey: p.signing_key, resultKey: p.result_key, nonce: p.binding_nonce, bindingToken: p.binding_token, ...change });
const request = (p: Person, change = {}) => ({ digest: 'sha256:r', role: 'runs_jobs', accepted: true, left_at: null, join_request: { ls_aai_id: 'b@example.org', signing_key: p.signing_key, result_key: p.result_key }, ...change });
const study = (id: string, change = {}) => ({ study_id: id, name: 'Rare variants', goal: 'g', role: 'member', proposer_name: 'Researcher A', ends_at: '2027-06-30T23:59:59Z', ...change });
const version = { study_version: V.version } as never;
const NOW = new Date('2027-01-10T12:00:00Z');

beforeEach(() => {
  Object.assign(svc, { keys: keysOf(V.people.b), list: [], drafts: new Map(), requests: new Map(), asked: 0, joined: [], joinFails: null, tied: false });
  localStorage.clear();
});

describe('the keys of this browser in a study', () => {
  it('are the ones it has, others that wait for its next version, or others it does not know', async () => {
    expect(await keysIn('s', version, 'b@example.org')).toBe('same');
    // Nothing is asked of the registry while they are the same.
    expect(svc.asked).toBe(0);
    svc.keys = keysOf(V.people.a);
    svc.requests.set('s', [request(V.people.b)]);
    expect(await keysIn('s', version, 'b@example.org')).toBe('other');
    svc.requests.set('s', [request(V.people.a, { accepted: false })]);
    expect(await keysIn('s', version, 'b@example.org')).toBe('other');
    svc.requests.set('s', [request(V.people.a)]);
    expect(await keysIn('s', version, 'b@example.org')).toBe('waiting');
    svc.keys = null;
    expect(await keysIn('s', version, 'b@example.org')).toBeNull();
    svc.keys = keysOf(V.people.a);
    expect(await keysIn('s', version, 'c@example.org')).toBeNull();
  });

  it('are compared in every study that goes on, and one that cannot be read does not hide the others', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    svc.list = [study('same'), study('other', { name: null }), study('mine', { role: 'proposer', proposer_name: 'Researcher B' }), study('mine-too', { role: 'proposer' }), study('over', { ends_at: '2027-01-01T00:00:00Z' }), study('down', { name: 'Down' }), study('waits', { role: 'pending' }), study('left')];
    svc.requests = new Map<string, unknown>([['same', [request(V.people.b)]], ['other', [request(V.people.a)]], ['over', [request(V.people.a)]], ['down', new ApiError('The studies registry answered 500.', 500)], ['waits', [request(V.people.a, { accepted: false })]], ['left', [request(V.people.a, { left_at: '2027-01-02T10:00:00Z' })]]]);
    svc.drafts = new Map([['mine', { proposer: V.people.a }], ['mine-too', { proposer: V.people.b }]]);
    expect(await studiesWithOtherKeys(NOW)).toEqual({
      other: [
        { id: 'other', name: 'g', by: 'Researcher A', created: false },
        { id: 'mine', name: 'Rare variants', by: 'Researcher B', created: true },
        { id: 'waits', name: 'Rare variants', by: 'Researcher A', created: false },
      ],
      unread: ['Down'],
    });
    svc.requests.set('down', new NeedsLogin());
    await expect(studiesWithOtherKeys(NOW)).rejects.toBeInstanceOf(NeedsLogin);
    svc.keys = null;
    expect(await studiesWithOtherKeys(NOW)).toEqual({ other: [], unread: [] });
  });
});

describe('sending new keys to a study', () => {
  it('signs a request with them, with the role the person has and without an invitation', async () => {
    svc.requests.set('s', [request(V.people.a, { role: 'receives_results' })]);
    expect(await sendNewKeys('s', NOW)).toBe(true);
    const [id, sent, secret] = svc.joined[0];
    expect([id, secret]).toEqual(['s', undefined]);
    expect(sent).toMatchObject({ schema: 'biochef.join-request.v1', study_id: 's', role: 'receives_results', ls_aai_id: 'b@example.org', signing_key: V.people.b.signing_key, result_key: V.people.b.result_key, binding_token: V.people.b.binding_token, at: '2027-01-10T12:00:00Z', signature: { sig: 'signed' } });
    expect(keptNewKeys.read('s')).toBe(V.people.b.binding_nonce);
  });

  it('sends nothing for who is not in it, or with keys not tied to them yet, and leaves to tie them again', async () => {
    await expect(sendNewKeys('s', NOW)).rejects.toThrow(GONE);
    svc.requests.set('s', [request(V.people.a)]);
    svc.keys = keysOf(V.people.b, { bindingToken: null });
    await expect(sendNewKeys('s', NOW)).rejects.toThrow('LS Login hasn’t tied these keys to you yet.');
    expect(svc.joined).toEqual([]);
    svc.keys = keysOf(V.people.b);
    svc.joinFails = new ApiError('binding_token: not signed', 422);
    await expect(sendNewKeys('s', NOW)).rejects.toThrow('binding_token');
    svc.tied = true;
    expect(await sendNewKeys('s', NOW)).toBe(false);
    expect(keptNewKeys.read('s')).toBeNull();
  });
});
