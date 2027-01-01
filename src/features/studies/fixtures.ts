// Studies for the tests, made from the signed documents in core/signed/vectors.json.
import { beforeEach, vi } from 'vitest';
import type { AtNode, Decision } from '../../core/decisions';
import { base64url, canonical, digest, keysNonce, versionDigest } from '../../core/signed';
import V from '../../core/signed/vectors.json';
import type { StoredKeys } from '../../services/keys/store';
import type { ReadList, SiteList } from '../../services/siteList';
import type { Acceptance, StoredVersion, StoredWorkflow, StudySummary, StudyVersion, StudyView } from '../../services/studies';
import { forgetFeed } from '../../services/studiesFeed';

// The signed documents end on 30 June 2027, so the tests of the studies live in the January before it,
// whatever the day is.
beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-10T12:00:00Z') }));
// Each test reads its own studies: nothing read in the one before is given again.
beforeEach(() => forgetFeed());

export { V };
export const realList = (): ReadList => ({ list: JSON.parse(V.site_list.raw) as SiteList, expired: false });

export const summary = (change: Partial<StudySummary> = {}): StudySummary => ({
  study_id: V.study_id,
  goal: V.version.goal,
  role: 'member',
  name: 'Rare variants',
  starts_at: '2026-12-01T00:00:00Z',
  nodes: ['node-a'],
  proposer_name: 'Researcher A',
  latest_version: 1,
  // The registry writes the same moment in another way than the version does.
  ends_at: V.version.ends_at.replace('Z', '+00:00'),
  ...change,
});

export const version = (nodes: AtNode[], change: Partial<StoredVersion> = {}): StoredVersion => ({
  version: 1,
  digest: V.version_digest,
  stored_at: '2026-12-23T10:10:00Z',
  study_version: V.version as unknown as StoredVersion['study_version'],
  // Whoever proposed accepts the version too. Nothing checks the signature of an acceptance here.
  acceptances: [{ ...V.acceptance, member: 'm-01' }, V.acceptance] as unknown as StoredVersion['acceptances'],
  nodes,
  ...change,
});

export const view = (versions: StoredVersion[], change: Partial<StudyView> = {}): StudyView => ({
  study_id: V.study_id,
  role: 'member',
  draft: V.draft as unknown as StudyView['draft'],
  versions,
  workflows: [],
  end: null,
  statement: null,
  ...change,
});

// A node key made for the test, so the test can sign any decision a node could make.
export async function nodeKeys(names: string[]) {
  const pair = (await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify'])) as CryptoKeyPair;
  const spki = new Uint8Array(await crypto.subtle.exportKey('spki', pair.publicKey));
  const base = realList().list;
  const template = base.nodes[0];
  const list: ReadList = { list: { ...base, nodes: names.map((node) => ({ ...template, node, signing_key: btoa(String.fromCharCode(...spki)) })) }, expired: false };
  const sign = async (node: string, change: Record<string, unknown> = {}): Promise<Decision> => {
    const decision = { ...V.decisions[0].decision, node, ...change };
    return { decision, signature: base64url(new Uint8Array(await crypto.subtle.sign('Ed25519', pair.privateKey, canonical(decision)))) };
  };
  return { list, sign };
}

export const at = (node: string, state: AtNode['state'], decisions: Decision[] = []): AtNode => ({ node, state, decisions });

// The synthetic keys of a person of the vectors, as the browser keeps them.
type Person = typeof V.people.a;
export async function keptKeys(person: Person): Promise<StoredKeys> {
  const signingKey = person.signing_key as StoredKeys['signingKey'];
  return {
    person: `${V.issuer}#${person.sub}`,
    signing: await crypto.subtle.importKey('jwk', { ...person.signing_key, d: person.signing_private_d }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']),
    result: await crypto.subtle.importKey('jwk', person.result_private_jwk, { name: 'X25519' }, false, ['deriveBits']),
    signingKey,
    resultKey: person.result_key,
    nonce: await keysNonce(signingKey, person.result_key),
    madeAt: '2026-12-20T10:00:00Z',
    copySavedAt: null,
    broughtAt: null,
    bindingToken: person.binding_token,
  };
}

// The version that follows one, signed by whoever created the study, with what the test changes in it.
export async function versionAfter(before: StoredVersion, change: object = {}, stored: Partial<StoredVersion> = {}): Promise<StoredVersion> {
  const { signature: _signature, ...body } = before.study_version;
  const doc = { ...body, version: before.version + 1, previous_digest: before.digest, ...change };
  const { signing } = await keptKeys(V.people.a);
  const sig = base64url(new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, signing, canonical(doc))));
  const signed = { ...doc, signature: { alg: 'ES256', sig } } as unknown as StudyVersion;
  return { version: doc.version, digest: await versionDigest(signed as never), stored_at: '2027-01-09T10:00:00Z', study_version: signed, acceptances: [], nodes: signed.nodes.map((n) => at(n.node, 'pending')), ...stored };
}

// That a member accepted a version. Nothing checks its signature here.
export const acceptanceOf = (version: StoredVersion, member: string, when = '2027-01-09T10:05:00Z') =>
  ({ ...V.acceptance, version: version.version, digest: version.digest, member, at: when }) as unknown as Acceptance;

// A study in its second version, with what each node decided about each of the two, and about one
// workflow in each, as the registry keeps it.
type Said = AtNode['state'] | undefined;
export async function twoVersions(by: Record<string, { one?: Said; two?: Said; inOne?: Said; inTwo?: Said }>, { change = {}, asked = true, workflow = V.workflow as object, ends = V.version.ends_at }: { change?: object; asked?: boolean; workflow?: object; ends?: string } = {}) {
  const names = Object.keys(by);
  const { list, sign } = await nodeKeys(names);
  list.list.nodes = list.list.nodes.map((n) => ({ ...n, datasets: [{ id: `${n.node}-reads`, title: `Reads of ${n.node}`, data_type: 'VCF' }] })) as never;
  const own = await digest(workflow);
  const nodes = names.map((node) => ({ ...V.version.nodes[0], node, datasets: [`${node}-reads`] }));
  const blank = await versionAfter({ ...version([]), version: 0, digest: null as never }, { version: 1, nodes, ends_at: ends });
  const next = await versionAfter(blank, change);
  const action = { approved: 'approve', refused: 'refuse', withdrawn: 'withdraw', superseded: 'approve', pending: '' };
  const decide = (state: (b: (typeof by)[string]) => Said, subject: string, extra: object) =>
    Promise.all(names.map(async (node) => {
      const said = state(by[node]) ?? 'pending';
      return at(node, said, said === 'pending' ? [] : [await sign(node, { ...extra, node, subject_hash: subject, action: action[said] })]);
    }));
  const flow = async (number: number, study: string, state: (b: (typeof by)[string]) => Said, when: string | null): Promise<StoredWorkflow> => ({
    digest: own,
    study_version: number,
    withdrawn: false,
    workflow: workflow as never,
    about: { name: 'Counts', canvas: null },
    added_by: 'm-01',
    added_at: '2026-12-24T10:00:00Z',
    asked_at: when,
    nodes: await decide(state, own, { ...V.decisions[1].decision, study_digest: study }),
  });
  const one = { ...blank, acceptances: [acceptanceOf(blank, 'm-01'), acceptanceOf(blank, 'm-02')], nodes: await decide((b) => b.one ?? 'approved', blank.digest, {}) };
  const two = { ...next, acceptances: next.study_version.members.map((m) => acceptanceOf(next, m.member)), nodes: await decide((b) => b.two, next.digest, {}) };
  const workflows = [await flow(1, blank.digest, (b) => b.inOne ?? 'approved', '2026-12-24T10:00:00Z'), await flow(2, next.digest, (b) => b.inTwo, asked ? '2027-01-09T10:10:00Z' : null)];
  return { list, own, one, two, sign, view: view([one, two], { workflows }) };
}
