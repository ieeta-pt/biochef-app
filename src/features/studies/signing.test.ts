// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { base64url, canonical, digest, keysNonce, unsigned, verifyMember, versionDigest } from '../../core/signed';
import { nodeKey, VERSION_CHECK } from '../../core/studyVersion';
import { ApiError } from '../../services/http';
import type { StoredKeys } from '../../services/keys/store';
import type { StoredVersion, StudyVersion } from '../../services/studies';
import { realList, summary, V, view } from './fixtures';
import type { Study } from './study';

type Person = typeof V.people.a;
const state = vi.hoisted(() => ({
  me: 'a@example.org',
  db: new Map<string, unknown>(),
  requests: [] as unknown[],
  invitations: [] as unknown[],
  canceled: [] as string[],
  versions: [] as string[],
  acceptances: [] as string[],
  answer: null as null | ((version: unknown) => Promise<{ digest: string }>),
  acceptFails: false,
  cancel: null as null | Error,
  list: null as unknown,
}));

vi.mock('../../services/keys/store', () => ({
  keyStore: {
    get: async (person: string) => state.db.get(person) ?? null,
    put: async (keys: StoredKeys) => void state.db.set(keys.person, keys),
    remove: async () => undefined,
    probe: async () => undefined,
  },
}));
vi.mock('../../services/login/login', () => ({
  PHRASES: { ended: 'Your session ended. Sign in again to go on.' },
  session: () => ({ person: { issuer: V.issuer, sub: state.me }, idToken: 'x', expiresAt: Date.now() + 3600_000 }),
  startLogin: async () => undefined,
  takeReturn: () => null,
  loginTrust: async () => ({ issuer: V.issuer, audience: V.client_id, keys: V.jwks.keys }),
}));
vi.mock('../../services/siteList', async (original) => ({ ...(await original<typeof import('../../services/siteList')>()), readSiteList: async () => state.list }));
vi.mock('../../services/studies', () => ({
  studies: {
    joinRequests: async () => state.requests,
    invitations: async () => state.invitations,
    cancelInvitation: async (_id: string, invitation: string) => {
      if (state.cancel) throw state.cancel;
      state.canceled.push(invitation);
    },
    addVersion: async (_id: string, version: unknown) => {
      state.versions.push(new TextDecoder().decode(canonical(version)));
      return state.answer ? state.answer(version) : { digest: await versionDigest(version as never) };
    },
    accept: async (_id: string, _version: number, acceptance: unknown) => {
      state.acceptances.push(new TextDecoder().decode(canonical(acceptance)));
      if (state.acceptFails) throw new Error('The studies registry is not answering.');
    },
  },
}));

const signing = await import('./signing');
const { keptConfirmed, keptPlan, keptSigned } = await import('../../services/studies/kept');

const PLAN = { ends_at: V.version.ends_at, output_rules: V.version.output_rules, emails: [] };

// The synthetic keys of the vectors, kept as the browser would keep them.
async function keep(person: Person) {
  const signing = await crypto.subtle.importKey('jwk', { ...person.signing_key, d: person.signing_private_d }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const result = await crypto.subtle.importKey('jwk', person.result_private_jwk, { name: 'X25519' }, false, ['deriveBits']);
  const stored: StoredKeys = {
    person: `${V.issuer}#${person.sub}`,
    signing,
    result,
    signingKey: person.signing_key as StoredKeys['signingKey'],
    resultKey: person.result_key,
    nonce: await keysNonce(person.signing_key as StoredKeys['signingKey'], person.result_key),
    madeAt: '2026-12-20T10:00:00Z',
    copySavedAt: null,
    broughtAt: null,
    bindingToken: person.binding_token,
  };
  state.db.set(stored.person, stored);
}

const request = { digest: V.join_request_digest, role: 'runs_jobs', accepted: true, left_at: null, join_request: V.join_request };
const proposing = (): Study =>
  ({
    summary: summary({ role: 'proposer', latest_version: null }),
    view: view([], { role: 'proposer' }),
    draft: V.draft,
    nodes: [],
    facts: { role: 'proposer', proposerName: null, endsAt: null, version: null, signedByMe: true, nodes: [], workflows: 0 },
  }) as unknown as Study;

beforeEach(async () => {
  state.me = 'a@example.org';
  state.db = new Map();
  state.requests = [request];
  state.invitations = [];
  state.canceled = [];
  state.versions = [];
  state.acceptances = [];
  state.answer = null;
  state.acceptFails = false;
  state.cancel = null;
  state.list = realList();
  localStorage.clear();
  await keep(V.people.a);
  keptPlan.write(V.study_id, PLAN);
});

describe('version 1, made by whoever created the study', () => {
  it('is the version of the vectors, from the draft, the person confirmed here and the list key of each node', async () => {
    keptConfirmed.add(V.study_id, V.join_request_digest, new Date());
    const ready = await signing.loadProposing(proposing());
    expect(ready.problems).toEqual([]);
    expect(new TextDecoder().decode(canonical(ready.body))).toBe(new TextDecoder().decode(canonical(unsigned(V.version))));
    expect(ready.others).toEqual(['Researcher B']);
  });

  it('leaves out a member the registry says is confirmed but nobody confirmed in this browser, and asks again', async () => {
    const ready = await signing.loadProposing(proposing());
    expect(ready.body?.members.map((m) => m.member)).toEqual(['m-01']);
    expect(ready.problems).toContain('You did not confirm Researcher B in this browser. Compare their key code before you sign.');
    expect(ready.compare[0].code).toBe(V.people.b.key_code);
    await expect(signing.signVersion(proposing(), ready)).rejects.toThrow('You did not confirm Researcher B');
    expect(state.versions).toEqual([]);
    await signing.confirmHere(V.study_id, ready.compare[0]);
    const again = await signing.loadProposing(proposing());
    expect(again.problems).toEqual([]);
    expect(again.body?.members.map((m) => m.member)).toEqual(['m-01', 'm-02']);
  });

  it('does not take a request swapped under the digest that was confirmed', async () => {
    keptConfirmed.add(V.study_id, V.join_request_digest, new Date());
    const swapped = { ...V.join_request, at: '2026-12-24T10:00:00Z' };
    state.requests = [{ ...request, join_request: swapped }];
    const ready = await signing.loadProposing(proposing());
    expect(ready.body?.members).toHaveLength(1);
    expect(ready.compare).toHaveLength(1);
    // The digest is not the one of what is shown, so it can only stay out.
    expect(ready.compare[0].problem).toBe('The registry gave this request the digest of another one.');
  });

  it('orders the others by when they were confirmed here, and not by the order the registry gives', async () => {
    // A second request, made with the synthetic keys of person a, so it is another member.
    const A = V.people.a;
    const key = await crypto.subtle.importKey('jwk', { ...A.signing_key, d: A.signing_private_d }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
    const body = { ...unsigned(V.join_request), ls_aai_id: A.sub, signing_key: A.signing_key, result_key: A.result_key, binding_token: A.binding_token };
    const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, canonical(body)));
    const second = { ...body, signature: { alg: 'ES256', sig: base64url(sig) } };
    state.requests = [request, { ...request, digest: await digest(second), join_request: second }];
    keptConfirmed.add(V.study_id, await digest(second), new Date('2026-12-24T10:00:00Z'));
    keptConfirmed.add(V.study_id, V.join_request_digest, new Date('2026-12-24T11:00:00Z'));
    const ready = await signing.loadProposing(proposing());
    expect(ready.body?.members.map((m) => [m.member, m.result_key])).toEqual([['m-01', A.result_key], ['m-02', A.result_key], ['m-03', V.people.b.result_key]]);
  });

  it('is a study with only whoever proposed it', async () => {
    state.requests = [];
    const ready = await signing.loadProposing(proposing());
    expect(ready.problems).toEqual([]);
    expect(ready.body?.members.map((m) => m.member)).toEqual(['m-01']);
    const { digest: sent } = await signing.signVersion(proposing(), ready);
    const version = JSON.parse(state.versions[0]) as StudyVersion;
    expect(await verifyMember(V.draft.proposer.signing_key as never, version)).toBe(true);
    expect(sent).toBe(await versionDigest(version));
    const acceptance = JSON.parse(state.acceptances[0]);
    expect(acceptance).toMatchObject({ study_id: V.study_id, version: 1, digest: sent, member: 'm-01', sealed_tokens: {}, licenses: {} });
    expect(await verifyMember(V.draft.proposer.signing_key as never, acceptance)).toBe(true);
  });

  it('takes the key a node has in the list today, when it changed since the draft', async () => {
    state.requests = [];
    const list = realList();
    list.list.nodes[0] = { ...list.list.nodes[0], encryption_key: V.people.b.result_key };
    state.list = list;
    const ready = await signing.loadProposing(proposing());
    expect(ready.body?.nodes[0].encryption_key).toBe(await nodeKey(V.people.b.result_key));
    expect(ready.body?.nodes[0].encryption_key).not.toBe(V.version.nodes[0].encryption_key);
  });

  it('says who has not answered, and cancels their invitations when it signs', async () => {
    state.requests = [];
    state.invitations = [{ invitation_id: 'inv-d', email: 'd@lab.example', role: 'runs_jobs', state: 'sent', sent_at: null, expires_at: '2027-01-04T10:00:00Z', used_at: null, join_request: null }];
    keptPlan.write(V.study_id, { ...PLAN, emails: ['e@lab.example'] });
    const ready = await signing.loadProposing(proposing());
    expect(signing.SIGN_WORDS.unanswered(ready.unanswered.map((u) => u.email))).toBe('d@lab.example and e@lab.example have not answered yet. Without them, they are not in the study.');
    await signing.signVersion(proposing(), ready);
    expect(state.canceled).toEqual(['inv-d']);
    expect(keptPlan.read(V.study_id)?.emails).toEqual([]);
  });

  it('waits for the people still to confirm or refuse', async () => {
    state.requests = [{ ...request, accepted: false }];
    const ready = await signing.loadProposing(proposing());
    expect(ready.problems).toContain('Confirm or refuse Researcher B first.');
  });

  it('cannot be signed without the end kept in this browser, or with an end that has passed', async () => {
    state.requests = [];
    localStorage.clear();
    const without = await signing.loadProposing(proposing());
    expect(without.problems).toContain(signing.SIGN_WORDS.noPlan);
    expect(without.choose).toBe(signing.SIGN_WORDS.noPlan);
    keptPlan.write(V.study_id, { ...PLAN, ends_at: '2026-01-01T23:59:59Z' });
    const passed = await signing.loadProposing(proposing());
    expect(passed.choose).toBe('The end you chose, 1 January 2026, has passed. Choose a later one.');
    expect(passed.words).toBeNull();
  });

  it('is not signed with a list of nodes past its date, because it names each node by the key in the list', async () => {
    state.requests = [];
    state.list = { ...realList(), expired: true };
    const ready = await signing.loadProposing(proposing());
    expect(ready.problems[0]).toMatch(/^The list of nodes ended on/);
    await expect(signing.signVersion(proposing(), ready)).rejects.toThrow('The list of nodes ended on');
  });

  it('says who accepted in the meantime, when their invitation cannot be canceled', async () => {
    state.requests = [];
    state.invitations = [{ invitation_id: 'inv-d', email: 'd@lab.example', role: 'runs_jobs', state: 'sent', sent_at: null, expires_at: '2027-01-04T10:00:00Z', used_at: null, join_request: null }];
    const ready = await signing.loadProposing(proposing());
    state.cancel = new ApiError('The invitation was used already; refuse the join request instead.', 409);
    await expect(signing.signVersion(proposing(), ready)).rejects.toThrow('d@lab.example accepted in the meantime. Confirm or refuse them in People, and then sign.');
    expect(state.versions).toEqual([]);
  });

  it('signs again after a refusal, because the registry would refuse the same bytes again', async () => {
    state.requests = [];
    const ready = await signing.loadProposing(proposing());
    state.answer = async () => {
      throw new ApiError('Not taken.', 422);
    };
    await expect(signing.signVersion(proposing(), ready)).rejects.toThrow('Not taken.');
    expect(keptSigned.read(V.study_id)).toEqual({});
  });

  it('sends the same bytes when it signs again after a failure', async () => {
    state.requests = [];
    const ready = await signing.loadProposing(proposing());
    state.answer = async () => {
      throw new Error('The studies registry is not answering.');
    };
    await expect(signing.signVersion(proposing(), ready)).rejects.toThrow('not answering');
    state.answer = null;
    await signing.signVersion(proposing(), ready);
    expect(state.versions).toHaveLength(2);
    expect(state.versions[1]).toBe(state.versions[0]);
  });

  it('stops when the registry gives back another digest, before the acceptance goes', async () => {
    state.requests = [];
    state.answer = async () => ({ digest: `sha256:${'0'.repeat(64)}` });
    await expect(signing.signVersion(proposing(), await signing.loadProposing(proposing()))).rejects.toThrow(signing.SIGN_WORDS.notTheDigest);
    expect(state.acceptances).toEqual([]);
  });

  it('keeps the acceptance when it fails, without making another version, and sends the same one later', async () => {
    state.requests = [];
    state.acceptFails = true;
    await expect(signing.signVersion(proposing(), await signing.loadProposing(proposing()))).rejects.toBeInstanceOf(signing.AcceptanceMissing);
    const version = JSON.parse(state.versions[0]) as StudyVersion;
    const stored: StoredVersion = { version: 1, digest: await versionDigest(version), stored_at: '', study_version: version, acceptances: [], nodes: [] };
    state.acceptFails = false;
    await signing.acceptVersion(proposing(), stored, 'm-01');
    expect(state.versions).toHaveLength(1);
    expect(state.acceptances[1]).toBe(state.acceptances[0]);
    expect(keptSigned.read(V.study_id)).toEqual({});
  });

  it('is not signed with keys from another browser', async () => {
    state.requests = [];
    state.db = new Map();
    await keep(V.people.b);
    state.db.set(`${V.issuer}#a@example.org`, { ...(state.db.get(`${V.issuer}#b@example.org`) as StoredKeys), person: `${V.issuer}#a@example.org` });
    await expect(signing.signVersion(proposing(), await signing.loadProposing(proposing()))).rejects.toThrow(VERSION_CHECK.otherBrowser);
    expect(state.versions).toEqual([]);
  });
});

describe('a member signs version 1', () => {
  const stored = (): StoredVersion => ({ version: 1, digest: V.version_digest, stored_at: '', study_version: V.version as unknown as StudyVersion, acceptances: [], nodes: [] });
  const member = (): Study => ({ summary: summary(), view: view([stored()]), draft: V.draft, nodes: [], facts: {} }) as unknown as Study;

  beforeEach(async () => {
    state.me = 'b@example.org';
    state.db = new Map();
    await keep(V.people.b);
  });

  it('reads it and signs it, once', async () => {
    const joining = await signing.loadJoining(member(), stored());
    expect(joining.check).toEqual({ problem: null, changes: [], otherBrowser: false, member: 'm-02' });
    expect(joining.words?.title).toBe(`Version 1 of ${V.version.goal}.`);
    await signing.acceptVersion(member(), stored(), 'm-02');
    const acceptance = JSON.parse(state.acceptances[0]);
    expect(acceptance).toMatchObject({ study_id: V.study_id, version: 1, digest: V.version_digest, member: 'm-02' });
    expect(await verifyMember(V.people.b.signing_key as never, acceptance)).toBe(true);
    // The registry has it now: signing again sends nothing.
    const done = { ...stored(), acceptances: [acceptance] };
    await signing.acceptVersion(member(), done, 'm-02');
    expect(state.acceptances).toHaveLength(1);
    expect((await signing.loadJoining(member(), done)).signed).toBe(true);
  });

  it('sends the same acceptance again after a failure', async () => {
    state.acceptFails = true;
    await expect(signing.acceptVersion(member(), stored(), 'm-02')).rejects.toThrow();
    state.acceptFails = false;
    await signing.acceptVersion(member(), stored(), 'm-02');
    expect(state.acceptances[1]).toBe(state.acceptances[0]);
  });

  it('is not signed when the version is not signed by whoever proposed the draft', async () => {
    const forged = { ...stored(), study_version: { ...V.version, signature: V.acceptance.signature } as unknown as StudyVersion };
    expect((await signing.loadJoining(member(), forged)).check.problem).toBe(VERSION_CHECK.signature);
  });

  it('is not signed when it is for another study, or its digest is not the one the registry says', async () => {
    expect((await signing.loadJoining(member(), { ...stored(), digest: `sha256:${'3'.repeat(64)}` })).check.problem).toBe(VERSION_CHECK.study);
    const other = { ...member(), summary: summary({ study_id: `sha256:${'4'.repeat(64)}` }) } as Study;
    expect((await signing.loadJoining(other, stored())).check.problem).toBe(VERSION_CHECK.draft);
  });

  it('is not signed when the person is not in it, or with keys from another browser', async () => {
    state.me = 'c@example.org';
    expect((await signing.loadJoining(member(), stored())).check.problem).toBe(VERSION_CHECK.notIn);
    state.me = 'b@example.org';
    state.db = new Map();
    const none = await signing.loadJoining(member(), stored());
    expect(none.check).toMatchObject({ problem: VERSION_CHECK.otherBrowser, otherBrowser: true });
    await keep(V.people.a);
    state.db.set(`${V.issuer}#b@example.org`, { ...(state.db.get(`${V.issuer}#a@example.org`) as StoredKeys), person: `${V.issuer}#b@example.org` });
    expect((await signing.loadJoining(member(), stored())).check.otherBrowser).toBe(true);
  });

  it('is not signed when it says that someone else created the study', async () => {
    const { signature: _signature, ...body } = V.version;
    const other = { ...body, proposer: 'm-02' };
    const key = await crypto.subtle.importKey('jwk', { ...V.people.a.signing_key, d: V.people.a.signing_private_d }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
    const signature = { alg: 'ES256', sig: base64url(new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, canonical(other)))) };
    const signed = { ...other, signature } as unknown as StudyVersion;
    expect((await signing.loadJoining(member(), { ...stored(), digest: await versionDigest(signed), study_version: signed })).check.problem).toBe(VERSION_CHECK.author);
  });

  it('is not signed with a list of nodes past its date', async () => {
    state.list = { ...realList(), expired: true };
    const joining = await signing.loadJoining(member(), stored());
    expect(joining.words).toBeNull();
    expect(joining.wordsProblem).toMatch(/^The list of nodes ended on/);
  });
});
