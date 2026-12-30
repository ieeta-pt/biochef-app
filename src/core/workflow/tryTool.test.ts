import { describe, expect, it } from 'vitest';
import { earlierTry, exampleIn, examplesFor, examplesOnlyFor, isExample, ownName, triedStep, tryName, withExampleNames } from './tryTool';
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

describe('the name of an example', () => {
  const data = (id: string, label: string, text?: string) => ({ id, type: 'inputWorkflowNode' as const, position: { x: 0, y: 0 }, data: { label, ...(text === undefined ? {} : { outputs: { out: { kind: 'text', data: text } } }) } });

  it('is given to the data a template comes with, by its type, and to nothing else', () => {
    const step = { id: 's', type: 'workflowNode' as const, position: { x: 0, y: 0 }, data: { label: 'Input' } };
    const template: Canvas = { nodes: [data('a', 'Input', '>x'), data('b', 'Genome', '>y'), data('c', 'Input'), step], edges: [] };
    const named = withExampleNames(template, { detectTypes: () => ['FASTA', 'TEXT'] });
    expect(named.nodes.map((node) => node.data.label)).toEqual(['Example FASTA', 'Genome', 'Input', 'Input']);
    // The template in memory stays as it was, for the next time it is opened.
    expect(template.nodes[0].data.label).toBe('Input');
    expect(withExampleNames(template, { detectTypes: () => [] }).nodes[0].data.label).toBe('Input');
  });

  it('goes when the person puts something of theirs in its place', () => {
    expect([isExample('Example VCF'), isExample('Input'), isExample('Examples')]).toEqual([true, false, false]);
    expect([ownName('Example VCF'), ownName('Tumour reads')]).toEqual(['Input', 'Tumour reads']);
  });
});

describe('the step of a try', () => {
  const at = { x: 0, y: 0 };
  const canvas: Canvas = {
    nodes: [
      { id: 'a', type: 'inputWorkflowNode', position: at, data: { label: 'Example VCF' } },
      { id: 'b', type: 'inputWorkflowNode', position: at, data: { label: 'Example FASTA' } },
      { id: 'f', type: 'inputWorkflowNode', position: at, data: { label: 'Input', fileName: 'genes.fa' } },
      { id: 's', type: 'workflowNode', position: at, data: { label: 'Stats (BCFtools)' } },
      { id: 't', type: 'workflowNode', position: at, data: { label: 'Sort (coreutils)' } },
    ],
    edges: [
      { id: 'as', source: 'a', sourceHandle: 'out', target: 's', targetHandle: 'in' },
      { id: 'bs', source: 'b', sourceHandle: 'out', target: 's', targetHandle: 'ref' },
      { id: 'bt', source: 'b', sourceHandle: 'out', target: 't', targetHandle: 'in' },
      { id: 'fs', source: 'f', sourceHandle: 'out', target: 's', targetHandle: 'other' },
    ],
  };

  it('is found by the name of its workflow, and not once it is renamed', () => {
    const members = ['a', 'b', 'f', 's', 't'];
    expect(triedStep(canvas, members, { a: 'Try Stats (BCFtools)' })).toBe('s');
    expect(triedStep(canvas, members, { a: 'My stats' })).toBeNull();
  });

  it('has as its own examples only those the editor put there that give to nothing else', () => {
    expect(examplesOnlyFor(canvas, 's')).toEqual(['a']);
  });

  it('says which example an input has, and none for a file, one that gives elsewhere, or a workflow with another name', () => {
    const names = { a: 'Try Stats (BCFtools)' };
    expect(['in', 'ref', 'other', 'nowhere'].map((input) => exampleIn(canvas, 's', input, names))).toEqual(['a', null, null, null]);
    expect(exampleIn(canvas, 's', 'in', { a: 'My stats' })).toBeNull();
  });
});
