import { describe, expect, it } from 'vitest';
import { makesRuleName, newId } from './ids';
import catalogue from './testdata/catalogue-ids.json';

describe('newId', () => {
  it('takes the first number free on the canvas', () => {
    expect(newId('input', [])).toBe('input-1');
    expect(newId('input', ['input-1', 'input-3'])).toBe('input-2');
    expect(newId('samtools.sort', ['samtools.sort-1', 'input-1'])).toBe('samtools.sort-2');
  });

  it('does not give an id that makes the same rule as another', () => {
    expect(newId('fastq.info', ['fastq-info-1'])).toBe('fastq.info-2');
  });

  it('gives ids the agent accepts', () => {
    for (const prefix of ['input', 'output', 'samtools.sort', 'bcftools.view', 'gto_fasta_to_seq', 'minimap2.align']) {
      expect(makesRuleName(newId(prefix, []))).toBe(true);
    }
    expect(makesRuleName('2pass-1')).toBe(false);
    expect(makesRuleName('a b-1')).toBe(false);
  });

  it('gives a usable id for each of the 255 tools of the catalogue', () => {
    expect(catalogue).toHaveLength(255);
    expect(catalogue.filter((id: string) => !makesRuleName(newId(id, [])))).toEqual([]);
  });
});
