import { workflows } from './graph';
import type { Canvas, CanvasNode } from './types';

// The name of each workflow, kept on one of its blocks: block id to name.
export type Names = Record<string, string>;

export const FIRST_NAME = 'New workflow';

// A name the builder gave, which says nothing of what the workflow does.
export const isFreshName = (name: string) => name === FIRST_NAME || /^Workflow \d+$/.test(name);

const above = (a: CanvasNode, b: CanvasNode) =>
  a.position.y - b.position.y || a.position.x - b.position.x || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

function topmost(nodes: CanvasNode[]): CanvasNode | undefined {
  return [...nodes].sort(above)[0];
}

function membersOf(canvas: Canvas, ids: string[]): CanvasNode[] {
  return canvas.nodes.filter((node) => ids.includes(node.id));
}

// The block whose name a workflow carries: the topmost one that has a name.
export function holderOf(canvas: Canvas, ids: string[], names: Names): string | undefined {
  return topmost(membersOf(canvas, ids).filter((node) => names[node.id] !== undefined))?.id;
}

export function nameOf(canvas: Canvas, ids: string[], names: Names): string {
  const holder = holderOf(canvas, ids, names);
  return holder ? names[holder] : FIRST_NAME;
}

// "New workflow" when it is the only one, or else "Workflow 2", "Workflow 3", the first not in use.
function freshName(used: Set<string>, alone: boolean): string {
  if (alone && !used.has(FIRST_NAME)) return FIRST_NAME;
  for (let n = 2; ; n += 1) if (!used.has(`Workflow ${n}`)) return `Workflow ${n}`;
}

// The name asked for, or "Phylogenetics 2" when another workflow is called that already.
export function freeName(name: string, taken: string[]): string {
  if (!taken.includes(name)) return name;
  for (let n = 2; ; n += 1) if (!taken.includes(`${name} ${n}`)) return `${name} ${n}`;
}

// Where each workflow has its name after a change, and the block that had it before: the same one,
// one that is gone, or none when the workflow is new. When two join, the topmost name stays. When
// one splits, the part with the named block keeps it. When the named block goes, its name passes to
// the topmost block left of its workflow.
function holdersAfter(before: Canvas | null, after: Canvas, names: Names): Map<string, string | null> {
  const live = new Set(after.nodes.map((node) => node.id));
  // The blocks that had a name and are gone, by the block of their old workflow that is now topmost.
  const heirs = new Map<string, string>();
  if (before) {
    for (const ids of workflows(before)) {
      const holder = holderOf(before, ids, names);
      if (!holder || live.has(holder)) continue;
      const heir = topmost(membersOf(after, ids));
      if (heir) heirs.set(heir.id, holder);
    }
  }
  const held = new Map<string, string | null>();
  for (const ids of workflows(after)) {
    const holder = holderOf(after, ids, names);
    const heir = ids.find((id) => heirs.has(id));
    if (holder) held.set(holder, holder);
    else if (heir) held.set(heir, heirs.get(heir)!);
    else held.set(topmost(membersOf(after, ids))!.id, null);
  }
  return held;
}

// Each workflow ends with one name, on its topmost named block. One that is new gets a new name.
export function settleNames(before: Canvas | null, after: Canvas, names: Names): Names {
  const held = [...holdersAfter(before, after, names)];
  const settled: Names = {};
  for (const [holder, from] of held) if (from) settled[holder] = names[from];
  for (const [holder, from] of held) if (!from) settled[holder] = freshName(new Set(Object.values(settled)), held.length === 1);
  return settled;
}

// Which workflow of the library each one on the canvas is, kept on the block that has its name, and
// going with it: block id to library id. One that is new has none yet, and one that came in without
// a name has it on the block that gets one.
export type Links = Record<string, string>;
export function settleLinks(before: Canvas | null, after: Canvas, names: Names, links: Links): Links {
  return Object.fromEntries([...holdersAfter(before, after, names)].flatMap(([holder, from]) => (links[from ?? holder] ? [[holder, links[from ?? holder]]] : [])));
}

// What the page is called: the name of its only workflow, or how many there are.
export function titleOf(canvas: Canvas, names: Names): string {
  const groups = workflows(canvas);
  if (groups.length === 0) return FIRST_NAME;
  if (groups.length === 1) return nameOf(canvas, groups[0], names);
  return `${groups.length} workflows`;
}

// The name of another workflow on the canvas gets a number, as an import does. One the builder
// gave, such as "Workflow 2", goes to the next free number, "Workflow 3".
export function rename(canvas: Canvas, ids: string[], names: Names, name: string): Names {
  const trimmed = name.trim();
  const holder = holderOf(canvas, ids, names) ?? topmost(membersOf(canvas, ids))?.id;
  if (!trimmed || !holder) return names;
  const taken = workflows(canvas)
    .filter((group) => !group.includes(holder))
    .map((group) => nameOf(canvas, group, names));
  return { ...names, [holder]: distinctName(trimmed, taken) };
}

function distinctName(name: string, taken: string[]): string {
  const fresh = /^Workflow (\d+)$/.exec(name);
  if (!fresh || !taken.includes(name)) return freeName(name, taken);
  for (let n = Number(fresh[1]) + 1; ; n += 1) if (!taken.includes(`Workflow ${n}`)) return `Workflow ${n}`;
}

// The name of the file a workflow is exported to: "Allele frequency" gives "allele-frequency.json".
export function fileNameOf(name: string): string {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return `${slug || 'workflow'}.json`;
}

const ORDINALS = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'];
const ordinal = (n: number) => ORDINALS[n] ?? `number ${n + 1}`;

// Labels that two blocks share, each with what tells it apart: the workflow it is in, when each is
// in another, or else the order in which it runs. Labels no other has stay as they are.
export function apart<T extends { node: string; label: string }>(canvas: Canvas, items: T[], names: Names): T[] {
  const all = workflows(canvas);
  const runOrder = all.flat();
  const workflowOf = (id: string) => all.find((ids) => ids.includes(id)) ?? [id];
  const groups = new Map<string, T[]>();
  for (const item of items) groups.set(item.label, [...(groups.get(item.label) ?? []), item]);
  return items.map((item) => {
    const same = groups.get(item.label)!;
    if (same.length < 2) return item;
    const where = same.map((each) => nameOf(canvas, workflowOf(each.node), names));
    if (new Set(where).size === same.length) return { ...item, label: `${item.label}, in ${where[same.indexOf(item)]}` };
    const ranked = [...same].sort((a, b) => runOrder.indexOf(a.node) - runOrder.indexOf(b.node));
    return { ...item, label: `${item.label}, the ${ordinal(ranked.indexOf(item))}` };
  });
}
