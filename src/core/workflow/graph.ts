import type { Canvas, CanvasNode } from './types';

// Only these blocks, and the lines between them.
export function blocksOf(canvas: Canvas, members: string[]): Canvas {
  const ids = new Set(members);
  return { nodes: canvas.nodes.filter((node) => ids.has(node.id)), edges: canvas.edges.filter((edge) => ids.has(edge.source) && ids.has(edge.target)) };
}

// Each workflow on the canvas, its nodes in the order they run: a node comes
// after every node that feeds it. A loop, which the canvas does not let anyone make, still
// gives each of its nodes once.
export function workflows({ nodes, edges }: Canvas): string[][] {
  const neighbours = new Map<string, Set<string>>(nodes.map((node) => [node.id, new Set<string>()]));
  for (const edge of edges) {
    neighbours.get(edge.source)!.add(edge.target);
    neighbours.get(edge.target)!.add(edge.source);
  }

  const seen = new Set<string>();
  const collect = (id: string, members: Set<string>) => {
    seen.add(id);
    members.add(id);
    for (const next of neighbours.get(id)!) if (!seen.has(next)) collect(next, members);
  };

  const inOrder = (members: string[]) => {
    const ordered: string[] = [];
    const visited = new Set<string>();
    const visit = (id: string) => {
      if (visited.has(id)) return;
      visited.add(id);
      for (const edge of edges) if (edge.target === id && members.includes(edge.source)) visit(edge.source);
      ordered.push(id);
    };
    const sinks = members.filter((id) => !edges.some((edge) => edge.source === id && members.includes(edge.target)));
    for (const id of [...sinks, ...members]) visit(id);
    return ordered;
  };

  const result: string[][] = [];
  for (const node of nodes) {
    if (seen.has(node.id)) continue;
    const members = new Set<string>();
    collect(node.id, members);
    result.push(inOrder([...members]));
  }
  return result;
}

export interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

// The size of a block, until it is drawn. Its height is that of a name of one line, and a longer
// name takes two and makes it taller.
export const BLOCK_WIDTH = 150;
export const BLOCK_HEIGHT = 62;

// The box around the nodes, with the size each was drawn at, or that of a block when it was not.
export function boundsOf(nodes: CanvasNode[]): Bounds {
  const minX = Math.min(...nodes.map((node) => node.position.x));
  const minY = Math.min(...nodes.map((node) => node.position.y));
  const maxX = Math.max(...nodes.map((node) => node.position.x + (node.measured?.width || BLOCK_WIDTH)));
  const maxY = Math.max(...nodes.map((node) => node.position.y + (node.measured?.height || BLOCK_HEIGHT)));
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

const overlaps = (a: Bounds, b: Bounds) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

// Room for the line between two blocks, with its type on it, and between two side by side.
export const UNDER = 56;
export const BESIDE = 24;

// Where a step goes when it comes after a block: under it, or to the right of what is there
// already, so that two steps after the same block end up side by side.
export function placeUnder(canvas: Canvas, source: CanvasNode, size: { width: number; height: number }): { x: number; y: number } {
  const boxOf = (node: CanvasNode): Bounds => ({ ...node.position, width: node.measured?.width ?? size.width, height: node.measured?.height ?? size.height });
  const from = boxOf(source);
  const placed = { x: from.x, y: from.y + from.height + UNDER, ...size };
  for (let moves = 0; moves <= canvas.nodes.length; moves++) {
    const inTheWay = canvas.nodes.map(boxOf).find((box) => overlaps(placed, box));
    if (!inTheWay) break;
    placed.x = inTheWay.x + inTheWay.width + BESIDE;
  }
  return { x: placed.x, y: placed.y };
}

// Where a block that joins nothing can go, so that its frame does not land inside another workflow's:
// to the right of each workflow it would fall in, keeping its height.
export function besideWorkflows(canvas: Canvas, block: Bounds, margin: number): { x: number; y: number } {
  const boxes = workflows(canvas).map((ids) => {
    const bounds = boundsOf(canvas.nodes.filter((node) => ids.includes(node.id)));
    return { x: bounds.x - margin, y: bounds.y - margin, width: bounds.width + margin * 2, height: bounds.height + margin * 2 };
  });
  const placed = { ...block };
  for (let moves = 0; moves <= boxes.length; moves++) {
    const inTheWay = boxes.find((box) => overlaps(placed, box));
    if (!inTheWay) break;
    placed.x = inTheWay.x + inTheWay.width;
  }
  return { x: placed.x, y: placed.y };
}

// A workflow that joins the canvas, moved as a whole to start at `start`, or to the right of each
// workflow it would fall in.
export function placeBeside(canvas: Canvas, incoming: CanvasNode[], start: { x: number; y: number }, margin: number): CanvasNode[] {
  if (incoming.length === 0) return incoming;
  const box = boundsOf(incoming);
  const at = besideWorkflows(canvas, { ...start, width: box.width, height: box.height }, margin);
  return incoming.map((node) => ({ ...node, position: { x: node.position.x - box.x + at.x, y: node.position.y - box.y + at.y } }));
}
