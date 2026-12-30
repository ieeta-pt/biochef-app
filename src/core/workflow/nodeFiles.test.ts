import { describe, expect, it } from 'vitest';
import { fromFile, toFile } from './file';
import { asNode, badFile, calledIn, fileProblem, filesOf, hasFiles, holding, nodeName, nodesOf, runsOn } from './nodeFiles';
import type { Canvas, InputNode, NodeFile, Rules } from './types';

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

  it('keeps with each file the .gz it came in, also in a file with its data', () => {
    const zipped = { ...file('b.fastq'), unzippedFrom: 'b.fastq.gz' };
    const reads = block('reads', 'Reads', [zipped, file('a.fastq'), { ...file('c.fastq'), unzippedFrom: 'c.fastq.gz' }]);
    const cameIn = (node: InputNode) => filesOf(node).map((each) => each.unzippedFrom);
    expect(reads.data.unzippedFrom).toBe('b.fastq.gz');
    expect(cameIn(reads)).toEqual(['b.fastq.gz', undefined, 'c.fastq.gz']);
    // Without the first file, the block is of the next one, which came in no .gz.
    expect(holding(filesOf(reads).slice(1)).unzippedFrom).toBeUndefined();
    const written = (withData: boolean) => toFile({ nodes: [reads], edges: [] }, { withData, rules: { toolOf: () => undefined } });
    const read = fromFile(written(true));
    if (!('canvas' in read)) throw new Error(read.error);
    expect(cameIn(read.canvas.nodes[0] as InputNode)).toEqual(['b.fastq.gz', undefined, 'c.fastq.gz']);
    expect(written(false)).not.toContain('.fastq');
  });

  it('counts data that is not a file as no file, and neither does the name of a file that stayed behind', () => {
    const holds = (data: InputNode['data']) => filesOf({ id: 'x', type: 'inputWorkflowNode', position: { x: 0, y: 0 }, data });
    expect(holds({ label: 'X', outputs: { out: text('') } })).toEqual([]);
    expect(holds({ label: 'Example VCF', outputs: { out: text('typed') } })).toEqual([]);
    // As in a workflow exported without its data.
    expect(holds({ label: 'X', outputs: {}, fileName: 'a.vcf' })).toEqual([]);
    expect(holds({ label: 'X', outputs: { out: text('') }, fileName: 'empty.vcf' })).toHaveLength(1);
  });

  it('runs as no node while no block has a file', () => {
    expect([hasFiles(twoInputs(0, 0), members), hasFiles(twoInputs(0, 1), members)]).toEqual([false, true]);
    expect(nodesOf(twoInputs(0, 0), members)).toEqual({ count: 0, pairs: [] });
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
    expect(nodesOf(twoInputs(3, 0), members)).toEqual({ problem: 'Each data block needs one file for each node, and there are 3 nodes. Variants needs 3 files.' });
    expect(nodesOf(twoInputs(0, 1), members)).toEqual({ problem: 'Each data block needs one file for each node, and there is 1 node. Reads needs 1 file.' });
  });

  it('tells two blocks with the same label apart by the input each goes into', () => {
    const canvas = twoInputs(3, 0);
    const same: Canvas = { ...canvas, nodes: canvas.nodes.map((node) => (node.type === 'inputWorkflowNode' ? { ...node, data: { ...node.data, label: 'Input' } } : node)) };
    expect([...calledIn(canvas, members).values()]).toEqual(['Reads', 'Variants']);
    expect([...calledIn(same, members).values()]).toEqual(['Input, for reads', 'Input, for variants']);
    expect(nodesOf(same, members)).toEqual({ problem: 'Each data block needs one file for each node, and there are 3 nodes. Input, for variants needs 3 files.' });
  });

  it('says why a file cannot run, and as which node, before anything runs', () => {
    const rules: Rules = {
      toolOf: () => ({ io: { inputs: [{ name: 'reads', types: ['FASTQ'] }, { name: 'variants', types: ['VCF'] }], outputs: [] } }),
      detectTypes: (value) => [(value as { data: string }).data.endsWith('.vcf') ? 'VCF' : 'FASTQ'],
      isBinaryType: () => false,
    };
    const canvas = twoInputs(3, 3);
    expect(badFile(canvas, members, rules)).toBeNull();
    const variants = canvas.nodes[1] as InputNode;
    const wrong = file('reads_D.fastq');
    expect(fileProblem(canvas, variants, wrong, rules)).toBe('Query (BCFtools) takes VCF, and this gives FASTQ.');
    expect(fileProblem(canvas, variants, { fileName: 'empty.vcf', out: text('') }, rules)).toBe('It is empty.');
    const mixed = { ...canvas, nodes: [canvas.nodes[0], block('variants', 'Variants', [file('calls_A.vcf'), wrong, file('calls_C.vcf')]), step] };
    expect(badFile(mixed, members, rules)).toEqual({ name: 'reads_D.fastq', node: 'Node B', problem: 'Query (BCFtools) takes VCF, and this gives FASTQ.' });
    // Nothing is said of a workflow that does not run.
    expect(badFile(mixed, ['reads'], rules)).toBeNull();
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

    const shared = toFile(canvas, { withData: false, rules: { toolOf: () => undefined } });
    expect(shared).not.toContain('.fastq');
    const again = fromFile(shared);
    if (!('canvas' in again)) throw new Error(again.error);
    expect((again.canvas.nodes[0] as InputNode).data.moreFiles).toBeUndefined();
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

describe('what a test with the data in each block runs on', () => {
  it('names the block, its file, or the first of its files', () => {
    const example: InputNode = { id: 'e', type: 'inputWorkflowNode', position: { x: 0, y: 0 }, data: { label: 'Example FASTA', outputs: { out: text('>a\nACGT\n') } } };
    expect(runsOn([example])).toBe('Runs once, on Example FASTA.');
    expect(runsOn([block('r', 'Reads', [file('um.fa')])])).toBe('Runs once, on um.fa.');
    expect(runsOn([block('r', 'Reads', [file('um.fa'), file('dois.fa')])])).toBe('Runs once, on um.fa, the first of its 2 files.');
    expect(runsOn([])).toBe('Runs once, on the data in each block.');
  });
});
