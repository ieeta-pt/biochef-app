import { useMemo } from 'react';
import type { Column, ColumnUse, Combined, CombineKind } from '../core/combine';
import { readTables } from '../core/table';
import { Button } from './Button';
import { controlStyle } from './controlStyle';
import { ResultTables } from './ResultTable';
import { TextView } from './ResultView';

const ADDS: Record<CombineKind, string> = { sum: 'Adds up', mean: 'Takes the mean', side: 'Goes side by side' };
const USE_NAMES: Record<ColumnUse, string> = { add: '', name: 'Names the row', out: 'Left out' };
const note = 'm-0 text-[13px] leading-[18px] text-muted';
const said = 'm-0 text-sm leading-5 text-ink';
// On a phone, saving stays at the bottom of the screen.
export const SAVE_AT_BOTTOM = 'fixed inset-x-0 bottom-0 z-50 border-0 border-t border-solid border-line-soft bg-white p-3 [&>button]:min-h-12 [&>button]:w-full';

// The columns of what the nodes sent, and what joining does with each. The builder shows it under
// Parameters, and the results of a study under How it joins.
export function JoinColumns({ id, kind, columns, onUse, empty }: { id: string; kind: CombineKind; columns: Column[]; onUse: (key: string, use: ColumnUse) => void; empty: string }) {
  return (
    <section aria-labelledby={`join-columns-${id}`} className="flex flex-col gap-1">
      <h3 id={`join-columns-${id}`} className="m-0 text-[13px] leading-[18px] font-semibold text-soft">
        Columns
      </h3>
      {columns.length === 0 ? (
        <p className={note}>{empty}</p>
      ) : (
        columns.map((column) => (
          <div key={column.key} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-center gap-3 border-0 border-b border-solid border-line-soft py-2 text-sm leading-5">
            <label htmlFor={`join-${id}-${column.key}`} className="break-words text-ink">
              {column.key}
            </label>
            <select id={`join-${id}-${column.key}`} value={column.use} onChange={(event) => onUse(column.key, event.target.value as ColumnUse)} className={`${controlStyle} cursor-pointer narrow:text-base`}>
              {(column.numeric ? (['add', 'name', 'out'] as ColumnUse[]) : (['name', 'out'] as ColumnUse[])).map((use) => (
                <option key={use} value={use}>
                  {use === 'add' ? ADDS[kind] : USE_NAMES[use]}
                </option>
              ))}
            </select>
            {column.odd !== undefined && <p className="col-span-2 m-0 text-[13px] leading-[18px] text-muted">Not added up, because “{column.odd.slice(0, 40)}” is not a number.</p>}
          </div>
        ))
      )}
    </section>
  );
}

// What joining gave: its notes, its tables or the text of each node, and a way to save it.
export function JoinedResult({ name, combined, onSave, marks, choose }: { name: string; combined: Extract<Combined, { file: string }>; onSave: () => void; marks?: Record<string, number>; choose?: boolean }) {
  return (
    <>
      {combined.notes.map((text) => (
        <p key={text} className={said}>
          {text}
        </p>
      ))}
      {combined.tables && <ResultTables name={`What ${name} gave`} tables={combined.tables} marks={marks} choose={choose} />}
      {combined.sections?.map((section) => <Section key={section.name} name={section.name} text={section.text} />)}
      <div className={choose ? SAVE_AT_BOTTOM : ''}>
        <Button onClick={onSave}>Save as a file</Button>
      </div>
    </>
  );
}

function Section({ name, text }: { name: string; text: string }) {
  const tables = useMemo(() => readTables(text), [text]);
  return (
    <section aria-label={name} className="flex flex-col gap-2 border-0 border-t border-solid border-line-soft pt-3">
      <h4 className="m-0 text-sm leading-5 font-semibold">{name}</h4>
      {tables ? <ResultTables name={`What ${name} sent`} tables={tables} /> : <TextView name={name} text={text} />}
    </section>
  );
}
