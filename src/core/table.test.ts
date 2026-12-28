import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { cutNote, isNumber, MAX_CHARACTERS, readTables, sortRows, type Table } from './table';

// What bcftools stats, samtools stats, samtools flagstat and gto fastq info gave in a browser.
const fixture = (name: string) => readFileSync(new URL(`./testdata/results/${name}`, import.meta.url), 'utf8');

describe('readTables', () => {
  it('reads lines with the same number of tabs as one table', () => {
    const read = readTables('chr1\t10\nchr2\t20\n');
    expect(read?.tables).toEqual([{ label: '', title: '', columns: ['Column 1', 'Column 2'], rows: [['chr1', '10'], ['chr2', '20']], numeric: [false, true] }]);
  });

  it('reads one line with a tab as a table', () => {
    expect(readTables('a\tb')?.tables[0].rows).toEqual([['a', 'b']]);
  });

  it('takes the names from a # line with the same columns', () => {
    const table = readTables('#name\tcount\nchr1\t3\n')!.tables[0];
    expect(table.columns).toEqual(['name', 'count']);
    expect(table.rows).toEqual([['chr1', '3']]);
  });

  it('keeps as text a # line with other columns, or two # lines', () => {
    expect(readTables('#name\tcount\tmore\nchr1\t3\n')).toBeNull();
    expect(readTables('##fileformat=VCFv4.2\n#CHROM\tPOS\nseq\t10\n')).toBeNull();
  });

  it('takes a first row with no numbers as the names when the others have numbers', () => {
    const table = readTables('chrom\tdepth\nchr1\t3\nchr2\t4\n')!.tables[0];
    expect(table.columns).toEqual(['chrom', 'depth']);
    expect(table.rows).toHaveLength(2);
    expect(readTables('a\tb\nc\td\n')!.tables[0].columns).toEqual(['Column 1', 'Column 2']);
  });

  it('reads gto fastq info, a name and a value on each line, as two columns', () => {
    const table = readTables(fixture('gto-fastq-info.txt'))!.tables[0];
    expect(table.columns).toEqual(['Name', 'Value']);
    expect(table.rows[0]).toEqual(['Total reads', '6']);
    expect(table.rows).toHaveLength(6);
    expect(table.numeric).toEqual([false, true]);
    expect(readTables('Total reads          : 40\nMax read length      : 80\n')!.tables[0].rows[0]).toEqual(['Total reads', '40']);
  });

  it('reads bcftools stats as one table for each label, with the names its comments give, opening on SN', () => {
    const read = readTables(fixture('bcftools-stats.txt'))!;
    const sn = read.tables[read.first];
    expect(sn.label).toBe('SN');
    expect(sn.title).toBe('Summary numbers (SN)');
    expect(sn.columns).toEqual(['Key', 'Value']);
    expect(sn.rows[0]).toEqual(['number of samples:', '1']);
    expect(sn.numeric).toEqual([false, true]);
    expect(read.tables.map((table) => table.label)).toEqual(['ID', 'SN', 'TSTV', 'SiS', 'AF', 'QUAL', 'ST']);
    const tstv = read.tables.find((table) => table.label === 'TSTV')!;
    expect(tstv.title).toBe('Transitions/transversions (TSTV)');
    expect(tstv.columns[2]).toBe('Ts/tv');
    expect(read.tables.find((table) => table.label === 'ID')!.title).toBe('Definition of sets (ID)');
  });

  it('keeps the number of the file when bcftools stats compared two', () => {
    const two = '# SN\t[2]id\t[3]key\t[4]value\nSN\t0\tnumber of SNPs:\t3\nSN\t1\tnumber of SNPs:\t5\n# AF\t[2]id\t[3]allele frequency\nAF\t0\t0.5\n';
    const [sn, af] = readTables(two)!.tables;
    expect(sn.columns).toEqual(['Id', 'Key', 'Value']);
    expect(sn.rows.map((row) => row[0])).toEqual(['0', '1']);
    expect(af.columns).toEqual(['Id', 'Allele frequency']);
  });

  it('keeps as text a label that comes back after another', () => {
    expect(readTables('A\t1\n# B\nB\t2\n# A again\nA\t3\n')).toBeNull();
  });

  it('reads samtools stats as one table for each label, with the title from its comments', () => {
    const read = readTables(fixture('samtools-stats.txt'))!;
    const sn = read.tables[read.first];
    expect(sn.label).toBe('SN');
    expect(sn.title).toBe('Summary Numbers (SN)');
    expect(sn.rows[0]).toEqual(['raw total sequences:', '120', '# excluding supplementary and secondary reads']);
    expect(sn.rows[2]).toEqual(['sequences:', '120', '']);
    expect(sn.columns).toEqual(['Column 1', 'Column 2', 'Column 3']);
    const chk = read.tables.find((table) => table.label === 'CHK')!;
    expect(chk.title).toBe('Checksum (CHK)');
    expect(chk.columns).toEqual(['Read Names', 'Sequences', 'Qualities']);
    expect(read.tables.find((table) => table.label === 'GCF')!.title).toBe('GC Content of first fragments (GCF)');
    expect(read.tables.find((table) => table.label === 'COV')!.title).toBe('Coverage distribution (COV)');
  });

  it('keeps samtools flagstat as text', () => {
    expect(readTables(fixture('samtools-flagstat.txt'))).toBeNull();
  });

  it('keeps as text an empty file, only a # line, uneven rows and a blank line between rows', () => {
    expect(readTables('')).toBeNull();
    expect(readTables('\n')).toBeNull();
    expect(readTables('#name\tcount\n')).toBeNull();
    expect(readTables('a\tb\nc\td\te\n')).toBeNull();
    expect(readTables('a\tb\n\nc\td\n')).toBeNull();
    expect(readTables('just a sentence\n')).toBeNull();
    expect(readTables('Note: it stopped early\n')).toBeNull();
  });

  it('reads \\r\\n lines and a last line with no newline', () => {
    expect(readTables('a\t1\r\nb\t2\r\n')!.tables[0].rows).toEqual([['a', '1'], ['b', '2']]);
    expect(readTables('a\t1\nb\t2')!.tables[0].rows).toEqual([['a', '1'], ['b', '2']]);
  });

  it('reads commas only when told it is CSV', () => {
    expect(readTables('name,count\nchr1,3\n')).toBeNull();
    const table = readTables('name,count\nchr1,3\n', { csv: true })!.tables[0];
    expect(table.columns).toEqual(['name', 'count']);
    expect(readTables('a,"b"\nc,d\n', { csv: true })).toBeNull();
  });

  it('keeps a field with HTML as its text', () => {
    const table = readTables('name\tcount\n<b>x</b>\t1\n<script>alert(1)</script>\t2\n')!.tables[0];
    expect(table.rows.map((row) => row[0])).toEqual(['<b>x</b>', '<script>alert(1)</script>']);
  });

  it('says a column is numeric with decimals, negatives and an empty value', () => {
    const table = readTables('a\t1.5\nb\t-3.2\nc\t\nd\t1e-5\n')!.tables[0];
    expect(table.numeric).toEqual([false, true]);
    expect(table.rows[2]).toEqual(['c', '']);
  });

  it('reads the start of a long text and says how many rows it has', () => {
    const line = `${'x'.repeat(90)}\t1\n`;
    const count = Math.ceil(MAX_CHARACTERS / line.length) + 500;
    const read = readTables(line.repeat(count))!;
    expect(read.cut!.total).toBe(count);
    expect(read.cut!.shown).toBe(read.tables[0].rows.length);
    expect(read.cut!.shown).toBeLessThan(count);
    expect(read.tables[0].rows[read.tables[0].rows.length - 1]).toEqual(['x'.repeat(90), '1']);
  });

  it('opens 200 000 rows in under a second', () => {
    const text = Array.from({ length: 200_000 }, (_, at) => `chr${at % 22}\t${at}\t${(at / 7).toFixed(3)}\n`).join('');
    const began = performance.now();
    const read = readTables(text)!;
    const took = performance.now() - began;
    expect(read.tables[0].rows).toHaveLength(200_000);
    expect(took).toBeLessThan(1000);
  });
});

describe('isNumber', () => {
  it('knows numbers from names', () => {
    for (const number of ['0', '12', '-3.2', '+4', '1e-5', '6.666667e-03', '.5', '0.30']) expect(isNumber(number)).toBe(true);
    for (const word of ['chr22', '0012', '80.00%', 'N/A', '', '1,000', '1.2.3', 'nan']) expect(isNumber(word)).toBe(false);
  });
});

describe('cutNote', () => {
  it('says how many rows are shown', () => {
    expect(cutNote({ shown: 5000, total: 1204332 })).toBe('Showing the first 5,000 of 1,204,332 rows. Save the file to see them all.');
  });
});

describe('sortRows', () => {
  const table: Table = { label: '', title: '', columns: ['n', 'v'], rows: [['b', '10'], ['a', '9'], ['c', ''], ['d', '-1']], numeric: [false, true] };
  it('sorts numbers by value and keeps empty values last', () => {
    expect(sortRows(table, { column: 1, descending: false }).map((row) => row[0])).toEqual(['d', 'a', 'b', 'c']);
    expect(sortRows(table, { column: 1, descending: true }).map((row) => row[0])).toEqual(['b', 'a', 'd', 'c']);
  });
  it('sorts text by its letters, and gives the rows as they came without an order', () => {
    expect(sortRows(table, { column: 0, descending: false }).map((row) => row[0])).toEqual(['a', 'b', 'c', 'd']);
    expect(sortRows(table, null)).toBe(table.rows);
  });
});
