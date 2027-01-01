import { canonical, sha256, studyId, unsigned, verifyMember, versionDigest } from './signed';
import type { MemberKey, MemberSignature } from './signed';
import type { DraftBody, StudyPlan } from './studyDraft';
import { names } from './studyNews';
import type { VersionDoc } from './studyWords';

// Version 1 of a study, made from the signed draft, the people confirmed in this browser, and the
// end and what may leave chosen when the study was created.
export type Keys = { ls_aai_id: string; signing_key: MemberKey; result_key: string; binding_token: string };
export type SignedDraft = DraftBody & { proposer: Keys; signature: MemberSignature };
// The digest of the list key of each node, as `sha256:` of its `age1…` text.
export type NodeKeys = Record<string, string | undefined>;

export const VERSION_CHECK = {
  draft: 'The draft the registry sent is not the one this study was made from.',
  signature: 'This version is not signed with the key of whoever created the study.',
  study: 'This version is for another study, or it is not the one the registry stores.',
  author: 'It says that someone else created the study.',
  notIn: 'You are not in this version.',
  otherBrowser: 'Your keys for this study are in another browser. Bring them from your copy.',
  changed: 'It is not the draft you accepted.',
  follows: 'It does not follow the version before it that the registry keeps.',
};

export const nodeKey = (ageKey: string) => sha256(new TextEncoder().encode(ageKey));

export async function nodeKeys(nodes: string[], listed: { node: string; encryption_key: string }[]): Promise<NodeKeys> {
  const out: NodeKeys = {};
  for (const node of nodes) {
    const found = listed.find((n) => n.node === node);
    out[node] = found ? await nodeKey(found.encryption_key) : undefined;
  }
  return out;
}

export const memberOf = (member: string, keys: Keys) => ({
  member,
  ls_aai_id: keys.ls_aai_id,
  signing_key: keys.signing_key,
  result_key: keys.result_key,
  binding_token: keys.binding_token,
});

export class VersionProblem extends Error {}

// Whoever proposed is m-01, and the others follow in the order they were confirmed.
export function versionBody({ id, draft, plan, people, keys }: { id: string; draft: SignedDraft; plan: StudyPlan; people: Keys[]; keys: NodeKeys }): VersionDoc {
  const missing = draft.nodes.filter((n) => !keys[n.node]).map((n) => n.node);
  if (missing.length) {
    throw new VersionProblem(`${names(missing)} ${missing.length === 1 ? 'is' : 'are'} no longer in the list of nodes, so version 1 cannot ask ${missing.length === 1 ? 'it' : 'them'} to take part. Start over from this draft with other data.`);
  }
  return {
    study_id: id,
    version: 1,
    previous_digest: null,
    ...(draft.name ? { name: draft.name } : {}),
    goal: draft.goal,
    ...(draft.starts_at ? { starts_at: draft.starts_at } : {}),
    members: [memberOf('m-01', draft.proposer), ...people.map((p, index) => memberOf(`m-${String(index + 2).padStart(2, '0')}`, p))],
    nodes: draft.nodes.map((n) => ({ node: n.node, encryption_key: keys[n.node]!, datasets: [...n.datasets] })),
    output_rules: { ...plan.output_rules, types: [...plan.output_rules.types] },
    result_recipients: 'submitter',
    ends_at: plan.ends_at,
    proposer: 'm-01',
  };
}

export const iso = (at: Date) => at.toISOString().replace(/\.\d{3}Z$/, 'Z');

export function acceptanceBody(id: string, version: number, digest: string, member: string, at: Date) {
  return { study_id: id, version, digest, member, sealed_tokens: {}, licenses: {}, at: iso(at) };
}

export const sameDoc = (a: object, b: object) => {
  const x = canonical(unsigned(a as { signature?: unknown }));
  const y = canonical(unsigned(b as { signature?: unknown }));
  return x.length === y.length && x.every((byte, index) => byte === y[index]);
};

const sameKey = (a: MemberKey, b: MemberKey) => a.kty === b.kty && a.crv === b.crv && a.x === b.x && a.y === b.y;
export const sameKeys = (a: Pick<Keys, 'signing_key' | 'result_key'>, b: { signingKey: MemberKey; resultKey: string }) =>
  sameKey(a.signing_key, b.signingKey) && a.result_key === b.resultKey;

// What changed in the nodes, the data and the goal between the draft accepted and this version.
export function changes(draft: Pick<DraftBody, 'goal' | 'nodes'>, version: Pick<VersionDoc, 'goal' | 'nodes'>): string[] {
  const out: string[] = [];
  if (draft.goal !== version.goal) out.push(`What it is for was “${draft.goal}”, and is now “${version.goal}”.`);
  for (const n of draft.nodes) {
    const now = version.nodes.find((v) => v.node === n.node);
    if (!now) out.push(`${n.node} is no longer in it.`);
    else if ([...n.datasets].sort().join('\n') !== [...now.datasets].sort().join('\n')) {
      out.push(`The data of ${n.node} was ${names(n.datasets) || 'none'}, and is now ${names(now.datasets) || 'none'}.`);
    }
  }
  for (const v of version.nodes) if (!draft.nodes.some((n) => n.node === v.node)) out.push(`${v.node} was added.`);
  return out;
}

export type VersionCheck = { problem: string | null; changes: string[]; otherBrowser: boolean; member: string | null };
type Stored = { digest: string; study_version: VersionDoc & { signature?: MemberSignature } };

// A later version names the one before by its digest, and the same person signed both. What it changes
// is said from that one, so it has to be the one it follows.
async function follows(version: VersionDoc, before: Stored | undefined, key: MemberKey): Promise<boolean> {
  if (version.version === 1) return !version.previous_digest;
  if (!before || before.study_version.version !== version.version - 1) return false;
  return (await versionDigest(before.study_version)) === version.previous_digest && verifyMember(key, before.study_version);
}

// The checks before a member is shown a version to sign. The first that fails is the answer.
export async function checkVersion({
  id,
  stored,
  before,
  draft,
  sub,
  mine,
}: {
  id: string;
  stored: Stored;
  // The version before it, when it is not the first.
  before?: Stored;
  draft: SignedDraft;
  sub: string;
  mine: { signingKey: MemberKey; resultKey: string } | null;
}): Promise<VersionCheck> {
  const fail = (problem: string, more: Partial<VersionCheck> = {}): VersionCheck => ({ problem, changes: [], otherBrowser: false, member: null, ...more });
  const version = stored.study_version;
  if ((await studyId(draft)) !== id) return fail(VERSION_CHECK.draft);
  if (!(await verifyMember(draft.proposer.signing_key, version))) return fail(VERSION_CHECK.signature);
  if (version.study_id !== id || (await versionDigest(version)) !== stored.digest) return fail(VERSION_CHECK.study);
  const author = version.members.find((m) => m.member === version.proposer);
  if (!author?.signing_key || !sameKeys(author as Keys, { signingKey: draft.proposer.signing_key, resultKey: draft.proposer.result_key })) return fail(VERSION_CHECK.author);
  if (!(await follows(version, before, draft.proposer.signing_key))) return fail(VERSION_CHECK.follows);
  const me = version.members.find((m) => m.ls_aai_id === sub);
  if (!me) return fail(VERSION_CHECK.notIn);
  if (!mine || !me.signing_key || !sameKeys(me as Keys, mine)) return fail(VERSION_CHECK.otherBrowser, { otherBrowser: true, member: me.member });
  const changed = changes(draft, version);
  // Version 1 is of the draft each one accepted. A later one can change it, and says so.
  if (changed.length && version.version === 1) return fail(VERSION_CHECK.changed, { changes: changed, member: me.member });
  return { problem: null, changes: changed, otherBrowser: false, member: me.member };
}
