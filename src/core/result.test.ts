import { describe, expect, it } from 'vitest';
import { fileNameOf, kindOf } from './result';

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
