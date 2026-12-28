// Studies for the tests, made from the signed documents in core/signed/vectors.json.
import { beforeEach, vi } from 'vitest';
import type { AtNode, Decision } from '../../core/decisions';
import { base64url, canonical } from '../../core/signed';
import V from '../../core/signed/vectors.json';
import type { ReadList, SiteList } from '../../services/siteList';
import type { StoredVersion, StudySummary, StudyView } from '../../services/studies';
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
  ends_at: V.version.ends_at,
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
