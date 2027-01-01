import { nextBody, versionChanges } from '../../core/nextVersion';
import type { Change, Edits } from '../../core/nextVersion';
import { digest, studyId, verifyMember, versionDigest } from '../../core/signed';
import type { MemberKey, MemberSignature } from '../../core/signed';
import { endsAt } from '../../core/studyDraft';
import { longDay, names } from '../../core/studyNews';
import { acceptanceBody, checkVersion, iso, nodeKeys, sameDoc, sameKeys, VERSION_CHECK, VersionProblem, versionBody } from '../../core/studyVersion';
import type { Keys, SignedDraft, VersionCheck } from '../../core/studyVersion';
import { UnreadField, versionWords } from '../../core/studyWords';
import type { VersionDoc, Words } from '../../core/studyWords';
import { NeedsLogin, refused } from '../../services/http';
import { currentKeys, sign } from '../../services/keys';
import { session } from '../../services/login/login';
import { readSiteList, SiteListExpired } from '../../services/siteList';
import type { ReadList, SiteList } from '../../services/siteList';
import { studies } from '../../services/studies';
import type { Acceptance, StoredJoinRequest, StoredVersion, StudyVersion } from '../../services/studies';
import { keptConfirmed, keptPlan, keptSigned } from '../../services/studies/kept';
import { peopleFrom, toCompare } from './people';
import type { Asking, People } from './people';
import { accepted, latest, personName } from './study';
import type { Study } from './study';

export const SIGN_WORDS = {
  both: 'You sign the version, and that you accept it.',
  noPlan: 'This browser does not have the end and what may leave that you chose when you created the study. Choose them again.',
  notTheDigest:
    'The studies registry gave back another digest than the one of the version you signed, so BioChef stopped here. Your acceptance was not sent. Try again later, and tell whoever runs BioChef if it happens again.',
  acceptanceMissing: 'Your acceptance is missing',
  later: 'Whoever you confirm later goes in with a new version, that everyone signs and each node approves again.',
  notConfirmedHere: (name: string) => `You did not confirm ${name} in this browser. Compare their key code before you sign.`,
  unanswered: (who: string[]) => `${names(who)} ${who.length === 1 ? 'has' : 'have'} not answered yet, so ${who.length === 1 ? 'that person is' : 'they are'} not in version 1.`,
  ended: (day: string) => `The end you chose, ${longDay(day)}, has passed. Choose a later one.`,
  toConfirm: (who: string[]) => `Confirm or refuse ${names(who)} first.`,
  newKeys: (who: string[]) => `${names(who)} ${who.length === 1 ? 'has' : 'have'} new keys. Confirm them, or take ${who.length === 1 ? 'that person' : 'them'} out, and then sign.`,
  passed: 'That end day has passed. Choose today or a later day.',
  over: (day: string) => `The study ended on ${longDay(day)}. Choose a later day for it to go on.`,
  nothing: 'Nothing changed, so there is nothing to sign.',
};

export class AcceptanceMissing extends Error {
  constructor(readonly cause: unknown) {
    super(`${SIGN_WORDS.acceptanceMissing}. ${cause instanceof Error ? cause.message : String(cause)}`);
  }
}

const titlesOf = (list: SiteList) => {
  const titles = new Map(list.nodes.flatMap((n) => n.datasets.map((d) => [`${n.node}/${d.id}`, d.title] as const)));
  return (node: string, id: string) => titles.get(`${node}/${id}`);
};

// What whoever created the study sees before signing a version.
export type Proposing = {
  version: number;
  // Problems that stop signing, each said on the page.
  problems: string[];
  // The end and what may leave are chosen on the page: this browser does not have them, or the end has passed.
  choose: string | null;
  // Confirmed in the registry, but not in this browser: compared again before signing.
  compare: Asking[];
  // The addresses of who has not answered. They can still accept, for the version after.
  unanswered: string[];
  // The others in the version, in order, for what happens next.
  others: string[];
  body: VersionDoc | null;
  words: Words | null;
  // What it changes from the version before. Version 1 changes nothing.
  changes: Change[];
  nodes: string[];
};

export async function loadProposing(study: Study, now = new Date()): Promise<Proposing> {
  const id = study.summary.study_id;
  const draft = study.draft as unknown as SignedDraft;
  const problems: string[] = [];
  const [requests, invitations, { list, expired }] = await Promise.all([studies.joinRequests(id), studies.invitations(id), readSiteList()]);
  // The version names each node by the key it has in the list, so the list has to be one that still holds.
  if (expired) problems.push(new SiteListExpired(list).message);
  if ((await studyId(draft)) !== id) problems.push(VERSION_CHECK.draft);

  const open = requests.filter((r) => r.left_at === null);
  const waiting = open.filter((r) => !r.accepted);
  if (waiting.length) problems.push(SIGN_WORDS.toConfirm(waiting.map(personOf)));

  // Only a request confirmed in this browser goes in, checked by the digest worked out here.
  const kept = keptConfirmed.read(id);
  const withDigest = await Promise.all(open.filter((r) => r.accepted).map(async (r) => ({ r, mine: await digest(r.join_request) })));
  const here = withDigest
    .filter(({ mine }) => kept.some((c) => c.digest === mine))
    .sort((a, b) => kept.findIndex((c) => c.digest === a.mine) - kept.findIndex((c) => c.digest === b.mine))
    .map(({ r }) => r);
  const notHere = withDigest.filter(({ r }) => !here.includes(r)).map(({ r }) => r);
  const compare = await toCompare(notHere, id, invitations);
  for (const person of compare) problems.push(SIGN_WORDS.notConfirmedHere(person.name));

  const plan = keptPlan.read(id);
  const unanswered = [...invitations.filter((i) => i.state === 'sent' || i.state === 'not_sent').map((i) => i.email ?? 'An address that was deleted'), ...(plan?.emails ?? [])];
  const nodes = draft.nodes.map((n) => n.node);
  let body: VersionDoc | null = null;
  let words: Words | null = null;
  const choose = !plan ? SIGN_WORDS.noPlan : Date.parse(plan.ends_at) <= now.getTime() ? SIGN_WORDS.ended(plan.ends_at) : null;
  if (choose) problems.push(choose);
  // Until then there is nothing to read or sign.
  if (plan && !choose) {
    try {
      const keys = await nodeKeys(nodes, list.nodes);
      body = versionBody({ id, draft, plan, people: here.map((r) => r.join_request), keys });
      words = versionWords(body, keys, titlesOf(list));
    } catch (error) {
      if (!(error instanceof VersionProblem || error instanceof UnreadField)) throw error;
      problems.push(error.message);
      body = null;
    }
  }
  return { version: 1, problems, choose, compare, unanswered, others: here.map(personOf), body, words, changes: [], nodes };
}

// The end a study has now: an earlier one set since holds until the next version, which keeps it
// unless another day is chosen. The registry writes the same moment in another way than the version
// does, and the same end is not a change, so it stays as every member signed it.
export function heldEnd(study: Study): string {
  const own = docOf(latest(study.view)!).ends_at;
  const held = study.facts.endsAt;
  return held === null || Date.parse(held) === Date.parse(own) ? own : iso(new Date(held));
}
export function endPassed(ends: string, edits: Edits, now: Date): string | null {
  if (Date.parse(ends) > now.getTime()) return null;
  return edits.ends ? SIGN_WORDS.passed : SIGN_WORDS.over(ends);
}

type VersionMember = VersionDoc['members'][number];
const docOf = (version: StoredVersion) => version.study_version as unknown as VersionDoc & { signature: MemberSignature };
const nameOf = (m: VersionMember) => (m.ls_aai_id && m.binding_token ? personName({ ls_aai_id: m.ls_aai_id, binding_token: m.binding_token }) : m.member);

// How each member of a version stands in the registry now. One with no request there any more left the
// study, and one whose request has other keys made new ones since.
export type Standing = 'in' | 'new keys, confirmed' | 'new keys' | 'left';
export function standingOf(m: VersionMember, requests: StoredJoinRequest[]): { standing: Standing; request?: StoredJoinRequest } {
  const open = requests.filter((r) => r.left_at === null);
  const own = open.find((r) => (m.ls_aai_id === undefined ? r.join_request.result_key === m.result_key : r.join_request.ls_aai_id === m.ls_aai_id));
  if (!own) return { standing: 'left' };
  const same = m.signing_key === undefined || sameKeys(m as Keys, { signingKey: own.join_request.signing_key as MemberKey, resultKey: own.join_request.result_key });
  if (same && own.accepted) return { standing: 'in', request: own };
  return { standing: own.accepted ? 'new keys, confirmed' : 'new keys', request: own };
}

// What the next version is made from, besides the last one: who asked to be in the study, and the nodes.
export type NextFacts = { requests: StoredJoinRequest[]; people: People; sites: ReadList };
export async function readNext(id: string): Promise<NextFacts> {
  const [requests, invitations, sites] = await Promise.all([studies.joinRequests(id), studies.invitations(id), readSiteList()]);
  return { requests, people: await peopleFrom(requests, invitations, id), sites };
}

// The next version of a study that has one: the last one, with who was confirmed since, without who
// left or goes out, and with the end and the data chosen on the page.
export async function makeNext(study: Study, { requests, people, sites: { list, expired } }: NextFacts, edits: Edits, now = new Date()): Promise<Proposing> {
  const id = study.summary.study_id;
  const draft = study.draft as unknown as SignedDraft;
  const last = latest(study.view);
  if (!last) throw new Error(SIGN_WORDS.noPlan);
  const before = docOf(last);
  const problems: string[] = [];
  if (expired) problems.push(new SiteListExpired(list).message);
  if ((await studyId(draft)) !== id) problems.push(VERSION_CHECK.draft);
  // The new one names the one before by its digest, so it has to be one this person signed.
  const digestBefore = await versionDigest(before);
  if (digestBefore !== last.digest) problems.push(VERSION_CHECK.study);
  else if (!(await verifyMember(draft.proposer.signing_key, before))) problems.push(VERSION_CHECK.signature);

  const others = before.members.filter((m) => m.member !== before.proposer).map((m) => ({ m, ...standingOf(m, requests) }));
  const staying = others.filter(({ m, standing }) => standing !== 'left' && !edits.out.includes(m.member));
  const unconfirmed = staying.filter(({ standing }) => standing === 'new keys').map(({ request }) => personOf(request!));
  if (unconfirmed.length) problems.push(SIGN_WORDS.newKeys(unconfirmed));

  // Whoever is in the last version was confirmed before it was signed. Anyone else, and any new keys,
  // go in only once confirmed in this browser.
  const known = new Set(others.filter(({ standing }) => standing === 'in').map(({ request }) => request!.digest));
  const kept = keptConfirmed.read(id);
  const since = await Promise.all(requests.filter((r) => r.left_at === null && r.accepted && !known.has(r.digest)).map(async (r) => ({ r, mine: await digest(r.join_request) })));
  const here = since
    .filter(({ mine }) => kept.some((c) => c.digest === mine))
    .sort((a, b) => kept.findIndex((c) => c.digest === a.mine) - kept.findIndex((c) => c.digest === b.mine))
    .map(({ r }) => r);
  const compare = await toCompare(since.filter(({ r }) => !here.includes(r)).map(({ r }) => r), id, people.invitations);
  for (const person of compare) problems.push(SIGN_WORDS.notConfirmedHere(person.name));

  const ends = edits.ends ? endsAt(edits.ends) : heldEnd(study);
  const passed = endPassed(ends, edits, now);
  if (passed) problems.push(passed);

  // In the order of the list of nodes, as in the draft. A node that is no longer in the list has no key
  // to be named by, so it cannot stay.
  const data = edits.data
    ? list.nodes.flatMap((n) => {
        const ids = edits.data![n.node] ?? [];
        return ids.length ? [{ node: n.node, datasets: ids }] : [];
      })
    : before.nodes.filter((n) => list.nodes.some((l) => l.node === n.node));
  let body: VersionDoc | null = null;
  let words: Words | null = null;
  let changes: Change[] = [];
  const titles = titlesOf(list);
  try {
    const keys = await nodeKeys(data.map((n) => n.node), list.nodes);
    const used = (study.view?.versions ?? []).flatMap((v) => docOf(v).members.map((m) => m.member));
    const out = others.filter(({ m, standing }) => standing === 'left' || edits.out.includes(m.member)).map(({ m }) => m.member);
    body = nextBody({ before, digest: digestBefore, used, people: here.map((r) => r.join_request as Keys), out, endsAt: ends, data, keys });
    words = versionWords(body, keys, titles);
    changes = versionChanges(before, body, nameOf, titles);
    if (!changes.length) problems.push(SIGN_WORDS.nothing);
  } catch (error) {
    if (!(error instanceof VersionProblem || error instanceof UnreadField)) throw error;
    problems.push(error.message);
    body = null;
    words = null;
    changes = [];
  }
  const signers = (body?.members ?? []).filter((m) => m.member !== before.proposer).map(nameOf);
  return { version: before.version + 1, problems, choose: null, compare, unanswered: [], others: signers, body, words, changes, nodes: data.map((n) => n.node) };
}

const personOf = (r: StoredJoinRequest) => personName(r.join_request as { ls_aai_id: string; binding_token: string });

// After comparing the key code again: the request is kept as confirmed here, by its own digest.
export async function confirmHere(id: string, person: Asking): Promise<void> {
  if (person.problem) throw new Error(person.problem);
  keptConfirmed.add(id, await digest(person.request.join_request), new Date());
}

async function myKeys() {
  const keys = await currentKeys();
  return keys && { signingKey: keys.signingKey, resultKey: keys.resultKey };
}

async function signAcceptance(id: string, version: number, versionDigestText: string, member: string): Promise<Acceptance> {
  const kept = keptSigned.read(id);
  if (kept.acceptance && kept.acceptance.digest === versionDigestText && kept.acceptance.member === member) return kept.acceptance;
  const acceptance = (await sign(acceptanceBody(id, version, versionDigestText, member, new Date()))) as Acceptance;
  keptSigned.write(id, { ...keptSigned.read(id), acceptance });
  return acceptance;
}

// After a refusal the next try signs again, because the same bytes would be refused again.
async function sendSigned<T>(id: string, send: () => Promise<T>): Promise<T> {
  try {
    return await send();
  } catch (error) {
    if (refused(error)) keptSigned.clear(id);
    throw error;
  }
}

// Signs the version and the acceptance before anything goes out, keeps both, then sends. Sending again
// sends the same bytes.
export async function signVersion(study: Study, proposing: Proposing): Promise<{ digest: string }> {
  const id = study.summary.study_id;
  const body = proposing.body;
  if (!body || proposing.problems.length) throw new Error(proposing.problems[0] ?? SIGN_WORDS.noPlan);
  const draft = study.draft as unknown as SignedDraft;
  if (!session()) throw new NeedsLogin();
  const mine = await myKeys();
  if (!mine || !sameKeys(draft.proposer, mine)) throw new Error(VERSION_CHECK.otherBrowser);

  const kept = keptSigned.read(id);
  let version = kept.version;
  if (!version || !sameDoc(version, body)) {
    version = (await sign(body)) as StudyVersion;
    keptSigned.write(id, { version });
  }
  const expected = await versionDigest(version);
  const acceptance = await signAcceptance(id, body.version, expected, body.proposer);

  const signed = version;
  const sent = await sendSigned(id, () => studies.addVersion(id, signed));
  if (sent.digest !== expected) throw new Error(SIGN_WORDS.notTheDigest);
  try {
    await sendSigned(id, () => studies.accept(id, body.version, acceptance));
  } catch (error) {
    throw new AcceptanceMissing(error);
  }
  keptSigned.clear(id);
  return { digest: expected };
}

const myAcceptance = (version: StoredVersion, member: string | null) => member !== null && accepted(version, member);

// What a member sees before signing, after the checks. What the version changes is only for whoever
// signed the one before: anyone else has all of it to read.
export type Joining = { check: VersionCheck; words: Words | null; wordsProblem: string | null; signed: boolean; changes: Change[] | null };

export async function loadJoining(study: Study, version: StoredVersion): Promise<Joining> {
  const sub = session()?.person.sub ?? '';
  const [{ list, expired }, mine] = await Promise.all([readSiteList(), myKeys()]);
  const before = study.view?.versions.find((v) => v.version === version.version - 1);
  const check = await checkVersion({ id: study.summary.study_id, stored: version as never, before: before as never, draft: study.draft as unknown as SignedDraft, sub, mine });
  const signedBefore = before && docOf(before).members.some((m) => m.ls_aai_id === sub && accepted(before, m.member));
  let words: Words | null = null;
  let wordsProblem: string | null = null;
  let changes: Change[] | null = null;
  // What the words say of each node's key is only true of a list that still holds.
  if (expired) return { check, words, wordsProblem: new SiteListExpired(list).message, signed: myAcceptance(version, check.member), changes };
  try {
    const doc = docOf(version);
    words = versionWords(doc, await nodeKeys(doc.nodes.map((n) => n.node), list.nodes), titlesOf(list));
    if (signedBefore && !check.problem) changes = versionChanges(docOf(before), doc, nameOf, titlesOf(list));
  } catch (error) {
    if (!(error instanceof UnreadField)) throw error;
    wordsProblem = error.message;
    words = null;
  }
  return { check, words, wordsProblem, signed: myAcceptance(version, check.member), changes };
}

// A member's acceptance, or the one of whoever created the study when it is missing. It is sent
// once: when the registry has it, nothing goes.
export async function acceptVersion(study: Study, version: StoredVersion, member: string): Promise<void> {
  if (myAcceptance(version, member)) return;
  const id = study.summary.study_id;
  const acceptance = await signAcceptance(id, version.version, version.digest, member);
  await sendSigned(id, () => studies.accept(id, version.version, acceptance));
  keptSigned.clear(id);
}

// Each workflow is approved again in a new version, and the nodes get it only when a member asks. What
// did not go stays in the study, where anyone in it can ask.
export async function askAgain(id: string, digests: string[]): Promise<string[]> {
  const left: string[] = [];
  for (const each of digests) {
    try {
      await studies.askWorkflow(id, each);
    } catch (error) {
      console.warn('A workflow was not sent to the nodes', error);
      left.push(each);
    }
  }
  return left;
}
