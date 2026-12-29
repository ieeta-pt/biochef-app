import { describe, expect, it } from 'vitest';
import { besideWorkflows, boundsOf, placeUnder, workflows } from './graph';
import { connectionFits, edgeWhenAdded, handlesOf, typesFit, typesGiven } from './connections';
import { invocationsOf, parameterArguments } from './invocations';
import type { CanvasEdge, CanvasNode, InputNode, OutputNode, Rules, ToolNode, ToolShape } from './types';

const tools: Record<string, ToolShape> = {
  minimap2: {
    io: { inputs: [{ name: 'reference', types: ['FASTA'] }, { name: 'reads', types: ['FASTQ', 'FASTA'] }], outputs: [{ name: 'sam', types: ['SAM'] }] },
    parameters: [
      { name: 'preset', type: 'string', flag: '-x' },
      { name: 'secondary', type: 'flag', flag: '--secondary=no' },
    ],
  },
  sort: { io: { inputs: [{ name: 'in', types: ['SAM', 'BAM'] }], outputs: [{ name: 'out', types: ['BAM'] }] }, parameters: [] },
  merge: { io: { inputs: [{ name: 'a', types: ['BAM'] }, { name: 'b', types: ['BAM'] }], outputs: [{ name: 'out', types: ['BAM'] }] }, parameters: [] },
  vcfstats: { io: { inputs: [{ name: 'in', types: ['VCF'] }], outputs: [{ name: 'out', types: ['VCF'] }] }, parameters: [] },
  grep: {
    io: { inputs: [{ name: 'in', types: ['TEXT'] }], outputs: [{ name: 'out', types: ['TEXT'] }] },
    parameters: [{ name: 'pattern', type: 'string', required: true }],
  },
  fastaonly: { io: { inputs: [{ name: 'in', types: ['FASTA'] }], outputs: [{ name: 'out', types: ['FASTA'] }] }, parameters: [] },
  pairs: { io: { inputs: [{ name: 'in', types: ['FASTA'] }], outputs: [{ name: 'first', types: ['FASTA'] }, { name: 'second', types: ['FASTA'] }] }, parameters: [] },
  lastz: {
    io: { inputs: [{ name: 'target', types: ['FASTA'] }], outputs: [{ name: 'out', types: ['TEXT'] }] },
    parameters: [{ name: 'format', type: 'string', flag: '--format=' }, { name: 'step', type: 'integer', flag: '--step' }],
  },
};

const rules: Rules = {
  toolOf: (name) => tools[name],
  detectTypes: (value) => (typeof value === 'object' && value && 'types' in value ? (value as { types: string[] }).types : []),
  isBinaryType: (type) => type === 'BAM',
};

const at = { x: 0, y: 0 };
const input = (id: string, types: string[] = ['FASTA']): InputNode => ({ id, type: 'inputWorkflowNode', position: at, data: { label: 'Input', outputs: { out: { types, kind: 'text', data: 'x' } } } });
const output = (id: string): OutputNode => ({ id, type: 'outputWorkflowNode', position: at, data: { label: 'Output' } });
const tool = (id: string, label: string, data: Partial<ToolNode['data']> = {}): ToolNode => ({ id, type: 'workflowNode', position: at, data: { label, ...data } });
const edge = (source: string, sourceHandle: string | undefined, target: string, targetHandle: string | undefined): CanvasEdge => ({ source, sourceHandle, target, targetHandle });

describe('workflows', () => {
  it('keeps two workflows apart, each in the order it runs, whatever order the nodes were made in', () => {
    const nodes: CanvasNode[] = [tool('s', 'sort'), output('o'), tool('m', 'minimap2'), input('i'), tool('v', 'vcfstats'), input('j', ['VCF'])];
    const edges = [edge('m', 'sam', 's', 'in'), edge('s', 'out', 'o', undefined), edge('i', 'out', 'm', 'reference'), edge('j', 'out', 'v', 'in')];
    expect(workflows({ nodes, edges })).toEqual([['i', 'm', 's', 'o'], ['j', 'v']]);
  });

  it('runs a node after every node that feeds it', () => {
    const nodes: CanvasNode[] = [output('o2'), tool('c', 'merge'), output('o1'), tool('a', 'sort'), tool('b', 'sort'), input('i', ['SAM'])];
    const edges = [
      edge('i', 'out', 'a', 'in'), edge('i', 'out', 'b', 'in'),
      edge('a', 'out', 'c', 'a'), edge('b', 'out', 'c', 'b'),
      edge('c', 'out', 'o1', undefined), edge('a', 'out', 'o2', undefined),
    ];
    const [order] = workflows({ nodes, edges });
    const before = (x: string, y: string) => order.indexOf(x) < order.indexOf(y);
    expect(order).toHaveLength(6);
    expect(before('i', 'a') && before('i', 'b') && before('a', 'c') && before('b', 'c') && before('c', 'o1') && before('a', 'o2')).toBe(true);
  });

  it('gives a lone node a workflow of its own', () => {
    expect(workflows({ nodes: [input('i')], edges: [] })).toEqual([['i']]);
  });
});

describe('boundsOf', () => {
  it('takes the size each node was drawn at, and that of a block when it was not drawn', () => {
    const a = { ...input('a'), position: { x: 10, y: 20 }, measured: { width: 100, height: 40 } };
    const b = { ...output('b'), position: { x: -30, y: 100 } };
    expect(boundsOf([a, b])).toEqual({ x: -30, y: 20, width: 150, height: 142 });
  });
});

describe('placeUnder', () => {
  const size = { width: 150, height: 62 };
  const drawn = (id: string, x: number, y: number, height = 62) => ({ ...tool(id, 'sort'), position: { x, y }, measured: { width: 150, height } });

  it('leaves room under the block for the line and its type, whatever its height', () => {
    expect(placeUnder({ nodes: [drawn('a', 10, 20)], edges: [] }, drawn('a', 10, 20), size)).toEqual({ x: 10, y: 138 });
    expect(placeUnder({ nodes: [drawn('a', 10, 20, 80)], edges: [] }, drawn('a', 10, 20, 80), size)).toEqual({ x: 10, y: 156 });
  });

  it('puts the second and the third step after the same block beside the first', () => {
    const a = drawn('a', 0, 0);
    const b = drawn('b', 0, 118);
    expect(placeUnder({ nodes: [a, b], edges: [] }, a, size)).toEqual({ x: 174, y: 118 });
    expect(placeUnder({ nodes: [drawn('c', 174, 118), a, b], edges: [] }, a, size)).toEqual({ x: 348, y: 118 });
  });
});

describe('besideWorkflows', () => {
  const drawn = (node: CanvasNode, x: number, y: number) => ({ ...node, position: { x, y }, measured: { width: 150, height: 40 } });
  const block = { width: 150, height: 40 };

  it('leaves a block where it was asked for when no workflow is there', () => {
    expect(besideWorkflows({ nodes: [drawn(input('a'), 0, 0)], edges: [] }, { ...block, x: 0, y: 400 }, 80)).toEqual({ x: 0, y: 400 });
  });

  it('puts it beside a block that has not been drawn yet, and not on top of it', () => {
    const fresh = { ...tool('b', 'B'), position: { x: 0, y: 0 } };
    expect(besideWorkflows({ nodes: [fresh], edges: [] }, { ...block, x: 0, y: 0 }, 80)).toEqual({ x: 230, y: 0 });
  });

  it('puts it to the right of the workflow it would fall in, at the same height', () => {
    const canvas = { nodes: [drawn(input('a'), 0, 0), drawn(tool('b', 'B'), 0, 100)], edges: [edge('a', 'out', 'b', 'in')] };
    expect(besideWorkflows(canvas, { ...block, x: 0, y: 50 }, 80)).toEqual({ x: 230, y: 50 });
  });

  it('goes past a second workflow that is in the way there too', () => {
    const canvas = { nodes: [drawn(input('a'), 0, 0), drawn(input('c'), 250, 0)], edges: [] };
    expect(besideWorkflows(canvas, { ...block, x: 0, y: 0 }, 80)).toEqual({ x: 480, y: 0 });
  });
});

describe('connections', () => {
  it('names the handles of each kind of node', () => {
    expect(handlesOf(input('i'), rules)).toEqual([[], ['out']]);
    expect(handlesOf(output('o'), rules)).toEqual([[undefined], []]);
    expect(handlesOf(tool('m', 'minimap2'), rules)).toEqual([['reference', 'reads'], ['sam']]);
  });

  it('joins VCF to VCF, not to FASTA, and any text type to TEXT', () => {
    expect(typesFit(['VCF'], ['VCF'], rules)).toBe(true);
    expect(typesFit(['VCF'], ['FASTA'], rules)).toBe(false);
    expect(typesFit(['VCF'], ['TEXT'], rules)).toBe(true);
    expect(connectionFits(input('j', ['VCF']), 'out', tool('v', 'vcfstats'), 'in', rules)).toBe(true);
    expect(connectionFits(input('j', ['VCF']), 'out', tool('f', 'fastaonly'), 'in', rules)).toBe(false);
    expect(connectionFits(tool('v', 'vcfstats'), 'out', tool('g', 'grep'), 'in', rules)).toBe(true);
  });

  it('does not join a binary output to TEXT', () => {
    expect(typesFit(['BAM'], ['TEXT'], rules)).toBe(false);
    expect(connectionFits(tool('s', 'sort'), 'out', tool('g', 'grep'), 'in', rules)).toBe(false);
  });

  it('joins anything to an output node, and nothing to an input node or from an output node', () => {
    expect(connectionFits(tool('s', 'sort'), 'out', output('o'), undefined, rules)).toBe(true);
    expect(connectionFits(tool('s', 'sort'), 'out', input('i'), 'out', rules)).toBe(false);
    expect(connectionFits(output('o'), undefined, tool('s', 'sort'), 'in', rules)).toBe(false);
    expect(connectionFits(undefined, 'out', tool('s', 'sort'), 'in', rules)).toBe(false);
  });

  it('does not join an input that holds no data', () => {
    expect(connectionFits(input('i', []), 'out', tool('s', 'sort'), 'in', rules)).toBe(false);
  });
});

describe('edgeWhenAdded', () => {
  it('joins the only input that fits', () => {
    expect(edgeWhenAdded(tool('m', 'minimap2'), tool('s', 'sort'), [], rules)).toEqual(edge('m', 'sam', 's', 'in'));
  });

  it('joins nothing when no input fits', () => {
    expect(edgeWhenAdded(tool('s', 'sort'), tool('f', 'fastaonly'), [], rules)).toBeNull();
  });

  it('leaves the choice to the person when several inputs fit', () => {
    expect(edgeWhenAdded(input('i'), tool('m', 'minimap2'), [], rules)).toBeNull();
  });

  it('gets the edge to the only input that fits even when it is not the first', () => {
    expect(edgeWhenAdded(input('i', ['FASTQ']), tool('m', 'minimap2'), [], rules)).toEqual(edge('i', 'out', 'm', 'reads'));
  });

  it('joins an output already in use, so one block can feed two steps', () => {
    expect(edgeWhenAdded(tool('m', 'minimap2'), tool('s', 'sort'), [edge('m', 'sam', 'x', 'in')], rules)).toEqual(edge('m', 'sam', 's', 'in'));
  });

  it('takes an output that feeds nothing before one in use', () => {
    expect(edgeWhenAdded(tool('p', 'pairs'), tool('f', 'fastaonly'), [], rules)).toEqual(edge('p', 'first', 'f', 'in'));
    expect(edgeWhenAdded(tool('p', 'pairs'), tool('f', 'fastaonly'), [edge('p', 'first', 'x', 'in')], rules)).toEqual(edge('p', 'second', 'f', 'in'));
  });

  it('joins an output node, and never an input node', () => {
    expect(edgeWhenAdded(tool('s', 'sort'), output('o'), [], rules)).toEqual(edge('s', 'out', 'o', undefined));
    expect(edgeWhenAdded(tool('s', 'sort'), input('i'), [], rules)).toBeNull();
  });
});

describe('invocationsOf', () => {
  const run = (nodes: CanvasNode[], edges: CanvasEdge[]) => invocationsOf({ nodes, edges }, workflows({ nodes, edges })[0], rules);

  it('runs FASTA into minimap2 into samtools sort, with the parameters chosen', () => {
    const fasta = input('i');
    const nodes: CanvasNode[] = [
      fasta,
      tool('m', 'minimap2', { paramValues: { preset: { enabled: true, value: 'map-ont' }, secondary: { enabled: true, value: '' } } }),
      tool('s', 'sort'),
    ];
    const edges = [edge('i', 'out', 'm', 'reference'), edge('i', 'out', 'm', 'reads'), edge('m', 'sam', 's', 'in')];
    expect(run(nodes, edges)).toEqual({
      invocations: [
        { toolName: 'minimap2', uniqueId: 'm', toolArguments: ['-x', 'map-ont', '--secondary=no'], inputs: { reference: { mode: 'text', value: fasta.data.outputs!.out }, reads: { mode: 'text', value: fasta.data.outputs!.out } } },
        { toolName: 'sort', uniqueId: 's', toolArguments: [], inputs: { in: { mode: 'output', value: ['m', 'sam'] } } },
      ],
    });
  });

  it('puts a value after a flag that ends in =, and leaves out empty values and disabled parameters', () => {
    const nodes: CanvasNode[] = [
      input('i'),
      tool('l', 'lastz', { paramValues: { format: { enabled: true, value: 'maf' }, step: { enabled: false, value: 20 } } }),
    ];
    expect(run(nodes, [edge('i', 'out', 'l', 'target')])).toMatchObject({ invocations: [{ toolArguments: ['--format=maf'] }] });

    nodes[1] = tool('l', 'lastz', { paramValues: { format: { enabled: true, value: '' }, step: { enabled: true, value: 20 } } });
    expect(run(nodes, [edge('i', 'out', 'l', 'target')])).toMatchObject({ invocations: [{ toolArguments: ['--step', 20] }] });
    expect(parameterArguments(undefined, 'x')).toEqual(['x']);
  });

  it('says why when a required parameter is missing', () => {
    const nodes: CanvasNode[] = [input('i', ['TEXT']), tool('g', 'grep', { paramValues: { pattern: { enabled: true, value: '' } } })];
    expect(run(nodes, [edge('i', 'out', 'g', 'in')])).toEqual({ reason: 'grep needs a value for pattern.', step: 'g' });
  });

  it('says why when the workflow has no tools', () => {
    expect(run([input('i'), output('o')], [edge('i', 'out', 'o', undefined)])).toEqual({ reason: 'Cannot run workflow with no tools' });
  });

  it('says why when an edge does not fit', () => {
    expect(run([input('i', ['VCF']), tool('f', 'fastaonly')], [edge('i', 'out', 'f', 'in')])).toEqual({ reason: 'fastaonly takes FASTA, and Input gives VCF.', step: 'f' });
  });

  it('runs nothing while an input of a step has nothing in it, and says which', () => {
    const nodes: CanvasNode[] = [input('i'), tool('m', 'minimap2')];
    expect(run(nodes, [edge('i', 'out', 'm', 'reference')])).toEqual({ reason: 'minimap2 has nothing in reads.', step: 'm' });
  });

  it('says why when a tool is not loaded', () => {
    const nodes: CanvasNode[] = [tool('x', 'missing')];
    expect(invocationsOf({ nodes, edges: [] }, ['x'], rules)).toEqual({ reason: 'missing is not loaded.', step: 'x' });
  });
});

describe('a data block read as one type', () => {
  it('gives only that type, when it is text like the data, whether its content fits it or not', () => {
    const both = input('i', ['TSV', 'TEXT']);
    expect(typesGiven(both, rules)).toEqual(['TSV', 'TEXT']);
    expect(typesGiven({ ...both, data: { ...both.data, readAs: 'TEXT' } }, rules)).toEqual(['TEXT']);
    expect(typesGiven({ ...both, data: { ...both.data, readAs: 'VCF' } }, rules)).toEqual(['VCF']);
    expect(typesGiven({ ...both, data: { ...both.data, readAs: 'BAM' } }, rules)).toEqual(['TSV', 'TEXT']);
  });
});
