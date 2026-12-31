import { describe, expect, it } from 'vitest';
import { detectAllDataTypes } from '../types/detectDataType';
import { getAllTypeExampleInputs, isTypeBinary } from '../types/typeDefinitions';
import { connectionFits, typesOfData } from './connections';
import type { InputNode, Rules, ToolNode } from './types';

const rules: Rules = {
  detectTypes: (value) => (typeof value === 'object' && value !== null ? (detectAllDataTypes(value) as string[]) : []),
  isBinaryType: isTypeBinary,
  toolOf: (name) => (name === 'View Samples' ? { name, io: { inputs: [{ name: 'samples', types: ['SAMPLE_LIST'] }], outputs: [] } } : undefined) as never,
};
const data = (text: string, readAs?: string): InputNode => ({ id: 'd', type: 'inputWorkflowNode', position: { x: 0, y: 0 }, data: { label: 'Input', outputs: { out: { kind: 'text', data: text } }, readAs } });

describe('what a data block gives', () => {
  const examples = Object.entries(getAllTypeExampleInputs()) as [string, string][];

  it('reads each of the 34 examples of the editor as its own type', () => {
    expect(examples).toHaveLength(34);
    for (const [type, text] of examples) expect([type, typesOfData(data(text, type), rules)]).toEqual([type, [type]]);
  });

  it('takes the type the person chose, when it is text like the data', () => {
    expect(typesOfData(data('NA00001\nNA00002\n', 'SAMPLE_LIST'), rules)).toEqual(['SAMPLE_LIST']);
    const samples: ToolNode = { id: 't', type: 'workflowNode', position: { x: 0, y: 0 }, data: { label: 'View Samples' } };
    expect(connectionFits(data('NA00001\nNA00002\n', 'SAMPLE_LIST'), 'out', samples, 'samples', rules)).toBe(true);
    expect(connectionFits(data('NA00001\nNA00002\n'), 'out', samples, 'samples', rules)).toBe(false);
  });

  it('is of the type a block without data was made for', () => {
    const empty = (readAs?: string): InputNode => ({ id: 'd', type: 'inputWorkflowNode', position: { x: 0, y: 0 }, data: { label: 'Input', readAs } });
    expect(typesOfData(empty('BAM'), rules)).toEqual(['BAM']);
    expect(typesOfData(empty(), rules)).toEqual([]);
  });

  it('does not take a binary type for text, and reads the content instead', () => {
    const binary = Object.keys(getAllTypeExampleInputs()).find(isTypeBinary) ?? 'BAM';
    expect(typesOfData(data('>a\nACGT\n', binary), rules)).toEqual(typesOfData(data('>a\nACGT\n'), rules));
  });
});
