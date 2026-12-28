// Reads what a step gave as one or more tables, when its lines have the shape of one.
// What is not a table stays text, and nothing is cut without saying so, but for the number of the
// file that bcftools repeats on each line.

export interface Table {
  // "SN" for the part of a bcftools stats file that starts with "SN", empty for a whole file.
  label: string;
  // "Summary numbers (SN)", or empty for a whole file.
  title: string;
  columns: string[];
  rows: string[][];
  // For each column, whether every value it has is a number.
  numeric: boolean[];
}

export interface Tables {
  tables: Table[];
  // The one shown first.
  first: number;
  // When the text was too long to read it all: the rows read, and the rows it has.
  cut?: { shown: number; total: number };
}

// Above this the start is read, and the person is told how much is left out.
export const MAX_CHARACTERS = 5_000_000;

const NUMBER = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?$/;

// "1e-5" and "-3.2" are numbers. "chr22" is not, and neither is "0012", which is a name.
export function isNumber(value: string): boolean {
  return NUMBER.test(value) && !/^[-+]?0\d/.test(value);
}

function numericColumns(rows: string[][], width: number): boolean[] {
  return Array.from({ length: width }, (_, column) => {
    let any = false;
    for (const row of rows) {
      const value = row[column] ?? '';
      if (value === '') continue;
      if (!isNumber(value)) return false;
      any = true;
    }
    return any;
  });
}

const numbered = (width: number) => Array.from({ length: width }, (_, column) => `Column ${column + 1}`);

const isComment = (line: string) => line.startsWith('#');

// Lines with the same number of tabs, with a "#" line of the same columns before them as the
// names. Without one, a first row with no numbers over rows that have some is the names.
function plain(lines: string[]): Table | null {
  const data = lines.filter((line) => !isComment(line));
  if (!data.length) return null;
  const width = data[0].split('\t').length;
  if (width < 2) return null;
  const rows = data.map((line) => line.split('\t'));
  if (rows.some((row) => row.length !== width)) return null;
  const comments = lines.filter(isComment);
  if (comments.length > 1) return null;
  if (comments.length === 1) {
    const names = comments[0].replace(/^#+\s*/, '').split('\t');
    if (lines[0] !== comments[0] || names.length !== width) return null;
    return { label: '', title: '', columns: names, rows, numeric: numericColumns(rows, width) };
  }
  const rest = rows.slice(1);
  const numeric = numericColumns(rest, width);
  if (rest.length && !rows[0].some(isNumber) && numeric.some(Boolean)) {
    return { label: '', title: '', columns: rows[0], rows: rest, numeric };
  }
  return { label: '', title: '', columns: numbered(width), rows, numeric: numericColumns(rows, width) };
}

const LABEL = /^[A-Za-z][A-Za-z0-9_]*$/;

// "# SN\t[2]id\t[3]key\t[4]value" gives the names of fields 2, 3 and 4 of the SN lines.
function namesIn(comment: string, label: string): Map<number, string> | null {
  const [first, ...fields] = comment.split('\t');
  if (!fields.length || !new RegExp(`^#\\s*${label}(?:\\b|,)`).test(first)) return null;
  const names = new Map<number, string>();
  for (const field of fields) {
    const found = /^\[(\d+)\](.*)$/.exec(field.trim());
    if (!found) return null;
    names.set(Number(found[1]), found[2].trim());
  }
  return names;
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

// "# SN, Summary numbers:" and "# Summary Numbers. Use `grep ^SN | cut -f 2-`" both name SN.
function titleIn(comments: string[], label: string): string {
  const said = comments.map((comment) => comment.replace(/^#+\s*/, '').split('\t')[0].trim()).filter(Boolean);
  const own = said.find((text) => text.startsWith(`${label}, `) || text.includes(`grep ^${label} `));
  const others = said.filter((text) => !new RegExp(`^${label}$`).test(text));
  const text = own ?? others[others.length - 1];
  if (!text) return label;
  const name = text.replace(new RegExp(`^${label}, `), '').split(/\.\s|:/)[0].trim();
  return name && name !== label ? `${capital(name)} (${label})` : label;
}

// Lines that start with a label, such as "SN" or "TSTV", with "#" lines between the parts, as
// bcftools stats and samtools stats write them. Each label is a table.
function labelled(lines: string[]): Table[] | null {
  const parts = new Map<string, { rows: string[][]; comments: string[] }>();
  let comments: string[] = [];
  let last = '';
  let commentsInside = false;
  for (const line of lines) {
    if (isComment(line)) {
      comments.push(line);
      if (last) commentsInside = true;
      continue;
    }
    const fields = line.split('\t');
    const label = fields[0];
    if (fields.length < 2 || !LABEL.test(label)) return null;
    let part = parts.get(label);
    if (!part) {
      part = { rows: [], comments };
      parts.set(label, part);
    } else if (label !== last) {
      return null;
    }
    if (label === last) part.comments.push(...comments);
    comments = [];
    part.rows.push(fields.slice(1));
    last = label;
  }
  if (parts.size < 2 || !commentsInside) return null;
  return [...parts].map(([label, part]) => {
    const width = Math.max(...part.rows.map((row) => row.length));
    const rows = part.rows.map((row) => (row.length < width ? [...row, ...Array(width - row.length).fill('')] : row));
    const names = part.comments.map((comment) => namesIn(comment, label)).find(Boolean);
    const columns = Array.from({ length: width }, (_, column) => {
      const name = names?.get(column + 2);
      return name ? capital(name) : `Column ${column + 1}`;
    });
    const title = titleIn(part.comments, label);
    // An "id" that is the same on every line numbers the only file there is, and says nothing.
    const id = columns.findIndex((column, at) => column === 'Id' && width > 2 && rows.every((row) => row[at] === rows[0][at]));
    if (id === -1) return { label, title, columns, rows, numeric: numericColumns(rows, width) };
    const without = <T,>(row: T[]) => row.filter((_, at) => at !== id);
    const kept = rows.map(without);
    return { label, title, columns: without(columns), rows: kept, numeric: numericColumns(kept, width - 1) };
  });
}

const PAIR = /^\s*([^:\t]*[^:\s])\s*:\s+(\S.*?)\s*$/;

// "Total reads          : 40", as gto writes what it found.
function pairs(lines: string[]): Table | null {
  if (lines.length < 2) return null;
  const rows: string[][] = [];
  for (const line of lines) {
    const found = PAIR.exec(line);
    if (!found || line.includes('\t')) return null;
    rows.push([found[1], found[2]]);
  }
  return { label: '', title: '', columns: ['Name', 'Value'], rows, numeric: numericColumns(rows, 2) };
}

// Commas make a table only when the type or the name of the file says CSV, since a sentence has
// commas too. Quoted fields are not read, so a line with quotes stays text.
function commas(lines: string[]): Table | null {
  if (lines.some((line) => line.includes('"'))) return null;
  const rows = lines.map((line) => line.split(','));
  const width = rows[0].length;
  if (width < 2 || rows.some((row) => row.length !== width)) return null;
  const rest = rows.slice(1);
  const numeric = numericColumns(rest, width);
  if (rest.length && !rows[0].some(isNumber) && numeric.some(Boolean)) return { label: '', title: '', columns: rows[0], rows: rest, numeric };
  return { label: '', title: '', columns: numbered(width), rows, numeric: numericColumns(rows, width) };
}

function linesOf(text: string): string[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  while (lines.length && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

function countRows(text: string): number {
  let count = 0;
  let start = 0;
  while (start < text.length) {
    let end = text.indexOf('\n', start);
    if (end === -1) end = text.length;
    if (end > start && text[start] !== '#' && text[start] !== '\r') count += 1;
    start = end + 1;
  }
  return count;
}

// The tables in a text, or null when it is not one.
export function readTables(text: string, options: { csv?: boolean } = {}): Tables | null {
  const long = text.length > MAX_CHARACTERS;
  const read = long ? text.slice(0, text.lastIndexOf('\n', MAX_CHARACTERS) + 1 || MAX_CHARACTERS) : text;
  const lines = linesOf(read);
  if (!lines.length) return null;
  const one = plain(lines);
  const many = one ? null : labelled(lines);
  const tables = one ? [one] : many ?? [pairs(lines) ?? (options.csv ? commas(lines) : null)].filter((table): table is Table => table !== null);
  if (!tables.length) return null;
  const at = tables.findIndex((table) => table.label === 'SN');
  const result: Tables = { tables, first: at === -1 ? 0 : at };
  if (long) {
    // A first row read as the names is not a row shown, in the text read or in the whole text.
    const shown = tables.reduce((sum, table) => sum + table.rows.length, 0);
    result.cut = { shown, total: countRows(text) - (countRows(read) - shown) };
  }
  return result;
}

// "Showing the first 5,000 of 1,204,332 rows. Save the file to see them all."
export function cutNote(cut: { shown: number; total: number }): string {
  const count = (value: number) => value.toLocaleString('en-US');
  return `Showing the first ${count(cut.shown)} of ${count(cut.total)} rows. Save the file to see them all.`;
}

export type Order = { column: number; descending: boolean } | null;

// Numbers by their value and the rest by its text, with empty values last either way.
export function sortRows(table: Table, order: Order): string[][] {
  if (!order) return table.rows;
  const { column, descending } = order;
  const numbers = table.numeric[column];
  const sign = descending ? -1 : 1;
  return table.rows
    .map((row, at) => ({ row, at, value: row[column] ?? '' }))
    .sort((a, b) => {
      if (a.value === '' || b.value === '') return a.value === b.value ? a.at - b.at : a.value === '' ? 1 : -1;
      const by = numbers ? Number(a.value) - Number(b.value) : a.value.localeCompare(b.value);
      return by === 0 ? a.at - b.at : by * sign;
    })
    .map(({ row }) => row);
}
