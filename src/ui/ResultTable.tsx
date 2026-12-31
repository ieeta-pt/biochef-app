import { useId, useMemo, useState } from 'react';
import { axisOf, barsOf } from '../core/chart';
import { cutNote, sortRows, type Order, type Table, type Tables } from '../core/table';
import { Button } from './Button';
import { focusRing } from './focus';
import { swatchOf } from './NodeMark';
import { useNarrow } from './screen';
import { Segmented } from './Segmented';

export const PAGE_ROWS = 100;

const selectStyle = `box-border min-h-11 max-w-full rounded-lg border border-solid border-field bg-white px-3 font-sans text-sm leading-5 text-ink narrow:text-base ${focusRing}`;

// The tables a step gave: the part to see when there are several, the rows a page at a time,
// sorted by a column, and bars when the table has names and numbers and few rows. `marks` gives a
// column the colour of its node, by where the node is in the list of sites. With `choose` the table
// and the bars are one at a time.
export function ResultTables({ name, tables, marks, choose = false }: { name: string; tables: Tables; marks?: Record<string, number>; choose?: boolean }) {
  const [view, setView] = useState<'table' | 'chart'>('table');
  const [picked, setChosen] = useState(tables.first);
  const pick = useId();
  // A new test can give fewer parts, or other columns in the same one: what was picked, sorted or
  // drawn of the old ones does not hold for them.
  const chosen = picked < tables.tables.length ? picked : tables.first;
  const table = tables.tables[chosen];
  const shape = `${chosen}-${table.label}-${table.columns.join('\t')}`;
  return (
    <div className="flex min-w-0 flex-col gap-3">
      {tables.tables.length > 1 && (
        <div className="flex flex-col gap-1">
          <label htmlFor={pick} className="text-[13px] leading-[18px] font-semibold text-soft">
            Part of the file
          </label>
          <select id={pick} value={chosen} onChange={(event) => setChosen(Number(event.target.value))} className={selectStyle}>
            {tables.tables.map((each, at) => (
              <option key={each.label} value={at}>
                {`${each.title}, ${each.rows.length} ${each.rows.length === 1 ? 'row' : 'rows'}`}
              </option>
            ))}
          </select>
        </div>
      )}
      {tables.cut && <p className="m-0 text-sm leading-5 font-semibold text-soft">{cutNote(tables.cut)}</p>}
      {choose && barsOf(table) && (
        <Segmented label="Show it as" value={view} onValueChange={setView} options={[{ value: 'table', label: 'Table' }, { value: 'chart', label: 'Chart' }]} />
      )}
      {(!choose || view === 'table' || !barsOf(table)) && <ResultTable key={shape} name={table.title || name} table={table} marks={marks} />}
      {(!choose || view === 'chart') && <ResultBars key={`bars-${shape}`} table={table} />}
    </div>
  );
}

function ResultTable({ name, table, marks }: { name: string; table: Table; marks?: Record<string, number> }) {
  const [order, setOrder] = useState<Order>(null);
  const [turned, setPage] = useState(0);
  const rows = useMemo(() => sortRows(table, order), [table, order]);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_ROWS));
  const page = Math.min(turned, pages - 1);
  const start = page * PAGE_ROWS;
  const shown = rows.slice(start, start + PAGE_ROWS);
  const sortBy = (column: number) => {
    setOrder(order?.column === column ? (order.descending ? null : { column, descending: true }) : { column, descending: false });
    setPage(0);
  };
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div role="region" aria-label={name} tabIndex={0} className={`max-h-96 max-w-full overflow-auto rounded-lg border border-solid border-line-soft bg-white ${focusRing}`}>
        <table className="min-w-full border-separate border-spacing-0 font-sans text-[13px] leading-[18px] text-ink">
          <thead>
            <tr>
              {table.columns.map((column, at) => {
                const sorted = order?.column === at ? (order.descending ? 'descending' : 'ascending') : undefined;
                return (
                  <th
                    key={at}
                    scope="col"
                    aria-sort={sorted ?? 'none'}
                    className={`sticky top-0 z-10 border-0 border-b border-solid border-line bg-rail p-0 text-left font-semibold ${at === 0 ? 'left-0 z-20' : ''}`}
                  >
                    <button
                      type="button"
                      onClick={() => sortBy(at)}
                      className={`flex min-h-9 w-full cursor-pointer items-center gap-1 border-0 bg-transparent px-3 py-1.5 font-sans text-[13px] leading-[18px] font-semibold whitespace-nowrap text-ink narrow:min-h-11 ${table.numeric[at] ? 'justify-end' : ''} ${focusRing}`}
                    >
                      {marks && column in marks && <span aria-hidden="true" className={`size-2.5 shrink-0 rounded-sm ${swatchOf(marks[column])}`} />}
                      {column}
                      <span aria-hidden="true" className="text-muted">
                        {sorted === 'ascending' ? '↑' : sorted === 'descending' ? '↓' : ''}
                      </span>
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {shown.map((row, line) => (
              <tr key={start + line}>
                {table.columns.map((_, at) => {
                  const Cell = at === 0 ? 'th' : 'td';
                  return (
                    <Cell
                      key={at}
                      scope={at === 0 ? 'row' : undefined}
                      className={`border-0 border-b border-solid border-line-soft px-3 py-1.5 align-top font-normal ${table.numeric[at] ? 'text-right font-sans whitespace-pre tabular-nums' : 'min-w-24 text-left font-mono text-xs whitespace-pre-wrap'} ${at === 0 ? 'sticky left-0 bg-white' : ''}`}
                    >
                      {row[at] ?? ''}
                    </Cell>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {pages > 1 && (
        <div className="flex flex-wrap items-center gap-2">
          <Button disabled={page === 0} onClick={() => setPage(page - 1)}>
            Previous
          </Button>
          <Button disabled={page === pages - 1} onClick={() => setPage(page + 1)}>
            Next
          </Button>
          <span aria-live="polite" className="text-sm leading-5 text-soft">
            Rows {(start + 1).toLocaleString('en-US')} to {(start + shown.length).toLocaleString('en-US')} of {rows.length.toLocaleString('en-US')}
          </span>
        </div>
      )}
    </div>
  );
}

const WIDTH = 320;
const NAMES = 124;
// On a phone each bar is a row at least 44 px high, to be tapped, since the chart is drawn wider than 320 px there.
const ROWS = { wide: 24, narrow: 44 };
const BAR = 14;
const RIGHT = 12;
// What a number of the axis takes, at its size.
const widthOf = (tick: number) => String(tick).length * 6;
const NAME_LETTERS = 17;

// One bar for each row, from zero. Each bar says its value when it is pointed at, tapped or
// reached with the keyboard, and the table above has all of them.
function ResultBars({ table }: { table: Table }) {
  const bars = barsOf(table);
  // The last column of numbers is most often the count or the value, and an id comes first.
  const [column, setColumn] = useState(bars?.values[bars.values.length - 1] ?? 0);
  const [active, setActive] = useState<number | null>(null);
  const pick = useId();
  const ROW = useNarrow() ? ROWS.narrow : ROWS.wide;
  if (!bars) return null;
  const values = table.rows.map((row) => Number(row[column] === '' ? 0 : row[column]));
  const axis = axisOf(values);
  // Each number of the axis is written around its line: there is room at the right for half of the
  // last one, and some are left out when they are too long to stand side by side.
  const plot = WIDTH - NAMES - Math.max(RIGHT, widthOf(axis.ticks[axis.ticks.length - 1]) / 2 + 2);
  const every = Math.ceil((Math.max(...axis.ticks.map(widthOf)) + 4) / (plot / (axis.ticks.length - 1)));
  const x = (value: number) => NAMES + ((value - axis.low) / (axis.high - axis.low)) * plot;
  const height = table.rows.length * ROW + 28;
  const title = table.columns[column];
  return (
    <figure className="m-0 flex flex-col gap-2 rounded-lg border border-solid border-line-soft bg-white p-3">
      <figcaption className="text-sm leading-5 font-semibold text-ink">{title}</figcaption>
      {bars.values.length > 1 && (
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor={pick} className="text-[13px] leading-[18px] text-soft">
            Bars show
          </label>
          <select id={pick} value={column} onChange={(event) => setColumn(Number(event.target.value))} className={selectStyle}>
            {bars.values.map((at) => (
              <option key={at} value={at}>
                {table.columns[at]}
              </option>
            ))}
          </select>
        </div>
      )}
      <svg viewBox={`0 0 ${WIDTH} ${height}`} className="h-auto w-full max-w-[560px] font-sans" role="group" aria-label={`${title}, one bar for each ${table.columns[bars.names].toLowerCase()}`}>
        {axis.ticks.map((tick, at) => (
          <g key={tick} aria-hidden="true">
            <line x1={x(tick)} x2={x(tick)} y1={0} y2={table.rows.length * ROW} className={tick === 0 ? 'stroke-line' : 'stroke-line-soft'} />
            {at % every === 0 && (
              <text x={x(tick)} y={table.rows.length * ROW + 16} textAnchor="middle" fontSize="10" className="fill-muted">
                {tick}
              </text>
            )}
          </g>
        ))}
        {table.rows.map((row, at) => {
          const label = row[bars.names] ?? '';
          const value = values[at];
          const from = x(Math.max(axis.low, Math.min(0, value)));
          const to = x(Math.max(0, value));
          const y = at * ROW;
          const shown = active === at;
          const short = label.length > NAME_LETTERS ? `${label.slice(0, NAME_LETTERS - 1)}…` : label;
          return (
            <g
              key={at}
              tabIndex={0}
              role="img"
              aria-label={`${label}: ${row[column] === '' ? 'no value' : row[column]}`}
              onFocus={() => setActive(at)}
              onBlur={() => setActive(null)}
              onMouseEnter={() => setActive(at)}
              onMouseLeave={() => setActive(null)}
              onClick={() => setActive(at)}
              className="cursor-default outline-none"
            >
              <title>{`${label}: ${row[column]}`}</title>
              <text x={NAMES - 6} y={y + ROW / 2 + 4} textAnchor="end" fontSize="11" className="fill-soft font-mono">
                {short}
              </text>
              <rect x={0} y={y} width={WIDTH} height={ROW} className={shown ? 'fill-hover' : 'fill-transparent'} />
              <rect x={from} y={y + (ROW - BAR) / 2} width={Math.max(to - from, 1)} height={BAR} rx="2" className={`fill-vcf-line ${shown ? 'stroke-ink' : ''}`} strokeWidth={shown ? 1.5 : 0} />
              {shown && (
                <text
                  x={to + 4 > WIDTH - 56 ? to - 4 : to + 4}
                  y={y + ROW / 2 + 4}
                  textAnchor={to + 4 > WIDTH - 56 ? 'end' : 'start'}
                  fontSize="11"
                  fontWeight="600"
                  className={to + 4 > WIDTH - 56 ? 'fill-white' : 'fill-ink'}
                >
                  {row[column]}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </figure>
  );
}
