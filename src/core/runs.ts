import { NOT_CHECKED } from './approvals';
import type { Decision, ListedNode } from './decisions';
import { verifyNode } from './signed';

// What the coordinator says of the runs of a study: a job, with a task for each node.
export type Step = { number: number; of: number; since: string };
export type Refusal = { decision_id?: number; decision: Record<string, unknown>; signature: string };
export type Task = { node: string; state: string; attempt?: number; reason?: string | null; refusal?: Refusal | null; step?: Step | null };
export type Job = { job_id: string; request_id: string; state: string; study_id: string; study_version: number; submitted_at: string; submitted_by: string; workflow_digest: string; tasks: Task[] };
// The last task of a workflow in a node, and the run it belongs to.
export type Latest = { job: Job; task: Task };

const order = (a: Job, b: Job) => Date.parse(a.submitted_at) - Date.parse(b.submitted_at);

// For each workflow still in the version, and each node, the task of the newest run that went to it.
// Running it again in one node only changes that node.
export function latestTasks(jobs: Job[], digests: string[]): Map<string, Map<string, Latest>> {
  const out = new Map<string, Map<string, Latest>>(digests.map((d) => [d, new Map()]));
  for (const job of [...jobs].sort(order)) {
    const byNode = out.get(job.workflow_digest);
    if (byNode) for (const task of job.tasks) byNode.set(task.node, { job, task });
  }
  return out;
}

// The node took it and started it: it said a step, or its state or its reason only comes after that.
const STARTED = new Set(['running', 'barrier_1', 'partial_delivered', 'withheld']);
const STOPPED_THERE = new Set(['tool_unavailable', 'tool_verification_failed', 'executor_error', 'system_error', 'result_too_large']);
export const started = (task: Pick<Task, 'state' | 'reason' | 'step'>): boolean =>
  Boolean(task.step) || STARTED.has(task.state) || (task.state === 'failed' && STOPPED_THERE.has(task.reason ?? ''));

// The refusals of a node over access to its data, and the one that only comes after that check.
const OVER_ACCESS = new Set(['visa_missing', 'access_revoked']);
const PAST_ACCESS = 'dataset_not_bound';

// For each node, the newest run that says how access to its data stands: one it started, or one it
// refused over access. One still waiting, or that stopped on the way, says nothing about it.
export function accessSaid(jobs: Job[], digests: string[]): Map<string, Latest> {
  const out = new Map<string, Latest>();
  for (const job of [...jobs].sort(order))
    if (digests.includes(job.workflow_digest))
      for (const task of job.tasks) {
        const reason = task.state === 'refused' ? refusalReason(task) : null;
        if (started(task) || (reason !== null && (OVER_ACCESS.has(reason) || reason === PAST_ACCESS))) out.set(task.node, { job, task });
      }
  return out;
}

// Each run that can still change, for following it live.
export const STILL = new Set(['queued', 'leased', 'running', 'barrier_1']);
export const changing = (job: Job) => job.state === 'running' && job.tasks.some((t) => STILL.has(t.state));

type Why = { text: string; todo: string; again: boolean };
const REFUSED: Record<string, [string, string, boolean]> = {
  bad_signature: ['{node} could not check who signed it.', "Write to the node's manager", false],
  key_not_listed: ['A newer version of the study no longer has the keys you signed with.', 'Ask who created the study', false],
  wrong_node: ['It was meant for another node.', 'Run it again', true],
  study_not_approved: ['{node} has not approved this version of the study.', 'Wait for the approval', false],
  study_ended: ['The study has ended.', '', false],
  workflow_not_approved: ['{node} has not approved this workflow.', 'Wait for the approval, then run it again', false],
  dataset_not_in_study: ['The study does not include this data.', '', false],
  expired: ['It reached {node} too late.', 'Run it again', true],
  replay: ['{node} already had another run with this number.', 'Run it again', true],
  cannot_decrypt: ['{node} could not open it. Its key may have changed.', 'Reload the page, then run it again', true],
  hash_mismatch: ['The workflow sent is not the one {node} approved.', 'Run it again', true],
  token_invalid: ['Your login ended before {node} could use it.', 'Run it again', true],
  visa_missing: ['Your access to this data is not approved yet.', 'Wait for the data access committee', false],
  access_revoked: ['Your access to this data was taken back.', "Write to the node's manager", false],
  dataset_not_bound: ['{node} did not find the files this workflow needs.', "Write to the node's manager", false],
};
const FAILED: Record<string, [string, string, boolean]> = {
  tool_unavailable: ['{node} could not get one of the tools.', 'Run it again later', true],
  tool_verification_failed: ['{node} could not verify one of the tools.', "Write to the node's manager", false],
  executor_error: ['A step stopped with an error. Its log stays in {node}, where the manager can read it.', "Write to the node's manager, or change the workflow", false],
  system_error: ['{node} had a problem and stopped the run.', 'Run it again', true],
  not_on_site_list: ['{node} is no longer in the list of nodes.', '', false],
  expired: ['{node} did not take it in time.', 'Run it again', true],
  not_delivered: ['{node} never said it had received it.', 'Run it again', true],
  lost_by_node: ['{node} lost the run.', 'Run it again', true],
  result_too_large: ['The result is larger than what a node can send.', 'Change the workflow to give less', false],
};

const fill = (text: string, node: string) => text.replaceAll('{node}', node);

// Why a run did not go through in a node, and what the person can do. A reason this editor does not
// know shows as it came.
export function why(task: Task, refusalReason: string | null): Why | null {
  const table = task.state === 'refused' ? REFUSED : task.state === 'failed' ? FAILED : null;
  const reason = task.state === 'refused' ? refusalReason : (task.reason ?? null);
  if (!table || !reason) return null;
  const known = table[reason];
  if (!known) return { text: `${task.state === 'refused' ? 'Refused' : 'Failed'}: ${reason}.`, todo: '', again: true };
  return { text: fill(known[0], task.node), todo: known[1], again: known[2] };
}

// What a node is doing with a run, in the words of the screen.
export function runText(task: Task, offline: boolean): string {
  const { node, step } = task;
  switch (task.state) {
    case 'queued': return offline ? `Waiting, ${node} is offline` : `Waiting for ${node}`;
    case 'leased': return `${node} is checking it`;
    case 'running': return step ? `Running, step ${step.number} of ${step.of}` : 'Running';
    case 'barrier_1': return 'Being checked before it leaves';
    case 'partial_delivered': return 'Results ready';
    case 'withheld': return `Held back by ${node}`;
    case 'canceled': return 'Canceled';
    case 'refused': return 'Refused';
    case 'failed': return step ? `Failed at step ${step.number}` : 'Failed';
    default: return task.state;
  }
}

export type RunTone = 'ok' | 'wait' | 'bad' | 'off';
export const runTone = (task: Task): RunTone =>
  task.state === 'failed' || task.state === 'refused' ? 'bad' : task.state === 'partial_delivered' ? 'ok' : task.state === 'canceled' || task.state === 'withheld' ? 'off' : 'wait';

// The bar of a run: a piece for each step, and one for the block that joins in the editor. Without the
// step from the node, nothing is made up: the bar only shows that it runs.
export type Piece = 'done' | 'now' | 'failed' | 'todo';
export function bar(task: Task, steps: number, joins: boolean): Piece[] | null {
  const all = steps + (joins ? 1 : 0);
  const fill = (n: number, at: Piece) => Array.from({ length: all }, (_, i): Piece => (i < n ? 'done' : i === n ? at : 'todo'));
  // Past the steps, whether the node says the last one or not.
  if (['partial_delivered', 'barrier_1', 'withheld'].includes(task.state)) return fill(steps, joins ? 'todo' : 'done');
  // Refused before any step, or not started: no piece is done. Only a running one without its step pulses.
  if (task.state === 'refused') return fill(0, 'failed');
  if (!task.step && task.state === 'running') return null;
  const at = task.step ? Math.min(task.step.number, steps) - 1 : 0;
  return fill(at, task.state === 'failed' ? 'failed' : task.state === 'running' ? 'now' : 'todo');
}

// A refusal counts only when the node signed it, about this request. With the list of nodes past its
// date, nothing is checked.
export type RefusalCheck = 'signed' | 'not signed' | 'not checked';
export async function checkRefusal(job: Job, task: Task, list: { nodes: ListedNode[]; expired: boolean }): Promise<RefusalCheck> {
  if (list.expired) return 'not checked';
  const r = task.refusal as Decision | null | undefined;
  const listed = list.nodes.find((n) => n.node === task.node);
  if (!r || !listed) return 'not signed';
  const d = r.decision;
  if (d.schema !== 'biochef.node-decision.v1' || d.node !== task.node || d.action !== 'refuse' || d.subject_id !== job.request_id) return 'not signed';
  return (await verifyNode(listed.signing_key, d, r.signature)) ? 'signed' : 'not signed';
}

export const refusalReason = (task: Task) => (typeof task.refusal?.decision.reason === 'string' ? task.refusal.decision.reason : null);

// The words of a run in a node, with the reason when it is checked.
export function runWords(run: Latest, check: RefusalCheck | undefined, offline: boolean): { text: string; reason: string | null; todo: string; again: boolean } {
  const text = runText(run.task, offline);
  if (run.task.state === 'refused' && check !== 'signed') {
    return { text, reason: check === 'not checked' ? NOT_CHECKED : `Refused, but the answer is not signed by ${run.task.node}.`, todo: '', again: true };
  }
  const known = why(run.task, refusalReason(run.task));
  return { text, reason: known?.text ?? null, todo: known?.todo ?? '', again: known?.again ?? ['canceled', 'partial_delivered'].includes(run.task.state) };
}

// What to paste where the person talks to the node's manager.
export function whatHappened(job: Job, task: Task, words: string, reason: string | null): string {
  return [
    `Node: ${task.node}`,
    `Run: ${job.job_id} (request ${job.request_id})`,
    `Sent: ${job.submitted_at}`,
    `State: ${words}${task.step ? `, step ${task.step.number} of ${task.step.of} since ${task.step.since}` : ''}`,
    ...(reason ? [`Reason: ${reason}`] : []),
  ].join('\n');
}
