import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { columnsOf, combine, EACH_COUNTS_THE_SAME, sumOf, type Combined, type Sent } from './combine';

const fixture = (name: string) => readFileSync(new URL(`./testdata/results/${name}`, import.meta.url), 'utf8');
const fastqInfo = (reads: number) => `Total reads     : ${reads}\nMax read length : 80\n`;
const nodes = (...texts: (string | undefined)[]): Sent[] => texts.map((text, index) => ({ name: `Node ${String.fromCharCode(65 + index)}`, text }));

function joined(result: Combined) {
  if (!('file' in result)) throw new Error(JSON.stringify(result));
  return result;
}
const rowsOf = (result: Combined, table = 0) => joined(result).tables!.tables[table].rows;

describe('combine', () => {
  it('adds up 40, 25 and 60 reads to 125, and takes their mean as 41.67', () => {
    const sent = nodes(fastqInfo(40), fastqInfo(25), fastqInfo(60));
    expect(rowsOf(combine('sum', sent))).toEqual([['Total reads', '125'], ['Max read length', '240']]);
    const mean = joined(combine('mean', sent));
    expect(mean.tables!.tables[0].rows[0]).toEqual(['Total reads', '41.67']);
    expect(mean.notes).toContain(EACH_COUNTS_THE_SAME);
    // The file keeps the number as it is.
    expect(mean.file).toContain('Total reads\t41.666666666666664\n');
  });

  it('does not join when a node sent nothing, and joins the others when asked', () => {
    const sent = nodes(fastqInfo(40), undefined, fastqInfo(60));
    expect(combine('sum', sent)).toEqual({
      missing: ['Node B'],
      message: 'Sum across nodes added nothing up, because Node B sent nothing.',
      only: 'Add up A and C only',
    });
    const only = joined(combine('sum', sent, {}, ['Node B']));
    expect(only.tables!.tables[0].rows[0]).toEqual(['Total reads', '100']);
    expect(only.notes[0]).toBe('Node B was left out.');
    expect(only.file.startsWith('# Node B was left out.\n')).toBe(true);
  });

  it('asks again when another node sends nothing after one was left out', () => {
    const sent = nodes(fastqInfo(40), '', '  \n');
    expect(combine('sum', sent, {}, ['Node B'])).toMatchObject({ missing: ['Node B', 'Node C'], only: 'Add up A only' });
  });

  it('joins rows by their names, whatever their order, and says how many are not in every node', () => {
    const sent = nodes('chr1\t10\nchr2\t20\n', 'chr2\t5\nchr1\t1\nchr3\t7\n');
    const result = joined(combine('sum', sent));
    expect(result.tables!.tables[0].rows).toEqual([['chr1', '11'], ['chr2', '25'], ['chr3', '7']]);
    expect(result.notes).toContain('1 row is not in every node.');
  });

  it('does not join a node with the same row twice', () => {
    expect(combine('sum', nodes('chr1\t10\nchr1\t20\n', 'chr1\t5\n'))).toEqual({ refused: 'Node A has the row “chr1” twice, so it cannot tell which one counts.', side: false });
  });

  it('leaves an empty value out of the sum, and says so', () => {
    const result = joined(combine('sum', nodes('#name\tcount\na\t1\nb\t\n', '#name\tcount\na\t2\nb\t3\n')));
    expect(result.tables!.tables[0].rows).toEqual([['a', '3'], ['b', '3']]);
    expect(result.notes).toContain('1 value was empty and left out.');
  });

  it('adds 0.1 and 0.2 up to 0.3', () => {
    expect(sumOf(['0.1', '0.2']).exact).toBe('0.3');
    expect(sumOf(['1.25', '-0.5', '.25']).exact).toBe('1.00');
    expect(sumOf(['1e-5', '2e-5']).places).toBeNull();
    expect(rowsOf(combine('sum', nodes('a\t0.1\n', 'a\t0.2\n')))).toEqual([['a', '0.3']]);
  });

  it('shows the places the values had in a sum, and two more in a mean', () => {
    expect(rowsOf(combine('sum', nodes('a\t1.5\n', 'a\t2.25\n')))).toEqual([['a', '3.75']]);
    expect(rowsOf(combine('mean', nodes('a\t1.5\n', 'a\t2.25\n')))).toEqual([['a', '1.8750']]);
  });

  it('lets a column of numbers name the row, or stay out', () => {
    const sent = nodes('#pos\tac\taf\n100\t2\t0.5\n200\t1\t0.25\n', '#pos\tac\taf\n200\t3\t0.75\n100\t1\t0.1\n');
    expect(columnsOf(sent, { pos: 'name', af: 'out' })).toEqual([
      { key: 'pos', numeric: true, use: 'name' },
      { key: 'ac', numeric: true, use: 'add' },
      { key: 'af', numeric: true, use: 'out' },
    ]);
    const result = joined(combine('sum', sent, { pos: 'name', af: 'out' }));
    expect(result.tables!.tables[0].columns).toEqual(['pos', 'ac']);
    expect(result.tables!.tables[0].rows).toEqual([['100', '3'], ['200', '4']]);
  });

  it('gives back what a single node sent', () => {
    const result = joined(combine('sum', nodes(fastqInfo(40))));
    expect(result.tables!.tables[0].rows[0]).toEqual(['Total reads', '40']);
    expect(result.notes).toContain('Only Node A sent a result, so there was nothing to join it with.');
  });

  it('adds up a single number from each node', () => {
    expect(rowsOf(combine('sum', nodes('40\n', '25', '60\n')))).toEqual([['125']]);
  });

  it('joins a result with many tables table by table', () => {
    const stats = fixture('bcftools-stats.txt');
    const result = joined(combine('sum', nodes(stats, stats)));
    const sn = result.tables!.tables[result.tables!.first];
    expect(sn.label).toBe('SN');
    expect(sn.rows.find((row) => row[0] === 'number of SNPs:')).toEqual(['number of SNPs:', '0', '2']);
    expect(result.file).toContain('# SN\t[2]Key\t[3]Id\t[4]Value\n');
  });

  it('does not add up what is not a table, nor tables of other columns, and offers them side by side', () => {
    expect(combine('sum', nodes('hello there', 'hello again'))).toEqual({ refused: 'What Node A sent is not a table, so it cannot be added up.', side: true });
    expect(combine('mean', nodes('a\t1\n', 'a\t1\t2\n'))).toEqual({ refused: 'Node B sent other columns than Node A, so they cannot be averaged.', side: true });
    expect(combine('sum', [{ name: 'Node A', binary: true }])).toEqual({ refused: 'What Node A sent is not text, so it cannot be added up.', side: false });
  });

  it('puts the nodes side by side, a column for each, or one after the other when they differ', () => {
    const side = joined(combine('side', nodes('chr1\t10\n', 'chr1\t5\nchr2\t1\n')));
    expect(side.tables!.tables[0].columns).toEqual(['Column 1', 'Node A', 'Node B']);
    expect(side.tables!.tables[0].rows).toEqual([['chr1', '10', '5'], ['chr2', '', '1']]);
    const apart = joined(combine('side', nodes('hello', 'a\t1\n')));
    expect(apart.sections).toEqual([{ name: 'Node A', text: 'hello' }, { name: 'Node B', text: 'a\t1\n' }]);
    expect(apart.file).toBe('# Node A\nhello\n# Node B\na\t1\n');
  });

  it('refuses when no node sent anything', () => {
    expect(combine('sum', nodes(undefined, ''))).toEqual({ refused: 'No node sent anything, so nothing can be added up.', side: false });
  });
});
