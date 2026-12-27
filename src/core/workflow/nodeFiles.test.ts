import { describe, expect, it } from 'vitest';
import { fromFile, toFile } from './file';
import { asNode, filesOf, holding, nodeName, nodesOf } from './nodeFiles';
import type { Canvas, InputNode, NodeFile } from './types';

const text = (data: string) => ({ kind: 'text', data });
const file = (name: string): NodeFile => ({ fileName: name, out: text(`@${name}`) });
const block = (id: string, label: string, files: NodeFile[]): InputNode => ({ id, type: 'inputWorkflowNode', position: { x: 0, y: 0 }, data: { label, ...holding(files) } });
const step: Canvas['nodes'][number] = { id: 'step', type: 'workflowNode', position: { x: 0, y: 100 }, data: { label: 'Query (BCFtools)' } };
const twoInputs = (reads: number, variants: number): Canvas => ({
  nodes: [
    block('reads', 'Reads', ['A', 'B', 'C'].slice(0, reads).map((letter) => file(`reads_${letter}.fastq`))),
    block('variants', 'Variants', ['A', 'B', 'C'].slice(0, variants).map((letter) => file(`calls_${letter}.vcf`))),
    step,
  ],
  edges: [
    { source: 'reads', sourceHandle: 'out', target: 'step', targetHandle: 'reads' },
    { source: 'variants', sourceHandle: 'out', target: 'step', targetHandle: 'variants' },
  ],
});
const members = ['reads', 'variants', 'step'];

describe('files, one per node', () => {
  it('keeps the first file where a data block always kept it, and the others apart', () => {
    const data = holding([file('a.vcf'), file('b.vcf'), file('c.vcf')]);
    expect(data.outputs).toEqual({ out: text('@a.vcf') });
    expect(data.fileName).toBe('a.vcf');
    expect(data.moreFiles?.map((each) => each.fileName)).toEqual(['b.vcf', 'c.vcf']);
    expect(filesOf(block('x', 'X', [file('a.vcf'), file('b.vcf')])).map((each) => each.fileName)).toEqual(['a.vcf', 'b.vcf']);
  });

  it('counts an empty data block as no file', () => {
    expect(filesOf({ id: 'x', type: 'inputWorkflowNode', position: { x: 0, y: 0 }, data: { label: 'X', outputs: { out: text('') } } })).toEqual([]);
  });

  it('names the nodes by letter', () => {
    expect([0, 1, 2, 25, 26].map(nodeName)).toEqual(['Node A', 'Node B', 'Node C', 'Node Z', 'Node 27']);
  });

  it('pairs the files of two inputs, node by node', () => {
    expect(nodesOf(twoInputs(3, 3), members)).toEqual({
      count: 3,
      pairs: [
        ['reads_A.fastq', 'calls_A.vcf'],
        ['reads_B.fastq', 'calls_B.vcf'],
        ['reads_C.fastq', 'calls_C.vcf'],
      ],
    });
  });

  it('says which input lacks files when two inputs have three and two', () => {
    const result = nodesOf(twoInputs(3, 2), members);
    expect(result).toEqual({ problem: 'Each data block needs one file for each node, and there are 3 nodes. Variants needs 1 more file.' });
  });

  it('gives each node the canvas with its own files', () => {
    const canvas = twoInputs(3, 3);
    const second = asNode(canvas, members, 1);
    const reads = second.nodes[0] as InputNode;
    expect(reads.data.outputs).toEqual({ out: text('@reads_B.fastq') });
    expect(reads.data.fileName).toBe('reads_B.fastq');
    expect(reads.data.moreFiles).toBeUndefined();
    expect((second.nodes[1] as InputNode).data.fileName).toBe('calls_B.vcf');
    expect(canvas.nodes[0]).toEqual(twoInputs(3, 3).nodes[0]);
  });

  it('goes through a file with the files of each node, and without them unless the data is asked for', () => {
    const canvas = { ...twoInputs(3, 3), testWith: 'files' as const };
    const read = fromFile(toFile(canvas, { withData: true, rules: { toolOf: () => undefined } }));
    if (!('canvas' in read)) throw new Error(read.error);
    expect(read.canvas.testWith).toBe('files');
    expect(filesOf(read.canvas.nodes[0] as InputNode).map((each) => each.fileName)).toEqual(['reads_A.fastq', 'reads_B.fastq', 'reads_C.fastq']);

    const shared = fromFile(toFile(canvas, { withData: false, rules: { toolOf: () => undefined } }));
    if (!('canvas' in shared)) throw new Error(shared.error);
    expect((shared.canvas.nodes[0] as InputNode).data.moreFiles).toBeUndefined();
  });

  it('reads only well formed files for the other nodes, and references only in a draft', () => {
    const raw = (more: unknown) =>
      JSON.stringify({ nodes: [{ id: 'in', type: 'inputWorkflowNode', position: { x: 0, y: 0 }, data: { label: 'In', outputs: { out: text('x') }, moreFiles: more } }], edges: [] });
    const more = [{ fileName: 'b', out: text('y') }, { fileName: 'c', out: { kind: 'reference', data: 'inmore1' } }, 'nonsense', { out: 5 }];
    const plain = fromFile(raw(more));
    const draft = fromFile(raw(more), { references: true });
    if (!('canvas' in plain) || !('canvas' in draft)) throw new Error('not read');
    expect((plain.canvas.nodes[0] as InputNode).data.moreFiles).toEqual([{ fileName: 'b', out: text('y') }]);
    expect((draft.canvas.nodes[0] as InputNode).data.moreFiles).toHaveLength(2);
    const many = fromFile(raw(Array.from({ length: 500 }, () => ({ out: text('z') }))));
    if (!('canvas' in many)) throw new Error('not read');
    expect((many.canvas.nodes[0] as InputNode).data.moreFiles).toHaveLength(99);
  });

  it('writes down nothing of a run, neither the result of each node nor where it was', () => {
    const canvas = twoInputs(3, 3);
    const ran = { ...step, data: { ...step.data, run: { failed: false, message: '', log: 'long' }, progress: 'Running, Node B, 2 of 3', nodeRuns: [{ name: 'Node A', files: 'a', outputs: {}, run: { failed: false, message: '', log: '' } }] } } as Canvas['nodes'][number];
    const written = toFile({ ...canvas, nodes: [...canvas.nodes.slice(0, 2), ran] }, { withData: true, rules: { toolOf: () => undefined } });
    expect(written).not.toContain('nodeRuns');
    expect(written).not.toContain('Running, Node B');
    expect(written).not.toContain('long');
  });
});
