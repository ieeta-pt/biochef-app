// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { noEdits } from '../../core/nextVersion';
import type { Edits } from '../../core/nextVersion';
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
  list: null as unknown,
  asks: {} as Record<string, Error>,
  asked: [] as string[],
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
    cancelInvitation: async (_id: string, invitation: string) => void state.canceled.push(invitation),
    askWorkflow: async (_id: string, workflow: string) => {
      if (state.asks[workflow]) throw state.asks[workflow];
      state.asked.push(workflow);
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
  state.asks = {};
  state.asked = [];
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

  it('says who has not answered, and leaves their invitations open for the next version', async () => {
    state.requests = [];
    state.invitations = [{ invitation_id: 'inv-d', email: 'd@lab.example', role: 'runs_jobs', state: 'sent', sent_at: null, expires_at: '2027-01-04T10:00:00Z', used_at: null, join_request: null }];
    keptPlan.write(V.study_id, { ...PLAN, emails: ['e@lab.example'] });
    const ready = await signing.loadProposing(proposing());
    expect(signing.SIGN_WORDS.unanswered(ready.unanswered)).toBe('d@lab.example and e@lab.example have not answered yet, so they are not in version 1.');
    await signing.signVersion(proposing(), ready);
    expect(state.canceled).toEqual([]);
    expect(keptPlan.read(V.study_id)?.emails).toEqual(['e@lab.example']);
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

describe('the next version, made by whoever created the study', () => {
  const stored = (change: Partial<StoredVersion> = {}): StoredVersion => ({ version: 1, digest: V.version_digest, stored_at: '', study_version: V.version as unknown as StudyVersion, acceptances: [{ ...V.acceptance, member: 'm-01' }, V.acceptance] as never, nodes: [], ...change });
  const signedStudy = (change: Partial<StoredVersion> = {}, facts: Partial<Study['facts']> = {}): Study =>
    ({ ...proposing(), summary: summary({ role: 'proposer' }), view: view([stored(change)], { role: 'proposer' }), facts: { ...proposing().facts, version: 1, endsAt: V.version.ends_at, ...facts } }) as Study;
  // Someone who joined later. Only their digest is checked here, as for anyone confirmed in this browser.
  const dora = { ...V.join_request, ls_aai_id: 'd@example.org', result_key: 'age1d', signing_key: { ...V.join_request.signing_key, x: 'd' }, binding_token: 'none' };
  const asks = async (doc: object, change: object = {}) => ({ digest: await digest(doc), role: 'runs_jobs', accepted: true, left_at: null, join_request: doc, ...change });
  const loadNext = async (study: Study, edits: Edits) => signing.makeNext(study, await signing.readNext(V.study_id), edits);
  const said = (next: Awaited<ReturnType<typeof loadNext>>) => next.changes.map((c) => c.title);

  it('takes the last one, with who was confirmed since and the end chosen', async () => {
    const joined = await asks(dora);
    state.requests = [request, joined];
    keptConfirmed.add(V.study_id, joined.digest, new Date());
    const next = await loadNext(signedStudy(), { ...noEdits(), ends: '2027-09-30' });
    expect(next.problems).toEqual([]);
    expect(next.body).toMatchObject({ version: 2, previous_digest: V.version_digest, ends_at: '2027-09-30T23:59:59Z' });
    expect(next.body?.members.map((m) => [m.member, m.ls_aai_id])).toEqual([['m-01', 'a@example.org'], ['m-02', 'b@example.org'], ['m-03', 'd@example.org']]);
    expect(said(next)).toEqual(['d@example.org joins', 'The study ends on 30 Sep 2027']);
    expect(next.others).toEqual(['Researcher B', 'd@example.org']);
    expect(next.words?.title).toBe(`Version 2 of ${V.version.goal}.`);
  });

  it('signs and sends it, and that it is accepted, as version 2', async () => {
    const next = await loadNext(signedStudy(), { ...noEdits(), ends: '2027-09-30' });
    await signing.signVersion(signedStudy(), next);
    const version = JSON.parse(state.versions[0]) as StudyVersion;
    expect(await verifyMember(V.draft.proposer.signing_key as never, version)).toBe(true);
    expect(version).toMatchObject({ version: 2, previous_digest: V.version_digest });
    expect(JSON.parse(state.acceptances[0])).toMatchObject({ version: 2, digest: await versionDigest(version), member: 'm-01' });
  });

  it('takes out who left and who goes out, and never gives their name to another', async () => {
    const gone = await loadNext(signedStudy(), { ...noEdits(), out: ['m-02'] });
    expect(gone.body?.members.map((m) => m.member)).toEqual(['m-01']);
    expect(said(gone)).toEqual(['Researcher B goes out']);
    state.requests = [{ ...request, left_at: '2027-01-05T10:00:00Z' }, await asks(dora)];
    keptConfirmed.add(V.study_id, await digest(dora), new Date());
    const left = await loadNext(signedStudy(), noEdits());
    expect(left.problems).toEqual([]);
    expect(left.body?.members.map((m) => m.member)).toEqual(['m-01', 'm-03']);
  });

  it('leaves out who was not confirmed yet, without stopping, and compares again who was confirmed elsewhere', async () => {
    state.requests = [request, await asks(dora, { accepted: false })];
    const waits = await loadNext(signedStudy(), { ...noEdits(), ends: '2027-09-30' });
    expect(waits.problems).toEqual([]);
    expect(waits.others).toEqual(['Researcher B']);
    state.requests = [request, await asks(dora)];
    const elsewhere = await loadNext(signedStudy(), { ...noEdits(), ends: '2027-09-30' });
    expect(elsewhere.problems).toEqual(['You did not confirm d@example.org in this browser. Compare their key code before you sign.']);
    expect(elsewhere.compare.map((p) => p.sub)).toEqual(['d@example.org']);
  });

  it('puts in the new keys of a member once they are confirmed, and not before', async () => {
    const again = { ...V.join_request, result_key: 'age1new' };
    state.requests = [await asks(again, { accepted: false })];
    const before = await loadNext(signedStudy(), { ...noEdits(), ends: '2027-09-30' });
    expect(before.problems).toEqual(['Researcher B has new keys. Confirm them, or take that person out, and then sign.']);
    expect((await loadNext(signedStudy(), { ...noEdits(), out: ['m-02'] })).problems).toEqual([]);
    state.requests = [await asks(again)];
    keptConfirmed.add(V.study_id, await digest(again), new Date());
    const after = await loadNext(signedStudy(), noEdits());
    expect(after.problems).toEqual([]);
    expect(after.body?.members[1]).toMatchObject({ member: 'm-02', ls_aai_id: 'b@example.org', result_key: 'age1new' });
    expect(said(after)).toEqual(['Researcher B has new keys']);
  });

  it('keeps an end set sooner, and asks for a later one once the study ended', async () => {
    const sooner = await loadNext(signedStudy({}, { endsAt: '2027-02-15T23:59:59Z' }), noEdits());
    expect(sooner.body?.ends_at).toBe('2027-02-15T23:59:59Z');
    expect(said(sooner)).toEqual(['The study ends on 15 Feb 2027']);
    const over = signedStudy({}, { endsAt: '2027-01-08T10:00:00Z' });
    expect((await loadNext(over, noEdits())).problems).toEqual(['The study ended on 8 January 2027. Choose a later day for it to go on.']);
    expect((await loadNext(over, { ...noEdits(), ends: '2027-09-30' })).problems).toEqual([]);
    expect((await loadNext(over, { ...noEdits(), ends: '2027-01-09' })).problems).toEqual(['That end day has passed. Choose today or a later day.']);
  });

  it('names each node by its key today, and leaves out one that is no longer in the list', async () => {
    const list = realList();
    const [first] = list.list.nodes;
    list.list.nodes = [{ ...first, encryption_key: V.people.b.result_key }, { ...first, node: 'node-b' }];
    state.list = list;
    expect(said(await loadNext(signedStudy(), noEdits()))).toEqual(['node-a has a new key']);
    list.list.nodes = [{ ...first, node: 'node-b' }];
    const none = await loadNext(signedStudy(), noEdits());
    expect(none.problems).toEqual(['A study needs at least one node with data.']);
    const other = await loadNext(signedStudy(), { ...noEdits(), data: { 'node-b': ['node-a-reads'] } });
    expect(other.problems).toEqual([]);
    expect(said(other)).toEqual(['node-b is asked to take part', 'node-a is not in it any more']);
  });

  it('is not signed when nothing changed, or after a version nobody signed', async () => {
    const same = await loadNext(signedStudy(), noEdits());
    expect(same.problems).toEqual(['Nothing changed, so there is nothing to sign.']);
    await expect(signing.signVersion(signedStudy(), same)).rejects.toThrow('Nothing changed');
    const doc = { ...V.version, ends_at: '2027-05-30T23:59:59Z' } as unknown as StudyVersion;
    const forged = { study_version: doc, digest: await versionDigest(doc as never) };
    expect((await loadNext(signedStudy(forged), noEdits())).problems).toContain(VERSION_CHECK.signature);
    expect((await loadNext(signedStudy({ digest: `sha256:${'3'.repeat(64)}` }), noEdits())).problems).toContain(VERSION_CHECK.study);
    expect(state.versions).toEqual([]);
  });
});

describe('the end that holds now', () => {
  it('is the one the version says, however the registry writes the same moment', () => {
    const written = { ...V.version, ends_at: '2027-06-30T23:59:59.000Z' };
    const study = { view: view([{ version: 1, digest: V.version_digest, study_version: written }] as never), facts: { endsAt: '2027-06-30T23:59:59+00:00' } } as unknown as Study;
    expect(signing.heldEnd(study)).toBe('2027-06-30T23:59:59.000Z');
    expect(signing.heldEnd({ ...study, facts: { endsAt: '2027-03-31T12:00:00+00:00' } } as unknown as Study)).toBe('2027-03-31T12:00:00Z');
  });
});

describe('the workflows of the next version', () => {
  it('are asked for one by one, and the ones that did not go are said', async () => {
    state.asks = { 'sha256:2': new Error('The studies registry is not answering.') };
    expect(await signing.askAgain(V.study_id, ['sha256:1', 'sha256:2', 'sha256:3'])).toEqual(['sha256:2']);
    expect(state.asked).toEqual(['sha256:1', 'sha256:3']);
  });
});

describe('a member reads the next version', () => {
  const first = (acceptances: unknown[] = [V.acceptance]): StoredVersion => ({ version: 1, digest: V.version_digest, stored_at: '', study_version: V.version as unknown as StudyVersion, acceptances: acceptances as never, nodes: [] });
  const second = async (change: object = {}): Promise<StoredVersion> => {
    const { signature: _signature, ...body } = V.version;
    const doc = { ...body, version: 2, previous_digest: V.version_digest, ends_at: '2027-09-30T23:59:59Z', ...change };
    const key = await crypto.subtle.importKey('jwk', { ...V.people.a.signing_key, d: V.people.a.signing_private_d }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
    const signature = { alg: 'ES256', sig: base64url(new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, canonical(doc)))) };
    const signed = { ...doc, signature } as unknown as StudyVersion;
    return { version: 2, digest: await versionDigest(signed), stored_at: '', study_version: signed, acceptances: [], nodes: [] };
  };
  const member = (versions: StoredVersion[]): Study => ({ summary: summary(), view: view(versions), draft: V.draft, nodes: [], facts: {} }) as unknown as Study;

  beforeEach(async () => {
    state.me = 'b@example.org';
    state.db = new Map();
    await keep(V.people.b);
  });

  it('is told what it changes from the one they signed', async () => {
    const two = await second();
    const joining = await signing.loadJoining(member([first(), two]), two);
    expect(joining.check.problem).toBeNull();
    expect(joining.changes).toEqual([{ field: 'ends_at', title: 'The study ends on 30 Sep 2027', text: 'Before, on 30 Jun 2027' }]);
    expect(joining.words?.title).toBe(`Version 2 of ${V.version.goal}.`);
  });

  it('has only all of it to read when they did not sign the one before', async () => {
    const two = await second();
    expect((await signing.loadJoining(member([first([]), two]), two)).changes).toBeNull();
  });

  it('is not signed without the one before, or when it changes something the page cannot say', async () => {
    const two = await second();
    expect((await signing.loadJoining(member([two]), two)).check.problem).toBe(VERSION_CHECK.follows);
    const odd = await second({ extra: 1 });
    const joining = await signing.loadJoining(member([first(), odd]), odd);
    expect(joining.words).toBeNull();
    expect(joining.wordsProblem).toContain('extra');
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
