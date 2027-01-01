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

const SCHEMA = 'biochef.node-decision.v1';
const STATES: Record<string, NodeState> = { approve: 'approved', refuse: 'refused', withdraw: 'withdrawn' };

async function good(subject: Subject, at: AtNode, listed: ListedNode | undefined, d: Decision): Promise<boolean> {
  if (!listed || d.decision.schema !== SCHEMA) return false;
  if (d.decision.node !== at.node || d.decision.subject_hash !== subject.digest) return false;
  if (subject.kind === 'workflow' && d.decision.study_digest !== subject.studyDigest) return false;
  return verifyNode(listed.signing_key, d.decision, d.signature);
}

// What the last decision of the node says. With none, the node can only be waiting.
function decided(decisions: Decision[]): NodeState | undefined {
  if (decisions.length === 0) return 'pending';
  const time = (d: Decision) => Date.parse(String(d.decision.at));
  const { decision } = decisions.reduce((last, d) => (time(d) >= time(last) ? d : last));
  return decision.reason === 'superseded' ? 'superseded' : STATES[String(decision.action)];
}

// The registry says the state, but only the node signs it. When a decision does not check, or
// the state is not the one the node signed last, it shows as not verified and never counts.
export async function standing(subject: Subject, siteList: { nodes: ListedNode[] }): Promise<Standing[]> {
  const byName = new Map(siteList.nodes.map((node) => [node.node, node]));
  return Promise.all(subject.nodes.map(async (at) => {
    const listed = byName.get(at.node);
    const checked = await Promise.all(at.decisions.map((d) => good(subject, at, listed, d)));
    const verified = checked.every(Boolean) && decided(at.decisions) === at.state;
    return { node: at.node, state: verified ? at.state : 'not verified', signed: verified && checked.length > 0 };
  }));
}

// Every decision that checks, by node, and the nodes that have one that does not. For the history,
// where each decision counts by itself and not only the last.
export async function checkedDecisions(subject: Subject, siteList: { nodes: ListedNode[] }): Promise<{ node: string; decisions: Decision['decision'][]; bad: boolean }[]> {
  const byName = new Map(siteList.nodes.map((node) => [node.node, node]));
  return Promise.all(subject.nodes.map(async (at) => {
    const checked = await Promise.all(at.decisions.map((d) => good(subject, at, byName.get(at.node), d)));
    // A state the registry gives with nothing signed behind it is not verified either.
    return { node: at.node, decisions: at.decisions.filter((_, index) => checked[index]).map((d) => d.decision), bad: !checked.every(Boolean) || (at.state !== 'pending' && !at.decisions.length) };
  }));
}
