import { describe, expect, it } from 'vitest';
import { standing } from './decisions';
import type { AtNode, Subject } from './decisions';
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

  it('is not verified when one of two decisions does not check', async () => {
    const bad = { ...onVersion, signature: onWorkflow.signature };
    expect((await standing(version([at([onVersion, bad])]), list))[0].state).toBe('not verified');
  });
});
