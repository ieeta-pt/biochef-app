import { expect, it } from 'vitest';
import { keepApart, GAP } from './apart';
import { boundsOf, workflows } from './graph';
import type { Canvas, CanvasNode } from './types';

let seed = 7;
const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const between = (a: number, b: number) => a + random() * (b - a);
it('no two boxes meet after it, the held one stays, and nothing changes shape, on 3000 canvases', () => {
  for (let round = 0; round < 3000; round += 1) {
    const nodes: CanvasNode[] = [];
    const edges: Canvas['edges'] = [];
    const count = 2 + Math.floor(random() * 9);
    for (let w = 0; w < count; w += 1) {
      const x = between(0, 900), y = between(0, 700), n = 1 + Math.floor(random() * 4);
      for (let i = 0; i < n; i += 1) {
        nodes.push({ id: `${w}-${i}`, type: 'workflowNode', position: { x: x + between(-60, 60), y: y + i * 110 }, measured: { width: 150, height: 62 }, data: { label: 'x' } });
        if (i) edges.push({ source: `${w}-${i - 1}`, sourceHandle: 'out', target: `${w}-${i}`, targetHandle: 'in' });
      }
    }
    const canvas = { nodes, edges };
    const boxOf = (members: string[]) => { const b = boundsOf(canvas.nodes.filter((node) => members.includes(node.id))); return { x: b.x - 24, y: b.y - 52, width: b.width + 48, height: b.height + 76 }; };
    const moved = keepApart(canvas, boxOf, '0-0');
    expect(moved.has('0-0')).toBe(false);
    const after = nodes.map((node) => ({ ...node, position: { x: node.position.x + (moved.get(node.id)?.x ?? 0), y: node.position.y + (moved.get(node.id)?.y ?? 0) } }));
    const boxes = workflows(canvas).map((members) => { const b = boundsOf(after.filter((node) => members.includes(node.id))); return { x: b.x - 24, y: b.y - 52, width: b.width + 48, height: b.height + 76 }; });
    for (let i = 0; i < boxes.length; i += 1) for (let j = i + 1; j < boxes.length; j += 1) {
      const [a, b] = [boxes[i], boxes[j]];
      const apart = Math.max(a.x - b.x - b.width, b.x - a.x - a.width, a.y - b.y - b.height, b.y - a.y - a.height);
      expect(apart).toBeGreaterThanOrEqual(GAP - 0.51);
    }
    // Once apart, nothing moves again.
    const again = keepApart({ nodes: after, edges }, (members) => { const b = boundsOf(after.filter((node) => members.includes(node.id))); return { x: b.x - 24, y: b.y - 52, width: b.width + 48, height: b.height + 76 }; }, '3-0');
    expect(again.size).toBe(0);
  }
});
