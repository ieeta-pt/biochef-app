import { describe, expect, it } from 'vitest';
import { fileNameOf, kindOf, typesOf } from './result';

describe('typesOf', () => {
  it('tells JSON by reading it, and says nothing of any other text', () => {
    expect(typesOf(' {"reads": 40}\n')).toEqual(['JSON']);
    expect(typesOf('[1, 2]')).toEqual(['JSON']);
    expect(typesOf('{not json}')).toEqual([]);
    expect(typesOf('[section]\nreads\t40\n')).toEqual([]);
    expect(typesOf('40')).toEqual([]);
    expect(typesOf('Total reads : 40\n')).toEqual([]);
  });
});

describe('kindOf', () => {
  it('shows bytes as binary, SVG as an image and JSON as a tree', () => {
    expect(kindOf(['BAM'], false)).toBe('binary');
    expect(kindOf(['TEXT'], false)).toBe('binary');
    expect(kindOf(['SVG'], true)).toBe('svg');
    expect(kindOf(['JSON'], true)).toBe('json');
  });
  it('looks for a table in text, and keeps genomics types as text', () => {
    expect(kindOf(['TEXT'], true)).toBe('table');
    expect(kindOf([], true)).toBe('table');
    expect(kindOf(['VCF'], true)).toBe('text');
    expect(kindOf(['FASTA'], true)).toBe('text');
  });
});

describe('fileNameOf', () => {
  it('names the file after the step, with the extension of its type', () => {
    expect(fileNameOf('Stats (BCFtools)', null, '.txt')).toBe('stats-bcftools.txt');
    expect(fileNameOf('Sort (samtools)', 'out', '.bam')).toBe('sort-samtools-out.bam');
    expect(fileNameOf('???', null, 'vcf')).toBe('result.vcf');
  });
});
