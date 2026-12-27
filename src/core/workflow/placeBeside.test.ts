import { describe, expect, it } from 'vitest';
import { boundsOf, placeBeside } from './graph';
import type { Canvas, CanvasNode } from './types';

const block = (id: string, x: number, y: number): CanvasNode => ({ id, type: 'inputWorkflowNode', position: { x, y }, measured: { width: 150, height: 40 }, data: { label: id } });
const room = { width: 150, height: 40 };

describe('placeBeside', () => {
  const canvas: Canvas = { nodes: [block('a', 0, 0), block('b', 0, 100)], edges: [{ source: 'a', target: 'b' }] };
  const incoming = [block('x', 500, 500), block('y', 500, 600)];

  it('moves a workflow as a whole to the right of the one it would fall in', () => {
    const placed = placeBeside(canvas, incoming, { x: 0, y: 0 }, room, 80);
    expect(placed.map((node) => node.position)).toEqual([
      { x: 230, y: 0 },
      { x: 230, y: 100 },
    ]);
  });

  it('starts where it is asked when nothing is in the way, and leaves the canvas as it was', () => {
    const placed = placeBeside(canvas, incoming, { x: 0, y: 400 }, room, 80);
    expect(placed[0].position).toEqual({ x: 0, y: 400 });
    expect(canvas.nodes.map((node) => node.position)).toEqual([{ x: 0, y: 0 }, { x: 0, y: 100 }]);
  });

  it('keeps every block inside the box the canvas is centred on', () => {
    const placed = placeBeside(canvas, incoming, { x: 0, y: 0 }, room, 80);
    const all = boundsOf([...canvas.nodes, ...placed]);
    for (const node of [...canvas.nodes, ...placed]) {
      expect(node.position.x).toBeGreaterThanOrEqual(all.x);
      expect(node.position.x + 150).toBeLessThanOrEqual(all.x + all.width);
    }
  });
});
