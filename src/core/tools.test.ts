import { describe, expect, it } from 'vitest';
import { COMMON_TOOLS } from './commonTools';
import { examplesInOrder, firstType, groupTools, orderTools, searchTools, sideWithTools, toolsThatFit, toolsThatGive, toolsThatTake, typesInCatalogue } from './tools';
import { connectionProblem, joinWhenAdded, lineOf, typeOnEdge, typesGiven } from './workflow/connections';
import type { CanvasNode, Rules } from './workflow/types';

const tool = (id: string, extra: Partial<{ name: string; description: string; category: string | null; inputTypes: string[]; outputTypes: string[] }> = {}) => ({
  id,
  name: extra.name ?? id,
  description: extra.description ?? '',
  category: extra.category === undefined ? 'Text Processing' : extra.category,
  inputTypes: extra.inputTypes ?? ['TEXT'],
  outputTypes: extra.outputTypes ?? ['TEXT'],
});

const minimap = tool('minimap2.align', { name: 'Align (minimap2)', description: 'Maps long reads', category: 'Genomic Operations', inputTypes: ['FASTA', 'FASTQ'], outputTypes: ['SAM', 'TEXT'] });
const seq = tool('coreutils.seq', { name: 'Seq (coreutils)', category: 'Mathematical Operations', inputTypes: [], outputTypes: ['NUM'] });
const noGroup = tool('mystery', { name: 'Mystery', category: null });
const uncategorized = tool('odd', { name: 'Odd', category: 'Uncategorized' });
const complement = tool('bedtools.complement', { name: 'Complement (bedtools)', category: 'Genomic Operations', inputTypes: ['BED', 'CHROM_SIZES', 'FAI', 'GFF', 'GVCF', 'GVCF_GZ', 'VCF', 'VCF_GZ'], outputTypes: ['BED'] });
const grep = tool('grep', { name: 'Grep', description: 'Search for lines matching a pattern' });
const view = tool('bcftools.view', { name: 'View (BCFtools)', inputTypes: ['VCF'], outputTypes: ['VCF'] });
const all = [minimap, seq, noGroup, uncategorized, complement, grep, view];

describe('searching', () => {
  it('looks in the name, the id, the sentence and the category', () => {
    expect(searchTools(all, 'MINIMAP2').map((t) => t.id)).toEqual(['minimap2.align']);
    expect(searchTools(all, 'coreutils.seq').map((t) => t.id)).toEqual(['coreutils.seq']);
    expect(searchTools(all, 'long reads').map((t) => t.id)).toEqual(['minimap2.align']);
    expect(searchTools(all, 'mathematical').map((t) => t.id)).toEqual(['coreutils.seq']);
  });

  it('wants every word, in any order and in any of the fields', () => {
    expect(searchTools(all, 'reads minimap2').map((t) => t.id)).toEqual(['minimap2.align']);
    expect(searchTools(all, ' genomic   align ').map((t) => t.id)).toEqual(['minimap2.align']);
    expect(searchTools(all, 'reads grep')).toEqual([]);
  });

  it('with the type filter, and with nothing found', () => {
    const fastq = toolsThatTake(all, 'FASTQ');
    expect(searchTools(fastq, 'align').map((t) => t.id)).toEqual(['minimap2.align']);
    expect(searchTools(fastq, 'grep')).toEqual([]);
    expect(searchTools(all, '   ')).toBe(all);
  });
});

describe('the type filter', () => {
  it('keeps the tools that take the type, or the ones that give it', () => {
    expect(toolsThatTake(all, 'VCF').map((t) => t.id)).toEqual(['bedtools.complement', 'bcftools.view']);
    expect(toolsThatGive(all, 'VCF').map((t) => t.id)).toEqual(['bcftools.view']);
    expect(toolsThatGive(all, 'NUM').map((t) => t.id)).toEqual(['coreutils.seq']);
    expect([toolsThatTake(all, 'NOPE'), toolsThatGive([{ name: 'no types' }], 'VCF')]).toEqual([[], []]);
  });

  it('opens on the side asked for, unless only the other has tools', () => {
    expect(sideWithTools(all, 'VCF', 'takes')).toBe('takes');
    expect(sideWithTools(all, 'VCF', 'gives')).toBe('gives');
    expect(sideWithTools(all, 'NUM', 'takes')).toBe('gives');
    expect(sideWithTools(all, 'FAI', 'gives')).toBe('takes');
    expect(sideWithTools(all, 'NOPE', 'takes')).toBe('takes');
  });

  it('lists the types by how many tools use them', () => {
    const types = typesInCatalogue(all);
    expect(types[0]).toBe('TEXT');
    expect(types.indexOf('VCF')).toBeLessThan(types.indexOf('SAM'));
    expect(new Set(types).size).toBe(types.length);
  });
});

describe('the order', () => {
  it('puts the common tools first, in their order, then the rest by name', () => {
    expect(orderTools(all).map((t) => t.id)).toEqual(['bcftools.view', 'grep', 'minimap2.align', 'bedtools.complement', 'mystery', 'odd', 'coreutils.seq']);
  });

  it('starts with ten common tools', () => {
    expect(COMMON_TOOLS).toHaveLength(10);
  });
});

describe('the groups', () => {
  it('are the categories, with Other for a tool without one, the biggest first', () => {
    const groups = groupTools(all);
    expect(groups.map((g) => [g.name, g.tools.length])).toEqual([
      ['Genomic Operations', 2],
      ['Other', 2],
      ['Text Processing', 2],
      ['Mathematical Operations', 1],
    ]);
    expect(groups[1].tools.map((t) => t.id)).toEqual(['mystery', 'odd']);
  });
});

describe('the type shown in a row', () => {
  it('is the first, with how many more', () => {
    expect(firstType(complement.inputTypes)).toEqual({ type: 'BED', more: 7 });
    expect(firstType(minimap.outputTypes)).toEqual({ type: 'SAM', more: 1 });
    expect(firstType(seq.inputTypes)).toBeNull();
  });

  it('is the chosen one when the tool has it', () => {
    expect(firstType(complement.inputTypes, 'VCF')).toEqual({ type: 'VCF', more: 7 });
    expect(firstType(complement.inputTypes, 'SAM')).toEqual({ type: 'BED', more: 7 });
  });

  it('is the most used in the catalogue when none is chosen', () => {
    const order = typesInCatalogue(all);
    expect(firstType(minimap.outputTypes, null, order)).toEqual({ type: 'TEXT', more: 1 });
    expect(firstType(minimap.outputTypes, 'SAM', order)).toEqual({ type: 'SAM', more: 1 });
    expect(firstType(['ONLY_HERE'], null, order)).toEqual({ type: 'ONLY_HERE', more: 0 });
  });
});

describe('what can come next', () => {
  const isBinary = (type: string) => ['BAM', 'VCF_GZ', 'GVCF_GZ'].includes(type);
  const sam = tool('samtools.sort', { name: 'Sort (SAMtools)', inputTypes: ['SAM', 'BAM'], outputTypes: ['BAM'] });
  const catalogue = [...all, sam];
  const ids = (tools: { id: string }[]) => tools.map((t) => t.id);

  it('after a VCF, are the tools that take VCF, and those that take any text', () => {
    const after = ids(toolsThatFit(catalogue, ['VCF'], isBinary));
    expect(after[0]).toBe('bcftools.view');
    expect(after).toEqual(expect.arrayContaining(['bcftools.view', 'bedtools.complement', 'grep']));
    expect(after).not.toContain('minimap2.align');
    expect(after).not.toContain('coreutils.seq');
    expect(after).not.toContain('samtools.sort');
  });

  it('after TEXT, are only the tools that take TEXT', () => {
    expect(ids(toolsThatFit(catalogue, ['TEXT'], isBinary)).sort()).toEqual(['grep', 'mystery', 'odd']);
  });

  it('after a block with two outputs, take what either gives', () => {
    const rules: Rules = {
      toolOf: () => ({ io: { inputs: [], outputs: [{ name: 'sam', types: ['SAM'] }, { name: 'stats', types: ['TEXT'] }] } }),
      detectTypes: () => [],
      isBinaryType: isBinary,
    };
    const block: CanvasNode = { id: 'b', type: 'workflowNode', position: { x: 0, y: 0 }, data: { label: 'Two' } };
    const given = typesGiven(block, rules);
    expect(given).toEqual(['SAM', 'TEXT']);
    expect(ids(toolsThatFit(catalogue, given, isBinary))).toEqual(expect.arrayContaining(['samtools.sort', 'grep']));
    expect(typesGiven(block, rules, 'stats')).toEqual(['TEXT']);
    expect(toolsThatFit(catalogue, [], isBinary)).toEqual([]);
  });

  it('a connection that cannot be made says why', () => {
    const io: Record<string, { inputs: { name: string; types: string[] }[]; outputs: { name: string; types: string[] }[] }> = {
      'View (BCFtools)': { inputs: [{ name: 'in', types: ['VCF'] }], outputs: [{ name: 'out', types: ['VCF'] }] },
      Sort: { inputs: [{ name: 'in', types: ['SAM', 'BAM'] }], outputs: [{ name: 'out', types: ['BAM'] }] },
    };
    const rules: Rules = { toolOf: (name) => ({ io: io[name] }), detectTypes: () => [], isBinaryType: isBinary };
    const node = (id: string, label: string): CanvasNode => ({ id, type: 'workflowNode', position: { x: 0, y: 0 }, data: { label } });
    const input: CanvasNode = { id: 'i', type: 'inputWorkflowNode', position: { x: 0, y: 0 }, data: { label: 'Input' } };
    expect(connectionProblem(node('v', 'View (BCFtools)'), 'out', node('s', 'Sort'), 'in', rules)).toBe('Sort takes SAM or BAM, and this gives VCF.');
    expect(connectionProblem(input, 'out', node('s', 'Sort'), 'in', rules)).toBe('Sort takes SAM or BAM, and this has no data yet.');
    expect(connectionProblem(node('v', 'View (BCFtools)'), 'out', node('w', 'View (BCFtools)'), 'in', rules)).toBeNull();
    // Two outputs, or two inputs, are no connection to explain.
    expect(connectionProblem(node('v', 'View (BCFtools)'), 'out', node('s', 'Sort'), 'out', rules)).toBeNull();
    expect(connectionProblem(node('v', 'View (BCFtools)'), 'in', node('s', 'Sort'), 'in', rules)).toBeNull();
  });

  it('a step added after a block joins it by itself only when one input fits', () => {
    const io: Record<string, { inputs: { name: string; types: string[] }[]; outputs: { name: string; types: string[] }[] }> = {
      'Align (minimap2)': { inputs: [{ name: 'ref', types: ['FASTA', 'MMI'] }, { name: 'reads', types: ['FASTA', 'FASTQ'] }], outputs: [{ name: 'out', types: ['SAM', 'TEXT'] }] },
      'Sort (samtools)': { inputs: [{ name: 'in', types: ['SAM', 'BAM', 'CRAM'] }, { name: 'fasta_ref', types: ['FASTA'] }], outputs: [{ name: 'out', types: ['SAM', 'BAM', 'CRAM'] }] },
    };
    const rules: Rules = { toolOf: (name) => ({ io: io[name] }), detectTypes: () => ['FASTA'], isBinaryType: isBinary };
    const input: CanvasNode = { id: 'input-1', type: 'inputWorkflowNode', position: { x: 0, y: 0 }, data: { label: 'Input' } };
    const align: CanvasNode = { id: 'minimap2.align-1', type: 'workflowNode', position: { x: 0, y: 0 }, data: { label: 'Align (minimap2)' } };
    const sort: CanvasNode = { id: 'samtools.sort-1', type: 'workflowNode', position: { x: 0, y: 0 }, data: { label: 'Sort (samtools)' } };
    expect(joinWhenAdded(input, align, [], rules)).toEqual({ choose: { sourceHandle: 'out', inputs: ['ref', 'reads'] } });
    expect(joinWhenAdded(align, sort, [], rules)).toEqual({ edge: { source: 'minimap2.align-1', sourceHandle: 'out', target: 'samtools.sort-1', targetHandle: 'in' } });
    expect(typeOnEdge(align, 'out', sort, 'in', rules)).toBe('SAM');
  });

  it('a line from a block without its data yet is not one that does not fit', () => {
    const io = { inputs: [{ name: 'in', types: ['VCF', 'BCF'] }], outputs: [{ name: 'out', types: ['VCF'] }] };
    const rules: Rules = { toolOf: () => ({ io }), detectTypes: (value) => (value ? ['FASTA'] : []), isBinaryType: isBinary };
    const block = (data: object): CanvasNode => ({ id: 'input-1', type: 'inputWorkflowNode', position: { x: 0, y: 0 }, data: { label: 'Input', ...data } });
    const step: CanvasNode = { id: 'view-1', type: 'workflowNode', position: { x: 0, y: 0 }, data: { label: 'View (BCFtools)' } };
    expect(lineOf(block({}), 'out', step, 'in', rules)).toEqual({ fits: true });
    expect(lineOf(block({ readAs: 'VCF' }), 'out', step, 'in', rules)).toEqual({ fits: true, type: 'VCF' });
    expect(lineOf(block({ readAs: 'FASTA' }), 'out', step, 'in', rules)).toEqual({ fits: true });
    expect(lineOf(block({ outputs: { out: { kind: 'text', data: '>a' } } }), 'out', step, 'in', rules)).toEqual({ fits: false });
    expect(lineOf(step, 'out', { ...step, id: 'view-2' }, 'in', rules)).toEqual({ fits: true, type: 'VCF' });
    expect(lineOf(undefined, 'out', step, 'in', rules)).toEqual({ fits: false });
  });
});

describe('the types of the examples', () => {
  it('come the most used in the catalogue first, and last the ones no tool takes by name', () => {
    const tools = [
      tool('a', { inputTypes: ['FASTA'], outputTypes: ['TEXT'] }),
      tool('b', { inputTypes: ['VCF', 'FASTA'], outputTypes: ['TEXT'] }),
      tool('c', { inputTypes: ['VCF'], outputTypes: ['SVG'] }),
      tool('d', { inputTypes: ['TEXT'], outputTypes: ['VCF'] }),
      tool('e', { inputTypes: ['TEXT'], outputTypes: ['SVG'] }),
      tool('f', { inputTypes: ['TEXT'], outputTypes: ['SVG'] }),
    ];
    // TEXT 5, VCF 3, SVG 3 but taken by none, FASTA 2, POS in no tool.
    expect(examplesInOrder(['POS', 'SVG', 'FASTA', 'VCF', 'TEXT'], tools)).toEqual(['TEXT', 'VCF', 'FASTA', 'SVG', 'POS']);
  });
});
