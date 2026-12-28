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
const tableOf = (result: Combined, table = 0) => joined(result).tables!.tables[table];
const rowsOf = (result: Combined, table = 0) => tableOf(result, table).rows;
// Each row's name and what the nodes give together, without the value of each one.
const totalsOf = (result: Combined, table = 0) => rowsOf(result, table).map((row) => [row[0], row[row.length - 1]]);

describe('combine', () => {
  it('adds up 40, 25 and 60 reads to 125, and takes their mean as 41.67', () => {
    const sent = nodes(fastqInfo(40), fastqInfo(25), fastqInfo(60));
    const sum = joined(combine('sum', sent));
    expect(sum.tables!.tables[0]).toMatchObject({ columns: ['Name', 'A', 'B', 'C', 'All'], rows: [['Total reads', '40', '25', '60', '125']] });
    expect(sum.file).toContain('#Name\tValue\nTotal reads\t125\n');
    const mean = joined(combine('mean', sent));
    expect(mean.tables!.tables[0]).toMatchObject({ columns: ['Name', 'A', 'B', 'C', 'Mean'], rows: [['Total reads', '40', '25', '60', '41.67'], ['Max read length', '80', '80', '80', '80.00']] });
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
    expect(only.tables!.tables[0].rows[0]).toEqual(['Total reads', '40', '60', '100']);
    expect(only.notes[0]).toBe('Node B was left out.');
    expect(only.file.startsWith('# Node B was left out.\n')).toBe(true);
  });

  it('asks again when another node sends nothing after one was left out', () => {
    const sent = nodes(fastqInfo(40), '', '  \n');
    expect(combine('sum', sent, {}, ['Node B'])).toMatchObject({ missing: ['Node B', 'Node C'], only: 'Use Node A only' });
  });

  it('says what each way of joining did not do, in its own words', () => {
    const sent = nodes(fastqInfo(40), undefined, fastqInfo(60));
    expect(combine('mean', sent)).toMatchObject({ message: 'Mean across nodes took no mean, because Node B sent nothing.', only: 'Take the mean of A and C only' });
    expect(combine('side', sent)).toMatchObject({ message: 'Nothing is side by side yet, because Node B sent nothing.', only: 'Put side by side A and C only' });
  });

  it('joins rows by their names, whatever their order, and says how many are not in every node', () => {
    const sent = nodes('chr1\t10\nchr2\t20\n', 'chr2\t5\nchr1\t1\nchr3\t7\n');
    const result = joined(combine('sum', sent));
    expect(result.tables!.tables[0].rows).toEqual([['chr1', '10', '1', '11'], ['chr2', '20', '5', '25'], ['chr3', '', '7', '7']]);
    expect(result.notes).toContain('1 row is not in every node.');
  });

  it('does not join a node with the same row twice', () => {
    expect(combine('sum', nodes('chr1\t10\nchr1\t20\n', 'chr1\t5\n'))).toEqual({ refused: 'Node A has the row “chr1” twice, so it cannot tell which one counts. Choose under Parameters what names the rows.', side: true });
  });

  it('leaves an empty value out of the sum, and says so', () => {
    const result = joined(combine('sum', nodes('#name\tcount\na\t1\nb\t\n', '#name\tcount\na\t2\nb\t3\n')));
    expect(totalsOf(result)).toEqual([['a', '3'], ['b', '3']]);
    expect(result.notes).toContain('1 value was empty and left out.');
  });

  it('adds 0.1 and 0.2 up to 0.3', () => {
    expect(sumOf(['0.1', '0.2']).exact).toBe('0.3');
    expect(sumOf(['1.25', '-0.5', '.25']).exact).toBe('1.00');
    expect(sumOf(['1e-5', '2e-5']).places).toBeNull();
    expect(totalsOf(combine('sum', nodes('a\t0.1\n', 'a\t0.2\n')))).toEqual([['a', '0.3']]);
  });

  it('shows the places the values had in a sum, and two more in a mean', () => {
    expect(totalsOf(combine('sum', nodes('a\t1.5\n', 'a\t2.25\n')))).toEqual([['a', '3.75']]);
    expect(totalsOf(combine('mean', nodes('a\t1.5\n', 'a\t2.25\n')))).toEqual([['a', '1.8750']]);
  });

  it('lets a column of numbers name the row, or stay out', () => {
    const sent = nodes('#pos\tac\taf\n100\t2\t0.5\n200\t1\t0.25\n', '#pos\tac\taf\n200\t3\t0.75\n100\t1\t0.1\n');
    expect(columnsOf('sum', sent, { pos: 'name', af: 'out' })).toEqual([
      { key: 'pos', numeric: true, use: 'name' },
      { key: 'ac', numeric: true, use: 'add' },
      { key: 'af', numeric: true, use: 'out' },
    ]);
    const result = joined(combine('sum', sent, { pos: 'name', af: 'out' }));
    expect(result.tables!.tables[0].columns).toEqual(['pos', 'A', 'B', 'All']);
    expect(totalsOf(result)).toEqual([['100', '3'], ['200', '4']]);
    // With more than one value to a row, only what the nodes give together is shown.
    expect(tableOf(combine('sum', sent, { pos: 'name', af: 'add' }))).toMatchObject({ columns: ['pos', 'ac', 'af'], rows: [['100', '3', '0.6'], ['200', '4', '1.00']] });
  });

  it('gives back what a single node sent', () => {
    const result = joined(combine('sum', nodes(fastqInfo(40))));
    expect(result.tables!.tables[0].rows[0]).toEqual(['Total reads', '40']);
    expect(result.notes).toContain('Only Node A sent a result, so there was nothing to join it with.');
  });

  it('adds up a single number from each node', () => {
    expect(tableOf(combine('sum', nodes('40\n', '25', '60\n')))).toMatchObject({ columns: ['A', 'B', 'C', 'All'], rows: [['40', '25', '60', '125']] });
  });

  it('joins a result with many tables table by table', () => {
    const stats = fixture('bcftools-stats.txt');
    const result = joined(combine('sum', nodes(stats, stats)));
    const sn = result.tables!.tables[result.tables!.first];
    expect(sn.label).toBe('SN');
    expect(sn.rows.find((row) => row[0] === 'number of SNPs:')).toEqual(['number of SNPs:', '1', '1', '2']);
    expect(result.file).toContain('# SN\t[2]Key\t[3]Value\n');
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

  it('leaves out of a sum what means nothing added up, says so, and keeps it in a mean', () => {
    const sent = nodes(fastqInfo(40), fastqInfo(25));
    const sum = joined(combine('sum', sent));
    expect(sum.notes).toEqual(['Not added up, because a sum of them means nothing: Max read length.']);
    expect(sum.file).not.toContain('80');
    // A column goes by its name too, and the person can bring it back.
    const stats = nodes('#chrom\tsites\tts/tv\nchr1\t10\t2.1\n', '#chrom\tsites\tts/tv\nchr1\t5\t1.9\n');
    expect(columnsOf('sum', stats).map(({ use }) => use)).toEqual(['name', 'add', 'out']);
    expect(joined(combine('sum', stats)).notes).toEqual(['Not added up, because a sum of them means nothing: ts/tv.']);
    expect(joined(combine('sum', stats, { 'ts/tv': 'add' })).notes).toEqual([]);
    expect(columnsOf('mean', stats).map(({ use }) => use)).toEqual(['name', 'add', 'add']);
    // In a table with many rows a name such as "min" is one of them, as a gene can be.
    const genes = Array.from({ length: 61 }, (_, index) => `gene${index}\t1`).join('\n');
    expect(rowsOf(combine('sum', nodes(`${genes}\nmin\t4\n`, `min\t3\n${genes}\n`)))).toContainEqual(['min', '4', '3', '7']);
  });

  it('takes “.” and NA as no value, and says which value keeps a column from adding up', () => {
    const result = joined(combine('sum', nodes('#pos\tac\nx\t3\ny\t.\n', '#pos\tac\nx\tNA\ny\t2\n')));
    expect(totalsOf(result)).toEqual([['x', '3'], ['y', '2']]);
    expect(result.notes).toEqual(['2 values were empty and left out.']);
    expect(columnsOf('sum', nodes('#pos\tac\nx\t3\ny\t1,2\n', '#pos\tac\nx\t5\n'))[1]).toEqual({ key: 'ac', numeric: false, use: 'name', odd: '1,2' });
  });

  it('matches rows of nothing but numbers by the first column when it can be a name, and says so', () => {
    const positions = nodes('100\t2\n200\t1\n', '100\t5\n300\t1\n');
    const byPosition = joined(combine('sum', positions));
    expect(totalsOf(byPosition)).toEqual([['100', '7'], ['200', '1'], ['300', '1']]);
    expect(byPosition.notes[0]).toBe('Rows go together by Column 1. Change it under Parameters if that is not what names them.');
    expect(columnsOf('sum', positions).map(({ use }) => use)).toEqual(['name', 'add']);
    expect(columnsOf('sum', positions, { 'Column 1': 'add' }).map(({ use }) => use)).toEqual(['add', 'add']);
    // Steps of a scale, as the allele frequencies of bcftools stats.
    expect(totalsOf(combine('sum', nodes('0\t4\n0.01\t2\n', '0\t1\n0.02\t9\n')))).toEqual([['0', '5'], ['0.01', '2'], ['0.02', '9']]);
  });

  it('takes a chromosome and a position together, whether the chromosome is a word or a number', () => {
    const words = joined(combine('sum', nodes('#chrom\tpos\tac\tan\nchr1\t10\t1\t4\nchr1\t20\t2\t4\nchr2\t10\t3\t4\n', '#chrom\tpos\tac\tan\nchr1\t20\t5\t6\n')));
    expect(words.tables!.tables[0]).toMatchObject({ columns: ['chrom', 'pos', 'ac', 'an'], rows: [['chr1', '10', '1', '4'], ['chr1', '20', '7', '10'], ['chr2', '10', '3', '4']] });
    expect(words.notes).toEqual(['Rows go together by chrom and pos. Change it under Parameters if that is not what names them.', '2 rows are not in every node.']);
    expect(rowsOf(combine('sum', nodes('1\t10\t1\n1\t20\t2\n2\t5\t3\n', '1\t20\t5\n2\t5\t1\n')))).toEqual([['1', '10', '1', '', '1'], ['1', '20', '2', '5', '7'], ['2', '5', '3', '1', '4']]);
  });

  it('reads a column called as something every object has', () => {
    expect(columnsOf('sum', nodes('#constructor\t__proto__\na\t1\n')).map(({ use }) => use)).toEqual(['name', 'add']);
  });

  it('does not guess which rows go together when no column can name them', () => {
    const none = { refused: 'No column names the rows, so it cannot tell which go together. Choose under Parameters what names the rows.', side: true };
    expect(combine('sum', nodes('0.5\t1\n0.1\t2\n', '0.3\t5\n0.2\t4\n'))).toEqual(none);
    expect(combine('sum', nodes('1\t1\n1\t2\n', '1\t5\n2\t4\n'))).toEqual(none);
    expect(combine('sum', nodes('100\t1\n200\t2\n', '100\t5\n'), { 'Column 1': 'add' })).toEqual(none);
    // One row in each node needs no name.
    expect(rowsOf(combine('sum', nodes('0.5\t1\n', '0.3\t5\n')))).toEqual([['0.8', '6']]);
  });

  it('joins the tables that a node has none of, as a node with no indels in bcftools stats', () => {
    const part = (label: string, rows: string[]) => `# ${label}\t[2]name\t[3]count\n${rows.map((row) => `${label}\t${row}`).join('\n')}\n`;
    const result = joined(combine('sum', nodes(part('SN', ['records\t5']) + part('ST', ['A>C\t2']) + part('IDD', ['del\t1']), part('SN', ['records\t3']) + part('ST', ['A>C\t4']))));
    expect(result.tables!.tables.map(({ label, rows }) => [label, rows])).toEqual([['SN', [['records', '5', '3', '8']]], ['ST', [['A>C', '2', '4', '6']]], ['IDD', [['del', '1', '', '1']]]]);
    expect(result.notes).toEqual(['1 row is not in every node.']);
  });

  it('joins the other tables when the rows of one cannot be told apart, and says which is not there', () => {
    const text = '# SN\t[2]name\t[3]count\nSN\trecords\t5\n# DP\t[2]depth\t[3]sites\nDP\t0.5\t1\nDP\t0.2\t3\n';
    const result = joined(combine('sum', nodes(text, text)));
    expect(result.tables!.tables.map(({ label }) => label)).toEqual(['SN']);
    expect(result.notes).toEqual(['DP is not here. No column names the rows, so it cannot tell which go together. Choose under Parameters what names the rows.']);
  });

  it('says that the mean of a row that is not in every node is of the nodes that have it', () => {
    const result = joined(combine('mean', nodes('a\t2\nb\t4\n', 'a\t4\n')));
    expect(totalsOf(result)).toEqual([['a', '3.00'], ['b', '4.00']]);
    expect(result.notes[0]).toBe('1 row is not in every node, so its mean is of the nodes that have it.');
  });

  it('takes a header with nothing under it as a table with no rows', () => {
    const result = joined(combine('sum', nodes('#pos\tac\n#more\n', '#pos\tac\nx\t2\n')));
    expect(result.tables!.tables[0].rows).toEqual([['x', '', '2', '2']]);
    expect(result.notes).toEqual(['1 row is not in every node.']);
  });

  it('lets a column of words stay out, and refuses when there are no numbers at all', () => {
    const sent = nodes('#chrom\tid\tac\nchr1\trs1\t2\n', '#chrom\tid\tac\nchr1\t.\t3\n');
    expect(rowsOf(combine('sum', sent))).toHaveLength(2);
    expect(totalsOf(combine('sum', sent, { id: 'out' }))).toEqual([['chr1', '5']]);
    expect(combine('sum', nodes('a\tb\n', 'c\td\n'))).toEqual({ refused: 'What the nodes sent has no column of numbers to join, so it cannot be added up.', side: true });
  });

  it('puts the nodes one after the other when their rows cannot be matched side by side', () => {
    const result = joined(combine('side', nodes('chr1\t10\nchr1\t20\n', 'chr1\t5\n')));
    expect(result.sections!.map(({ name }) => name)).toEqual(['Node A', 'Node B']);
    expect(result.notes).toEqual(['Node A has the row “chr1” twice, so it cannot tell which one counts. Choose under Parameters what names the rows.']);
  });

  it('refuses when no node sent anything', () => {
    expect(combine('sum', nodes(undefined, ''))).toEqual({ refused: 'No node sent anything, so nothing can be added up.', side: false });
  });
});
