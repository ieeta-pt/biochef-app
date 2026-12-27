import { beforeAll, describe, expect, it } from 'vitest';
import { standing } from './decisions';
import type { AtNode, Subject } from './decisions';
import { base64url, canonical } from './signed';
import V from './signed/vectors.json';

const list = JSON.parse(V.site_list.raw);
const [onVersion, onWorkflow] = V.decisions;
const version = (nodes: AtNode[]): Subject => ({ kind: 'version', digest: V.version_digest, nodes });
const workflow = (nodes: AtNode[], studyDigest = V.version_digest): Subject => ({ kind: 'workflow', digest: V.workflow_digest, studyDigest, nodes });
const at = (decisions: AtNode['decisions'], state: AtNode['state'] = 'approved', node = 'node-a'): AtNode => ({ node, state, decisions });

describe('standing', () => {
  it('counts a good decision on the version and on the workflow', async () => {
    expect(await standing(version([at([onVersion])]), list)).toEqual([{ node: 'node-a', state: 'approved', signed: true }]);
    expect(await standing(workflow([at([onWorkflow])]), list)).toEqual([{ node: 'node-a', state: 'approved', signed: true }]);
  });

  it('does not count a decision signed by another node', async () => {
    const other = { ...list, nodes: [{ ...list.nodes[0], signing_key: V.site_list.public_key_spki }] };
    expect(await standing(version([at([onVersion])]), other)).toEqual([{ node: 'node-a', state: 'not verified', signed: false }]);
  });

  it('does not count a decision that names another node', async () => {
    const named = { ...list, nodes: [{ ...list.nodes[0], node: 'node-b' }] };
    expect(await standing(version([at([onVersion], 'approved', 'node-b')]), named)).toEqual([{ node: 'node-b', state: 'not verified', signed: false }]);
  });

  it('does not count a decision on another version', async () => {
    const other: Subject = { kind: 'version', digest: V.workflow_digest, nodes: [at([onVersion])] };
    expect((await standing(other, list))[0]).toEqual({ node: 'node-a', state: 'not verified', signed: false });
  });

  it('does not count a workflow decision that has the digest of another study', async () => {
    expect((await standing(workflow([at([onWorkflow])], V.workflow_digest), list))[0].state).toBe('not verified');
  });

  it('does not count a node that is not on the site list, or an approval with no decision', async () => {
    expect((await standing(version([at([onVersion], 'approved', 'node-z')]), list))[0].state).toBe('not verified');
    expect((await standing(version([at([])]), list))[0].state).toBe('not verified');
  });

  it('shows a node that has not decided as it is', async () => {
    expect(await standing(version([at([], 'pending')]), list)).toEqual([{ node: 'node-a', state: 'pending', signed: false }]);
  });

  describe('with what the node signed', () => {
    let nodes: { node: string; signing_key: string }[];
    let signs: (decision: Record<string, unknown>) => Promise<AtNode['decisions'][number]>;
    beforeAll(async () => {
      const pair = (await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify'])) as CryptoKeyPair;
      const spki = new Uint8Array(await crypto.subtle.exportKey('spki', pair.publicKey));
      nodes = [{ node: 'node-a', signing_key: btoa(String.fromCharCode(...spki)) }];
      signs = async (change) => {
        const decision = { ...onVersion.decision, ...change };
        return { decision, signature: base64url(new Uint8Array(await crypto.subtle.sign('Ed25519', pair.privateKey, canonical(decision)))) };
      };
    });
    const state = async (decisions: AtNode['decisions'], says: AtNode['state']) => (await standing(version([at(decisions, says)]), { nodes }))[0].state;

    it('does not believe an approval when the node signed a refusal', async () => {
      const refusal = await signs({ action: 'refuse', dac_confirmed: null });
      expect(await state([refusal], 'refused')).toBe('refused');
      expect(await state([refusal], 'approved')).toBe('not verified');
    });

    it('goes by the last decision, whatever the order they came in', async () => {
      const approval = await signs({ at: '2026-12-23T11:00:00Z' });
      const takenBack = await signs({ at: '2026-12-24T09:00:00+01:00', action: 'withdraw', dac_confirmed: null });
      expect(await state([approval, takenBack], 'withdrawn')).toBe('withdrawn');
      expect(await state([takenBack, approval], 'withdrawn')).toBe('withdrawn');
      expect(await state([approval, takenBack], 'approved')).toBe('not verified');
      const newer = await signs({ at: '2026-12-25T09:00:00Z', action: 'withdraw', dac_confirmed: null, reason: 'superseded' });
      expect(await state([approval, newer], 'superseded')).toBe('superseded');
      expect(await state([approval, newer], 'withdrawn')).toBe('not verified');
    });

    it('takes only a decision, and not something else the node signed', async () => {
      expect(await state([await signs({ schema: 'biochef.node-refusal.v1' })], 'approved')).toBe('not verified');
    });
  });

  it('has no other state than pending without a decision, and no pending with one', async () => {
    for (const says of ['approved', 'refused', 'withdrawn', 'superseded'] as const) {
      expect((await standing(version([at([], says)]), list))[0].state).toBe('not verified');
    }
    expect((await standing(version([at([onVersion], 'pending')]), list))[0].state).toBe('not verified');
  });

  it('is not verified when one of two decisions does not check', async () => {
    const bad = { ...onVersion, signature: onWorkflow.signature };
    expect((await standing(version([at([onVersion, bad])]), list))[0].state).toBe('not verified');
  });
});
