import type { Canvas, CanvasNode } from './types';

// A template as the index describes it. The workflow files do not say these things.
export interface Template {
  file: string;
  name: string;
  sentence: string;
  takes: string[];
  group: string;
}

const isText = (value: unknown): value is string => typeof value === 'string' && value.trim() !== '';
// Only a plain name next to the index, so that an entry can never point elsewhere.
const FILE_NAME = /^[a-z0-9][a-z0-9-]*\.json$/;

// The index, or null when it is not a list of templates.
export function readIndex(value: unknown): Template[] | null {
  if (!Array.isArray(value)) return null;
  const read: Template[] = [];
  for (const entry of value) {
    const { file, name, sentence, takes, group } = (entry ?? {}) as Record<string, unknown>;
    if (!isText(file) || !FILE_NAME.test(file) || !isText(name) || !isText(sentence) || !isText(group)) return null;
    if (!Array.isArray(takes) || takes.length === 0 || !takes.every(isText)) return null;
    read.push({ file, name, sentence, takes, group });
  }
  return read;
}

export type TemplateRow = { kind: 'head'; text: string } | { kind: 'template'; template: Template };

// The templates that match what was typed, under their group. Those that take a type of the data
// already on the canvas come first, under their own heading.
export function templateRows(all: Template[], canvasTypes: string[], query: string): TemplateRow[] {
  const words = query.trim().toLowerCase();
  const shown = all.filter((template) => !words || [template.name, template.sentence, template.group, ...template.takes].join(' ').toLowerCase().includes(words));
  const fit = shown.filter((template) => template.takes.some((type) => canvasTypes.includes(type)));
  const rows: TemplateRow[] = [];
  const add = (text: string, templates: Template[]) => {
    if (templates.length === 0) return;
    rows.push({ kind: 'head', text });
    for (const template of templates) rows.push({ kind: 'template', template });
  };
  const types = canvasTypes.filter((type) => fit.some((template) => template.takes.includes(type)));
  add(`Take ${types.join(' or ')}, like the data on your canvas`, fit);
  const rest = shown.filter((template) => !fit.includes(template));
  for (const group of new Set(rest.map((template) => template.group))) add(group, rest.filter((template) => template.group === group));
  return rows;
}

export interface DrawnBlock {
  id: string;
  node: CanvasNode;
  x: number;
  y: number;
  width: number;
}

export interface Drawing {
  blocks: DrawnBlock[];
  lines: { from: { x: number; y: number }; to: { x: number; y: number } }[];
  width: number;
  height: number;
}

export const DRAWN_HEIGHT = 40;
const ROW_GAP = 22;
const GAP = 8;
const WIDEST = 140;
const NARROWEST = 104;

// The blocks of a workflow in rows, each below the blocks it takes from, to fit a width. A file
// that is read has no Output blocks: they became the results of its steps.
export function drawingOf({ nodes: drawn, edges }: Canvas, width: number): Drawing {
  const ids = new Set(drawn.map((node) => node.id));
  const links = edges.filter((edge) => ids.has(edge.source) && ids.has(edge.target));
  const depth = new Map(drawn.map((node) => [node.id, 0]));
  // Each pass pushes a block below what it takes from; a loop stops after as many passes as blocks.
  for (let pass = 0; pass < drawn.length; pass++) {
    let moved = false;
    for (const { source, target } of links) {
      const below = depth.get(source)! + 1;
      if (below > depth.get(target)! && below < drawn.length) {
        depth.set(target, below);
        moved = true;
      }
    }
    if (!moved) break;
  }
  const rows: CanvasNode[][] = [];
  for (const node of drawn) (rows[depth.get(node.id)!] ??= []).push(node);
  // A row with more blocks than fit, each wide enough for its name, goes on in the row below.
  const fit = Math.max(1, Math.floor((width + GAP) / (NARROWEST + GAP)));
  const filled = rows
    .filter(Boolean)
    .flatMap((row) => {
      const sorted = row.sort((a, b) => a.position.x - b.position.x);
      return Array.from({ length: Math.ceil(sorted.length / fit) }, (_, part) => sorted.slice(part * fit, (part + 1) * fit));
    });
  const most = Math.max(1, ...filled.map((row) => row.length));
  const boxWidth = Math.min(WIDEST, (width - GAP * (most - 1)) / most);
  const blocks: DrawnBlock[] = filled.flatMap((row, index) => {
    const start = (width - (row.length * boxWidth + (row.length - 1) * GAP)) / 2;
    return row.map((node, column) => ({ id: node.id, node, x: start + column * (boxWidth + GAP), y: index * (DRAWN_HEIGHT + ROW_GAP), width: boxWidth }));
  });
  const at = new Map(blocks.map((block) => [block.id, block]));
  const lines = links.map(({ source, target }) => {
    const from = at.get(source)!;
    const to = at.get(target)!;
    return { from: { x: from.x + from.width / 2, y: from.y + DRAWN_HEIGHT }, to: { x: to.x + to.width / 2, y: to.y } };
  });
  return { blocks, lines, width, height: filled.length * DRAWN_HEIGHT + Math.max(0, filled.length - 1) * ROW_GAP };
}
