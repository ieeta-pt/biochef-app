import { Encrypter } from 'age-encryption';
import { versionCells, workflowCells } from '../core/approvals';
import { heldBefore, holdsUntil, newestOf } from '../core/changeover';
import { jobRequest, notAfter, payloadOf, requestId, tooLarge } from '../core/jobRequest';
import type { JobRequest, Mode } from '../core/jobRequest';
import { started } from '../core/runs';
import { sha256 } from '../core/signed';
import { coordinator } from './coordinator';
import { ApiError, NeedsLogin, refused, send } from './http';
import { sign } from './keys';
import { revokeToken, session, startLogin, takeReturn, tokenForAction } from './login/login';
import { readSiteList, SiteListExpired } from './siteList';
import type { SiteNode } from './siteList';
import { keyOf, SENDING, sentRuns, unsentRuns } from './sendStore';
import type { Unsent } from './sendStore';
import { studiesSettings } from './studiesConfig';
import { readAgain as readStudiesAgain } from './studiesFeed';
import { studies } from './studies';

export const SEND = 'send-run';
// The ID token the coordinator needs, asked for before anything else.
const SEND_SIGNED_IN = 'send-run-signed-in';

// What the person chose on the page: the version of the study, the nodes that run with it, and the
// dataset of each input in each.
export type Plan = { studyId: string; version: number; digest: string; nodes: { node: string; inputs: Record<string, string> }[] };
export type Sent = { jobId: string; studyId: string; nodes: string[] };

// Nothing was sent, and why. With `unsent`, the bytes are kept and can be sent again.
export class NotSent extends Error {
  constructor(message: string, readonly unsent: Unsent | null = null) {
    super(message);
  }
}

// What goes on across the logins of a send, in this tab. A token is sealed to each node at once,
// and only what is sealed is kept, with the time the token ends.
type Sealed = { ciphertext: string; ends: number };
type Sending = { plan: Plan; sealed: Record<string, Sealed>; loud: string[] };
const readState = (): Sending | null => {
  try {
    return JSON.parse(sessionStorage.getItem(SENDING) ?? 'null') as Sending | null;
  } catch {
    return null;
  }
};
const keepState = (state: Sending) => sessionStorage.setItem(SENDING, JSON.stringify(state));
const dropState = () => sessionStorage.removeItem(SENDING);

const toBase64 = (bytes: Uint8Array) => btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(''));
const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

async function seal(plain: string | Uint8Array, recipient: string): Promise<Uint8Array> {
  const encrypter = new Encrypter();
  encrypter.addRecipient(recipient);
  return encrypter.encrypt(plain);
}

const person = () => {
  const now = session();
  if (!now) throw new NotSent('Sign in again to send it.');
  return `${now.person.issuer}#${now.person.sub}`;
};

// The study and the list of nodes read again, so nothing is sealed to an old key, and each node
// chosen still runs with the version of the study chosen, and approves the workflow in it.
async function readAgain(plan: Plan) {
  const [{ list, expired }, view] = await Promise.all([readSiteList({ fresh: true }), studies.view(plan.studyId)]);
  if (expired) throw new SiteListExpired(list);
  const newest = newestOf(view.versions);
  const version = view.versions.find((v) => v.version === plan.version);
  const stored = view.workflows.find((w) => w.digest === plan.digest && w.study_version === plan.version);
  if (!newest || !version || !stored || stored.withdrawn) throw new NotSent('This workflow no longer runs in the study, so nothing was sent.');
  // Whoever created the study can end it before the date of the version.
  const endsAt = holdsUntil(view, plan.version);
  if (Date.parse(endsAt) <= Date.now()) throw new NotSent(version === newest ? 'The study ended, so nothing was sent.' : `Version ${plan.version} of the study ended, so nothing was sent. It runs again once a node approves version ${newest.version}.`);
  const listed = { nodes: list.nodes, expired };
  const [inNewest, forWorkflow] = await Promise.all([versionCells(newest, listed), workflowCells(stored, version, listed)]);
  const held = await heldBefore(view, inNewest, listed, new Date());
  // The version each node runs with now.
  const holds = (node: string) => (inNewest.find((c) => c.node === node)?.state === 'approved' ? newest.version : held.get(node));
  const nodes = new Map<string, SiteNode>();
  for (const { node } of plan.nodes) {
    const site = list.nodes.find((n) => n.node === node);
    const inVersion = version.study_version.nodes.find((n) => n.node === node);
    const now = holds(node);
    const approved = now === plan.version && forWorkflow.cells.find((c) => c.node === node)?.state === 'approved';
    if (!site || !inVersion) throw new NotSent(`${node} is no longer a node of the study, so nothing was sent.`);
    if (now !== undefined && now !== plan.version) throw new NotSent(`${node} runs with version ${now} of the study now, so nothing was sent. Look at the nodes again, and send it.`);
    if (!approved) throw new NotSent(`${node} no longer approves this workflow, so nothing was sent. Leave it out, or wait until it approves it again.`);
    if ((await sha256(new TextEncoder().encode(site.encryption_key))) !== inVersion.encryption_key) {
      throw new NotSent(`${node} has other keys than the study names, so nothing was sent. Leave it out, or ask whoever runs ${node}.`);
    }
    nodes.set(node, site);
  }
  return { version, stored, nodes, endsAt };
}

// A node in `own` that already took a run of this person with this version keeps it longer.
async function tookOneBefore(studyId: string, version: number): Promise<Set<string>> {
  try {
    const { data } = await coordinator().GET('/api/v1/studies/{study_id}/jobs', { params: { path: { study_id: studyId } } });
    // It took it when it started it. A run that failed before the node had it was never taken.
    return new Set((data ?? []).filter((job) => job.study_version === version).flatMap((job) => job.tasks.filter(started).map((t) => t.node)));
  } catch (error) {
    console.warn('The runs before were not read, so each request lasts as long as its token', error);
    return new Set();
  }
}

// Starts a send of what the person chose. It may leave the page for LS Login, and goes on when it comes back.
export async function startSend(plan: Plan): Promise<Sent | null> {
  sentRuns.forgetOld().catch((error: unknown) => console.warn('Old runs were not forgotten', error));
  keepState({ plan, sealed: {}, loud: [] });
  return goOn();
}

// Back from LS Login with a token for one scope: it is sealed at once to each node that takes it.
// A refresh token stays in memory, and is revoked when the access token ends.
export async function comeBack(): Promise<Sent | null> {
  if (takeReturn(SEND_SIGNED_IN)) return goOn();
  const back = takeReturn(SEND);
  const state = readState();
  if (!back || !state) return null;
  const scope = String(back.then.scope);
  if (back.error || !back.accessToken) {
    if (back.then.silent && !state.loud.includes(scope)) {
      // The first time, the person has not accepted this scope yet, so it is asked for normally.
      keepState({ ...state, loud: [...state.loud, scope] });
      await startLogin({ scope, silent: false, quiet: true, then: { kind: SEND, scope, silent: false } });
      return null;
    }
    dropState();
    throw new NotSent(back.error ?? 'LS Login did not give access to the data, so nothing was sent.');
  }
  const { list } = await readSiteList({ fresh: true });
  const ends = back.accessEnds ?? Date.now() + 5 * 60_000;
  const sealed = { ...state.sealed };
  for (const { node } of state.plan.nodes) {
    const site = list.nodes.find((n) => n.node === node);
    if (site && site.member_token !== 'none' && site.member_token_scope === scope) sealed[node] = { ciphertext: toBase64(await seal(back.accessToken, site.encryption_key)), ends };
  }
  if (back.refreshToken) {
    const refresh = back.refreshToken;
    setTimeout(() => void revokeToken(refresh).catch((error: unknown) => console.warn('A refresh token was not revoked', error)), Math.max(0, ends - Date.now()));
  }
  keepState({ ...state, sealed });
  return goOn();
}

async function goOn(): Promise<Sent | null> {
  const state = readState();
  if (!state) return null;
  try {
    return await signAndSend(state);
  } catch (error) {
    // Only a session that ended keeps what is going on, for after signing in again.
    if (!(error instanceof NeedsLogin)) dropState();
    throw error;
  }
}

async function signAndSend(state: Sending): Promise<Sent | null> {
  if ((await tokenForAction({ kind: SEND_SIGNED_IN })) === null) return null;
  const { version, stored, nodes, endsAt } = await readAgain(state.plan);
  // One login for each scope, and only for nodes whose token is not sealed yet, or is ending.
  const soon = Date.now() + 60_000;
  const missing = state.plan.nodes.map(({ node }) => nodes.get(node)!).find((site) => site.member_token !== 'none' && !(state.sealed[site.node]?.ends > soon));
  if (missing) {
    const scope = missing.member_token_scope ?? 'openid';
    await startLogin({ silent: !state.loud.includes(scope), scope, quiet: true, then: { kind: SEND, scope, silent: !state.loud.includes(scope) } });
    return null;
  }

  const who = person();
  const sub = session()!.person.sub;
  const member = version.study_version.members.find((m) => 'ls_aai_id' in m && m.ls_aai_id === sub)?.member;
  if (!member) throw new NotSent(`You are not a member of version ${version.version} of the study, so nothing was sent.`);
  const id = requestId();
  const before = [...nodes.values()].some((n) => n.member_token === 'own') ? await tookOneBefore(state.plan.studyId, version.version) : new Set<string>();
  const tasks = [];
  for (const { node, inputs } of state.plan.nodes) {
    const site = nodes.get(node)!;
    const payload = payloadOf(stored.workflow, inputs);
    const ciphertext = await seal(payload, site.encryption_key);
    const large = tooLarge(node, ciphertext.length);
    if (large) throw new NotSent(large);
    const token = state.sealed[node] ? fromBase64(state.sealed[node].ciphertext) : undefined;
    const fields: Omit<JobRequest, 'payload_digest' | 'token_digest'> = {
      request_id: id,
      study_id: state.plan.studyId,
      study_version: version.version,
      study_digest: version.digest,
      workflow_digest: stored.digest,
      member,
      node,
      datasets: [...new Set(Object.values(inputs))],
      not_after: notAfter({ mode: site.member_token as Mode, tokenEnds: state.sealed[node]?.ends, tookOneBefore: before.has(node), endsAt, now: Date.now() }),
    };
    const job_request = await jobRequest(fields, payload, token);
    const { signature } = await sign(job_request);
    tasks.push({ job_request, signature, payload: { enc: 'age-x25519', ciphertext: toBase64(ciphertext) }, ...(token ? { sealed_token: { enc: 'age-x25519', ciphertext: toBase64(token) } } : {}) });
  }
  const unsent: Unsent = {
    key: keyOf(who, id),
    person: who,
    studyId: state.plan.studyId,
    digest: stored.digest,
    requestId: id,
    nodes: state.plan.nodes.map((n) => n.node),
    body: JSON.stringify({ request_id: id, tasks }),
    at: new Date().toISOString(),
  };
  // The bytes are kept before they go, and what went to each input with them.
  await unsentRuns.put(unsent);
  await sentRuns.put({ key: unsent.key, person: who, studyId: unsent.studyId, digest: unsent.digest, requestId: id, inputs: Object.fromEntries(state.plan.nodes.map((n) => [n.node, n.inputs])), at: unsent.at });
  dropState();
  return sendAgain(unsent);
}

const sending = new Set<string>();

// Sends the bytes kept for a run, the same ones each time. The coordinator gives back the same run
// when it already had it. A refusal throws them away, and the next send signs again.
export async function sendAgain(unsent: Unsent): Promise<Sent> {
  if (sending.has(unsent.key)) throw new NotSent('It is being sent.', unsent);
  sending.add(unsent.key);
  try {
    const url = `${studiesSettings().coordinatorUrl}/api/v1/studies/${encodeURIComponent(unsent.studyId)}/jobs`;
    const response = await send('The coordinator', new Request(url, { method: 'POST', body: unsent.body, headers: { 'Content-Type': 'application/json', Accept: 'application/json' } }));
    const job = (await response.json()) as { job_id: string };
    await unsentRuns.remove(unsent.key);
    // So that the bar shows it running at once.
    readStudiesAgain();
    return { jobId: job.job_id, studyId: unsent.studyId, nodes: unsent.nodes };
  } catch (error) {
    if (refused(error)) {
      await unsentRuns.remove(unsent.key);
      await sentRuns.remove(unsent.key);
      throw new NotSent(`${(error as ApiError).message} Nothing was sent.`);
    }
    // The bytes stay for after signing in again, and the page says to.
    if (error instanceof NotSent || error instanceof NeedsLogin) throw error;
    throw new NotSent(`${error instanceof Error ? error.message : String(error)} The run is kept here, so you can send it again.`, unsent);
  } finally {
    sending.delete(unsent.key);
  }
}

export const unsentOf = (studyId: string) => {
  const now = session();
  return now ? unsentRuns.of(`${now.person.issuer}#${now.person.sub}`, studyId) : Promise.resolve([]);
};
export const forgetUnsent = (unsent: Unsent) => unsentRuns.remove(unsent.key);

// The datasets of the newest run of a workflow sent from this browser, by node and input.
export async function lastInputs(studyId: string, digest: string): Promise<Record<string, Record<string, string>> | null> {
  const now = session();
  if (!now) return null;
  return (await sentRuns.latest(`${now.person.issuer}#${now.person.sub}`, studyId, digest))?.inputs ?? null;
}
