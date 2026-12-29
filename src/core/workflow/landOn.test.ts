import { describe, expect, it } from 'vitest';
import { landOn } from './connections';
import type { Canvas, CanvasNode, Rules, ToolShape } from './types';

const tools: Record<string, ToolShape> = {
  randbase: { io: { inputs: [{ name: 'in', types: ['FASTA'] }], outputs: [{ name: 'out', types: ['FASTA'] }] }, parameters: [] },
  align: { io: { inputs: [{ name: 'target', types: ['FASTA'] }, { name: 'query', types: ['FASTA'] }], outputs: [{ name: 'out', types: ['TEXT'] }] }, parameters: [] },
  vcf: { io: { inputs: [{ name: 'in', types: ['VCF'] }], outputs: [{ name: 'out', types: ['VCF'] }] }, parameters: [] },
};
const rules: Rules = { toolOf: (label) => tools[label], detectTypes: (value) => ((value as { data?: string } | undefined)?.data?.startsWith('>') ? ['FASTA'] : ['TEXT']), isBinaryType: () => false };
const data = (id: string): CanvasNode => ({ id, type: 'inputWorkflowNode', position: { x: 0, y: 0 }, data: { label: id, outputs: { out: { kind: 'text', data: '>A\nAC\n' } } } });
const step = (id: string, label: string): CanvasNode => ({ id, type: 'workflowNode', position: { x: 0, y: 0 }, data: { label } });

describe('a line let go of over a block', () => {
  it('goes to the only input that takes it', () => {
    const canvas: Canvas = { nodes: [data('a'), step('r', 'randbase')], edges: [] };
    expect(landOn(canvas, canvas.nodes[0], 'out', canvas.nodes[1], rules)).toEqual({ edge: { source: 'a', sourceHandle: 'out', target: 'r', targetHandle: 'in' } });
  });

  it('goes to the empty input of a step of two, before the one that has data', () => {
    const canvas: Canvas = { nodes: [data('a'), data('b'), step('x', 'align')], edges: [{ source: 'a', sourceHandle: 'out', target: 'x', targetHandle: 'target' }] };
    expect(landOn(canvas, canvas.nodes[1], 'out', canvas.nodes[2], rules)).toEqual({ edge: { source: 'b', sourceHandle: 'out', target: 'x', targetHandle: 'query' } });
  });

  it('asks which, when two empty inputs take it', () => {
    const canvas: Canvas = { nodes: [data('a'), step('x', 'align')], edges: [] };
    expect(landOn(canvas, canvas.nodes[0], 'out', canvas.nodes[1], rules)).toEqual({ choose: { sourceHandle: 'out', inputs: ['target', 'query'] } });
  });

  it('says why not when no input takes it, or when it makes a loop', () => {
    const canvas: Canvas = { nodes: [data('a'), step('v', 'vcf'), step('r', 'randbase'), step('s', 'randbase')], edges: [{ source: 'r', sourceHandle: 'out', target: 's', targetHandle: 'in' }] };
    expect(landOn(canvas, canvas.nodes[0], 'out', canvas.nodes[1], rules)).toEqual({ problem: 'vcf takes VCF, and this gives FASTA.' });
    expect(landOn(canvas, canvas.nodes[3], 'out', canvas.nodes[2], rules)).toEqual({ problem: 'randbase comes after randbase, so it cannot feed it.' });
    expect(landOn(canvas, canvas.nodes[2], 'out', canvas.nodes[0], rules)).toEqual({ problem: 'a takes nothing in.' });
  });
});
