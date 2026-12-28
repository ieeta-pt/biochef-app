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
  // In a column of numbers, a value that is not one, which is why it cannot add up.
  odd?: string;
}

export type Combined =
  | { missing: string[]; message: string; only: string }
  | { refused: string; side: boolean }
  | { file: string; notes: string[]; tables?: Tables; sections?: { name: string; text: string }[] };

export const EACH_COUNTS_THE_SAME = 'Each node counts the same, whatever its size.';

const WORDS: Record<CombineKind, { none: string; only: string; cannot: string }> = {
  sum: { none: 'Sum across nodes added nothing up', only: 'Add up', cannot: 'cannot be added up' },
  mean: { none: 'Mean across nodes took no mean', only: 'Take the mean of', cannot: 'cannot be averaged' },
  side: { none: 'Nothing is side by side yet', only: 'Put side by side', cannot: 'cannot be put side by side' },
};

const keyOf = (table: Table, column: string) => (table.label ? `${table.label}, ${column}` : column);
const letters = (names: string[]) => listed(names.map(shortName), Infinity);
const isWord = (text: string) => !isNumber(text);
const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

type Read = { name: string; tables: Table[] } | { name: string; problem: 'not a table' | 'too long' | 'bytes' };

function read(sent: Sent): Read {
  if (sent.binary) return { name: sent.name, problem: 'bytes' };
  const text = sent.text ?? '';
  if (isNumber(text.trim())) return { name: sent.name, tables: [{ label: '', title: '', columns: ['Value'], rows: [[text.trim()]], numeric: [true] }] };
  // A header with nothing under it is a table with no rows, as when no variant passed a filter.
  if (text.split('\n').every((line) => !line.trim() || line.startsWith('#'))) return { name: sent.name, tables: [] };
  const tables = readTables(text);
  if (!tables) return { name: sent.name, problem: 'not a table' };
  if (tables.cut) return { name: sent.name, problem: 'too long' };
  return { name: sent.name, tables: tables.tables };
}

// Each table once, with the rows every node has of it. A node with no indels sends no table of
// them, and has no rows of it here. When a node has other columns, gives which node.
function aligned(all: Table[][]): Table[][] | number {
  const first = new Map<string, Table>();
  for (const tables of all) for (const table of tables) if (!first.has(table.label)) first.set(table.label, table);
  // A whole file that is one table has nothing in common with a file of several.
  if (first.has('') && first.size > 1) return all.findIndex((tables) => tables.some(({ label }) => (label === '') !== ([...first.keys()][0] === '')));
  const other = all.findIndex((tables) => tables.some((table) => table.columns.join('\t') !== first.get(table.label)!.columns.join('\t')));
  if (other !== -1) return other;
  return [...first].map(([label, table]) => all.map((tables) => tables.find((one) => one.label === label) ?? { ...table, rows: [] }));
}

// How tools write that there is no value.
const MISSING = /^(?:\.|-|na|n\/a|nan|null)?$/i;
const given = (value: string | undefined) => (MISSING.test(value ?? '') ? '' : value!);

// Whether a column holds numbers in every node, and one value that is not a number when others are.
function numbersIn(nodes: Table[], column: number): { numeric: boolean; odd?: string } {
  let any = false;
  let odd: string | undefined;
  for (const { rows } of nodes) {
    for (const row of rows) {
      const value = given(row[column]);
      if (value === '') continue;
      if (isNumber(value)) any = true;
      else odd ??= value;
      if (any && odd !== undefined) return { numeric: false, odd };
    }
  }
  return { numeric: any && odd === undefined };
}

// The largest, the mean or a share of each node means nothing once it is added up.
const NOT_ADDED = /\b(?:max|min|maximum|minimum|mean|average|avg|median|deviation|range|ratio|rate|percent|percentage|fraction)\b|%|ts\/tv/i;

const nameOf = (row: string[], keys: number[]) => keys.map((column) => row[column] ?? '').join('\t');
const repeats = (nodes: Table[], keys: number[]) => nodes.some(({ rows }) => new Set(rows.map((row) => nameOf(row, keys))).size < rows.length);

// Whether a column of numbers only goes up in every node, among the rows with the same name, as
// positions and the steps of a scale do, and counts seldom do.
const goesUp = (nodes: Table[], keys: number[], column: number) =>
  nodes.every(({ rows }) => rows.every((row, at) => at === 0 || nameOf(row, keys) !== nameOf(rows[at - 1], keys) || Number(row[column]) >= Number(rows[at - 1][column])));

const chosenIn = (uses: Record<string, ColumnUse>, key: string) => (Object.hasOwn(uses, key) ? uses[key] : undefined);

// What each column does: the person's choice, or else numbers add up and the rest names the row.
// When words do not tell the rows apart, as when each has a chromosome and a position, columns of
// numbers that only go up are taken as names too, from the left and never the last one.
function columnsFrom(kind: CombineKind, nodes: Table[], uses: Record<string, ColumnUse>): { columns: Column[]; guessed: string[] } {
  const columns = nodes[0].columns.map((name, at): Column => {
    const key = keyOf(nodes[0], name);
    const { numeric, odd } = numbersIn(nodes, at);
    const chosen = chosenIn(uses, key);
    const usual = !numeric ? 'name' : kind === 'sum' && NOT_ADDED.test(name) ? 'out' : 'add';
    return { key, numeric, use: chosen && (numeric || chosen === 'out') ? chosen : usual, ...(odd === undefined ? {} : { odd }) };
  });
  const keys = columns.flatMap((column, at) => (column.use === 'name' ? [at] : []));
  const free = columns.flatMap((column, at) => (column.use === 'add' && chosenIn(uses, column.key) === undefined ? [at] : [])).slice(0, -1);
  const found: number[] = [];
  while (repeats(nodes, [...keys, ...found])) {
    const next = free.shift();
    if (next === undefined) return { columns, guessed: [] };
    if (goesUp(nodes, [...keys, ...found], next)) found.push(next);
  }
  for (const at of found) columns[at].use = 'name';
  return { columns, guessed: found.length ? columns.filter(({ use }) => use === 'name').map(({ key }) => key) : [] };
}

// The columns of what the nodes sent, as the person can choose them, or none when the nodes did
// not all send a table of the same columns.
export function columnsOf(kind: CombineKind, sent: Sent[], uses: Record<string, ColumnUse> = {}): Column[] {
  const reads = sent.filter((one) => one.binary || one.text?.trim()).map(read);
  if (!reads.length || reads.some((one) => !('tables' in one))) return [];
  const tables = aligned(reads.map((one) => (one as { tables: Table[] }).tables));
  return typeof tables === 'number' ? [] : tables.flatMap((nodes) => columnsFrom(kind, nodes, uses).columns);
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
  // What a sum leaves out by itself, because added up it means nothing.
  notAdded: string[];
}

// A table of names and values, as a tool writes its totals, has few rows.
const FEW_ROWS = 60;
// Up to this many nodes, the value of each one is shown beside the result.
const MOST_SHOWN = 6;
const shortName = (node: string) => node.replace(/^Node /, '');

function joinTable(kind: CombineKind, names: string[], nodes: Table[], columns: Column[], where: string): Joined | string {
  const keys = columns.flatMap((column, index) => (column.use === 'name' ? [index] : []));
  const values = columns.flatMap((column, index) => (column.use === 'add' ? [index] : []));
  if (!keys.length && nodes.some(({ rows }) => rows.length > 1)) return `No column names the rows, so it cannot tell which go together. Choose under ${where} what names the rows.`;
  const [template] = nodes;
  const totals = kind === 'sum' && keys.length > 0 && values.length === 1 && nodes.every(({ rows }) => rows.length <= FEW_ROWS);
  const notAdded = kind === 'sum' ? columns.flatMap((column, index) => (column.numeric && column.use === 'out' && NOT_ADDED.test(template.columns[index]) ? [template.columns[index]] : [])) : [];
  const rows = new Map<string, { name: string[]; each: (string[] | undefined)[] }>();
  for (const [node, table] of nodes.entries()) {
    const seen = new Set<string>();
    for (const row of table.rows) {
      const name = keys.map((column) => row[column] ?? '');
      const key = nameOf(row, keys);
      if (seen.has(key)) return `${names[node]} has the row “${name.join(' ')}” twice, so it cannot tell which one counts. Choose under ${where} what names the rows.`;
      seen.add(key);
      const joined = rows.get(key) ?? { name, each: [] };
      joined.each[node] = values.map((column) => given(row[column]));
      rows.set(key, joined);
    }
  }
  const nameColumns = keys.map((column) => template.columns[column]);
  const valueColumns =
    kind !== 'side'
      ? values.map((column) => template.columns[column])
      : values.flatMap((column) => names.map((node) => (values.length === 1 ? node : `${template.columns[column]}, ${node}`)));
  // With one value to a row, what each node sent is shown before what they give together.
  const each = kind !== 'side' && values.length === 1 && names.length > 1 && names.length <= MOST_SHOWN;
  let notInEvery = 0;
  let empty = 0;
  const fileRows: string[][] = [];
  const shownRows: string[][] = [];
  for (const { name, each: sent } of rows.values()) {
    if (totals && NOT_ADDED.test(name.join(' '))) {
      notAdded.push(name.filter(isWord).join(' ').replace(/:$/, ''));
      continue;
    }
    if (nodes.some((_, node) => !sent[node])) notInEvery += 1;
    if (kind === 'side') {
      const cells = values.flatMap((_, at) => names.map((__, node) => sent[node]?.[at] ?? ''));
      fileRows.push([...name, ...cells]);
      shownRows.push([...name, ...cells]);
      continue;
    }
    const cells = values.map((_, at) => {
      const found = sent.flatMap((row) => (row ? [row[at]] : []));
      empty += found.filter((value) => value === '').length;
      return joinCell(kind, found.filter((value) => value !== ''));
    });
    fileRows.push([...name, ...cells.map(([exact]) => exact)]);
    shownRows.push([...name, ...(each ? names.map((_, node) => sent[node]?.[0] ?? '') : []), ...cells.map(([, shown]) => shown)]);
  }
  const asNames = keys.map((column) => columns[column].numeric);
  const table = (own: string[], ownRows: string[][]): Table => ({ label: template.label, title: template.title, columns: [...nameColumns, ...own], numeric: [...asNames, ...own.map(() => true)], rows: ownRows });
  const shownColumns = each ? [...names.map(shortName), kind === 'sum' ? 'All' : 'Mean'] : valueColumns;
  return { file: table(valueColumns, fileRows), shown: table(shownColumns, shownRows), notInEvery, empty, notAdded };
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
// node out, and what is left out, missing or not joined is said, in the file too. `place` is the
// name of the place where the person chooses what each column does.
export function combine(kind: CombineKind, sent: Sent[], uses: Record<string, ColumnUse> = {}, leaveOut: string[] = [], place = 'Parameters'): Combined {
  const words = WORDS[kind];
  const missing = sent.filter((one) => !one.binary && !one.text?.trim()).map((one) => one.name);
  const present = sent.filter((one) => !missing.includes(one.name));
  if (!present.length) return { refused: `No node sent anything, so nothing ${words.cannot.replace('cannot', 'can')}.`, side: false };
  if (missing.some((name) => !leaveOut.includes(name))) {
    return {
      missing,
      message: `${words.none}, because ${listed(missing, Infinity)} sent nothing.`,
      only: present.length === 1 ? `Use ${present[0].name} only` : `${words.only} ${letters(present.map((one) => one.name))} only`,
    };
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

  const tables = aligned(reads.map((one) => (one as { tables: Table[] }).tables));
  if (typeof tables === 'number') {
    return kind === 'side' ? stacked(present, notes) : { refused: `${present[tables].name} sent other columns than ${present[0].name}, so they ${words.cannot}.`, side: true };
  }

  const names = present.map((one) => one.name);
  const all = tables.map((nodes) => ({ nodes, ...columnsFrom(kind, nodes, uses) }));
  // A table of nothing but names has nothing to add up, and only its nodes one after the other to show.
  const parts = all.filter(({ columns }) => columns.some((column) => column.use === 'add'));
  if (!parts.length) return kind === 'side' ? stacked(present, notes) : { refused: `What the nodes sent has no column of numbers to join, so it ${words.cannot}.`, side: true };
  const joined: Joined[] = [];
  const failed: { title: string; why: string }[] = [];
  for (const { nodes, columns } of parts) {
    const result = joinTable(kind, names, nodes, columns, place);
    if (typeof result === 'string') failed.push({ title: nodes[0].title || nodes[0].label, why: result });
    else joined.push(result);
  }
  // Side by side always has something to show: the nodes one after the other, and why.
  if (kind === 'side' && failed.length) return stacked(present, [...notes, ...new Set(failed.map(({ why }) => why))]);
  if (!joined.length) return { refused: failed[0].why, side: true };
  for (const { title, why } of failed) notes.push(`${title} is not here. ${why}`);
  for (const { guessed } of parts) if (guessed.length) notes.push(`Rows go together by ${listed(guessed, Infinity)}. Change it under ${place} if that is not what names them.`);
  const notAdded = [...new Set(joined.flatMap((one) => one.notAdded))];
  if (notAdded.length) notes.push(`Not added up, because a sum of them means nothing: ${listed(notAdded)}.`);
  const notInEvery = joined.reduce((total, one) => total + one.notInEvery, 0);
  const empty = joined.reduce((total, one) => total + one.empty, 0);
  const where = kind !== 'mean' ? '' : notInEvery === 1 ? ', so its mean is of the nodes that have it' : ', so their means are of the nodes that have them';
  if (notInEvery) notes.push(`${plural(notInEvery, 'row is', 'rows are')} not in every node${where}.`);
  if (empty) notes.push(`${plural(empty, 'value was', 'values were')} empty and left out.`);
  if (kind === 'mean') notes.push(EACH_COUNTS_THE_SAME);
  const shown = joined.map((one) => one.shown);
  const first = shown.findIndex((table) => table.label === 'SN');
  return { file: fileOf(notes, joined.map((one) => one.file)), notes, tables: { tables: shown, first: first === -1 ? 0 : first } };
}
