import { standing } from './decisions';
import type { AtNode, Decision, ListedNode, NodeState } from './decisions';
import { digest, versionDigest } from './signed';
import type { MemberSignature } from './signed';
import { shortDay } from './studyNews';
import type { NodeStanding } from './studyNews';
import { versionsByName } from './workflow/studyForm';
import type { Shared } from './workflow/studyForm';

// What the page knows of one node and one workflow, or one node and the study version.
export type Known = NodeState | 'not verified' | 'not checked' | 'not sent' | 'gone';
// `on` is the version of the study it runs with there, when the node has not approved the newest and the
// one it approved before still holds.
export type Cell = { node: string; state: Known; at: string | null; comment: string | null; on?: number };

export const NOT_CHECKED = 'Not checked, because the list of nodes is past its date.';
export const NOT_VERIFIED = 'Not verified';
export const OWN_ACCESS = (node: string) => `${node} approved the study. Your own access may still be waiting.`;

type Listed = { nodes: ListedNode[]; expired: boolean };
type Block = { id: string; type: string; data?: { repo?: string; paramValues?: Record<string, { enabled?: boolean; value?: unknown }> } };
type Edge = { source: string; sourceHandle?: string; target: string; targetHandle?: string };
export type ApprovedWorkflow = { nodes: Block[]; edges: Edge[] };

function last(decisions: Decision[]): Decision['decision'] | undefined {
  const time = (d: Decision) => Date.parse(String(d.decision.at));
  return decisions.length ? decisions.reduce((a, d) => (time(d) >= time(a) ? d : a)).decision : undefined;
}

const commentOf = (decision: Decision['decision'] | undefined) =>
  typeof decision?.comment === 'string' && decision.comment.trim() ? decision.comment : null;

type Version = { study_version: { signature?: MemberSignature; nodes: { node: string }[] } };

// What each node decided about the version the page shows, so its digest is of that version, and not
// the one the registry says. The same rules as for a workflow.
export type VersionCell = NodeStanding & { at: string | null; comment: string | null };
export async function versionCells(version: Version & { nodes: AtNode[] }, list: Listed): Promise<VersionCell[]> {
  const states = await standing({ kind: 'version', digest: await versionDigest(version.study_version), nodes: version.nodes }, { nodes: list.expired ? [] : list.nodes });
  return version.nodes.map((at, index): VersionCell => {
    const { state, signed } = states[index];
    const decision = signed ? last(at.decisions) : undefined;
    const listed = list.nodes.some((n) => n.node === at.node);
    return {
      node: at.node,
      state: !listed ? 'gone' : list.expired && state === 'not verified' ? 'not checked' : state,
      at: decision ? String(decision.at) : null,
      comment: commentOf(decision),
    };
  });
}

// What each node of the version decided about a workflow. Only a decision that checks against the list
// of nodes counts, and only then are its date and comment shown. The digests come from the version and
// the workflow the page shows, never from what the registry says they are, so an approval counts only
// for what the person reads.
// A workflow that has no digest, because it is not a document that can be signed, counts for nothing.
export async function workflowCells(workflow: { workflow: unknown; nodes: AtNode[]; asked_at: string | null }, version: Version, list: Listed): Promise<{ digest: string | null; cells: Cell[] }> {
  const columns = version.study_version.nodes.map((n) => n.node);
  const own = await Promise.resolve().then(() => digest(workflow.workflow)).catch(() => null);
  if (own === null) return { digest: null, cells: columns.map((node) => ({ node, state: 'not verified', at: null, comment: null })) };
  const nodes = columns.map((node) => workflow.nodes.find((at) => at.node === node) ?? { node, state: 'pending' as const, decisions: [] });
  const states = await standing({ kind: 'workflow', digest: own, studyDigest: await versionDigest(version.study_version), nodes }, { nodes: list.expired ? [] : list.nodes });
  const cells = nodes.map((at, index): Cell => {
    const blank = { node: at.node, at: null, comment: null };
    if (!list.nodes.some((n) => n.node === at.node)) return { ...blank, state: 'gone' };
    if (workflow.asked_at === null) return { ...blank, state: 'not sent' };
    const { state } = states[index];
    if (state === 'not verified') return { ...blank, state: list.expired ? 'not checked' : state };
    const decision = last(at.decisions);
    return { node: at.node, state, at: decision ? String(decision.at) : null, comment: commentOf(decision) };
  });
  return { digest: own, cells };
}

// The workflows with the same name are versions of one. The newest that was not taken back stands
// for them, and the others are under it. They are counted among all that the study ever had, because
// one taken back does not go to its next version.
export type Named<T> = { name: string; main: T; others: T[]; versionOf: (item: T) => number };
export const UNNAMED = 'A workflow without a name';
export function byName<T extends { stored: Shared & { withdrawn: boolean } }>(items: T[], ever: Shared[] = items.map((item) => item.stored)): Named<T>[] {
  const versions = versionsByName(ever);
  const versionOf = (item: T) => versions.get(item.stored.digest) ?? 1;
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const name = item.stored.about?.name ?? UNNAMED;
    groups.set(name, [...(groups.get(name) ?? []), item]);
  }
  return [...groups.entries()]
    .map(([name, all]) => {
      const newest = [...all].sort((a, b) => versionOf(b) - versionOf(a));
      const main = newest.find((item) => !item.stored.withdrawn) ?? newest[0];
      return { name, main, others: newest.filter((item) => item !== main), versionOf };
    })
    .sort((a, b) => Number(a.main.stored.withdrawn) - Number(b.main.stored.withdrawn) || Date.parse(b.main.stored.added_at) - Date.parse(a.main.stored.added_at));
}

export function cellText(cell: Cell): string {
  switch (cell.state) {
    case 'pending': return 'Waiting for approval';
    case 'approved': return cell.on ? `Runs with version ${cell.on}` : cell.at ? `Approved on ${shortDay(cell.at)}` : 'Approved';
    case 'refused': return 'Refused';
    case 'withdrawn': return 'Approval taken back';
    case 'superseded': return 'Replaced by a newer version';
    case 'not sent': return 'Not sent to the nodes yet';
    case 'not checked': return NOT_CHECKED;
    case 'gone': return 'Not in the list of nodes';
    default: return NOT_VERIFIED;
  }
}

export type Tone = 'ok' | 'wait' | 'bad' | 'off';
export const toneOf = (state: Known): Tone =>
  state === 'approved' ? 'ok' : state === 'pending' ? 'wait' : state === 'refused' || state === 'not verified' ? 'bad' : 'off';

// What a run of this person was refused with, about access to data, newest first. It comes from
// the runs in the coordinator.
export type AccessRefusal = { node: string; datasets: string[]; reason: 'visa_missing' | 'access_revoked' };

// `until` is when an approved one ends, `asked` when the node was asked for one still waiting, and
// `before` is what the note says of the version that still holds there.
export type AccessRow = { node: string; dataset: string; title: string; state: string; tone: Tone; comment: string | null; note: string | null; until: string | null; asked: string | null; before: string | null };

// For each dataset of the version, where the request for access stands. The node asks the data
// access committee on behalf of the person when they accept the version; the editor only knows
// what the node says.
export function accessRows({ version, nodes, list, acceptedAt, proposer, endsAt, goesIn, held, refusals = [] }: {
  version: { version: number; study_version: { nodes: { node: string; datasets: string[] }[] } };
  // What each node decided about the version.
  nodes: Cell[];
  endsAt: string;
  list: { nodes: { node: string; datasets: { id: string; title: string }[] }[] };
  acceptedAt: string | null;
  // The version someone in none yet goes in with. No node was asked anything for them.
  goesIn?: number;
  // For each node where a version before still holds for this person: which, until when, and its data.
  held?: Map<string, { version: number; until: string; datasets: string[] }>;
  proposer: boolean;
  refusals?: AccessRefusal[];
}): AccessRow[] {
  return version.study_version.nodes.flatMap(({ node, datasets }) => {
    const cell = nodes.find((c) => c.node === node) ?? { node, state: 'pending' as const, at: null, comment: null };
    const titles = list.nodes.find((n) => n.node === node)?.datasets ?? [];
    return datasets.map((dataset): AccessRow => {
      const row = { node, dataset, title: titles.find((d) => d.id === dataset)?.title ?? dataset, comment: null, note: null, until: null, asked: null, before: null };
      const notAsked = (number: number): AccessRow => ({ ...row, state: `Not asked yet. ${node} asks when you sign version ${number}.`, tone: 'wait' });
      if (goesIn) return notAsked(goesIn);
      const refusal = refusals.find((r) => r.node === node && r.datasets.includes(dataset));
      if (refusal?.reason === 'visa_missing') return { ...row, state: 'Your access is not approved yet', tone: 'wait' };
      if (refusal?.reason === 'access_revoked') return { ...row, state: 'Your access was taken back', tone: 'bad' };
      const before = held?.get(node);
      if (before?.datasets.includes(dataset) && (cell.state === 'pending' || cell.state === 'refused')) {
        const next = cell.state === 'refused' ? `${node} refused version ${version.version}.` : acceptedAt ? `Asked on ${shortDay(acceptedAt)} with version ${version.version}.` : `${node} asks again when you sign version ${version.version}.`;
        const said = `With version ${before.version}. ${next}`;
        return { ...row, state: `Approved until ${shortDay(before.until)}`, until: before.until, before: said, tone: 'ok', note: proposer ? said : `${OWN_ACCESS(node)} ${said}` };
      }
      switch (cell.state) {
        case 'approved':
          return { ...row, state: `Approved until ${shortDay(endsAt)}`, until: endsAt, tone: 'ok', note: proposer ? null : OWN_ACCESS(node) };
        case 'refused':
          return { ...row, state: 'Refused', tone: 'bad', comment: cell.comment };
        case 'pending':
          return acceptedAt ? { ...row, state: `Asked on ${shortDay(acceptedAt)}`, asked: acceptedAt, tone: 'wait' } : notAsked(version.version);
        default:
          return { ...row, state: cellText(cell), tone: toneOf(cell.state) };
      }
    });
  });
}

const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

// The steps in the order the nodes count them: a step comes after all that feed it, and among those
// that may come next, the one with the smaller id, compared with <.
export function stepsInOrder(workflow: ApprovedWorkflow): Block[] {
  const steps = workflow.nodes.filter((n) => n.type === 'workflowNode');
  const ids = new Set(steps.map((s) => s.id));
  const feeds = new Map(steps.map((s) => [s.id, new Set(workflow.edges.filter((e) => e.target === s.id && ids.has(e.source)).map((e) => e.source))]));
  const done: Block[] = [];
  const left = [...steps].sort((a, b) => order(a.id, b.id));
  while (left.length) {
    const index = left.findIndex((s) => [...(feeds.get(s.id) ?? [])].every((f) => done.some((d) => d.id === f)));
    done.push(...left.splice(index === -1 ? 0 : index, 1));
  }
  return done;
}

export type StepWords = { id: string; repo: string; tool: string; digest: string; parameters: string[] };

// The same with the names and versions of the signed catalogue. A build that is not in it now has neither.
// `held` says what the nodes would keep, by what the study lets out.
export type ManagersRead = { steps: (StepWords & { name: string; version: string | null })[]; returns: string[]; held: string | null };

// What the manager of each node reads before approving: each step, the build of its tool, the values
// of its parameters, and what comes back.
export function whatManagersSee(workflow: ApprovedWorkflow): { steps: StepWords[]; returns: { step: string; output: string }[] } {
  const steps = stepsInOrder(workflow).map((step) => {
    const [repo, built = ''] = (step.data?.repo ?? '').split('@', 2);
    const parameters = Object.entries(step.data?.paramValues ?? {})
      .sort(([a], [b]) => order(a, b))
      // A node uses only the values that are on.
      .map(([name, p]) => (p.enabled !== true ? `${name}, off` : p.value === '' ? `${name}, on` : `${name} = ${String(p.value)}`));
    return { id: step.id, repo, tool: repo.replace(/^biochef-plugins-/, ''), digest: built, parameters };
  });
  const outputs = new Set(workflow.nodes.filter((n) => n.type === 'outputWorkflowNode').map((n) => n.id));
  const returns = workflow.edges.filter((e) => outputs.has(e.target)).map((e) => ({ step: e.source, output: e.sourceHandle ?? 'out' }));
  return { steps, returns };
}
