import { describe, expect, it } from 'vitest';
import { fromFile, toFile, type WorkflowFile } from '../../core/workflow/file';
import { stateOf } from './Blocks';

describe('a workflow exported without its data', () => {
  const canvas: WorkflowFile = {
    nodes: [
      { id: 'input-1', type: 'inputWorkflowNode', position: { x: 0, y: 0 }, data: { label: 'Input', outputs: { out: { kind: 'text', data: '>private\nACGT' } } } },
      { id: 'sort-1', type: 'workflowNode', position: { x: 0, y: 80 }, data: { label: 'Sort' } },
    ],
    edges: [{ id: 'e', source: 'input-1', sourceHandle: 'out', target: 'sort-1', targetHandle: 'in' }],
  };
  const rules = { toolOf: () => undefined };

  it('opens in another browser with its data block saying Needs a file', () => {
    const text = toFile(canvas, { withData: false, rules });
    expect(text).not.toContain('private');
    const read = fromFile(text);
    if ('error' in read) throw new Error(read.error);
    expect(stateOf(read.canvas.nodes[0])).toBe('Needs a file');
  });

  it('keeps the data when asked to', () => {
    const read = fromFile(toFile(canvas, { withData: true, rules }));
    if ('error' in read) throw new Error(read.error);
    expect(stateOf(read.canvas.nodes[0])).not.toBe('Needs a file');
  });
});
