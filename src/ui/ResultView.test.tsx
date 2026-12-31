// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MAX_CHARACTERS, readTables } from '../core/table';
import { JSON_ITEMS, ResultView } from './ResultView';
import { PAGE_ROWS, ResultTables } from './ResultTable';

// The page of this test is not a file, so the fixtures are found from the folder of the app.
const fixture = (name: string) => readFileSync(join(process.cwd(), 'src/core/testdata/results', name), 'utf8');
const show = (text: string | null, kind: 'table' | 'text' | 'json' | 'svg' | 'binary' = 'table', more: { bytes?: number; type?: string; onSave?: () => void } = {}) =>
  render(<ResultView name="Out" kind={kind} text={text} bytes={more.bytes ?? (text ?? '').length} type={more.type ?? 'TEXT'} onSave={more.onSave ?? (() => undefined)} />);
const column = (table: HTMLElement, at: number) => within(table).getAllByRole('row').slice(1).map((row) => within(row).getAllByRole(at === 0 ? 'rowheader' : 'cell')[at === 0 ? 0 : at - 1].textContent);

afterEach(cleanup);

describe('ResultView', () => {
  it('shows bcftools stats as tables, opening on its summary numbers, and changes part', () => {
    show(fixture('bcftools-stats.txt'));
    const part = screen.getByLabelText('Part of the file') as HTMLSelectElement;
    expect(part.selectedOptions[0].textContent).toBe('Summary numbers (SN), 9 rows');
    const table = screen.getByRole('region', { name: 'Summary numbers (SN)' });
    expect(within(table).getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual(['Key', 'Value']);
    expect(column(table, 1)[0]).toBe('1');
    fireEvent.change(part, { target: { value: String([...part.options].findIndex((option) => option.textContent?.startsWith('Substitution types'))) } });
    expect(screen.getByRole('region', { name: 'Substitution types (ST)' })).toBeTruthy();
  });

  it('shows gto fastq info as a table of names and values, with the numbers to the right', () => {
    show(fixture('gto-fastq-info.txt'));
    const table = screen.getByRole('region', { name: 'What Out gave' });
    expect(column(table, 0)).toEqual(['Total reads', 'Max read length', 'Min read length', 'Min QS value', 'Max QS value', 'QS range']);
    expect(within(table).getAllByRole('cell')[0].className).toContain('text-right');
    expect(within(table).getAllByRole('rowheader')[0].className).toContain('sticky');
  });

  it('shows samtools flagstat as text', () => {
    show(fixture('samtools-flagstat.txt'));
    expect(screen.getByLabelText('What Out gave').tagName).toBe('PRE');
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('sorts by a column, numbers by their value, and back to how they came', () => {
    show('name\tcount\nb\t10\na\t9\nc\t100\n');
    const table = screen.getByRole('region', { name: 'What Out gave' });
    const count = within(table).getByRole('button', { name: /count/ });
    fireEvent.click(count);
    expect(column(table, 0)).toEqual(['a', 'b', 'c']);
    expect(count.closest('th')!.getAttribute('aria-sort')).toBe('ascending');
    fireEvent.click(count);
    expect(column(table, 0)).toEqual(['c', 'b', 'a']);
    fireEvent.click(count);
    expect(column(table, 0)).toEqual(['b', 'a', 'c']);
  });

  it('shows the values as they came, and HTML in a field as its text', () => {
    show('name\tvalue\n<b>bold</b>\t0.30000\nx\t1e-5\n');
    const table = screen.getByRole('region', { name: 'What Out gave' });
    expect(column(table, 1)).toEqual(['0.30000', '1e-5']);
    expect(column(table, 0)[0]).toBe('<b>bold</b>');
    expect(table.querySelector('b')).toBeNull();
  });

  it('shows the rows a page at a time', () => {
    const rows = Array.from({ length: PAGE_ROWS + 5 }, (_, at) => `r${at}\t${at}`).join('\n');
    show(rows);
    expect(screen.getByText(`Rows 1 to ${PAGE_ROWS} of ${PAGE_ROWS + 5}`)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText(`Rows ${PAGE_ROWS + 1} to ${PAGE_ROWS + 5} of ${PAGE_ROWS + 5}`)).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Next' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('says when it shows only the start of a long text', () => {
    const line = `${'x'.repeat(90)}\t1\n`;
    show(line.repeat(Math.ceil(MAX_CHARACTERS / line.length) + 10));
    expect(screen.getByText(/^Showing the first [\d,]+ of [\d,]+ rows\. Save the file to see them all\.$/)).toBeTruthy();
  });

  it('draws a bar for each row with a value it says when reached, and a choice of column', () => {
    show('node\tA\tC\nrs1\t0.12\t0.06\nrs2\t0.30\t\n');
    const bars = screen.getAllByRole('img');
    expect(bars.map((bar) => bar.getAttribute('aria-label'))).toEqual(['rs1: 0.06', 'rs2: no value']);
    expect(bars[0].getAttribute('tabindex')).toBe('0');
    fireEvent.change(screen.getByLabelText('Bars show'), { target: { value: '1' } });
    const first = screen.getAllByRole('img');
    expect(first.map((bar) => bar.getAttribute('aria-label'))).toEqual(['rs1: 0.12', 'rs2: 0.30']);
    expect(within(first[1]).queryAllByText('0.30')).toHaveLength(0);
    fireEvent.focus(first[1]);
    expect(within(first[1]).queryAllByText('0.30')).toHaveLength(1);
    expect(screen.getByRole('region', { name: 'What Out gave' })).toBeTruthy();
  });

  it('writes the numbers of the axis whole and apart, however long', () => {
    for (const most of ['9', '45000', '12000000', '45000000', '4500000000']) {
      const { container, unmount } = show(`name\treads\na\t1\nb\t${most}\n`);
      const chart = container.querySelector('figure svg')!;
      const width = Number(chart.getAttribute('viewBox')!.split(' ')[2]);
      // A digit takes about 6 of the drawing's units at this size.
      const written = [...chart.querySelectorAll('text[text-anchor=middle]')].map((text) => ({ at: Number(text.getAttribute('x')), half: (text.textContent!.length * 6) / 2 }));
      expect(written.length).toBeGreaterThan(1);
      written.forEach(({ at, half }, index) => {
        expect(at + half).toBeLessThanOrEqual(index + 1 < written.length ? written[index + 1].at - written[index + 1].half : width);
      });
      unmount();
    }
  });

  it('starts again when a new test gives other columns, fewer rows or fewer parts', () => {
    const two = '# SN\t[2]key\t[3]n\nSN\ta\t1\n# ST\t[2]type\t[3]count\nST\tA>C\t4\n';
    const tables = (text: string) => <ResultTables name="Result" tables={readTables(text)!} />;
    const { container, rerender } = render(tables('name\tone\ttwo\na\t1\t2\nb\t3\t4\n'));
    // The bars show the last column, which the next result does not have.
    rerender(tables('name\tone\na\t5\nb\t6\n'));
    expect(container.querySelector('figcaption')?.textContent).toBe('one');
    expect([...container.querySelectorAll('rect')].some((bar) => /NaN/.test(`${bar.getAttribute('x')}${bar.getAttribute('width')}`))).toBe(false);

    const long = (count: number) => Array.from({ length: count }, (_, row) => `r${row}\t${row}`).join('\n');
    rerender(tables(long(250)));
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    rerender(tables(long(120)));
    expect(screen.getByText('Rows 101 to 120 of 120')).toBeTruthy();

    rerender(tables(two));
    fireEvent.change(screen.getByLabelText('Part of the file'), { target: { value: '1' } });
    rerender(tables('name\tone\na\t5\n'));
    expect(screen.getByRole('region', { name: 'Result' }).textContent).toContain('one');
  });

  it('draws no bars for more than 30 rows or without numbers', () => {
    show(Array.from({ length: 31 }, (_, at) => `r${at}\t${at}`).join('\n'));
    expect(screen.queryAllByRole('img')).toHaveLength(0);
    cleanup();
    show('a\tb\nc\td\n');
    expect(screen.queryAllByRole('img')).toHaveLength(0);
  });

  it('opens JSON one level at a time, and says when it is not JSON', () => {
    show('{"samples":[{"id":"s1","value":12.5}],"assay":"<i>m</i>"}', 'json');
    const tree = screen.getByRole('region', { name: 'What Out gave' });
    expect(within(tree).getByText('"<i>m</i>"')).toBeTruthy();
    expect(tree.querySelector('i')).toBeNull();
    expect(within(tree).queryByText('"s1"')).toBeNull();
    const samples = within(tree).getByText('samples:').closest('details')!;
    samples.open = true;
    fireEvent(samples, new Event('toggle'));
    const first = within(samples).getByText('0:').closest('details')!;
    first.open = true;
    fireEvent(first, new Event('toggle'));
    expect(within(tree).getByText('"s1"')).toBeTruthy();
    cleanup();
    show('{"broken":', 'json');
    expect(screen.getByText('It is not valid JSON, so here is its text.')).toBeTruthy();
  });

  it('says how many items of a long JSON list it leaves out', () => {
    show(JSON.stringify(Array.from({ length: JSON_ITEMS + 3 }, (_, at) => at)), 'json');
    expect(screen.getByText('And 3 more. Save the file to see them all.')).toBeTruthy();
  });

  it('shows an SVG as an image from a blob address, never on the page', () => {
    const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test/1');
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const { container, unmount } = show('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>', 'svg');
    const image = screen.getByRole('img', { name: 'What Out gave, as an image' }) as HTMLImageElement;
    expect(image.getAttribute('src')).toBe('blob:test/1');
    expect(container.querySelector('svg, script')).toBeNull();
    expect((create.mock.calls[0][0] as Blob).type).toBe('image/svg+xml');
    unmount();
    expect(revoke).toHaveBeenCalledWith('blob:test/1');
    create.mockRestore();
    revoke.mockRestore();
  });

  it('shows genomics text as text, binaries with their type and size, and saves', () => {
    const onSave = vi.fn();
    show('chr1\t10\n', 'text', { onSave });
    expect(screen.getByLabelText('What Out gave').tagName).toBe('PRE');
    fireEvent.click(screen.getByRole('button', { name: 'Save as a file' }));
    expect(onSave).toHaveBeenCalledOnce();
    cleanup();
    show(null, 'binary', { bytes: 2100, type: 'BAM' });
    expect(screen.getByText('Binary data, BAM, 2.1 kB.')).toBeTruthy();
  });

  it('says when it shows only the first lines of a text', () => {
    show(Array.from({ length: 250 }, (_, at) => `line ${at}`).join('\n'), 'text');
    expect(screen.getByText('Showing the first 200 lines. Save the file to see them all.')).toBeTruthy();
  });
});
