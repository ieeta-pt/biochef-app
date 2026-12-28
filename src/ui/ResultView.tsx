import { useEffect, useMemo, useState } from 'react';
import type { ResultKind } from '../core/result';
import { readTables } from '../core/table';
import { firstLines, sizeOf } from '../core/workflow/run';
import { Button } from './Button';
import { focusRing } from './focus';
import { ResultTables } from './ResultTable';

export const RESULT_LINES = 200;
// The items of a list or the keys of an object shown at each level.
export const JSON_ITEMS = 200;

interface ResultViewProps {
  // What the output is called, read out with what it gave.
  name: string;
  kind: ResultKind;
  // The text it gave, or null for bytes.
  text: string | null;
  bytes: number;
  // "BAM" for bytes, said with their size.
  type: string;
  // Whether the type or the name of the file says the commas make columns.
  csv?: boolean;
  // A table and its bars one at a time, as on a phone.
  choose?: boolean;
  // Saving stays at the bottom of the screen, when this is the only thing on it to save.
  atBottom?: boolean;
  onSave: () => void;
}

const moreNote = 'm-0 text-[13px] leading-[18px] text-muted';

// What a step gave, in the shape its type and its lines have: a table, a tree of JSON, an image,
// text, or the size of the bytes. All of it is put on the page as text.
export function ResultView({ name, kind, text, bytes, type, csv = false, choose = false, atBottom = false, onSave }: ResultViewProps) {
  return (
    <div className="flex min-w-0 flex-col gap-3">
      {text === null || kind === 'binary' ? (
        <p className="m-0 text-sm leading-5 text-soft">
          Binary data{type ? `, ${type}` : ''}, {sizeOf(bytes)}.
        </p>
      ) : kind === 'svg' ? (
        <SvgImage name={name} text={text} />
      ) : kind === 'json' ? (
        <JsonView name={name} text={text} />
      ) : kind === 'table' ? (
        <MaybeTable name={name} text={text} csv={csv} choose={choose} />
      ) : (
        <TextView name={name} text={text} />
      )}
      <SaveButton atBottom={atBottom} onSave={onSave} />
    </div>
  );
}

export function SaveButton({ atBottom = false, onSave }: { atBottom?: boolean; onSave: () => void }) {
  const button = <Button onClick={onSave}>Save as a file</Button>;
  if (!atBottom) return button;
  return <div className="fixed inset-x-0 bottom-0 z-50 border-0 border-t border-solid border-line-soft bg-white p-3 [&>button]:min-h-12 [&>button]:w-full">{button}</div>;
}

function MaybeTable({ name, text, csv, choose }: { name: string; text: string; csv: boolean; choose: boolean }) {
  const tables = useMemo(() => readTables(text, { csv }), [text, csv]);
  return tables ? <ResultTables name={`What ${name} gave`} tables={tables} choose={choose} /> : <TextView name={name} text={text} />;
}

export function TextView({ name, text }: { name: string; text: string }) {
  const start = firstLines(text, RESULT_LINES);
  return (
    <>
      <pre tabIndex={0} aria-label={`What ${name} gave`} className={`m-0 max-h-72 overflow-auto rounded-lg bg-ink p-3 font-mono text-xs leading-[18px] text-white ${focusRing}`}>
        {start}
      </pre>
      {start.length < text.length && <p className={moreNote}>Showing the first {RESULT_LINES} lines. Save the file to see them all.</p>}
    </>
  );
}

// Drawn by the browser from a blob address in an image, so nothing in it runs on the page.
function SvgImage({ name, text }: { name: string; text: string }) {
  const [address, setAddress] = useState<string | null>(null);
  const [broken, setBroken] = useState(false);
  useEffect(() => {
    const url = URL.createObjectURL(new Blob([text], { type: 'image/svg+xml' }));
    setAddress(url);
    setBroken(false);
    return () => URL.revokeObjectURL(url);
  }, [text]);
  if (broken) {
    return (
      <>
        <p className="m-0 text-sm leading-5 font-semibold text-bad">It could not be drawn as an image, so here is its text.</p>
        <TextView name={name} text={text} />
      </>
    );
  }
  return address ? (
    <img src={address} alt={`What ${name} gave, as an image`} onError={() => setBroken(true)} className="box-border block max-h-96 max-w-full rounded-lg border border-solid border-line-soft bg-white object-contain p-2" />
  ) : null;
}

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

function JsonView({ name, text }: { name: string; text: string }) {
  const parsed = useMemo((): { value: Json } | null => {
    try {
      return { value: JSON.parse(text) as Json };
    } catch {
      return null;
    }
  }, [text]);
  if (!parsed) {
    return (
      <>
        <p className="m-0 text-sm leading-5 font-semibold text-bad">It is not valid JSON, so here is its text.</p>
        <TextView name={name} text={text} />
      </>
    );
  }
  return (
    <div role="region" aria-label={`What ${name} gave`} className="max-h-96 overflow-auto rounded-lg border border-solid border-line-soft bg-white p-2 font-mono text-xs leading-[18px] text-ink">
      <JsonNode label={null} value={parsed.value} open />
    </div>
  );
}

const leaf = (value: Json) => (typeof value === 'string' ? JSON.stringify(value) : String(value));

// A list or an object opens one level at a time, and its insides are made only once it opens.
function JsonNode({ label, value, open = false }: { label: string | null; value: Json; open?: boolean }) {
  const [opened, setOpened] = useState(open);
  const name = label === null ? null : <span className="text-soft">{label}: </span>;
  if (value === null || typeof value !== 'object') {
    return (
      <div className="py-0.5 pl-4 break-all whitespace-pre-wrap">
        {name}
        <span className={typeof value === 'number' ? 'text-vcf' : 'text-ink'}>{leaf(value)}</span>
      </div>
    );
  }
  const entries: [string, Json][] = Array.isArray(value) ? value.map((item, at) => [String(at), item]) : Object.entries(value);
  const what = Array.isArray(value) ? `list of ${entries.length}` : `${entries.length} ${entries.length === 1 ? 'key' : 'keys'}`;
  return (
    <details open={open} onToggle={(event) => setOpened(event.currentTarget.open)} className="pl-1">
      <summary className={`cursor-pointer py-0.5 font-sans text-[13px] ${focusRing}`}>
        {name}
        <span className="text-muted">{what}</span>
      </summary>
      {opened && (
        <div className="border-0 border-l border-solid border-line-soft pl-2">
          {entries.slice(0, JSON_ITEMS).map(([key, item]) => (
            <JsonNode key={key} label={key} value={item} />
          ))}
          {entries.length > JSON_ITEMS && (
            <p className={`${moreNote} pl-4`}>
              And {(entries.length - JSON_ITEMS).toLocaleString('en-US')} more. Save the file to see them all.
            </p>
          )}
        </div>
      )}
    </details>
  );
}
