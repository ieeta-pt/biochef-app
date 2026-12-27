// Joins what the nodes of a test sent back into one result: a sum, a mean, or the nodes side by
// side. It runs in the editor, because no node sees what the others sent.
import { isNumber, readTables, type Table, type Tables } from './table';
import { listed } from './workflow/notices';

export type CombineKind = 'sum' | 'mean' | 'side';
// What a column of numbers does: adds up, names the row, or stays out.
export type ColumnUse = 'add' | 'name' | 'out';

export const COMBINE_KINDS: CombineKind[] = ['sum', 'mean', 'side'];
export const COMBINE_NAMES: Record<CombineKind, string> = { sum: 'Sum across nodes', mean: 'Mean across nodes', side: 'Keep side by side' };
export const COLUMN_USES: ColumnUse[] = ['add', 'name', 'out'];

// What one node sent: its text, bytes, or nothing when it failed or gave nothing.
export interface Sent {
  name: string;
  text?: string;
  binary?: boolean;
}

export interface Column {
  // "Value" for a column of a whole table, "SN, Value" for one of the SN table.
  key: string;
  numeric: boolean;
  use: ColumnUse;
}

export type Combined =
  | { missing: string[]; message: string; only: string }
  | { refused: string; side: boolean }
  | { file: string; notes: string[]; tables?: Tables; sections?: { name: string; text: string }[] };

export const EACH_COUNTS_THE_SAME = 'Each node counts the same, whatever its size.';

const WORDS: Record<CombineKind, { none: string; only: string; cannot: string }> = {
  sum: { none: 'added nothing up', only: 'Add up', cannot: 'cannot be added up' },
  mean: { none: 'took no mean', only: 'Take the mean of', cannot: 'cannot be averaged' },
  side: { none: 'put nothing side by side', only: 'Put side by side', cannot: 'cannot be put side by side' },
};

const keyOf = (table: Table, column: string) => (table.label ? `${table.label}, ${column}` : column);
const letters = (names: string[]) => listed(names.map((name) => name.replace(/^Node /, '')), Infinity);
const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

type Read = { name: string; tables: Table[] } | { name: string; problem: 'not a table' | 'too long' | 'bytes' };

function read(sent: Sent): Read {
  if (sent.binary) return { name: sent.name, problem: 'bytes' };
  const text = sent.text ?? '';
  if (isNumber(text.trim())) return { name: sent.name, tables: [{ label: '', title: '', columns: ['Value'], rows: [[text.trim()]], numeric: [true] }] };
  const tables = readTables(text);
  if (!tables) return { name: sent.name, problem: 'not a table' };
  if (tables.cut) return { name: sent.name, problem: 'too long' };
  return { name: sent.name, tables: tables.tables };
}

const sameShape = (a: Table[], b: Table[]) =>
  a.length === b.length && a.every((table, index) => table.label === b[index].label && table.columns.join('\t') === b[index].columns.join('\t'));

// A column holds numbers when every value it has, in every node, is one.
function numericIn(tables: Table[][], at: number, column: number): boolean {
  let any = false;
  for (const nodeTables of tables) {
    for (const row of nodeTables[at].rows) {
      const value = row[column] ?? '';
      if (value === '') continue;
      if (!isNumber(value)) return false;
      any = true;
    }
  }
  return any;
}

function columnsFrom(tables: Table[][], uses: Record<string, ColumnUse>): Column[][] {
  return tables[0].map((table, at) =>
    table.columns.map((name, column) => {
      const numeric = numericIn(tables, at, column);
      const key = keyOf(table, name);
      return { key, numeric, use: numeric ? uses[key] ?? 'add' : 'name' };
    }),
  );
}

// The columns of what the nodes sent, as the person can choose them, or none when the nodes did
// not all send a table of the same columns.
export function columnsOf(sent: Sent[], uses: Record<string, ColumnUse> = {}): Column[] {
  const tables = sent.filter((one) => one.binary || one.text?.trim()).map(read);
  if (!tables.length || tables.some((one) => !('tables' in one))) return [];
  const all = tables.map((one) => (one as { tables: Table[] }).tables);
  if (all.some((one) => !sameShape(one, all[0]))) return [];
  return columnsFrom(all, uses).flat();
}

const decimalsOf = (value: string) => (/e/i.test(value) ? null : (value.split('.')[1] ?? '').length);

// Added up digit by digit, so 0.1 and 0.2 give 0.3. The places are those the values had, or null
// when one was written with an exponent.
export function sumOf(values: string[]): { exact: string; places: number | null } {
  const places = values.map(decimalsOf);
  if (places.some((count) => count === null)) return { exact: String(values.reduce((total, value) => total + Number(value), 0)), places: null };
  const most = Math.max(0, ...(places as number[]));
  let total = 0n;
  for (const value of values) {
    const [whole, fraction = ''] = value.replace(/^\+/, '').split('.');
    const digits = (whole.replace('-', '') || '0') + fraction.padEnd(most, '0');
    total += (whole.startsWith('-') ? -1n : 1n) * BigInt(digits);
  }
  const digits = (total < 0n ? -total : total).toString().padStart(most + 1, '0');
  const exact = (total < 0n ? '-' : '') + (most ? `${digits.slice(0, -most)}.${digits.slice(-most)}` : digits);
  return { exact, places: most };
}

// One cell joined: what the file keeps, and what is shown.
function joinCell(kind: 'sum' | 'mean', values: string[]): [string, string] {
  if (values.length === 0) return ['', ''];
  const sum = sumOf(values);
  if (kind === 'sum') return [sum.exact, sum.exact];
  const mean = Number(sum.exact) / values.length;
  return [String(mean), sum.places === null ? String(mean) : mean.toFixed(sum.places + 2)];
}

interface Joined {
  file: Table;
  shown: Table;
  notInEvery: number;
  empty: number;
}

function joinTable(kind: CombineKind, names: string[], nodes: Table[], columns: Column[]): Joined | string {
  const keys = columns.flatMap((column, index) => (column.use === 'name' ? [index] : []));
  const values = columns.flatMap((column, index) => (column.use === 'add' ? [index] : []));
  const rows = new Map<string, { name: string[]; each: (string[] | undefined)[] }>();
  for (const [node, table] of nodes.entries()) {
    const seen = new Set<string>();
    for (const [index, row] of table.rows.entries()) {
      const name = keys.map((column) => row[column] ?? '');
      const key = keys.length ? name.join('\t') : String(index);
      if (seen.has(key)) return `${names[node]} has the row “${keys.length ? name.join(' ') : index + 1}” twice, so it cannot tell which one counts.`;
      seen.add(key);
      const joined = rows.get(key) ?? { name, each: [] };
      joined.each[node] = values.map((column) => row[column] ?? '');
      rows.set(key, joined);
    }
  }
  const template = nodes[0];
  const nameColumns = keys.map((column) => template.columns[column]);
  const valueColumns =
    kind !== 'side'
      ? values.map((column) => template.columns[column])
      : values.flatMap((column) => names.map((node) => (values.length === 1 ? node : `${template.columns[column]}, ${node}`)));
  let notInEvery = 0;
  let empty = 0;
  const fileRows: string[][] = [];
  const shownRows: string[][] = [];
  for (const { name, each } of rows.values()) {
    if (nodes.some((_, node) => !each[node])) notInEvery += 1;
    if (kind === 'side') {
      const cells = values.flatMap((_, at) => names.map((__, node) => each[node]?.[at] ?? ''));
      fileRows.push([...name, ...cells]);
      shownRows.push([...name, ...cells]);
      continue;
    }
    const cells = values.map((_, at) => {
      const found = each.flatMap((row) => (row ? [row[at]] : []));
      empty += found.filter((value) => value === '').length;
      return joinCell(kind, found.filter((value) => value !== ''));
    });
    fileRows.push([...name, ...cells.map(([exact]) => exact)]);
    shownRows.push([...name, ...cells.map(([, shown]) => shown)]);
  }
  const numeric = [...keys.map((column) => columns[column].numeric), ...valueColumns.map(() => true)];
  const table = { label: template.label, title: template.title, columns: [...nameColumns, ...valueColumns], numeric };
  return { file: { ...table, rows: fileRows }, shown: { ...table, rows: shownRows }, notInEvery, empty };
}

// Tables written as the file that is saved: the notes first, then each table, with its label
// before each row when there is more than one.
function fileOf(notes: string[], tables: Table[]): string {
  const lines = notes.map((note) => `# ${note}`);
  for (const table of tables) {
    if (tables.length === 1 && !table.label) lines.push(`#${table.columns.join('\t')}`, ...table.rows.map((row) => row.join('\t')));
    else lines.push(`# ${table.label}\t${table.columns.map((column, index) => `[${index + 2}]${column}`).join('\t')}`, ...table.rows.map((row) => [table.label, ...row].join('\t')));
  }
  return `${lines.join('\n')}\n`;
}

// The nodes one after the other, as they sent it, when it cannot be joined row by row.
function stacked(present: Sent[], notes: string[]): Combined {
  const sections = present.map((one) => ({ name: one.name, text: one.text ?? '' }));
  const lines = notes.map((note) => `# ${note}`);
  for (const section of sections) lines.push(`# ${section.name}`, section.text.replace(/\n$/, ''));
  return { file: `${lines.join('\n')}\n`, notes, sections };
}

// Nothing is joined in silence: a node that sent nothing stops it until the person leaves that
// node out, and what is left out, missing or not joined is said, in the file too.
export function combine(kind: CombineKind, sent: Sent[], uses: Record<string, ColumnUse> = {}, leaveOut: string[] = []): Combined {
  const words = WORDS[kind];
  const missing = sent.filter((one) => !one.binary && !one.text?.trim()).map((one) => one.name);
  const present = sent.filter((one) => !missing.includes(one.name));
  if (!present.length) return { refused: `No node sent anything, so nothing ${words.cannot.replace('cannot', 'can')}.`, side: false };
  if (missing.some((name) => !leaveOut.includes(name))) {
    return { missing, message: `${COMBINE_NAMES[kind]} ${words.none}, because ${listed(missing, Infinity)} sent nothing.`, only: `${words.only} ${letters(present.map((one) => one.name))} only` };
  }

  const notes: string[] = [];
  if (missing.length) notes.push(`${listed(missing, Infinity)} ${missing.length === 1 ? 'was' : 'were'} left out.`);
  if (present.length === 1) notes.push(`Only ${present[0].name} sent a result, so there was nothing to join it with.`);

  const reads = present.map(read);
  const bytes = reads.find((one) => 'problem' in one && one.problem === 'bytes');
  if (bytes) return { refused: `What ${bytes.name} sent is not text, so it ${words.cannot}.`, side: false };
  const long = reads.find((one) => 'problem' in one && one.problem === 'too long');
  if (long) return { refused: `What ${long.name} sent is too long to read whole, so it ${words.cannot}.`, side: false };
  const notTable = reads.find((one) => 'problem' in one);
  if (notTable) return kind === 'side' ? stacked(present, notes) : { refused: `What ${notTable.name} sent is not a table, so it ${words.cannot}.`, side: true };

  const all = reads.map((one) => (one as { tables: Table[] }).tables);
  const other = all.findIndex((one) => !sameShape(one, all[0]));
  if (other !== -1) {
    return kind === 'side' ? stacked(present, notes) : { refused: `${present[other].name} sent other columns than ${present[0].name}, so they ${words.cannot}.`, side: true };
  }

  const columns = columnsFrom(all, uses);
  const names = present.map((one) => one.name);
  const joined: Joined[] = [];
  for (let at = 0; at < all[0].length; at += 1) {
    const result = joinTable(kind, names, all.map((one) => one[at]), columns[at]);
    if (typeof result === 'string') return { refused: result, side: false };
    joined.push(result);
  }
  const notInEvery = joined.reduce((total, one) => total + one.notInEvery, 0);
  const empty = joined.reduce((total, one) => total + one.empty, 0);
  if (notInEvery) notes.push(`${plural(notInEvery, 'row is', 'rows are')} not in every node.`);
  if (empty) notes.push(`${plural(empty, 'value was', 'values were')} empty and left out.`);
  if (kind === 'mean') notes.push(EACH_COUNTS_THE_SAME);
  const shown = joined.map((one) => one.shown);
  const first = shown.findIndex((table) => table.label === 'SN');
  return { file: fileOf(notes, joined.map((one) => one.file)), notes, tables: { tables: shown, first: first === -1 ? 0 : first } };
}
