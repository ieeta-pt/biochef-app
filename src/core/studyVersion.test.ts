import { describe, expect, it } from 'vitest';
import { base64url, canonical, studyId, unsigned, versionDigest } from './signed';
import type { MemberKey } from './signed';
import V from './signed/vectors.json';
import { changes, checkVersion, nodeKey, nodeKeys, VERSION_CHECK, versionBody } from './studyVersion';
import type { Keys, SignedDraft } from './studyVersion';
import type { VersionDoc } from './studyWords';

// Keys made for the test, so it can sign a draft and a version that differ from it.
async function signer() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const jwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
  const key: MemberKey = { kty: 'EC', crv: 'P-256', x: jwk.x!, y: jwk.y! };
  const sign = async <T extends object>(doc: T) => {
    const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pair.privateKey, canonical(unsigned(doc as T & { signature?: unknown }))));
    return { ...doc, signature: { alg: 'ES256' as const, sig: base64url(sig) } };
  };
  return { key, sign };
}

const PLAN = { ends_at: '2027-06-30T23:59:59Z', output_rules: V.version.output_rules, emails: [] };

async function study() {
  const a = await signer();
  const proposer: Keys = { ls_aai_id: 'a@example.org', signing_key: a.key, result_key: V.people.a.result_key, binding_token: V.people.a.binding_token };
  const draft = (await a.sign({ schema: 'biochef.study-draft.v1' as const, goal: 'Count reads.', nodes: [{ node: 'node-a', datasets: ['node-a-reads'] }], proposer, created_at: '2026-12-28T10:00:00Z' })) as SignedDraft;
  const id = await studyId(draft);
  const member: Keys = { ls_aai_id: 'b@example.org', signing_key: V.people.b.signing_key as MemberKey, result_key: V.people.b.result_key, binding_token: V.people.b.binding_token };
  const keys = { 'node-a': `sha256:${'5'.repeat(64)}` };
  const body = versionBody({ id, draft, plan: PLAN, people: [member], keys });
  const signed = (await a.sign(body)) as VersionDoc & { signature: { alg: 'ES256'; sig: string } };
  const stored = { digest: await versionDigest(signed), study_version: signed };
  const mine = { signingKey: member.signing_key, resultKey: member.result_key };
  return { a, id, draft, body, stored, mine };
}

describe('the version and the four checks', () => {
  it('names each node with the digest of the key it has in the list of nodes', async () => {
    const listed = JSON.parse(V.site_list.raw).nodes;
    expect(await nodeKey(listed[0].encryption_key)).toBe(V.version.nodes[0].encryption_key);
    expect(await nodeKeys(['node-a', 'node-z'], listed)).toEqual({ 'node-a': V.version.nodes[0].encryption_key, 'node-z': undefined });
  });

  it('does not make a version that asks a node no longer in the list', async () => {
    const { draft, id } = await study();
    expect(() => versionBody({ id, draft, plan: PLAN, people: [], keys: {} })).toThrow('node-a is no longer in the list of nodes');
  });

  it('passes all four for the version whoever proposed signed', async () => {
    const { id, draft, stored, mine } = await study();
    expect(await checkVersion({ id, stored, draft, sub: 'b@example.org', mine })).toEqual({ problem: null, changes: [], otherBrowser: false, member: 'm-02' });
  });

  it('1. stops a version signed with another key than the one of the draft', async () => {
    const { id, draft, body, mine } = await study();
    const other = await signer();
    const forged = await other.sign(body);
    expect((await checkVersion({ id, stored: { digest: await versionDigest(forged), study_version: forged }, draft, sub: 'b@example.org', mine })).problem).toBe(VERSION_CHECK.signature);
  });

  it('2. stops a version of another study, or with another digest than the registry says', async () => {
    const { a, id, draft, body, stored, mine } = await study();
    const elsewhere = await a.sign({ ...body, study_id: `sha256:${'6'.repeat(64)}` });
    expect((await checkVersion({ id, stored: { digest: await versionDigest(elsewhere), study_version: elsewhere }, draft, sub: 'b@example.org', mine })).problem).toBe(VERSION_CHECK.study);
    expect((await checkVersion({ id, stored: { ...stored, digest: `sha256:${'7'.repeat(64)}` }, draft, sub: 'b@example.org', mine })).problem).toBe(VERSION_CHECK.study);
    expect((await checkVersion({ id: `sha256:${'8'.repeat(64)}`, stored, draft, sub: 'b@example.org', mine })).problem).toBe(VERSION_CHECK.draft);
  });

  it('3. stops when the person is not in it, or not with the keys of this browser', async () => {
    const { id, draft, stored, mine } = await study();
    expect((await checkVersion({ id, stored, draft, sub: 'c@example.org', mine })).problem).toBe(VERSION_CHECK.notIn);
    expect(await checkVersion({ id, stored, draft, sub: 'b@example.org', mine: null })).toMatchObject({ problem: VERSION_CHECK.otherBrowser, otherBrowser: true });
    const other = { ...mine, resultKey: V.people.a.result_key };
    expect((await checkVersion({ id, stored, draft, sub: 'b@example.org', mine: other })).problem).toBe(VERSION_CHECK.otherBrowser);
  });

  it('4. stops when the nodes, the data or the goal are not those of the draft, and says what changed', async () => {
    const { a, id, draft, body, mine } = await study();
    const moved = await a.sign({ ...body, goal: 'Count variants.', nodes: [{ ...body.nodes[0], datasets: ['node-a-variants'] }, { node: 'node-b', encryption_key: body.nodes[0].encryption_key, datasets: ['node-b-reads'] }] });
    const result = await checkVersion({ id, stored: { digest: await versionDigest(moved), study_version: moved }, draft, sub: 'b@example.org', mine });
    expect(result.problem).toBe(VERSION_CHECK.changed);
    expect(result.changes).toEqual([
      'What it is for was “Count reads.”, and is now “Count variants.”.',
      'The data of node-a was node-a-reads, and is now node-a-variants.',
      'node-b was added.',
    ]);
    expect(changes(draft, { goal: draft.goal, nodes: [] })).toEqual(['node-a is no longer in it.']);
  });

  it('5. stops a later version that does not follow the one the registry keeps', async () => {
    const { a, id, draft, body, stored, mine } = await study();
    const make = async (change: Partial<VersionDoc>) => {
      const signed = await a.sign({ ...body, version: 2, previous_digest: stored.digest, ends_at: '2027-09-30T23:59:59Z', ...change });
      return { digest: await versionDigest(signed), study_version: signed };
    };
    const second = await make({});
    const check = async (one: typeof stored, before?: typeof stored) => (await checkVersion({ id, stored: one, before, draft, sub: 'b@example.org', mine })).problem;
    expect(await check(second, stored)).toBeNull();
    expect(await check(second)).toBe(VERSION_CHECK.follows);
    expect(await check(await make({ previous_digest: `sha256:${'9'.repeat(64)}` }), stored)).toBe(VERSION_CHECK.follows);
    expect(await check(await make({ version: 3 }), stored)).toBe(VERSION_CHECK.follows);
    // The registry shows another one before it, which nobody signed.
    const forged = { ...stored, study_version: { ...stored.study_version, ends_at: '2027-08-30T23:59:59Z' } };
    const over = await make({ previous_digest: await versionDigest(forged.study_version) });
    expect(await check(over, forged)).toBe(VERSION_CHECK.follows);
    // And version 1 comes after nothing.
    const first = await a.sign({ ...body, previous_digest: `sha256:${'9'.repeat(64)}` });
    expect(await check({ digest: await versionDigest(first), study_version: first })).toBe(VERSION_CHECK.follows);
  });

  it('lets a later version change what the draft said, and says it', async () => {
    const { a, id, draft, body, stored, mine } = await study();
    const signed = await a.sign({ ...body, version: 2, previous_digest: stored.digest, nodes: [...body.nodes, { node: 'node-b', encryption_key: body.nodes[0].encryption_key, datasets: ['node-b-reads'] }] });
    const check = await checkVersion({ id, stored: { digest: await versionDigest(signed), study_version: signed }, before: stored, draft, sub: 'b@example.org', mine });
    expect(check).toEqual({ problem: null, changes: ['node-b was added.'], otherBrowser: false, member: 'm-02' });
  });
});
