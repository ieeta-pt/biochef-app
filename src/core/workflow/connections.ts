import { needsFile } from './parameters';
import type { Canvas, CanvasEdge, CanvasNode, InputNode, Rules } from './types';

// The handles of a node, inputs first. An output node has one input with no name.
export function handlesOf(node: CanvasNode, { toolOf }: Pick<Rules, 'toolOf'>): [(string | undefined)[], string[]] {
  if (node.type === 'inputWorkflowNode') return [[], ['out']];
  if (node.type === 'outputWorkflowNode') return [[undefined], []];
  if (node.type === 'combineNode') return [['in'], []];
  const { inputs = [], outputs = [] } = toolOf(node.data.label)?.io ?? {};
  return [inputs.map((input) => input.name), outputs.map((output) => output.name)];
}

// Any text type also counts as TEXT, so a tool that takes TEXT, like grep, takes it.
export function typesFit(sourceTypes: string[], targetTypes: string[], { isBinaryType }: Pick<Rules, 'isBinaryType'>): boolean {
  const types = [...sourceTypes];
  if (!types.includes('TEXT') && types.some((type) => !isBinaryType(type))) types.push('TEXT');
  return types.some((type) => targetTypes.includes(type));
}

// "VCF", "SAM or BAM", "SAM, BAM or CRAM".
export function eitherOf(types: string[]): string {
  return types.length > 1 ? `${types.slice(0, -1).join(', ')} or ${types[types.length - 1]}` : types.join('');
}

// What a data block gives: the type the person chose, or the one of an example of the editor, when
// it is of the same kind as the data, text or binary. Otherwise what its content looks like.
// The detection alone would read some examples of the editor as another type.
export function typesOfData(node: InputNode, rules: Pick<Rules, 'detectTypes' | 'isBinaryType'>): string[] {
  const value = node.data.outputs?.out as { kind?: unknown } | undefined;
  const types = rules.detectTypes(value);
  const { readAs } = node.data;
  if (!readAs) return types;
  // One still without its data is of the type it was made for, as when it stands for a dataset of a node.
  if (value === undefined || types.includes(readAs)) return [readAs];
  const sameKind = (value?.kind === 'text' && !rules.isBinaryType(readAs)) || (value?.kind === 'binary' && rules.isBinaryType(readAs));
  return sameKind ? [readAs] : types;
}

// Every type a block gives, from one of its outputs or from all of them.
export function typesGiven(node: CanvasNode, rules: Pick<Rules, 'toolOf' | 'detectTypes' | 'isBinaryType'>, handle?: string | null): string[] {
  if (node.type === 'inputWorkflowNode') return typesOfData(node, rules);
  if (node.type !== 'workflowNode') return [];
  const outputs = rules.toolOf(node.data.label)?.io?.outputs ?? [];
  const chosen = handle == null ? outputs : outputs.filter((output) => output.name === handle);
  return [...new Set(chosen.flatMap((output) => output.types))];
}

// Why a connection cannot be made, said where it was tried, or null when it can.
export function connectionProblem(
  source: CanvasNode | undefined,
  sourceHandle: string | null | undefined,
  target: CanvasNode | undefined,
  targetHandle: string | null | undefined,
  rules: Rules,
): string | null {
  if (!source || !target || target.type !== 'workflowNode') return null;
  // A dot that is not an input of the target, or an output of the source, is no connection at all.
  const takes = rules.toolOf(target.data.label)?.io?.inputs?.find((port) => port.name === targetHandle)?.types ?? [];
  if (takes.length === 0) return null;
  const outputs = source.type === 'workflowNode' ? rules.toolOf(source.data.label)?.io?.outputs ?? [] : [];
  if (source.type === 'workflowNode' && !outputs.some((port) => port.name === sourceHandle)) return null;
  if (source.type === 'outputWorkflowNode') return null;
  if (connectionFits(source, sourceHandle, target, targetHandle, rules)) return null;
  const gives = typesGiven(source, rules, sourceHandle);
  // The first type it gives is enough to see the mismatch: none of the others fits either.
  const what = gives.length === 0 ? 'this has no data yet' : `this gives ${gives[0]}`;
  return `${target.data.label} takes ${eitherOf(takes)}, and ${what}.`;
}

export function connectionFits(
  source: CanvasNode | undefined,
  sourceHandle: string | null | undefined,
  target: CanvasNode | undefined,
  targetHandle: string | null | undefined,
  rules: Rules,
): boolean {
  if (!source || !target) return false;
  if (target.type === 'outputWorkflowNode') return true;

  let sourceTypes: string[] | undefined;
  if (source.type === 'inputWorkflowNode') sourceTypes = typesOfData(source, rules);
  else if (source.type === 'workflowNode') {
    sourceTypes = rules.toolOf(source.data.label)!.io!.outputs!.find((port) => port.name === sourceHandle)!.types;
  }
  if (!sourceTypes) return false;

  // What the nodes send back from a step, as text, can be joined.
  if (target.type === 'combineNode') return source.type === 'workflowNode' && sourceTypes.some((type) => !rules.isBinaryType(type));
  if (target.type !== 'workflowNode') return false;
  const targetTypes = rules.toolOf(target.data.label)!.io!.inputs!.find((port) => port.name === targetHandle)!.types;
  if (!targetTypes) return false;

  return typesFit(sourceTypes, targetTypes, rules);
}

export interface CutEdge {
  from: string;
  to: string;
  tool: string;
  side: 'input' | 'output';
}

// A file can name an input or an output its tool does not have now. The canvas would not draw
// that edge, and it would stay in the workflow with nobody seeing it.
export function cutLooseEdges(canvas: Canvas, rules: Pick<Rules, 'toolOf'>): { edges: CanvasEdge[]; cut: CutEdge[] } {
  const nodeOf = new Map(canvas.nodes.map((node) => [node.id, node]));
  const cut: CutEdge[] = [];
  const edges = canvas.edges.flatMap((edge): CanvasEdge[] => {
    const source = nodeOf.get(edge.source);
    const target = nodeOf.get(edge.target);
    if (!source || !target) return [];
    const ends = { from: source.data.label, to: target.data.label };
    if (!handlesOf(source, rules)[1].includes(edge.sourceHandle ?? '')) {
      cut.push({ ...ends, tool: source.data.label, side: 'output' });
      return [];
    }
    if (target.type === 'outputWorkflowNode') return [{ ...edge, targetHandle: null }];
    if (!handlesOf(target, rules)[0].includes(edge.targetHandle ?? '')) {
      cut.push({ ...ends, tool: target.data.label, side: 'input' });
      return [];
    }
    return [edge];
  });
  return { edges, cut };
}

// How a node added after a chosen one joins it: by itself when one input fits, or by asking which
// when several do, since the first would be a guess and a wrong edge is easy to miss. An output
// that feeds nothing comes first, and one in use can feed one more step. `sourceHandle` keeps it
// to one output, as when a dot is pulled out.
export type Joining = { edge: CanvasEdge } | { choose: { sourceHandle: string; inputs: string[] } } | null;

export function joinWhenAdded(chosen: CanvasNode, added: CanvasNode, edges: CanvasEdge[], rules: Rules, sourceHandle?: string): Joining {
  const [, outputs] = handlesOf(chosen, rules);
  const [inputs] = handlesOf(added, rules);
  if (inputs.length === 0) return null;

  const used = (handle: string) => edges.some((edge) => edge.source === chosen.id && edge.sourceHandle === handle);
  const order = [...outputs.filter((output) => !used(output)), ...outputs.filter(used)];
  for (const handle of sourceHandle === undefined ? order : outputs.filter((output) => output === sourceHandle)) {
    const fitting = inputs.filter((targetHandle) => connectionFits(chosen, handle, added, targetHandle, rules));
    if (fitting.length === 0) continue;
    if (fitting.length > 1) return { choose: { sourceHandle: handle, inputs: fitting.filter((input) => input !== undefined) } };
    return { edge: { source: chosen.id, sourceHandle: handle, target: added.id, targetHandle: fitting[0] } };
  }
  return null;
}

// Where a line pulled from an output and let go of over a block goes: to the input that takes it,
// an empty one before one that has data already. When more than one empty input takes it, the
// person chooses. Otherwise, why it cannot go there.
export type Landing = { edge: CanvasEdge } | { choose: { sourceHandle: string; inputs: string[] } } | { problem: string };

export function landOn(canvas: Canvas, giver: CanvasNode, sourceHandle: string, target: CanvasNode, rules: Rules): Landing {
  const loop = loopProblem(canvas, giver.id, target.id);
  if (loop) return { problem: loop };
  const [inputs] = handlesOf(target, rules);
  if (inputs.length === 0) return { problem: `${target.data.label} takes nothing in.` };
  const fitting = inputs.filter((input) => connectionFits(giver, sourceHandle, target, input, rules));
  if (fitting.length === 0) {
    const problem = connectionProblem(giver, sourceHandle, target, inputs[0], rules);
    return { problem: problem ?? `${target.data.label} does not take what this gives.` };
  }
  const fed = (input: string | undefined) => canvas.edges.some((edge) => edge.target === target.id && (edge.targetHandle ?? undefined) === input);
  const empty = fitting.filter((input) => !fed(input));
  const choices = empty.length > 0 ? empty : fitting;
  if (choices.length > 1) return { choose: { sourceHandle, inputs: choices.filter((input): input is string => input !== undefined) } };
  return { edge: { source: giver.id, sourceHandle, target: target.id, targetHandle: choices[0] ?? null } };
}

// The edge made by itself when a node is added below a chosen one, if there is one.
export function edgeWhenAdded(chosen: CanvasNode, added: CanvasNode, edges: CanvasEdge[], rules: Rules): CanvasEdge | null {
  const joining = joinWhenAdded(chosen, added, edges, rules);
  return joining && 'edge' in joining ? joining.edge : null;
}

// The type an edge carries, for its colour: the first the source gives that the target takes.
export function typeOnEdge(source: CanvasNode, sourceHandle: string | null | undefined, target: CanvasNode, targetHandle: string | null | undefined, rules: Rules): string | undefined {
  const gives = typesGiven(source, rules, sourceHandle);
  if (target.type !== 'workflowNode') return gives[0];
  const takes = rules.toolOf(target.data.label)?.io?.inputs?.find((port) => port.name === targetHandle)?.types ?? [];
  return gives.find((type) => typesFit([type], takes, rules)) ?? gives[0];
}

// What a line shows: whether it fits, and the type it carries. A block whose data is still to come,
// as in a workflow someone shared, has nothing to compare yet, only what its data was read as.
export function lineOf(source: CanvasNode | undefined, sourceHandle: string | null | undefined, target: CanvasNode | undefined, targetHandle: string | null | undefined, rules: Rules): { fits: boolean; type?: string } {
  if (!source || !target) return { fits: false };
  if (source.type === 'inputWorkflowNode' && needsFile(source)) {
    const takes = target.type === 'workflowNode' ? (rules.toolOf(target.data.label)?.io?.inputs?.find((port) => port.name === targetHandle)?.types ?? []) : [];
    const { readAs } = source.data;
    return { fits: true, type: readAs && typesFit([readAs], takes, rules) ? readAs : undefined };
  }
  if (!connectionFits(source, sourceHandle, target, targetHandle, rules)) return { fits: false };
  return { fits: true, type: typeOnEdge(source, sourceHandle, target, targetHandle, rules) };
}

export interface Source {
  node: string;
  handle: string;
  label: string;
}

// The block and the steps that come after it, so that none of them can feed it.
export function after(canvas: Pick<Canvas, 'edges'>, id: string): Set<string> {
  const found = new Set<string>([id]);
  const queue = [id];
  while (queue.length > 0) {
    const current = queue.shift()!;
    for (const edge of canvas.edges) {
      if (edge.source === current && !found.has(edge.target)) {
        found.add(edge.target);
        queue.push(edge.target);
      }
    }
  }
  return found;
}

// What an input of a step can come from: each output on the canvas that fits it, from a block
// that does not come after the step.
export function sourcesFor(canvas: Canvas, step: string, input: string, rules: Rules): Source[] {
  const target = canvas.nodes.find((node) => node.id === step);
  if (!target) return [];
  const later = after(canvas, step);
  const sources: Source[] = [];
  for (const node of canvas.nodes) {
    if (later.has(node.id)) continue;
    if (node.type === 'inputWorkflowNode') {
      if (connectionFits(node, 'out', target, input, rules)) sources.push({ node: node.id, handle: 'out', label: node.data.fileName ? `${node.data.label}, ${node.data.fileName}` : node.data.label });
    } else if (node.type === 'workflowNode') {
      const outputs = rules.toolOf(node.data.label)?.io?.outputs ?? [];
      for (const output of outputs) {
        if (connectionFits(node, output.name, target, input, rules)) sources.push({ node: node.id, handle: output.name, label: outputs.length > 1 ? `${node.data.label}, ${output.name}` : node.data.label });
      }
    }
  }
  return sources;
}

// Why a line from one block to another would make a loop, or null when it would not.
export function loopProblem(canvas: Canvas, source: string, target: string): string | null {
  if (!after(canvas, target).has(source)) return null;
  const label = (id: string) => canvas.nodes.find((node) => node.id === id)?.data.label ?? id;
  return source === target ? `${label(source)} cannot feed itself.` : `${label(source)} comes after ${label(target)}, so it cannot feed it.`;
}

// The edges with one input of a step fed by another output, or by nothing.
export function connectInput(edges: CanvasEdge[], step: string, input: string, source: { node: string; handle: string } | null): CanvasEdge[] {
  const kept = edges.filter((edge) => !(edge.target === step && edge.targetHandle === input));
  if (!source) return kept;
  return [...kept, { id: `xy-edge__${source.node}${source.handle}-${step}${input}`, type: 'workflowEdge', source: source.node, sourceHandle: source.handle, target: step, targetHandle: input }];
}
