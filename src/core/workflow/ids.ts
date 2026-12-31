import type { Names } from './names';
import type { CanvasEdge, CanvasNode } from './types';

// The agent names a Snakemake rule after each block, with its dots and hyphens as
// underscores, and refuses an id that does not make a Python name.
export function ruleNameOf(id: string): string {
  return id.replace(/[.-]/g, '_');
}

export function makesRuleName(id: string): boolean {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(ruleNameOf(id));
}

// "<tool id>-<n>" or "input-<n>", with the first number free on the canvas. Two blocks
// added at the same moment used to get the same id from the clock. Two ids that only
// differ in a dot or a hyphen would make the same rule, so both count as taken.
export function newId(prefix: string, taken: Iterable<string>): string {
  const rules = new Set([...taken].map(ruleNameOf));
  for (let n = 1; ; n += 1) {
    const id = `${prefix}-${n}`;
    if (!rules.has(ruleNameOf(id))) return id;
  }
}

interface Renamed {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  names?: Names;
}

// The prefix of a new id: the tool's id when it is known, and a name a rule can take.
function prefixOf(node: CanvasNode, toolId: (label: string) => string | undefined): string {
  if (node.type === 'inputWorkflowNode') return 'input';
  if (node.type === 'outputWorkflowNode') return 'output';
  if (node.type === 'combineNode') return 'join';
  const prefix = toolId(node.data.label) ?? node.data.label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return makesRuleName(`${prefix}-1`) ? prefix : 'step';
}

// A workflow with a new id on each block, free among those taken. Its links and its names go with
// the blocks.
function withIds<T extends Renamed>(workflow: T, taken: Iterable<string>, prefix: (node: CanvasNode) => string): T {
  const used = [...taken];
  const ids = new Map<string, string>();
  for (const node of workflow.nodes) {
    const id = newId(prefix(node), used);
    used.push(id);
    ids.set(node.id, id);
  }
  const nodes = workflow.nodes.map((node) => ({ ...node, id: ids.get(node.id)! }));
  const edges = workflow.edges
    .filter((edge) => ids.has(edge.source) && ids.has(edge.target))
    .map((edge) => {
      const source = ids.get(edge.source)!;
      const target = ids.get(edge.target)!;
      return { ...edge, id: `${source}-${edge.sourceHandle ?? 'out'}-${target}-${edge.targetHandle ?? 'in'}`, source, target };
    });
  const names = workflow.names && Object.fromEntries(Object.entries(workflow.names).flatMap(([id, name]) => (ids.has(id) ? [[ids.get(id)!, name]] : [])));
  return { ...workflow, nodes, edges, ...(names ? { names } : {}) };
}

// A workflow from a file or a template, to join what is on the canvas.
export const freshIds = <T extends Renamed>(workflow: T, taken: Iterable<string>, toolId: (label: string) => string | undefined = () => undefined): T =>
  withIds(workflow, taken, (node) => prefixOf(node, toolId));

// A workflow with its blocks counted as if it were alone on the canvas. A study knows it by a digest
// that has their ids in it, so what else was on the canvas cannot be in them: the same workflow
// would be another one, and the nodes would have to approve it again.
export const countedAlone = <T extends Renamed>(workflow: T): T => withIds(workflow, [], (node) => node.id.replace(/-\d+$/, ''));
