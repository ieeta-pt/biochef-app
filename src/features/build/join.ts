import { combine, COMBINE_KINDS, COMBINE_NAMES, type CombineKind, type Combined, type Sent } from '../../core/combine';
import type { ToolSummary } from '../../core/tools';
import { typesFit, typesGiven } from '../../core/workflow/connections';
import { workflows } from '../../core/workflow/graph';
import { nodeName, nodesOf, type TestWith } from '../../core/workflow/nodeFiles';
import type { NodeResult } from '../../core/workflow/nodeRuns';
import type { StepRun } from '../../core/workflow/run';
import type { Canvas, CanvasNode, CombineNode, Rules, ToolNode } from '../../core/workflow/types';
import { textOf } from './PanelParts';

export const JOIN_GROUP = 'Join results from nodes';

const WHAT: Record<CombineKind, string> = {
  sum: 'Adds up the counts that each node sends back',
  mean: 'Averages the numbers that each node sends back',
  side: 'Puts the results of each node next to each other',
};

// The blocks that join, as the list of the steps shows them, in a group of their own.
export const JOIN_TOOLS: ToolSummary[] = COMBINE_KINDS.map((kind) => ({
  id: `join.${kind}`,
  name: COMBINE_NAMES[kind],
  description: WHAT[kind],
  category: JOIN_GROUP,
  inputTypes: ['TEXT'],
  outputTypes: ['TEXT'],
}));

// The steps that can come after a block, with the blocks that join: before the others when it runs
// on several nodes, and after them otherwise. They take text, and from a step only.
export function withJoins(steps: ToolSummary[], canvas: Canvas, after: CanvasNode | undefined, testWith: TestWith, rules: Rules): ToolSummary[] {
  if (!after) return [...steps, ...JOIN_TOOLS];
  if (after.type !== 'workflowNode' || !typesFit(typesGiven(after, rules), ['TEXT'], rules)) return steps;
  const files = testWith === 'files' ? nodesOf(canvas, workflows(canvas).find((ids) => ids.includes(after.id)) ?? []) : { count: 1 };
  return 'count' in files && files.count > 1 ? [...JOIN_TOOLS, ...steps] : [...steps, ...JOIN_TOOLS];
}

type Shown = { run?: StepRun; outputs?: Record<string, unknown>; nodeRuns?: NodeResult[]; isRunning?: boolean };

function sentOf(name: string, value: unknown): Sent {
  const text = textOf(value);
  if (text !== null) return { name, text };
  const data = (value as { data?: unknown } | undefined)?.data;
  return data instanceof Uint8Array && data.length > 0 ? { name, binary: true } : { name };
}

export interface Joining {
  step?: ToolNode;
  output?: string;
  running: boolean;
  // What each node sent, or null before a test.
  sent: Sent[] | null;
  combined: Combined | null;
}

// What was joined, kept with the results of its test. The canvas asks for it each time a block
// moves, and a long result takes a while to join.
const kept = new WeakMap<object, Map<string, { sent: Sent[]; combined: Combined }>>();
function once(results: object, asked: string, join: () => { sent: Sent[]; combined: Combined }) {
  const before = kept.get(results) ?? new Map<string, { sent: Sent[]; combined: Combined }>();
  kept.set(results, before);
  const found = before.get(asked) ?? join();
  before.set(asked, found);
  return found;
}

// How many nodes a workflow has: those the last test ran on, and those its files stand for, which
// are more when the person stopped the test.
function nodesIn(canvas: Canvas, id: string): number {
  const members = workflows(canvas).find((ids) => ids.includes(id)) ?? [];
  const ran = canvas.nodes.filter((node) => members.includes(node.id)).map((node) => (node.data as Shown).nodeRuns?.length ?? 0);
  const files = nodesOf(canvas, members);
  return Math.max(0, ...ran, 'count' in files ? files.count : 0);
}

// What the block joins, from the last test of the step it takes from. A node that failed before
// that step, or that the test did not reach, has no result there and counts as sending nothing.
export function joiningOf(canvas: Canvas, join: CombineNode): Joining {
  const edge = canvas.edges.find((candidate) => candidate.target === join.id);
  const source = canvas.nodes.find((node) => node.id === edge?.source);
  if (!edge?.sourceHandle || source?.type !== 'workflowNode') return { running: false, sent: null, combined: null };
  const output = edge.sourceHandle;
  const shown = source.data as ToolNode['data'] & Shown;
  const count = shown.nodeRuns ? nodesIn(canvas, source.id) : 1;
  const running = Boolean(shown.isRunning);
  const results = shown.nodeRuns ?? shown.run;
  if (!results || running) return { step: source, output, running, sent: null, combined: null };
  const { kind, columns, leaveOut } = join.data;
  const joined = once(results, JSON.stringify([output, count, kind, columns, leaveOut]), () => {
    const sent = shown.nodeRuns
      ? Array.from({ length: count }, (_, index) => {
          const result = shown.nodeRuns![index];
          return result && !result.run.failed ? sentOf(result.name, result.outputs[output]) : { name: nodeName(index) };
        })
      : [shown.run!.failed ? { name: nodeName(0) } : sentOf(nodeName(0), shown.outputs?.[output])];
    return { sent, combined: combine(kind, sent, columns, leaveOut) };
  });
  return { step: source, output, running, ...joined };
}
