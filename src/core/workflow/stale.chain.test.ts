import { describe, expect, it } from 'vitest';
import { outOfDate, ranOn } from './stale';
import type { Canvas, CanvasNode, Rules } from './types';

const rules = { toolOf: () => ({ name: 'Tool', parameters: [{ name: 'seed' }], io: { inputs: [{ name: 'in' }], outputs: [{ name: 'out' }] } }), detectTypes: () => [], isBinaryType: () => false } as unknown as Rules;
const at = { x: 0, y: 0 };
const steps = ['one', 'two', 'three', 'four', 'five'];

// Data and five steps in a row, after a test of all of them.
function tested(): Canvas {
  const canvas: Canvas = {
    nodes: [
      { id: 'data', type: 'inputWorkflowNode', position: at, data: { label: 'Input', outputs: { out: { kind: 'text', data: '>A\nACGT\n' } } } } as unknown as CanvasNode,
      ...steps.map((id) => ({ id, type: 'workflowNode', position: at, data: { label: 'Tool', version: '1', paramValues: { seed: { enabled: true, value: '1' } } } }) as unknown as CanvasNode),
    ],
    edges: ['data', ...steps].slice(0, -1).map((source, index) => ({ id: `${source}-${steps[index]}`, source, sourceHandle: 'out', target: steps[index], targetHandle: 'in' })),
  };
  return { ...canvas, nodes: canvas.nodes.map((node) => (node.type === 'workflowNode' ? ({ ...node, data: { ...node.data, run: { failed: false }, ran: ranOn(canvas, node.id, rules, 'example') } } as CanvasNode) : node)) };
}
const change = (canvas: Canvas, id: string, by: Record<string, unknown>): Canvas => ({ ...canvas, nodes: canvas.nodes.map((node) => (node.id === id ? ({ ...node, data: { ...node.data, ...by } } as CanvasNode) : node)) });
const old = (canvas: Canvas) => steps.filter((id) => outOfDate(canvas, rules, 'example').has(id));

describe('five steps in a row', () => {
  it('are all from before a change of the data of the first', () => {
    expect(old(change(tested(), 'data', { outputs: { out: { kind: 'text', data: '>B\nTTTT\n' } } }))).toEqual(steps);
  });

  it('are the fourth and the fifth from before a change of a value of the fourth', () => {
    expect(old(change(tested(), 'four', { paramValues: { seed: { enabled: true, value: '2' } } }))).toEqual(['four', 'five']);
  });

  it('are none when the same data is typed again, as another string', () => {
    expect(old(change(tested(), 'data', { outputs: { out: { kind: 'text', data: ['>A', 'ACGT', ''].join('\n') } } }))).toEqual([]);
  });
});
