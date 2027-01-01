import { digest } from '../signed';
import { connectionFits, handlesOf } from './connections';
import { fromFile, splitCombine, toFile, type CatalogueTool, type WorkflowFile } from './file';
import { blocksOf, workflows } from './graph';
import { countedAlone } from './ids';
import type { Names } from './names';
import { hasValue, lacksOf } from './parameters';
import { ONE_RESULT, resultsOf } from './results';
import type { Canvas, CanvasNode, Rules, ToolNode } from './types';

// The workflow the nodes approve: no positions, no names and no data. Its digest is its name.
export type StudyParameter = { enabled: true; value: string };
export type StudyBlock =
  | { id: string; type: 'workflowNode'; data: { repo: string; paramValues: Record<string, StudyParameter> } }
  | { id: string; type: 'inputWorkflowNode' | 'outputWorkflowNode' };
export type StudyEdge = { source: string; sourceHandle: string; target: string; targetHandle?: string };
export interface StudyWorkflow {
  nodes: StudyBlock[];
  edges: StudyEdge[];
}

export const noDigest = (step: string) => `${step} has no digest, so the nodes cannot approve it.`;
export const notInCatalogue = (step: string) => `${step} is not in the signed catalogue, so the nodes cannot approve it.`;
export const edgeDoesNotFit = (from: string, to: string) => `The line from ${from} to ${to} does not fit.`;
export const ONE_WORKFLOW = 'Choose one of the workflows on the canvas.';

// Compared with <, which is the same in every browser, and not with localeCompare, which follows its language.
const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const EDGE_KEYS = ['source', 'sourceHandle', 'target', 'targetHandle'] as const;
const byEdge = (a: StudyEdge, b: StudyEdge) => EDGE_KEYS.map((key) => order(a[key] ?? '', b[key] ?? '')).find((result) => result !== 0) ?? 0;

const packageOf = (reference = '') => reference.split('@', 2)[0];
const digestOf = (reference = '') => reference.split('@', 2)[1];

// Only the parameters the recipe has and that are on, each value as text. A flag counts by being
// on, so its value is always empty.
function parametersOf(node: ToolNode, rules: Pick<Rules, 'toolOf'>): Record<string, StudyParameter> {
  const values = node.data.paramValues ?? {};
  const kept: Record<string, StudyParameter> = {};
  for (const parameter of rules.toolOf(node.data.label)?.parameters ?? []) {
    const chosen = values[parameter.name];
    if (chosen?.enabled !== true) continue;
    if (parameter.type === 'flag') kept[parameter.name] = { enabled: true, value: '' };
    else if (hasValue(chosen.value)) kept[parameter.name] = { enabled: true, value: String(chosen.value) };
  }
  return kept;
}

// The canvas without what does not go to the nodes: the blocks that join, the data, and the rest of
// what the builder keeps on a block. The outputs that come back each get an Output block.
export function formOf(canvas: Canvas, rules: Pick<Rules, 'toolOf'>): StudyWorkflow {
  const { canvas: plain } = splitCombine(canvas);
  const results = resultsOf(plain, rules);
  const nodes: StudyBlock[] = [];
  const edges: StudyEdge[] = [];
  for (const node of plain.nodes) {
    if (node.type === 'workflowNode') nodes.push({ id: node.id, type: 'workflowNode', data: { repo: node.data.repo ?? '', paramValues: parametersOf(node, rules) } });
    else if (node.type === 'inputWorkflowNode') nodes.push({ id: node.id, type: 'inputWorkflowNode' });
    for (const output of results[node.id] ?? []) {
      const id = `output-${node.id}-${output}`;
      nodes.push({ id, type: 'outputWorkflowNode' });
      edges.push({ source: node.id, sourceHandle: output, target: id });
    }
  }
  for (const edge of plain.edges) {
    edges.push({ source: edge.source, sourceHandle: edge.sourceHandle ?? '', target: edge.target, ...(edge.targetHandle ? { targetHandle: edge.targetHandle } : {}) });
  }
  return { nodes: nodes.sort((a, b) => order(a.id, b.id)), edges: edges.sort(byEdge) };
}

// Why the nodes could not approve the workflow, one line for each thing.
export function formProblems(canvas: Canvas, rules: Rules, catalogue: CatalogueTool[]): string[] {
  const { canvas: plain } = splitCombine(canvas);
  if (workflows(plain).length > 1) return [ONE_WORKFLOW];
  const problems: string[] = [];
  const nodeOf = new Map(plain.nodes.map((node) => [node.id, node]));
  for (const node of plain.nodes) {
    if (node.type !== 'workflowNode') continue;
    const label = node.data.label;
    const tool = rules.toolOf(label);
    if (!tool) {
      problems.push(`${label} is not loaded.`);
      continue;
    }
    const built = digestOf(node.data.repo);
    if (!built) problems.push(noDigest(label));
    else if (!catalogue.some((entry) => entry.repo === packageOf(node.data.repo) && entry.digest === built)) problems.push(notInCatalogue(label));
    const inputs = tool.io?.inputs ?? [];
    for (const input of inputs) {
      if (plain.edges.some((edge) => edge.target === node.id && edge.targetHandle === input.name)) continue;
      problems.push(inputs.length > 1 ? `${label} has nothing in ${input.name}.` : `${label} has nothing to read.`);
    }
    for (const lack of lacksOf(tool, node.data.paramValues)) problems.push(`${label} needs a value for ${lack.parameter}.`);
  }
  for (const edge of plain.edges) {
    const source = nodeOf.get(edge.source) as CanvasNode;
    const target = nodeOf.get(edge.target) as CanvasNode;
    const handles = handlesOf(source, rules)[1].includes(edge.sourceHandle ?? '') && handlesOf(target, rules)[0].includes(edge.targetHandle ?? '');
    // The data does not go, so only an edge between two steps has types to compare.
    const fits = handles && (source.type !== 'workflowNode' || connectionFits(source, edge.sourceHandle, target, edge.targetHandle, rules));
    if (!fits) problems.push(edgeDoesNotFit(source.data.label, target.data.label));
  }
  const results = resultsOf(plain, rules);
  if (!Object.values(results).some((outputs) => outputs.length > 0)) problems.push(ONE_RESULT);
  return problems;
}

export function studyForm(canvas: Canvas, rules: Rules, catalogue: CatalogueTool[]): { workflow: StudyWorkflow } | { problems: string[] } {
  const problems = formProblems(canvas, rules, catalogue);
  return problems.length > 0 ? { problems } : { workflow: formOf(canvas, rules) };
}

// One workflow of the canvas, with the blocks that join what it gives, and only its own name. Its
// blocks are counted as if it were alone, so their ids are not those of the canvas.
export function oneWorkflow(canvas: WorkflowFile, members: string[]): WorkflowFile {
  const ids = new Set(members);
  const names: Names = Object.fromEntries(Object.entries(canvas.names ?? {}).filter(([id]) => ids.has(id)));
  return countedAlone({ ...blocksOf(canvas, members), names, ...(canvas.testWith ? { testWith: canvas.testWith } : {}) });
}

// The drawing the members open in the builder: what an export without the data writes. No data
// and no name of a file go, because a name can say whose data it is, and every member reads it.
// A value that is off does not go either: the nodes do not see it, and nobody would know it is there.
export function drawingOf(canvas: WorkflowFile, rules: Pick<Rules, 'toolOf'>): unknown {
  const nodes = canvas.nodes.map((node): CanvasNode => {
    if (node.type !== 'workflowNode') return node;
    const on = Object.entries(node.data.paramValues ?? {}).filter(([, value]) => value.enabled);
    return { ...node, data: { ...node.data, paramValues: Object.fromEntries(on) } };
  });
  return JSON.parse(toFile({ ...canvas, nodes }, { withData: false, rules }));
}

// The drawing saved with a workflow counts only when its own form gives the same digest.
export async function drawingMatches(drawing: unknown, expected: string, rules: Pick<Rules, 'toolOf'>): Promise<WorkflowFile | null> {
  if (drawing === null || drawing === undefined) return null;
  const read = fromFile(JSON.stringify(drawing));
  if ('error' in read) return null;
  return (await digest(formOf(read.canvas, rules))) === expected ? read.canvas : null;
}

const ROW = 120;

const numberOf = (id: string) => Number(/-(\d+)$/.exec(id)?.[1] ?? 0);

// The workflow the nodes approved, drawn with its blocks one under the other in the order they run.
// The blocks get no names: the builder finds each tool by its package. They come by number, because
// that is how they are counted again when it goes back to a study, and as text 10 comes before 2.
export function drawingOfApproved(workflow: StudyWorkflow): WorkflowFile {
  const asFile = {
    nodes: [...workflow.nodes].sort((a, b) => numberOf(a.id) - numberOf(b.id)).map((node) => ({ id: node.id, type: node.type, data: node.type === 'workflowNode' ? { repo: node.data.repo, paramValues: node.data.paramValues } : {} })),
    edges: workflow.edges,
  };
  const read = fromFile(JSON.stringify(asFile));
  if ('error' in read) return { nodes: [], edges: [] };
  const placed = new Map(workflows(read.canvas).flatMap((ids) => ids.map((id, index) => [id, index] as const)));
  return { ...read.canvas, nodes: read.canvas.nodes.map((node) => ({ ...node, position: { x: 0, y: (placed.get(node.id) ?? 0) * ROW } })) };
}

export type Shared = { digest: string; about: { name: string } | null; added_at: string };

// A study has a workflow once for each of its versions that keeps it. Here each comes once, as the
// newest of those versions has it, in the order they come.
export function oneOfEach<T extends { digest: string; study_version: number }>(shared: T[]): T[] {
  const newest = new Map<string, T>();
  for (const item of shared) if (!newest.has(item.digest) || newest.get(item.digest)!.study_version < item.study_version) newest.set(item.digest, item);
  return [...newest.values()];
}

// The version of each workflow among those that have the same name, by when each was first shared. Two
// shared in the same instant go by digest, so every member counts the same.
export function versionsByName(shared: Shared[]): Map<string, number> {
  const first = new Map<string, Shared>();
  for (const item of shared) if (!first.has(item.digest) || Date.parse(item.added_at) < Date.parse(first.get(item.digest)!.added_at)) first.set(item.digest, item);
  const groups = new Map<string, Shared[]>();
  for (const item of first.values()) {
    const name = item.about?.name ?? '';
    groups.set(name, [...(groups.get(name) ?? []), item]);
  }
  const versions = new Map<string, number>();
  for (const items of groups.values()) {
    const sorted = [...items].sort((a, b) => Date.parse(a.added_at) - Date.parse(b.added_at) || order(a.digest, b.digest));
    sorted.forEach((item, index) => versions.set(item.digest, index + 1));
  }
  return versions;
}
