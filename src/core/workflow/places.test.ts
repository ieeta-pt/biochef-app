import { describe, expect, it } from 'vitest';
import { placesFor } from './places';
import type { Canvas, CanvasNode, Rules } from './types';

const TOOLS: Record<string, { takes: string[]; gives: string[][] }> = { Mask: { takes: ['FASTA'], gives: [['FASTA']] }, Split: { takes: ['FASTA'], gives: [['FASTA'], ['TEXT']] }, Query: { takes: ['VCF'], gives: [['TEXT']] } };
const rules = {
  toolOf: (name: string) => TOOLS[name] && { name, parameters: [], io: { inputs: [{ name: 'in', types: TOOLS[name].takes }], outputs: TOOLS[name].gives.map((types, index) => ({ name: `out${index}`, types })) } },
  detectTypes: () => ['FASTA'],
  isBinaryType: () => false,
} as unknown as Rules;
const step = (id: string, label: string) => ({ id, type: 'workflowNode', position: { x: 0, y: 0 }, data: { label, paramValues: {} } }) as unknown as CanvasNode;
const data = (id: string) => ({ id, type: 'inputWorkflowNode', position: { x: 0, y: 0 }, data: { label: 'Input', fileName: 'genes.fa', outputs: { out: { kind: 'text', data: '>A' } } } }) as unknown as CanvasNode;
const line = (source: string, target: string) => ({ id: `${source}${target}`, source, sourceHandle: 'out0', target, targetHandle: 'in' });
const labels = (canvas: Canvas, tool: string, names = {}) => placesFor(canvas, names, step('', tool), rules).map((place) => place.label);

describe('where a tool can go', () => {
  it('is after each block that gives what it takes, the last ones first, one workflow after the other', () => {
    const canvas: Canvas = { nodes: [data('d'), step('a', 'Mask'), step('b', 'Query')], edges: [{ ...line('d', 'a'), sourceHandle: 'out' }] };
    expect(labels(canvas, 'Mask')).toEqual(['After Mask, in New workflow', 'After genes.fa, in New workflow']);
  });

  it('is nowhere when no block gives what it takes', () => expect(labels({ nodes: [data('d'), step('a', 'Mask')], edges: [] }, 'Query')).toEqual([]));

  it('says which output when the block has more than one', () => expect(labels({ nodes: [step('a', 'Split')], edges: [] }, 'Mask')).toEqual(['After Split, out0, in New workflow']));

  it('tells apart two that would read the same', () => {
    const canvas: Canvas = { nodes: [step('a', 'Mask'), step('b', 'Mask')], edges: [line('a', 'b')] };
    expect(labels(canvas, 'Mask')).toEqual(['After Mask, in New workflow, the second', 'After Mask, in New workflow, the first']);
  });
});
