import { combine, COMBINE_KINDS, COMBINE_NAMES, type CombineKind, type Combined, type Sent } from '../../core/combine';
import type { ToolSummary } from '../../core/tools';
import { workflows } from '../../core/workflow/graph';
import { nodeName } from '../../core/workflow/nodeFiles';
import type { NodeResult } from '../../core/workflow/nodeRuns';
import type { StepRun } from '../../core/workflow/run';
import type { Canvas, CombineNode, ToolNode } from '../../core/workflow/types';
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

export const joinKindOf = (tool: ToolSummary): CombineKind | undefined => COMBINE_KINDS.find((kind) => tool.id === `join.${kind}`);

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

// What the block joins, from the last test of the step it takes from. A node that failed before
// that step reached it has no result there, and counts as sending nothing: the first step of the
// workflow says how many nodes ran.
export function joiningOf(canvas: Canvas, join: CombineNode): Joining {
  const edge = canvas.edges.find((candidate) => candidate.target === join.id);
  const source = canvas.nodes.find((node) => node.id === edge?.source);
  if (!edge?.sourceHandle || source?.type !== 'workflowNode') return { running: false, sent: null, combined: null };
  const output = edge.sourceHandle;
  const shown = source.data as ToolNode['data'] & Shown;
  const members = workflows(canvas).find((ids) => ids.includes(source.id)) ?? [];
  const count = Math.max(0, ...canvas.nodes.filter((node) => members.includes(node.id)).map((node) => (node.data as Shown).nodeRuns?.length ?? 0));
  let sent: Sent[] | null = null;
  if (shown.nodeRuns) {
    sent = Array.from({ length: count }, (_, index) => {
      const result = shown.nodeRuns![index];
      return result && !result.run.failed ? sentOf(result.name, result.outputs[output]) : { name: nodeName(index) };
    });
  } else if (shown.run) {
    sent = [shown.run.failed ? { name: nodeName(0) } : sentOf(nodeName(0), shown.outputs?.[output])];
  }
  const running = Boolean(shown.isRunning);
  const combined = sent && !running ? combine(join.data.kind, sent, join.data.columns, join.data.leaveOut) : null;
  return { step: source, output, running, sent, combined };
}
