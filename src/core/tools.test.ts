import { describe, expect, it } from 'vitest';
import { COMMON_TOOLS } from './commonTools';
import { firstType, groupTools, orderTools, searchTools, toolsThatTake, toolsWithType, typesInCatalogue } from './tools';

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
    const fastq = toolsWithType(all, 'FASTQ');
    expect(searchTools(fastq, 'align').map((t) => t.id)).toEqual(['minimap2.align']);
    expect(searchTools(fastq, 'grep')).toEqual([]);
    expect(searchTools(all, '   ')).toBe(all);
  });
});

describe('the type filter', () => {
  it('keeps only the tools that take the type, for what can start from it', () => {
    const tools = [{ name: 'a', inputTypes: ['VCF'] }, { name: 'b', outputTypes: ['VCF'] }, { name: 'c' }];
    expect(toolsThatTake(tools, 'VCF').map((tool) => tool.name)).toEqual(['a']);
  });

  it('keeps the tools that take the type or give it', () => {
    expect(toolsWithType(all, 'SAM').map((t) => t.id)).toEqual(['minimap2.align']);
    expect(toolsWithType(all, 'NUM').map((t) => t.id)).toEqual(['coreutils.seq']);
    expect(toolsWithType(all, 'VCF').map((t) => t.id)).toEqual(['bedtools.complement', 'bcftools.view']);
    expect(toolsWithType(all, 'NOPE')).toEqual([]);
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
