import { describe, expect, it } from 'vitest';
import { goingIn } from './room';
import type { CanvasNode, InputNode } from './types';

const text = (length: number) => ({ kind: 'text', data: 'A'.repeat(length) });
const input = (id: string, data: Partial<InputNode['data']>): CanvasNode => ({ id, type: 'inputWorkflowNode', position: { x: 0, y: 0 }, data: { label: 'Input', ...data } });
const step: CanvasNode = { id: 'step', type: 'workflowNode', position: { x: 0, y: 0 }, data: { label: 'Sort' } };

describe('how much goes into a test', () => {
  const reads = input('a', { fileName: 'a.fq', outputs: { out: text(10) }, moreFiles: [{ fileName: 'b.fq', out: text(50) }] });
  const reference = input('b', { fileName: 'r.fa', outputs: { out: { kind: 'binary', data: new Uint8Array(7) } }, moreFiles: [{ fileName: 's.fa', out: text(1) }] });

  it('is what the blocks of the workflow hold, and not those of another', () => {
    expect(goingIn({ nodes: [reads, reference, step, input('other', { outputs: { out: text(900) } })], edges: [] }, ['a', 'b', 'step'], 'example')).toBe(17);
    expect(goingIn({ nodes: [input('a', {}), step], edges: [] }, ['a', 'step'], 'example')).toBe(0);
  });

  it('is what the node with the most reads, when each file is one node', () => {
    expect(goingIn({ nodes: [reads, reference, step], edges: [] }, ['a', 'b', 'step'], 'files')).toBe(51);
    expect(goingIn({ nodes: [input('a', { outputs: { out: text(3) } }), step], edges: [] }, ['a', 'step'], 'files')).toBe(3);
  });
});
