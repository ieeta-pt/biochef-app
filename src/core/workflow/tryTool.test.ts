import { describe, expect, it } from 'vitest';
import { earlierTry, examplesFor, tryName } from './tryTool';
import type { Canvas } from './types';

const examples: Record<string, string> = { VCF: '##fileformat=VCFv4.2', FASTA: '>seq\nACGT' };
const exampleOf = (type: string) => examples[type] ?? '';

describe('the examples a tool is tried with', () => {
  it('takes, for each input, the first type that has an example', () => {
    expect(examplesFor([{ name: 'in', types: ['BCF', 'VCF'] }, { name: 'ref', types: ['FASTA'] }], exampleOf)).toEqual([
      { input: 'in', type: 'VCF', text: '##fileformat=VCFv4.2' },
      { input: 'ref', type: 'FASTA', text: '>seq\nACGT' },
    ]);
  });

  it('gives nothing when one input has no example', () => {
    expect(examplesFor([{ name: 'in', types: ['VCF'] }, { name: 'index', types: ['TBI'] }], exampleOf)).toBeNull();
  });

  it('needs nothing for a tool without inputs', () => {
    expect(examplesFor([], exampleOf)).toEqual([]);
  });
});

describe('an earlier try of the same tool', () => {
  const at = { x: 0, y: 0 };
  const canvas: Canvas = {
    nodes: [
      { id: 'a', type: 'inputWorkflowNode', position: at, data: { label: 'Example VCF' } },
      { id: 'b', type: 'workflowNode', position: { x: 0, y: 100 }, data: { label: 'Stats (BCFtools)' } },
      { id: 'c', type: 'workflowNode', position: { x: 400, y: 0 }, data: { label: 'Stats (BCFtools)' } },
    ],
    edges: [{ id: 'e', source: 'a', sourceHandle: 'out', target: 'b', targetHandle: 'in' }],
  };

  it('is found by the name of its workflow', () => {
    expect(tryName('Stats (BCFtools)')).toBe('Try Stats (BCFtools)');
    expect(earlierTry(canvas, { a: 'Try Stats (BCFtools)', c: 'Workflow 2' }, 'Stats (BCFtools)')).toEqual({ step: 'b', members: ['a', 'b'] });
  });

  it('is not a workflow with another name, even with the same tool', () => {
    expect(earlierTry(canvas, { a: 'New workflow', c: 'Workflow 2' }, 'Stats (BCFtools)')).toBeNull();
  });
});
