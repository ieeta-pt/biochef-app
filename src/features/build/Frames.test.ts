import { getBezierPath, Position } from '@xyflow/react';
import { describe, expect, it, vi } from 'vitest';
import type { Canvas } from '../../core/workflow/types';
import { boxOf, frameAround } from './Frames';

vi.mock('../../services/registry/catalog', () => ({ getTool: () => undefined }));

describe('the frame around a workflow', () => {
  it('leaves 24 px around the blocks, and more above them for its head', () => {
    expect(frameAround({ x: 0, y: 0, width: 400, height: 200 }, false)).toEqual({ x: -24, y: -52, width: 448, height: 276 });
    expect(frameAround({ x: 0, y: 0, width: 400, height: 200 }, true)).toEqual({ x: -24, y: -84, width: 448, height: 308 });
  });

  it('has room for its play button and the words beside it, with a narrow block in the middle', () => {
    expect(frameAround({ x: 0, y: 0, width: 150, height: 62 }, false)).toMatchObject({ x: -27, width: 204 });
    expect(frameAround({ x: 0, y: 0, width: 150, height: 62 }, true)).toMatchObject({ x: -41, width: 232 });
  });
});

describe('the box of a workflow', () => {
  // The curve React Flow draws from the dot under the data to the dot over the step, at the top.
  const highest = (from: { x: number; y: number }, to: { x: number; y: number }) => {
    const [path] = getBezierPath({ sourceX: from.x, sourceY: from.y, sourcePosition: Position.Bottom, targetX: to.x, targetY: to.y, targetPosition: Position.Top });
    const [a, b, c, d] = [...path.matchAll(/(-?[\d.]+),(-?[\d.]+)/g)].map((m) => ({ x: Number(m[1]), y: Number(m[2]) }));
    let top = Infinity;
    let bottom = -Infinity;
    for (let i = 0; i <= 200; i += 1) {
      const t = i / 200;
      const y = (1 - t) ** 3 * a.y + 3 * (1 - t) ** 2 * t * b.y + 3 * (1 - t) * t ** 2 * c.y + t ** 3 * d.y;
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
    return { top, bottom };
  };

  it('keeps the line under its name, wherever the data is around the step', () => {
    for (let turn = 0; turn < 12; turn += 1) {
      const angle = (turn * Math.PI) / 6;
      const data = { x: Math.round(Math.cos(angle) * 260), y: Math.round(Math.sin(angle) * 160) };
      const canvas = {
        nodes: [
          { id: 'data', type: 'inputWorkflowNode', position: data, data: { label: 'Data' }, measured: { width: 150, height: 62 } },
          { id: 'step', type: 'workflowNode', position: { x: 0, y: 0 }, data: { label: 'Step' }, measured: { width: 150, height: 62 } },
        ],
        edges: [{ id: 'e', source: 'data', sourceHandle: 'out', target: 'step', targetHandle: 'in' }],
      } as unknown as Canvas;
      const box = boxOf(canvas, ['data', 'step'], false);
      const line = highest({ x: data.x + 75, y: data.y + 62 + 6 }, { x: 75, y: -6 });
      expect(line.top, `data at ${data.x},${data.y}`).toBeGreaterThanOrEqual(box.y + 52);
      expect(line.bottom, `data at ${data.x},${data.y}`).toBeLessThanOrEqual(box.y + box.height);
      expect(Math.min(data.y, 0)).toBeGreaterThanOrEqual(box.y + 52);
    }
  });

  it('has room at its foot for the button that takes a try into another workflow', () => {
    const canvas = { nodes: [{ id: 'step', type: 'workflowNode', position: { x: 0, y: 0 }, data: { label: 'Step' } }], edges: [] } as unknown as Canvas;
    expect(boxOf(canvas, ['step'], false, true).height - boxOf(canvas, ['step'], false).height).toBe(40);
    expect(boxOf(canvas, ['step'], true, true).height - boxOf(canvas, ['step'], true).height).toBe(64);
  });
});
