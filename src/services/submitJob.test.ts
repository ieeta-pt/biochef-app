// @vitest-environment happy-dom
import { Decrypter, generateIdentity, identityToRecipient } from 'age-encryption';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sha256 } from '../core/signed';
import type { Unsent, SentRun } from './sendStore';

// What the browser keeps, in memory here, so the test can look into all of it.
const kept = vi.hoisted(() => ({ unsent: new Map<string, Unsent>(), sent: new Map<string, SentRun>() }));
vi.mock('./sendStore', () => ({
  KEEP_MS: 30 * 24 * 3600_000,
  SENDING: 'biochef.sending',
  keyOf: (person: string, id: string) => `${person}\n${id}`,
  unsentRuns: {
    put: async (u: Unsent) => void kept.unsent.set(u.key, structuredClone(u)),
    remove: async (key: string) => void kept.unsent.delete(key),
    of: async (person: string, studyId: string) => [...kept.unsent.values()].filter((u) => u.person === person && u.studyId === studyId),
    clear: async () => kept.unsent.clear(),
  },
  sentRuns: {
    put: async (r: SentRun) => void kept.sent.set(r.key, structuredClone(r)),
    remove: async (key: string) => void kept.sent.delete(key),
    latest: async (person: string, studyId: string, digest: string) => [...kept.sent.values()].reverse().find((r) => r.person === person && r.studyId === studyId && r.digest === digest) ?? null,
    forgetOld: async () => undefined,
  },
}));

const login = vi.hoisted(() => ({
  returns: new Map<string, unknown>(),
  started: [] as { scope?: string; silent?: boolean; then?: unknown }[],
  revoked: [] as string[],
  tokenNull: false,
}));
vi.mock('./login/login', () => ({
  session: () => ({ person: { issuer: 'https://login.test', sub: 'a@example.org' } }),
  idToken: () => 'id-token',
  NeedsLogin: class NeedsLogin extends Error {},
  tokenForAction: async () => (login.tokenNull ? null : 'id-token'),
  startLogin: async (options: { scope?: string; silent?: boolean; then?: unknown }) => void login.started.push(options),
  takeReturn: (kind: string) => {
    const value = login.returns.get(kind);
    login.returns.delete(kind);
    return value;
  },
  revokeToken: async (token: string) => void login.revoked.push(token),
}));

const world = vi.hoisted(() => ({
  nodes: [] as { node: string; encryption_key: string; member_token: string; member_token_scope?: string }[],
  version: null as unknown,
  workflow: null as unknown,
  // The nodes that approve each version of the study. With only one version, all of them.
  newer: null as null | { version: unknown; workflow: unknown; approved: Set<string> },
  approved: new Set<string>(),
  // The nodes that took back the study, whatever they said of the workflow.
  back: new Set<string>(),
  jobs: [] as unknown[],
  end: null as null | { ends_at: string },
  cached: null as null | { node: string; encryption_key: string; member_token: string; member_token_scope?: string }[],
}));
vi.mock('./siteList', () => ({
  SiteListExpired: class SiteListExpired extends Error {},
  // What the page read when it opened stays, unless the list is read again.
  readSiteList: async ({ fresh = false } = {}) => ({ list: { nodes: fresh ? world.nodes : (world.cached ?? world.nodes) }, expired: false }),
}));
vi.mock('./studies', () => ({
  studies: { view: async () => ({ versions: [world.version, ...(world.newer ? [world.newer.version] : [])], workflows: [world.workflow, ...(world.newer ? [world.newer.workflow] : [])], end: world.end }) },
}));
vi.mock('../core/approvals', () => ({
  versionCells: async (version: unknown) => world.nodes.map((n) => ({ node: n.node, state: world.back.has(n.node) ? 'withdrawn' : version === world.newer?.version && !world.newer?.approved.has(n.node) ? 'pending' : 'approved' })),
  workflowCells: async () => ({ cells: world.nodes.map((n) => ({ node: n.node, state: world.approved.has(n.node) ? 'approved' : 'withdrawn' })) }),
}));
vi.mock('./keys', () => ({ sign: async (doc: object) => ({ ...doc, signature: { alg: 'ES256', sig: 'signed' } }) }));
vi.mock('./coordinator', () => ({ coordinator: () => ({ GET: async () => ({ data: world.jobs }) }) }));
vi.mock('./studiesConfig', () => ({ studiesSettings: () => ({ coordinatorUrl: 'https://coordinator.test' }) }));

const { NotSent, SEND, comeBack, sendAgain, startSend, unsentOf } = await import('./submitJob');
const { onReadAgain } = await import('./studiesFeed');

type Task = { job_request: Record<string, string>; signature: unknown; payload: { enc: string; ciphertext: string }; sealed_token?: { enc: string; ciphertext: string } };
type Body = { request_id: string; tasks: Task[] };

const NOW = Date.parse('2027-01-10T12:00:00Z');
const ENDS_AT = '2027-06-30T00:00:00Z';
const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
const identities: Record<string, string> = {};
const posted: string[] = [];
let answer: () => Promise<Response>;

async function open(node: string, ciphertext: string): Promise<string> {
  const d = new Decrypter();
  d.addIdentity(identities[node]);
  return d.decrypt(fromBase64(ciphertext), 'text');
}

async function nodeOf(node: string, member_token: string, member_token_scope?: string) {
  identities[node] = await generateIdentity();
  const encryption_key = await identityToRecipient(identities[node]);
  return { site: { node, encryption_key, member_token, member_token_scope }, inVersion: { node, encryption_key: await sha256(new TextEncoder().encode(encryption_key)) } };
}

async function study(nodes: Awaited<ReturnType<typeof nodeOf>>[]) {
  world.nodes = nodes.map((n) => n.site);
  world.back = new Set();
  world.approved = new Set(nodes.map((n) => n.site.node));
  world.version = {
    version: 1,
    digest: 'sha256:version',
    study_version: { nodes: nodes.map((n) => n.inVersion), members: [{ member: 'm-01', ls_aai_id: 'a@example.org' }], ends_at: ENDS_AT },
  };
  world.workflow = { digest: 'sha256:workflow', study_version: 1, withdrawn: false, workflow: { nodes: [{ id: 'input-1' }], edges: [] } };
}

const plan = (nodes: string[], version = 1) => ({ studyId: 'study-1', version, digest: 'sha256:workflow', nodes: nodes.map((node) => ({ node, inputs: { 'input-1': `${node}-reads` } })) });
const back = (scope: string, silent: boolean, got: { accessToken?: string; refreshToken?: string; error?: string; accessEnds?: number }) =>
  login.returns.set(SEND, { then: { kind: SEND, scope, silent }, ...got });

// Every place a browser keeps something: none may hold a token.
function everywhere(): string {
  const storage = (s: Storage) => Array.from({ length: s.length }, (_, i) => `${s.key(i)}=${s.getItem(s.key(i)!)}`).join('\n');
  return [storage(sessionStorage), storage(localStorage), JSON.stringify([...kept.unsent.values()]), JSON.stringify([...kept.sent.values()])].join('\n');
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  vi.setSystemTime(NOW);
  kept.unsent.clear();
  kept.sent.clear();
  login.returns.clear();
  login.started = [];
  login.revoked = [];
  login.tokenNull = false;
  world.jobs = [];
  world.end = null;
  world.newer = null;
  world.cached = null;
  posted.length = 0;
  sessionStorage.clear();
  localStorage.clear();
  answer = async () => new Response(JSON.stringify({ job_id: 'job-1' }), { status: 201, headers: { 'Content-Type': 'application/json' } });
  vi.stubGlobal('fetch', async (request: Request) => {
    posted.push(await request.clone().text());
    return answer();
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('sending a run', () => {
  it('seals a token for each scope right after its login, and gives each node its own', async () => {
    const a = await nodeOf('node-a', 'none');
    const b = await nodeOf('node-b', 'request', 'openid passport');
    const c = await nodeOf('node-c', 'own', 'openid own');
    await study([a, b, c]);
    const tokenEnds = NOW + 3600_000;

    expect(await startSend(plan(['node-a', 'node-b', 'node-c']))).toBeNull();
    expect(login.started).toEqual([expect.objectContaining({ scope: 'openid passport', silent: true })]);
    expect(everywhere()).not.toContain('token-b');

    back('openid passport', true, { accessToken: 'token-b', accessEnds: tokenEnds });
    expect(await comeBack()).toBeNull();
    expect(login.started).toHaveLength(2);
    expect(login.started[1]).toEqual(expect.objectContaining({ scope: 'openid own', silent: true }));
    expect(everywhere()).not.toContain('token-b');

    back('openid own', true, { accessToken: 'token-c', refreshToken: 'refresh-c', accessEnds: tokenEnds });
    expect(await comeBack()).toEqual({ jobId: 'job-1', studyId: 'study-1', nodes: ['node-a', 'node-b', 'node-c'] });
    expect(login.started).toHaveLength(2);
    for (const secret of ['token-b', 'token-c', 'refresh-c']) expect(everywhere()).not.toContain(secret);

    expect(posted).toHaveLength(1);
    const body = JSON.parse(posted[0]) as Body;
    expect(body.request_id).toMatch(/^[A-Za-z0-9_-]{22}$/);
    const [ta, tb, tc] = body.tasks;
    for (const task of body.tasks) {
      expect(task.job_request.request_id).toBe(body.request_id);
      const plain = await open(task.job_request.node, task.payload.ciphertext);
      expect(task.job_request.payload_digest).toBe(await sha256(new TextEncoder().encode(plain)));
      expect(JSON.parse(plain)).toEqual({ workflow: { nodes: [{ id: 'input-1' }], edges: [] }, inputs: { 'input-1': { dataset: `${task.job_request.node}-reads` } } });
    }
    expect(ta.sealed_token).toBeUndefined();
    expect(ta.job_request.token_digest).toBeUndefined();
    expect(await open('node-b', tb.sealed_token!.ciphertext)).toBe('token-b');
    expect(await open('node-c', tc.sealed_token!.ciphertext)).toBe('token-c');
    expect(tb.job_request.token_digest).toBe(await sha256(fromBase64(tb.sealed_token!.ciphertext)));
    await expect(open('node-a', tb.sealed_token!.ciphertext)).rejects.toThrow();
    expect(ta.job_request.not_after).toBe('2027-01-13T12:00:00Z');
    expect(tb.job_request.not_after).toBe('2027-01-10T13:00:00Z');
    expect(tc.job_request.not_after).toBe('2027-01-10T13:00:00Z');

    // The datasets of each input stay for running it again, and the bytes go once the coordinator has them.
    expect([...kept.sent.values()][0].inputs).toEqual({ 'node-a': { 'input-1': 'node-a-reads' }, 'node-b': { 'input-1': 'node-b-reads' }, 'node-c': { 'input-1': 'node-c-reads' } });
    expect(kept.unsent.size).toBe(0);

    // The refresh token is revoked when the access token ends, and only then.
    await vi.advanceTimersByTimeAsync(3599_000);
    expect(login.revoked).toEqual([]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(login.revoked).toEqual(['refresh-c']);
  });

  it('gives three days to a node in own that already took a run of this person with this version, never past the end', async () => {
    const c = await nodeOf('node-c', 'own', 'openid own');
    await study([c]);
    world.jobs = [{ study_version: 1, tasks: [{ node: 'node-c', state: 'withheld' }] }];
    await startSend(plan(['node-c']));
    back('openid own', true, { accessToken: 'token-c', accessEnds: NOW + 3600_000 });
    await comeBack();
    expect((JSON.parse(posted[0]) as Body).tasks[0].job_request.not_after).toBe('2027-01-13T12:00:00Z');

    // One that ran out before the node had it was never taken.
    world.jobs = [{ study_version: 1, tasks: [{ node: 'node-c', state: 'failed', reason: 'expired' }] }, { study_version: 2, tasks: [{ node: 'node-c', state: 'running' }] }];
    await startSend(plan(['node-c']));
    back('openid own', true, { accessToken: 'token-c', accessEnds: NOW + 3600_000 });
    await comeBack();
    expect((JSON.parse(posted[1]) as Body).tasks[0].job_request.not_after).toBe('2027-01-10T13:00:00Z');
  });

  it('asks normally when the silent login fails, once, and sends nothing when the person closes it', async () => {
    const b = await nodeOf('node-b', 'request', 'openid passport');
    await study([b]);
    sessionStorage.setItem('biochef.run.study-1/sha256:workflow', '{"where":"study-1"}');
    await startSend(plan(['node-b']));
    back('openid passport', true, { error: 'consent_required' });
    expect(await comeBack()).toBeNull();
    expect(login.started[1]).toEqual(expect.objectContaining({ scope: 'openid passport', silent: false }));

    back('openid passport', false, { error: 'You closed LS Login.' });
    await expect(comeBack()).rejects.toThrow('You closed LS Login.');
    expect(login.started).toHaveLength(2);
    expect(posted).toEqual([]);
    expect(sessionStorage.getItem('biochef.run.study-1/sha256:workflow')).toBe('{"where":"study-1"}');
  });

  it('sends the same bytes again after a lost answer, and signs anew after a refusal', async () => {
    const a = await nodeOf('node-a', 'none');
    await study([a]);
    answer = async () => {
      throw new TypeError('Failed to fetch');
    };
    const lost = await startSend(plan(['node-a'])).catch((error: unknown) => error);
    expect(lost).toBeInstanceOf(NotSent);
    const [unsent] = await unsentOf('study-1');
    expect(unsent.body).toBe(posted[0]);

    // The bar shows it running once the coordinator has it, and not before.
    const told = vi.fn();
    const stop = onReadAgain(told);
    await sendAgain(unsent).catch(() => undefined);
    expect(told).not.toHaveBeenCalled();
    answer = async () => new Response(JSON.stringify({ job_id: 'job-1' }), { status: 201 });
    expect(await sendAgain(unsent)).toEqual({ jobId: 'job-1', studyId: 'study-1', nodes: ['node-a'] });
    expect(told).toHaveBeenCalledTimes(1);
    stop();
    posted.splice(1, 1);
    expect(posted[1]).toBe(posted[0]);
    expect(await unsentOf('study-1')).toEqual([]);

    answer = async () => new Response(JSON.stringify({ detail: 'the study has ended' }), { status: 422 });
    await expect(startSend(plan(['node-a']))).rejects.toThrow('The study has ended. Nothing was sent.');
    expect(await unsentOf('study-1')).toEqual([]);
    answer = async () => new Response(JSON.stringify({ job_id: 'job-3' }), { status: 201 });
    await startSend(plan(['node-a']));
    const ids = posted.map((text) => (JSON.parse(text) as Body).request_id);
    expect(ids[0]).toBe(ids[1]);
    expect(new Set(ids).size).toBe(3);
  });

  it('keeps the bytes when a 5xx or a 429 comes back, and sends one request for two presses', async () => {
    const a = await nodeOf('node-a', 'none');
    await study([a]);
    answer = async () => new Response('', { status: 503 });
    await expect(startSend(plan(['node-a']))).rejects.toThrow('The run is kept here');
    const [unsent] = await unsentOf('study-1');
    answer = async () => new Response('', { status: 429 });
    await expect(sendAgain(unsent)).rejects.toThrow('The run is kept here');
    expect(await unsentOf('study-1')).toHaveLength(1);

    answer = async () => new Response(JSON.stringify({ job_id: 'job-1' }), { status: 201 });
    const both = await Promise.allSettled([sendAgain(unsent), sendAgain(unsent)]);
    expect(both.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(posted).toHaveLength(3);
  });

  it('says why, and sends nothing, when a node changed its key or took its approval back', async () => {
    const a = await nodeOf('node-a', 'none');
    const b = await nodeOf('node-b', 'none');
    await study([a, b]);
    world.cached = structuredClone(world.nodes);
    world.nodes[1] = { ...world.nodes[1], encryption_key: await identityToRecipient(await generateIdentity()) };
    await expect(startSend(plan(['node-a', 'node-b']))).rejects.toThrow('node-b has other keys than the study names, so nothing was sent.');

    await study([a, b]);
    world.approved.delete('node-a');
    await expect(startSend(plan(['node-a', 'node-b']))).rejects.toThrow('node-a no longer approves this workflow, so nothing was sent.');

    // Its approval of the workflow is still there, but not that of the study.
    await study([a, b]);
    world.back.add('node-b');
    await expect(startSend(plan(['node-a', 'node-b']))).rejects.toThrow('node-b no longer approves this workflow, so nothing was sent.');
    expect(posted).toEqual([]);
    expect(kept.unsent.size).toBe(0);
  });

  it('says how much a workflow has over before it is signed', async () => {
    const a = await nodeOf('node-a', 'none');
    await study([a]);
    (world.workflow as { workflow: unknown }).workflow = { nodes: [{ id: 'input-1', data: 'x'.repeat(800_000) }], edges: [] };
    await expect(startSend(plan(['node-a']))).rejects.toThrow(/^The workflow for node-a is \d+ KB more than a node takes, so nothing was sent\./);
    expect(posted).toEqual([]);
  });

  it('waits for the ID token first, and goes on with what was chosen when it comes back', async () => {
    const a = await nodeOf('node-a', 'none');
    await study([a]);
    login.tokenNull = true;
    expect(await startSend(plan(['node-a']))).toBeNull();
    expect(posted).toEqual([]);
    login.tokenNull = false;
    login.returns.set('send-run-signed-in', { then: { kind: 'send-run-signed-in' } });
    expect(await comeBack()).toEqual({ jobId: 'job-1', studyId: 'study-1', nodes: ['node-a'] });
  });

  it('goes with the version of the study chosen, while each node still runs with that one', async () => {
    const a = await nodeOf('node-a', 'none');
    const b = await nodeOf('node-b', 'none');
    await study([a, b]);
    const first = world.version as { study_version: { ends_at: string } };
    first.study_version.ends_at = '2027-01-11T09:00:00Z';
    world.newer = {
      version: { ...first, version: 2, digest: 'sha256:newer', study_version: { ...first.study_version, ends_at: ENDS_AT } },
      workflow: { ...(world.workflow as object), study_version: 2 },
      approved: new Set(['node-b']),
    };
    await startSend(plan(['node-a']));
    expect((JSON.parse(posted[0]) as Body).tasks[0].job_request).toMatchObject({ study_version: 1, study_digest: 'sha256:version', not_after: '2027-01-11T09:00:00Z' });
    await startSend(plan(['node-b'], 2));
    expect((JSON.parse(posted[1]) as Body).tasks[0].job_request).toMatchObject({ study_version: 2, study_digest: 'sha256:newer', not_after: '2027-01-13T12:00:00Z' });

    await expect(startSend(plan(['node-a', 'node-b']))).rejects.toThrow('node-b runs with version 2 of the study now, so nothing was sent. Look at the nodes again, and send it.');
    await expect(startSend(plan(['node-a', 'node-b'], 2))).rejects.toThrow('node-a runs with version 1 of the study now, so nothing was sent.');
    first.study_version.ends_at = '2027-01-10T11:00:00Z';
    await expect(startSend(plan(['node-a']))).rejects.toThrow('Version 1 of the study ended, so nothing was sent. It runs again once a node approves version 2.');
    expect(posted).toHaveLength(2);
  });

  it('lets no request wait past the end the study was given after its version', async () => {
    const a = await nodeOf('node-a', 'none');
    await study([a]);
    world.end = { ends_at: '2027-01-11T09:00:00Z' };
    await startSend(plan(['node-a']));
    expect((JSON.parse(posted[0]) as Body).tasks[0].job_request.not_after).toBe('2027-01-11T09:00:00Z');
    // Ended while the page was open: the nodes would refuse it.
    world.end = { ends_at: '2027-01-10T11:59:00Z' };
    await expect(startSend(plan(['node-a']))).rejects.toThrow('The study ended, so nothing was sent.');
    expect(posted).toHaveLength(1);
  });
});
