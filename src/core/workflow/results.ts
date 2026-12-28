import { eitherOf } from './connections';
import { workflows } from './graph';
import { listed } from './notices';
import type { Canvas, CanvasEdge, CanvasNode, Rules, ToolNode } from './types';

export const ONE_RESULT = 'At least one result has to come back.';

const outputsOf = (node: ToolNode, rules: Pick<Rules, 'toolOf'>) => (rules.toolOf(node.data.label)?.io?.outputs ?? []).map((output) => output.name);

// The outputs that come back from each step: by default all the outputs of the steps that feed no
// other step. A step can name its own, and then only those of its outputs that the tool still has.
// A block that joins what the nodes sent is no step: what it joins comes back from the nodes.
// A workflow always gives something back, so when the step that did is taken away the default
// comes again.
export function resultsOf(canvas: Canvas, rules: Pick<Rules, 'toolOf'>): Record<string, string[]> {
  const results: Record<string, string[]> = {};
  const usual: Record<string, string[]> = {};
  const joins = new Set(canvas.nodes.filter((node) => node.type === 'combineNode').map((node) => node.id));
  for (const node of canvas.nodes) {
    if (node.type !== 'workflowNode') continue;
    const outputs = outputsOf(node, rules);
    usual[node.id] = canvas.edges.some((edge) => edge.source === node.id && !joins.has(edge.target)) ? [] : outputs;
    results[node.id] = node.data.results ? outputs.filter((output) => node.data.results!.includes(output)) : usual[node.id];
  }
  for (const members of workflows(canvas)) {
    const steps = members.filter((id) => id in results);
    if (steps.every((id) => results[id].length === 0)) for (const id of steps) results[id] = usual[id];
  }
  return results;
}

const same = (a: string[], b: string[]) => a.length === b.length && a.every((value) => b.includes(value));

// A step keeps its own list only when it differs from the default, so a file that said what
// the default says opens as if it had said nothing.
export function settleResults(canvas: Canvas, rules: Pick<Rules, 'toolOf'>): Canvas {
  const defaults = resultsOf({ ...canvas, nodes: canvas.nodes.map((node) => (node.type === 'workflowNode' ? withoutResults(node) : node)) }, rules);
  const nodes = canvas.nodes.map((node) => {
    if (node.type !== 'workflowNode' || !node.data.results) return node;
    const chosen = outputsOf(node, rules).filter((output) => node.data.results!.includes(output));
    return same(chosen, defaults[node.id]) ? withoutResults(node) : node;
  });
  return { ...canvas, nodes };
}

function withoutResults(node: ToolNode): ToolNode {
  const { results: _results, ...data } = node.data;
  return { ...node, data };
}

// Turns one output of a step on or off, or says why it cannot be turned off.
export function setResult(canvas: Canvas, step: string, output: string, on: boolean, rules: Pick<Rules, 'toolOf'>): { canvas: Canvas } | { error: string } {
  const results = resultsOf(canvas, rules);
  const current = results[step] ?? [];
  const next = on ? [...new Set([...current, output])] : current.filter((name) => name !== output);
  if (!on) {
    const members = workflows(canvas).find((ids) => ids.includes(step)) ?? [step];
    const left = members.reduce((count, id) => count + (id === step ? next.length : (results[id] ?? []).length), 0);
    if (left === 0) return { error: ONE_RESULT };
  }
  const nodes = canvas.nodes.map((node) => (node.id === step && node.type === 'workflowNode' ? { ...node, data: { ...node.data, results: next } } : node));
  return { canvas: settleResults({ ...canvas, nodes }, rules) };
}

// What the nodes of a study would keep instead of sending back: they let a file go only when every
// type its recipe declares is one the study lets out, and one that declares none stays too.
export type Held = { step: string; type: string | null };
export function heldBack(canvas: Canvas, lets: string[], rules: Pick<Rules, 'toolOf'>): { held: Held[]; all: boolean } {
  const allowed = new Set(lets.map((type) => type.toLowerCase()));
  const results = resultsOf(canvas, rules);
  const held: Held[] = [];
  let count = 0;
  for (const node of canvas.nodes) {
    if (node.type !== 'workflowNode') continue;
    for (const name of results[node.id]) {
      count += 1;
      const types = rules.toolOf(node.data.label)?.io?.outputs?.find((output) => output.name === name)?.types ?? [];
      const type = types.length === 0 ? null : types.find((candidate) => !allowed.has(candidate.toLowerCase()));
      if (type !== undefined) held.push({ step: node.data.label, type });
    }
  }
  return { held, all: held.length === count };
}

// Said before anyone is asked for anything, or null when all of it can leave.
export function heldText(canvas: Canvas, lets: string[], rules: Pick<Rules, 'toolOf'>): string | null {
  const { held, all } = heldBack(canvas, lets, rules);
  if (held.length === 0) return null;
  const steps = [...new Set(held.map((h) => h.step))];
  const types = [...new Set(held.flatMap((h) => (h.type ? [h.type] : [])))];
  const what = types.length ? `can give ${eitherOf(types)}` : `${steps.length === 1 ? 'does' : 'do'} not say what ${steps.length === 1 ? 'it gives' : 'they give'}`;
  return `${listed(steps)} ${what}, and this study only lets ${listed(lets, lets.length)} leave. Its nodes would ${all ? 'send nothing back' : 'keep that part'}.`;
}

const RESULT_GAP = 160;
const RESULT_DROP = 120;

// What a file says of the results: one Output block under the step for each output that comes back,
// as the builder of before and the agent read them.
export function withResultNodes(canvas: Canvas, rules: Pick<Rules, 'toolOf'>): Canvas {
  const results = resultsOf(canvas, rules);
  const nodes: CanvasNode[] = canvas.nodes.map((node) => (node.type === 'workflowNode' ? withoutResults(node) : node));
  const edges: CanvasEdge[] = [...canvas.edges];
  for (const node of canvas.nodes) {
    (results[node.id] ?? []).forEach((output, index) => {
      const id = `output-${node.id}-${output}`;
      nodes.push({ id, type: 'outputWorkflowNode', position: { x: node.position.x + index * RESULT_GAP, y: node.position.y + RESULT_DROP }, data: { label: 'Output' } });
      edges.push({ id: `xy-edge__${node.id}${output}-${id}`, type: 'workflowEdge', source: node.id, sourceHandle: output, target: id, targetHandle: null });
    });
  }
  return { nodes, edges };
}
