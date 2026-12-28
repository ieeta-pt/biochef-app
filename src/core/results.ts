import { whatManagersSee, type ApprovedWorkflow } from './approvals';
import type { ColumnUse, CombineKind } from './combine';
import type { Job, Task } from './runs';

export type FromNode = { node: string; job: Job; task: Task };

const order = (a: Job, b: Job) => Date.parse(a.submitted_at) - Date.parse(b.submitted_at);

// For each node, the newest run of this workflow in which it sent a result, and one it held back
// since, if any. A node that failed can have run again on its own, and then its result is from that
// run. One it sent before is still there when it holds back a newer one.
export function resultRuns(jobs: Job[], digest: string): { sent: Map<string, FromNode>; held: Map<string, FromNode> } {
  const sent = new Map<string, FromNode>();
  const held = new Map<string, FromNode>();
  for (const job of [...jobs].filter((j) => j.workflow_digest === digest).sort(order))
    for (const task of job.tasks) {
      const from = { node: task.node, job, task };
      if (task.state === 'withheld') held.set(task.node, from);
      if (task.state !== 'partial_delivered') continue;
      sent.set(task.node, from);
      held.delete(task.node);
    }
  return { sent, held };
}

// Why a node has no result, from the newest task it had for this workflow.
export function missingWords(node: string, task: Task | undefined): string {
  if (!task) return `${node} was not asked.`;
  switch (task.state) {
    case 'failed': return task.step ? `${node} failed at step ${task.step.number}.` : `${node} failed.`;
    case 'refused': return `${node} refused it.`;
    case 'canceled': return `${node}'s run was canceled.`;
    default: return `${node} has not answered.`;
  }
}

// Written out, because en-GB gives Sept and the page says Sep.
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const dayOf = (iso: string) => {
  const at = new Date(iso);
  return `${at.getUTCDate()} ${MONTHS[at.getUTCMonth()]}`;
};
const longDay = (at: Date, now: Date) => `${at.getUTCDate()} ${LONG[at.getUTCMonth()]}${at.getUTCFullYear() === now.getUTCFullYear() ? '' : ` ${at.getUTCFullYear()}`}`;

export const listed = (names: string[]) => (names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);

// Where the results came from, and when: one date when every node ran together, a date for each otherwise.
export function fromWords(from: FromNode[]): string {
  const days = new Set(from.map((f) => dayOf(f.job.submitted_at)));
  if (days.size <= 1) return `Run on ${[...days][0] ?? ''} in ${listed(from.map((f) => f.node))}.`;
  return `${from.map((f) => `${f.node} on ${dayOf(f.job.submitted_at)}`).join(', ')}.`;
}

// The coordinator keeps a run 30 days after it ends. It says when it was sent, not when it ended,
// so the date is the earliest the results can go.
export const KEPT_DAYS = 30;
export function keptWords(from: FromNode[], now = new Date()): string | null {
  if (!from.length) return null;
  const first = Math.min(...from.map((f) => Date.parse(f.job.submitted_at)));
  const until = new Date(first + KEPT_DAYS * 24 * 60 * 60 * 1000);
  const names = from.map((f) => f.node);
  return `${listed(names)}'s ${names.length === 1 ? 'result stays' : 'results stay'} here until ${longDay(until, now)}. Save ${names.length === 1 ? 'it' : 'them'} to keep ${names.length === 1 ? 'it' : 'them'}.`;
}

// The results a workflow gives back, each with its file name, `<step id>-<output>`, the name of its
// step in the drawing, and the block that joins it in the editor, when the drawing has one.
export type Join = { kind: CombineKind; columns: Record<string, ColumnUse> };
export type Output = { step: string; output: string; file: string; name: string; join: Join | null };
type Drawing = { nodes?: { id: string; data?: { label?: unknown } }[]; combine?: { kind?: unknown; from?: { node?: unknown; output?: unknown }; columns?: unknown }[] } | null;

const KINDS = new Set(['sum', 'mean', 'side']);

export function outputsOf(workflow: unknown, drawing: unknown): Output[] {
  const canvas = drawing as Drawing;
  const labels = new Map((canvas?.nodes ?? []).flatMap((n) => (typeof n.data?.label === 'string' ? [[n.id, n.data.label] as const] : [])));
  const { returns } = whatManagersSee(workflow as ApprovedWorkflow);
  const several = new Set(returns.map((r) => r.step)).size < returns.length;
  return returns.map(({ step, output }) => {
    const entry = (canvas?.combine ?? []).find((c) => c.from?.node === step && c.from?.output === output && KINDS.has(String(c.kind)));
    const label = labels.get(step) ?? step;
    const onlyOne = returns.filter((r) => r.step === step).length === 1;
    return {
      step,
      output,
      file: `${step}-${output}`,
      name: onlyOne || !several ? label : `${label}, ${output}`,
      join: entry ? { kind: entry.kind as CombineKind, columns: (entry.columns && typeof entry.columns === 'object' ? entry.columns : {}) as Record<string, ColumnUse> } : null,
    };
  });
}

// Said when some files left a node and others did not.
export function notLeft(missing: number, total: number, node: string): string {
  return `${missing} of ${total} ${total === 1 ? 'result' : 'results'} did not leave ${node}.`;
}
