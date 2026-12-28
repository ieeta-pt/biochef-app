import { digest, studyId, versionDigest } from '../../core/signed';
import { longDay, names } from '../../core/studyNews';
import { acceptanceBody, checkVersion, nodeKeys, sameDoc, sameKeys, VERSION_CHECK, VersionProblem, versionBody } from '../../core/studyVersion';
import type { SignedDraft, VersionCheck } from '../../core/studyVersion';
import { UnreadField, versionWords } from '../../core/studyWords';
import type { VersionDoc, Words } from '../../core/studyWords';
import { ApiError, NeedsLogin, refused } from '../../services/http';
import { currentKeys, sign } from '../../services/keys';
import { session } from '../../services/login/login';
import { readSiteList, SiteListExpired } from '../../services/siteList';
import type { SiteList } from '../../services/siteList';
import { studies } from '../../services/studies';
import type { Acceptance, StoredJoinRequest, StoredVersion, StudyVersion } from '../../services/studies';
import { keptConfirmed, keptPlan, keptSigned } from '../../services/studies/kept';
import { toCompare } from './people';
import type { Asking } from './people';
import { accepted, personName } from './study';
import type { Study } from './study';

export const SIGN_WORDS = {
  both: 'You sign the version, and that you accept it.',
  noPlan: 'This browser does not have the end and what may leave that you chose when you created the study. Choose them again.',
  notTheDigest:
    'The studies registry gave back another digest than the one of the version you signed, so BioChef stopped here. Your acceptance was not sent. Try again later, and tell whoever runs BioChef if it happens again.',
  acceptanceMissing: 'Your acceptance is missing',
  closed: 'Once version 1 is signed, nobody else joins this study in this editor.',
  notConfirmedHere: (name: string) => `You did not confirm ${name} in this browser. Compare their key code before you sign.`,
  unanswered: (who: string[]) =>
    `${names(who)} ${who.length === 1 ? 'has' : 'have'} not answered yet. Without them, they are not in the study.`,
  ended: (day: string) => `The end you chose, ${longDay(day)}, has passed. Choose a later one.`,
  answered: (who: string) => `${who} accepted in the meantime. Confirm or refuse them in People, and then sign.`,
  toConfirm: (who: string[]) => `Confirm or refuse ${names(who)} first.`,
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

// What whoever created the study sees before signing version 1.
export type Proposing = {
  // Problems that stop signing, each said on the page.
  problems: string[];
  // The end and what may leave are chosen on the page: this browser does not have them, or the end has passed.
  choose: string | null;
  // Confirmed in the registry, but not in this browser: compared again before signing.
  compare: Asking[];
  // Invitations and addresses nobody answered, canceled when version 1 is signed.
  unanswered: { email: string; invitation: string | null }[];
  // The others in the version, in order, for what happens next.
  others: string[];
  body: VersionDoc | null;
  words: Words | null;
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
  const unanswered = [
    ...invitations.filter((i) => i.state === 'sent' || i.state === 'not_sent').map((i) => ({ email: i.email ?? 'An address that was deleted', invitation: i.invitation_id })),
    ...(plan?.emails ?? []).map((email) => ({ email, invitation: null })),
  ];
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
  return { problems, choose, compare, unanswered, others: here.map(personOf), body, words, nodes };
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

// Signs the version and the acceptance before anything goes out, keeps both, cancels the
// invitations nobody answered, then sends. Sending again sends the same bytes.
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
  const acceptance = await signAcceptance(id, 1, expected, 'm-01');

  for (const { invitation, email } of proposing.unanswered) {
    if (!invitation) continue;
    await studies.cancelInvitation(id, invitation).catch((error: unknown) => {
      throw error instanceof ApiError && error.status === 409 ? new Error(SIGN_WORDS.answered(email)) : error;
    });
  }
  const plan = keptPlan.read(id);
  if (plan?.emails.length) keptPlan.write(id, { ...plan, emails: [] });

  const signed = version;
  const sent = await sendSigned(id, () => studies.addVersion(id, signed));
  if (sent.digest !== expected) throw new Error(SIGN_WORDS.notTheDigest);
  try {
    await sendSigned(id, () => studies.accept(id, 1, acceptance));
  } catch (error) {
    throw new AcceptanceMissing(error);
  }
  keptSigned.clear(id);
  return { digest: expected };
}

const myAcceptance = (version: StoredVersion, member: string | null) => member !== null && accepted(version, member);

// What a member sees before signing, after the four checks.
export type Joining = { check: VersionCheck; words: Words | null; wordsProblem: string | null; signed: boolean };

export async function loadJoining(study: Study, version: StoredVersion): Promise<Joining> {
  const sub = session()?.person.sub ?? '';
  const [{ list, expired }, mine] = await Promise.all([readSiteList(), myKeys()]);
  const check = await checkVersion({ id: study.summary.study_id, stored: version as never, draft: study.draft as unknown as SignedDraft, sub, mine });
  let words: Words | null = null;
  let wordsProblem: string | null = null;
  // What the words say of each node's key is only true of a list that still holds.
  if (expired) return { check, words, wordsProblem: new SiteListExpired(list).message, signed: myAcceptance(version, check.member) };
  try {
    const doc = version.study_version as unknown as VersionDoc;
    words = versionWords(doc, await nodeKeys(doc.nodes.map((n) => n.node), list.nodes), titlesOf(list));
  } catch (error) {
    if (!(error instanceof UnreadField)) throw error;
    wordsProblem = error.message;
  }
  return { check, words, wordsProblem, signed: myAcceptance(version, check.member) };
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
