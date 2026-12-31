import { COLUMN_USES, COMBINE_KINDS, COMBINE_NAMES, type ColumnUse, type CombineKind } from '../combine';
import type { Links, Names } from './names';
import type { TestWith } from './nodeFiles';
import { withResultNodes } from './results';
import { ownName } from './tryTool';
import type { Canvas, CanvasEdge, CanvasNode, CombineNode, NodeFile, ParameterValue, Position, Rules } from './types';

export interface Viewport {
  x: number;
  y: number;
  zoom: number;
}

export interface WorkflowFile extends Canvas {
  viewport?: Viewport;
  names?: Names;
  // Left out when a test runs on the data in each block.
  testWith?: TestWith;
  // Only in the draft of this browser: which workflow of its library each one is.
  links?: Links;
}

export type Read = { canvas: WorkflowFile } | { error: string };

// A block that joins what the nodes sent, as a file keeps it.
export interface CombineEntry {
  id: string;
  kind: CombineKind;
  position: Position;
  from?: { node: string; output: string };
  columns?: Record<string, ColumnUse>;
}

export const NOT_JSON = 'This file is not JSON.';
export const NOT_A_WORKFLOW = 'This JSON is not a BioChef workflow.';
export const missingTool = (step: string) => `The step "${step}" is missing its tool.`;

const NODE_TYPES = ['inputWorkflowNode', 'outputWorkflowNode', 'workflowNode'];

type Plain = Record<string, unknown>;
const isPlain = (value: unknown): value is Plain => typeof value === 'object' && value !== null && !Array.isArray(value);
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const text = (value: unknown): string | undefined => (typeof value === 'string' && value !== '' ? value : undefined);

const NAME_LENGTH = 200;

// Keys read from a file go into new objects, and "__proto__" would replace the prototype of one.
const entries = (value: Plain) => Object.entries(value).filter(([key]) => key !== '__proto__');

// The package and the digest of the build, as the agent reads them.
export function toolReference(repo: string, digest?: string): string {
  return digest ? `${repo}@${digest}` : repo;
}

function splitReference(reference: string | undefined): { repo?: string; digest?: string } {
  if (!reference) return {};
  const [repo, digest] = reference.split('@', 2);
  return { repo: repo || undefined, digest };
}

// What the canvas shows of a run starts empty, as after a reload.
const EMPTY_RUN = { outputs: {}, output: {}, toolMessages: {}, isRunning: false, runCalled: false };

// What a node keeps when it is written down: no run results, no messages, and of the
// input data only what keepValue returns. The files a data block holds for the other nodes are
// asked for as "more0", "more1" and on. The name of a file, and of the .gz it came in, goes only
// with what it holds, because a name can say whose data it is.
export function writtenNodes(nodes: CanvasNode[], keepValue: (value: unknown, node: string, key: string) => unknown): CanvasNode[] {
  return nodes.map((node) => {
    const outputs: Plain = {};
    if (node.type === 'inputWorkflowNode') {
      for (const [key, value] of Object.entries(node.data.outputs ?? {})) {
        const kept = keepValue(value, node.id, key);
        if (kept !== undefined) outputs[key] = kept;
      }
    }
    // What a run said stays on the canvas: a log can be long, and it is not part of the workflow.
    // Nor what a step ran on, which only says whether its result is from before a change.
    const { run: _run, nodeRuns: _nodeRuns, progress: _progress, ran: _ran, ...kept } = node.data as Plain;
    const data: Plain = { ...kept, ...EMPTY_RUN, outputs };
    delete data.moreFiles;
    if (node.type === 'inputWorkflowNode') {
      const more = (node.data.moreFiles ?? []).flatMap((file, index) => {
        const value = keepValue(file.out, node.id, `more${index}`);
        return value === undefined ? [] : [{ ...file, out: value }];
      });
      if (more.length > 0) data.moreFiles = more;
      if (Object.keys(outputs).length === 0) {
        delete data.fileName;
        delete data.unzippedFrom;
        data.label = ownName(node.data.label);
      }
    }
    return { ...node, data } as CanvasNode;
  });
}

const isText = (value: unknown) => isPlain(value) && value.kind === 'text' && typeof value.data === 'string';

// The blocks that join what the nodes sent go apart, in "combine": a builder that does not know
// them opens and runs the rest, as it would refuse an edge to a block it does not know.
export function splitCombine(canvas: Canvas): { canvas: Canvas; combine: CombineEntry[] } {
  const joins = canvas.nodes.filter((node): node is CombineNode => node.type === 'combineNode');
  const ids = new Set(joins.map((node) => node.id));
  const combine = joins.map((node): CombineEntry => {
    const edge = canvas.edges.find((candidate) => candidate.target === node.id);
    const columns = node.data.columns && Object.keys(node.data.columns).length > 0 ? { columns: node.data.columns } : {};
    return { id: node.id, kind: node.data.kind, position: node.position, ...(edge?.sourceHandle ? { from: { node: edge.source, output: edge.sourceHandle } } : {}), ...columns };
  });
  const nodes = canvas.nodes.filter((node) => !ids.has(node.id));
  const edges = canvas.edges.filter((edge) => !ids.has(edge.source) && !ids.has(edge.target));
  return { canvas: { ...canvas, nodes, edges }, combine };
}

// What a file or a draft writes of a canvas: the workflow as other readers expect it, with the
// results as Output blocks, and the blocks that join apart. `keepValue` says what data stays.
export function written(canvas: WorkflowFile, rules: Pick<Rules, 'toolOf'>, keepValue: (value: unknown, node: string, key: string) => unknown): Record<string, unknown> {
  const { canvas: workflow, combine } = splitCombine(canvas);
  const withResults = withResultNodes(workflow, rules);
  const nodes = writtenNodes(withResults.nodes, keepValue);
  return { nodes, edges: withResults.edges, viewport: canvas.viewport, names: canvas.names, ...testWithOf(canvas), ...(combine.length > 0 ? { combine } : {}) };
}

// The data of the input nodes stays out unless asked for: the file is meant to be shared.
// With `runs`, what ran of it goes too, apart, where an editor that opens the workflow does not look.
export function toFile(canvas: WorkflowFile, { withData, rules, runs }: { withData: boolean; rules: Pick<Rules, 'toolOf'>; runs?: unknown[] }): string {
  return JSON.stringify({ ...written(canvas, rules, (value) => (withData && isText(value) ? value : undefined)), ...(runs && { runs }) }, null, 2);
}

// Written only when it is not the usual.
export const testWithOf = (canvas: WorkflowFile): Pick<WorkflowFile, 'testWith'> => (canvas.testWith === 'files' ? { testWith: 'files' } : {});

// How many data blocks hold text that a file could take.
export function inputsWithData(canvas: Canvas): number {
  return canvas.nodes.filter((node) => node.type === 'inputWorkflowNode' && Object.values(node.data.outputs ?? {}).some(isText)).length;
}

export function hasInputData(canvas: Canvas): boolean {
  return inputsWithData(canvas) > 0;
}

function readPosition(value: unknown): Position {
  return isPlain(value) && isNumber(value.x) && isNumber(value.y) ? { x: value.x, y: value.y } : { x: 0, y: 0 };
}

function readParameters(value: unknown): Record<string, ParameterValue> {
  const parameters: Record<string, ParameterValue> = {};
  if (!isPlain(value)) return parameters;
  for (const [name, parameter] of entries(value)) {
    if (!isPlain(parameter)) continue;
    const kept: ParameterValue = { enabled: parameter.enabled === true };
    if (['string', 'number', 'boolean'].includes(typeof parameter.value)) kept.value = parameter.value;
    parameters[name] = kept;
  }
  return parameters;
}

function readOutputs(value: unknown, references: boolean): Plain {
  const outputs: Plain = {};
  if (!isPlain(value)) return outputs;
  for (const [key, output] of entries(value)) {
    if (isText(output) || (references && isPlain(output) && output.kind === 'reference' && typeof output.data === 'string')) {
      outputs[key] = { kind: (output as Plain).kind, data: (output as Plain).data };
    }
  }
  return outputs;
}

// A data block holds at most this many files, one for each node.
export const MOST_NODES = 100;

// The name of a file and of the .gz it came in, cut to a length a panel can show.
function readFileNames(file: Plain): Pick<NodeFile, 'fileName' | 'unzippedFrom'> {
  const names: Pick<NodeFile, 'fileName' | 'unzippedFrom'> = {};
  for (const key of ['fileName', 'unzippedFrom'] as const) {
    const name = text(file[key]);
    if (name) names[key] = name.slice(0, NAME_LENGTH);
  }
  return names;
}

function readMoreFiles(value: unknown, references: boolean): { moreFiles?: NodeFile[] } {
  if (!Array.isArray(value)) return {};
  const more = value.slice(0, MOST_NODES - 1).flatMap((file) => {
    if (!isPlain(file)) return [];
    const out = readOutputs({ out: file.out }, references).out;
    if (out === undefined) return [];
    return [{ ...readFileNames(file), out }];
  });
  return more.length > 0 ? { moreFiles: more } : {};
}

function readNode(value: unknown, references: boolean): CanvasNode | string {
  if (!isPlain(value) || !text(value.id) || !NODE_TYPES.includes(value.type as string)) return NOT_A_WORKFLOW;
  const id = value.id as string;
  const data = isPlain(value.data) ? value.data : {};
  const position = readPosition(value.position);
  if (value.type === 'inputWorkflowNode') {
    return {
      id,
      type: 'inputWorkflowNode',
      position,
      data: {
        label: text(data.label) ?? 'Input',
        outputs: readOutputs(data.outputs, references),
        ...readFileNames(data),
        ...(text(data.readAs) ? { readAs: data.readAs as string } : {}),
        ...readMoreFiles(data.moreFiles, references),
      },
    };
  }
  if (value.type === 'outputWorkflowNode') {
    return { id, type: 'outputWorkflowNode', position, data: { label: text(data.label) ?? 'Output', ...EMPTY_RUN } };
  }
  const label = text(data.label);
  const repo = text(data.repo);
  if (!label && !splitReference(repo).repo) return missingTool(id);
  return {
    id,
    type: 'workflowNode',
    position,
    data: {
      label: label ?? '',
      ...(repo ? { repo } : {}),
      ...(text(data.version) ? { version: data.version as string } : {}),
      paramValues: readParameters(data.paramValues),
      ...EMPTY_RUN,
    },
  };
}

const MOST_COLUMNS = 500;

function readColumns(value: unknown): { columns?: Record<string, ColumnUse> } {
  if (!isPlain(value)) return {};
  const columns: Record<string, ColumnUse> = {};
  for (const [key, use] of entries(value).slice(0, MOST_COLUMNS)) {
    if (key.length <= NAME_LENGTH && COLUMN_USES.includes(use as ColumnUse)) columns[key] = use as ColumnUse;
  }
  return Object.keys(columns).length > 0 ? { columns } : {};
}

// The blocks that join, each with the edge from the step whose output it joins, when that step
// is in the file.
function readCombine(value: unknown, nodes: CanvasNode[], taken: Set<string>): { nodes: CombineNode[]; edges: CanvasEdge[] } {
  const read: { nodes: CombineNode[]; edges: CanvasEdge[] } = { nodes: [], edges: [] };
  if (!Array.isArray(value)) return read;
  for (const entry of value.slice(0, MOST_NODES)) {
    if (!isPlain(entry) || !text(entry.id) || taken.has(entry.id as string) || !COMBINE_KINDS.includes(entry.kind as CombineKind)) continue;
    const id = entry.id as string;
    const kind = entry.kind as CombineKind;
    taken.add(id);
    read.nodes.push({ id, type: 'combineNode', position: readPosition(entry.position), data: { label: COMBINE_NAMES[kind], kind, ...readColumns(entry.columns) } });
    const from = isPlain(entry.from) ? entry.from : {};
    const step = nodes.find((node) => node.id === from.node && node.type === 'workflowNode');
    if (step && text(from.output)) {
      const output = from.output as string;
      read.edges.push({ id: `${step.id}-${output}-${id}-in`, type: 'workflowEdge', source: step.id, sourceHandle: output, target: id, targetHandle: 'in' });
    }
  }
  return read;
}

function readNames(value: unknown, ids: Set<string>): Names | undefined {
  if (!isPlain(value)) return;
  const names: Names = {};
  for (const [id, name] of entries(value)) {
    if (ids.has(id) && typeof name === 'string' && name.trim()) names[id] = name.trim().slice(0, NAME_LENGTH);
  }
  return names;
}

function readEdge(value: unknown, ids: Set<string>): CanvasEdge | undefined {
  if (!isPlain(value) || !ids.has(value.source as string) || !ids.has(value.target as string)) return;
  const source = value.source as string;
  const target = value.target as string;
  const sourceHandle = typeof value.sourceHandle === 'string' ? value.sourceHandle : null;
  const targetHandle = typeof value.targetHandle === 'string' ? value.targetHandle : null;
  const id = text(value.id) ?? `xy-edge__${source}${sourceHandle ?? ''}-${target}${targetHandle ?? ''}`;
  return { id, type: 'workflowEdge', source, sourceHandle, target, targetHandle };
}

// Whether a JSON file is meant as a workflow of BioChef: an object with its nodes, or text that
// names them and does not read, so that a broken workflow still says what is wrong with it.
// Any other JSON is data.
export function looksLikeWorkflow(fileText: string): boolean {
  try {
    const raw: unknown = JSON.parse(fileText);
    return isPlain(raw) && 'nodes' in raw;
  } catch {
    return /"nodes"\s*:/.test(fileText);
  }
}

// A file can come from anyone, so only the known fields, with the right types, are kept.
// References to data kept in the browser only make sense in a draft of this browser.
export function fromFile(fileText: string, { references = false }: { references?: boolean } = {}): Read {
  let raw: unknown;
  try {
    raw = JSON.parse(fileText);
  } catch {
    return { error: NOT_JSON };
  }
  if (!isPlain(raw) || !Array.isArray(raw.nodes) || (raw.edges !== undefined && !Array.isArray(raw.edges))) {
    return { error: NOT_A_WORKFLOW };
  }

  const read: CanvasNode[] = [];
  const all = new Set<string>();
  for (const value of raw.nodes) {
    const node = readNode(value, references);
    if (typeof node === 'string') return { error: node };
    if (all.has(node.id)) return { error: NOT_A_WORKFLOW };
    all.add(node.id);
    read.push(node);
  }
  const allEdges = ((raw.edges ?? []) as unknown[]).map((value) => readEdge(value, all)).filter((edge) => edge !== undefined);

  // The Output blocks leave the canvas. What they said stays on each step, as the outputs of it that
  // come back, and when a file has none, the default ones come back.
  const outputIds = new Set(read.filter((node) => node.type === 'outputWorkflowNode').map((node) => node.id));
  const results = new Map<string, string[]>();
  for (const edge of allEdges) {
    if (!outputIds.has(edge.target) || !edge.sourceHandle) continue;
    results.set(edge.source, [...new Set([...(results.get(edge.source) ?? []), edge.sourceHandle])]);
  }
  const nodes = read
    .filter((node) => node.type !== 'outputWorkflowNode')
    .map((node) => (node.type === 'workflowNode' && outputIds.size > 0 ? { ...node, data: { ...node.data, results: results.get(node.id) ?? [] } } : node));
  const ids = new Set(nodes.map((node) => node.id));
  const edges = allEdges.filter((edge) => ids.has(edge.source) && ids.has(edge.target));

  const joins = readCombine(raw.combine, nodes, new Set(all));
  const canvas: WorkflowFile = { nodes: [...nodes, ...joins.nodes], edges: [...edges, ...joins.edges] };
  const viewport = raw.viewport;
  if (isPlain(viewport) && isNumber(viewport.x) && isNumber(viewport.y) && isNumber(viewport.zoom)) {
    canvas.viewport = { x: viewport.x, y: viewport.y, zoom: viewport.zoom };
  }
  const names = readNames(raw.names, new Set([...ids, ...joins.nodes.map((node) => node.id)]));
  if (names) canvas.names = names;
  if (raw.testWith === 'files') canvas.testWith = 'files';
  const links = references ? readNames(raw.links, new Set([...ids, ...joins.nodes.map((node) => node.id)])) : undefined;
  if (links) canvas.links = links;
  return { canvas };
}

export interface CatalogueTool {
  name: string;
  repo: string;
  version?: string;
  digest?: string;
}

export type Match =
  | { step: string; tool: string; state: 'same' }
  | { step: string; tool: string; state: 'other version'; was?: string; now?: string }
  | { step: string; tool: string; state: 'missing' };

// The canvas without some of its steps, nor the edges that go to them or come from them.
export function withoutSteps(canvas: WorkflowFile, gone: Set<string>): WorkflowFile {
  return {
    ...canvas,
    nodes: canvas.nodes.filter((node) => !gone.has(node.id)),
    edges: canvas.edges.filter((edge) => !gone.has(edge.source) && !gone.has(edge.target)),
  };
}

// Each tool is looked up by its package, and in files made before they named it, by its name.
// A step whose tool is gone leaves the canvas with its edges. The others take the build the
// catalogue has now, because that is the one that runs.
export function matchTools(canvas: WorkflowFile, catalogue: CatalogueTool[]): { canvas: WorkflowFile; matches: Match[] } {
  const byRepo = new Map(catalogue.map((tool) => [tool.repo, tool]));
  const byName = new Map(catalogue.map((tool) => [tool.name, tool]));
  const matches: Match[] = [];
  const gone = new Set<string>();

  const nodes = canvas.nodes.map((node): CanvasNode => {
    if (node.type !== 'workflowNode') return node;
    const { repo, digest } = splitReference(node.data.repo);
    const tool = (repo && byRepo.get(repo)) || byName.get(node.data.label);
    if (!tool) {
      matches.push({ step: node.id, tool: node.data.label || repo || node.id, state: 'missing' });
      gone.add(node.id);
      return node;
    }
    const otherDigest = digest && tool.digest && digest !== tool.digest;
    const otherVersion = node.data.version && tool.version && node.data.version !== tool.version;
    matches.push(
      otherDigest || otherVersion
        ? { step: node.id, tool: tool.name, state: 'other version', was: node.data.version, now: tool.version }
        : { step: node.id, tool: tool.name, state: 'same' },
    );
    const data = { ...node.data, label: tool.name, repo: toolReference(tool.repo, tool.digest) };
    if (tool.version) data.version = tool.version;
    else delete data.version;
    return { ...node, data };
  });

  return { canvas: withoutSteps({ ...canvas, nodes }, gone), matches };
}
