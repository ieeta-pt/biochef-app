import { stepsInOrder } from './approvals';
import type { ApprovedWorkflow, ManagersRead } from './approvals';

// What two versions of a workflow do not have the same, read from the form the nodes approve: the
// tools, the values, the blocks and the connections. A null is something that version does not have.
export type Part = { part: string; before: string | null; after: string | null };
export type Compared = { parts: Part[]; blocks: { before: string; after: string; same: boolean } };

type Step = ReturnType<typeof stepsInOrder>[number];
// `steps` are the names and versions of the signed catalogue. A build that is no longer in it has the
// version the drawing gives, which nobody signed, and the build is what tells it apart.
export type ToCompare = { workflow: ApprovedWorkflow; steps: ManagersRead['steps']; drawing?: unknown };

const packageOf = (step: Step) => (step.data?.repo ?? '').split('@', 2)[0];
const digestOf = (step: Step) => (step.data?.repo ?? '').split('@', 2)[1] ?? '';
const short = (digest: string) => (digest ? `${digest.slice(0, 19)}…` : 'no build');
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

// Each step with its name, told apart by its place when two have the same.
function named({ workflow, steps, drawing }: ToCompare) {
  const drawn = (drawing as { nodes?: { id?: unknown; data?: { repo?: unknown; version?: unknown } }[] } | null | undefined)?.nodes ?? [];
  const all = stepsInOrder(workflow).map((step) => {
    const known = steps.find((s) => s.id === step.id);
    const said = drawn.find((n) => n.id === step.id && n.data?.repo === step.data?.repo)?.data?.version;
    return { step, name: known?.name ?? packageOf(step), version: known?.version ?? (typeof said === 'string' && said ? said : short(digestOf(step))) };
  });
  return all.map((each, at) => ({ ...each, called: all.filter((other) => other.name === each.name).length > 1 ? `${each.name}, step ${at + 1}` : each.name }));
}

// A step is the same in both when it has the same id and tool, or, made again, the same tool.
function pairs(before: Step[], after: Step[]): Map<string, Step> {
  const left = [...before];
  const found = new Map<string, Step>();
  const take = (step: Step, same: (b: Step) => boolean) => {
    const at = left.findIndex(same);
    if (at !== -1) found.set(step.id, left.splice(at, 1)[0]);
  };
  for (const step of after) take(step, (b) => b.id === step.id && packageOf(b) === packageOf(step));
  for (const step of after) if (!found.has(step.id)) take(step, (b) => packageOf(b) === packageOf(step));
  return found;
}

// A node uses only the values that are on. A flag has no value, and is there or not.
const valuesOf = (step: Step) => new Map(Object.entries(step.data?.paramValues ?? {}).flatMap(([name, p]) => (p.enabled === true ? [[name, p.value === '' ? 'on' : String(p.value)] as const] : [])));

export function compareWorkflows(before: ToCompare, after: ToCompare): Compared {
  const [old, now] = [named(before), named(after)];
  const same = pairs(old.map((o) => o.step), now.map((n) => n.step));
  const parts: Part[] = [];
  for (const { step, called, version } of now) {
    const was = old.find((o) => o.step === same.get(step.id));
    if (!was) {
      parts.push({ part: called, before: null, after: version });
      continue;
    }
    // Two builds with the same version are told apart by their digests.
    if (digestOf(was.step) !== digestOf(step))
      parts.push({ part: `${called}, tool version`, ...(was.version === version ? { before: `${version}, ${short(digestOf(was.step))}`, after: `${version}, ${short(digestOf(step))}` } : { before: was.version, after: version }) });
    const [a, b] = [valuesOf(was.step), valuesOf(step)];
    for (const name of [...new Set([...a.keys(), ...b.keys()])].sort())
      if (a.get(name) !== b.get(name)) parts.push({ part: `${called}, ${name}`, before: a.get(name) ?? null, after: b.get(name) ?? null });
  }
  const kept = new Set([...same.values()].map((s) => s.id));
  for (const { step, called, version } of old) if (!kept.has(step.id)) parts.push({ part: called, before: version, after: null });

  // Each connection by the blocks of the newer one, so that a step made again is still the same.
  const nowOf = new Map([...same].map(([id, was]) => [was.id, id]));
  const read = ({ workflow }: ToCompare, names: typeof now, idOf: (id: string) => string) => {
    const inputs = workflow.nodes.filter((n) => n.type === 'inputWorkflowNode').map((n) => n.id);
    const ends = new Set(workflow.nodes.filter((n) => n.type === 'outputWorkflowNode').map((n) => n.id));
    const nameOf = (id: string) => names.find((n) => n.step.id === id)?.called ?? (ends.has(id) ? 'the results' : inputs.length > 1 ? `the data ${inputs.indexOf(id) + 1}` : 'the data');
    const lines = workflow.edges.map((e) => {
      const [out, into] = [e.sourceHandle ?? '', ends.has(e.target) ? '' : (e.targetHandle ?? '')];
      return { key: JSON.stringify([idOf(e.source), out, ends.has(e.target) ? 'results' : idOf(e.target), into]), from: nameOf(e.source), out, to: nameOf(e.target), into };
    });
    return { lines, said: `${count(workflow.nodes.length - ends.size, 'block', 'blocks')}, ${count(workflow.edges.filter((e) => !ends.has(e.target)).length, 'connection', 'connections')}` };
  };
  const [was, is] = [read(before, old, (id) => nowOf.get(id) ?? id), read(after, now, (id) => id)];
  // Two between the same blocks, in one version or from one to the other, are told apart by what they carry.
  const all = [...was.lines, ...is.lines];
  type Line = (typeof all)[number];
  const text = (l: Line) => {
    const twice = new Set(all.filter((o) => o.from === l.from && o.to === l.to).map((o) => o.key)).size > 1;
    return `From ${l.from}${twice && l.out ? `, ${l.out},` : ''} to ${l.to}${twice && l.into ? `, ${l.into}` : ''}`;
  };
  const only = (mine: Line[], other: Line[]) => mine.filter((l) => !other.some((o) => o.key === l.key));
  const added = only(is.lines, was.lines).map((l): Part => ({ part: text(l), before: null, after: 'Connected' }));
  const gone = only(was.lines, is.lines).map((l): Part => ({ part: text(l), before: 'Connected', after: null }));
  return { parts: [...parts, ...added, ...gone], blocks: { before: was.said, after: is.said, same: !added.length && !gone.length && kept.size === old.length && same.size === now.length } };
}
