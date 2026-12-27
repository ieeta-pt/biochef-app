import { verifyNode } from './signed';

export type Decision = { decision_id?: number; decision: Record<string, unknown>; signature: string };
export type NodeState = 'pending' | 'approved' | 'refused' | 'withdrawn' | 'superseded';
export type AtNode = { node: string; state: NodeState; decisions: Decision[] };
export type ListedNode = { node: string; signing_key: string };

// What the studies registry says about a version or a workflow. A workflow is judged
// with the digest of the version it was added to.
export type Subject =
  | { kind: 'version'; digest: string; nodes: AtNode[] }
  | { kind: 'workflow'; digest: string; studyDigest: string; nodes: AtNode[] };

export type Standing = { node: string; state: NodeState | 'not verified'; signed: boolean };

async function good(subject: Subject, at: AtNode, listed: ListedNode | undefined, d: Decision): Promise<boolean> {
  if (!listed || d.decision.node !== at.node || d.decision.subject_hash !== subject.digest) return false;
  if (subject.kind === 'workflow' && d.decision.study_digest !== subject.studyDigest) return false;
  return verifyNode(listed.signing_key, d.decision, d.signature);
}

// A decision that does not check never counts as approved. A node that decided and has no
// decision that checks, or one that checks badly, shows as not verified.
export async function standing(subject: Subject, siteList: { nodes: ListedNode[] }): Promise<Standing[]> {
  const byName = new Map(siteList.nodes.map((node) => [node.node, node]));
  return Promise.all(subject.nodes.map(async (at) => {
    const listed = byName.get(at.node);
    const checked = await Promise.all(at.decisions.map((d) => good(subject, at, listed, d)));
    const signed = checked.length > 0 && checked.every(Boolean);
    const decided = at.state === 'approved' || at.state === 'refused';
    const state = signed || (!decided && checked.length === 0) ? at.state : 'not verified';
    return { node: at.node, state, signed };
  }));
}
