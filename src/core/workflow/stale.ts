import type { TestWith } from './nodeFiles';
import type { Canvas, Rules } from './types';

// What a step ran on: its build, the values that go to the command, and what fed each input.
export interface RanOn {
  // When the test started, which does not count to tell whether something changed.
  at?: string;
  tool: string;
  values: string;
  inputs: { input: string; from: string; handle: string; data?: unknown[]; readAs?: string }[];
}

export function ranOn(canvas: Canvas, id: string, rules: Rules, testWith: TestWith): RanOn | null {
  const node = canvas.nodes.find((each) => each.id === id);
  if (node?.type !== 'workflowNode') return null;
  const parameters = rules.toolOf(node.data.label)?.parameters ?? [];
  const values = parameters.flatMap((parameter) => { const chosen = node.data.paramValues?.[parameter.name]; return chosen?.enabled ? [[parameter.name, String(chosen.value ?? '')]] : []; });
  const inputs = canvas.edges.filter((edge) => edge.target === id).map((edge) => {
    const source = canvas.nodes.find((each) => each.id === edge.source);
    const base = { input: String(edge.targetHandle), from: edge.source, handle: String(edge.sourceHandle) };
    if (source?.type !== 'inputWorkflowNode') return base;
    const files = testWith === 'files' ? (source.data.moreFiles ?? []).map((file) => file.out) : [];
    return { ...base, data: [source.data.outputs?.out, ...files], readAs: source.data.readAs };
  }).sort((a, b) => (a.input < b.input ? -1 : 1));
  return { tool: `${node.data.repo ?? node.data.label} ${node.data.version ?? ''}`, values: JSON.stringify(values), inputs };
}

const COMPARED = 100000;
function sameData(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  const [x, y] = [(a as { data?: unknown } | undefined)?.data, (b as { data?: unknown } | undefined)?.data];
  return x === y || (typeof x === 'string' && typeof y === 'string' && x.length <= COMPARED && x === y);
}

function same(a: RanOn, b: RanOn): boolean {
  return a.tool === b.tool && a.values === b.values && a.inputs.length === b.inputs.length && a.inputs.every((input, index) => {
    const other = b.inputs[index];
    return input.input === other.input && input.from === other.from && input.handle === other.handle && input.readAs === other.readAs && (input.data?.length ?? 0) === (other.data?.length ?? 0) && (input.data ?? []).every((data, at) => sameData(data, other.data![at]));
  });
}

type Ran = { run?: unknown; ran?: RanOn };

// The steps whose result is from before something changed: in the step, or in anything before it.
export function outOfDate(canvas: Canvas, rules: Rules, testWith: TestWith): Set<string> {
  const old = new Map<string, boolean>();
  const isOld = (id: string, seen: Set<string>): boolean => {
    if (old.has(id)) return old.get(id)!;
    if (seen.has(id)) return false;
    seen.add(id);
    const node = canvas.nodes.find((each) => each.id === id);
    if (node?.type !== 'workflowNode') return false;
    const { run, ran } = node.data as Ran;
    const now = ranOn(canvas, id, rules, testWith);
    const result = Boolean(run && ran && now) && (!same(ran!, now!) || now!.inputs.some((input) => isOld(input.from, seen)));
    old.set(id, result);
    return result;
  };
  for (const node of canvas.nodes) isOld(node.id, new Set());
  return new Set([...old].filter(([, is]) => is).map(([id]) => id));
}
