import { ArrowLeft, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type React from 'react';
import { Button } from '../../ui/Button';
import { focusRing } from '../../ui/focus';
import { TypeTag } from '../../ui/TypeTag';
import { getAllTypeExampleInputs } from '../../core/types/typeDefinitions';
import { calledInList, savedWords, whoseWords, type KeptWorkflow } from '../../core/workflow/library';
import { Input } from '../../ui/Input';

export type StartView = 'start' | 'examples';

interface StartProps {
  view: StartView;
  setView: (view: StartView) => void;
  phone: boolean;
  onFile: () => void;
  onType: () => void;
  onExample: (type: string) => void;
  // Every type there is an example of, in the order to show them.
  examples: string[];
  // The step chosen whose input has nothing yet, and the example types that input takes.
  wanted: { name: string; types: string[] } | null;
  onTemplates: () => void;
  onImport: () => void;
  // The workflows this browser keeps that are not on the canvas, the one changed last first.
  yours: KeptWorkflow[];
  onYours: (workflow: KeptWorkflow) => void;
  onRemove: (workflow: KeptWorkflow) => void;
  // Whether to say that one is in no study: only who has an account can have studies.
  signedIn: boolean;
  // What to say when this browser deletes what a site keeps.
  warning: string | null;
  onClose: () => void;
  // `Start with an empty canvas`, or `Close` when the canvas has something.
  closeLabel: string;
}

const choice = `m-0 flex cursor-pointer flex-col items-start gap-1 rounded-[10px] border border-solid border-line bg-white px-4 py-3.5 text-left font-sans text-[13px] leading-[18px] text-ink hover:border-action hover:bg-rail narrow:text-sm narrow:leading-5 ${focusRing}`;
const choiceName = 'text-[15px] leading-5 font-semibold narrow:text-base narrow:leading-[22px]';
const link = `m-0 min-h-11 cursor-pointer border-0 bg-transparent p-0 font-sans text-sm font-semibold text-action-dark underline underline-offset-3 ${focusRing}`;

export const EXAMPLE_TYPES = Object.keys(getAllTypeExampleInputs() as Record<string, string>);

// What a workflow starts from, over the empty canvas. On a phone it takes the whole screen.
export function Start({ view, setView, phone, onFile, onType, onExample, examples, wanted, onTemplates, onImport, yours, onYours, onRemove, signedIn, warning, onClose, closeLabel }: StartProps) {
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => first.current?.focus(), [view]);
  // When the last of the list goes, the focus goes back to the first choice.
  const had = useRef(yours.length);
  useEffect(() => {
    if (had.current > 0 && yours.length === 0) first.current?.focus();
    had.current = yours.length;
  }, [yours.length]);
  const place = phone
    ? 'fixed inset-0 z-40 flex flex-col overflow-y-auto px-4 pt-5 pb-[calc(20px+env(safe-area-inset-bottom))]'
    : 'absolute top-1/2 left-1/2 z-[12] max-h-[calc(100%-32px)] w-[min(680px,calc(100%-32px))] -translate-1/2 overflow-y-auto rounded-xl border border-solid border-line px-[22px] pt-[22px] pb-3.5 shadow-[0_12px_32px_rgba(23,28,27,.14)]';
  return (
    <>
      {!phone && <div className="absolute inset-0 z-[11] bg-white/70" />}
      <div role="dialog" aria-labelledby="start-title" onKeyDown={(event) => !phone && event.key === 'Escape' && onClose()} className={`box-border bg-white font-sans text-ink ${place}`}>
        {view === 'start' ? (
          <>
            <h2 id="start-title" className="m-0 mb-1 text-lg leading-6 font-semibold narrow:text-xl narrow:leading-7">What do you start from?</h2>
            <p className="m-0 mb-4 text-sm leading-5 text-soft narrow:text-[15px] narrow:leading-[22px]">Every workflow starts from data. It stays in this browser.</p>
            <div className="grid grid-cols-2 gap-2.5 narrow:grid-cols-1">
              <button ref={first} type="button" className={choice} onClick={onFile}>
                <b className={choiceName}>A file of yours</b>
                <span className="text-muted">From this device. It stays in this browser, and the editor reads its type.</span>
              </button>
              <button type="button" className={choice} onClick={onType}>
                <b className={choiceName}>Text you type</b>
                <span className="text-muted">Type it or paste it. It stays here too, and the editor reads its type.</span>
              </button>
              <button type="button" className={choice} onClick={() => setView('examples')}>
                <b className={choiceName}>Example data</b>
                <span className="text-muted">A small file of the type you choose, to try steps.</span>
              </button>
              <button type="button" className={choice} onClick={onTemplates}>
                <b className={choiceName}>A template</b>
                <span className="text-muted">A whole workflow that works, with its example data.</span>
              </button>
            </div>
            <div className={`mt-4 border-0 border-t border-solid border-line-soft pt-3.5 ${yours.length > 0 ? 'grid grid-cols-2 gap-5 narrow:grid-cols-1' : ''}`}>
              {yours.length > 0 && <Yours all={yours} signedIn={signedIn} onOpen={onYours} onRemove={onRemove} warning={warning} />}
              <div>
                <h3 className="m-0 mb-2 text-sm leading-5 font-semibold narrow:text-base narrow:leading-[22px]">Import</h3>
                <div className="narrow:[&>button]:min-h-12 narrow:[&>button]:w-full narrow:[&>button]:text-base">
                  <Button onClick={onImport}>A JSON file</Button>
                </div>
              </div>
            </div>
            <div className="mt-3 flex items-center narrow:mt-auto narrow:pt-5">
              <button type="button" className={link} onClick={onClose}>
                {closeLabel}
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="flex items-center gap-1">
              <button type="button" aria-label="Back" onClick={() => setView('start')} className={`-ml-2 inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-lg border-0 bg-transparent text-soft hover:bg-hover ${focusRing}`}>
                <ArrowLeft aria-hidden="true" size={20} />
              </button>
              <h2 id="start-title" className="m-0 text-lg leading-6 font-semibold narrow:text-xl narrow:leading-7">Example data</h2>
            </div>
            <p className="m-0 mt-1 mb-4 text-sm leading-5 text-soft narrow:text-[15px] narrow:leading-[22px]">Which type? Each is a small file that stays in this browser.</p>
            {wanted && wanted.types.length > 0 && <Examples heading={`${wanted.name} takes these`} types={wanted.types} first={first} onExample={onExample} />}
            <Examples heading="All types" types={examples} first={wanted && wanted.types.length > 0 ? undefined : first} onExample={onExample} />
            <div className="mt-3 flex items-center narrow:mt-auto narrow:pt-5">
              <button type="button" className={link} onClick={onClose}>
                {closeLabel}
              </button>
            </div>
          </>
        )}
      </div>
    </>
  );
}

function Examples({ heading, types, first, onExample }: { heading: string; types: string[]; first?: React.RefObject<HTMLButtonElement>; onExample: (type: string) => void }) {
  return (
    <section aria-label={heading} className="mb-4">
      <h3 className="m-0 mb-2 text-sm leading-5 font-semibold text-soft">{heading}</h3>
      <ul className="m-0 grid list-none grid-cols-4 gap-2 p-0 narrow:grid-cols-2">
        {types.map((type, index) => (
          <li key={type}>
            <button ref={index === 0 ? first : undefined} type="button" onClick={() => onExample(type)} className={`flex min-h-11 w-full cursor-pointer items-center justify-center rounded-[10px] border border-solid border-line bg-white hover:border-action hover:bg-rail ${focusRing}`}>
              <TypeTag type={type} />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

// Those shown before searching for the others.
const SHOWN = 3;

function Yours({ all, signedIn, onOpen, onRemove, warning }: { all: KeptWorkflow[]; signedIn: boolean; onOpen: (workflow: KeptWorkflow) => void; onRemove: (workflow: KeptWorkflow) => void; warning: string | null }) {
  const [query, setQuery] = useState('');
  const wanted = query.trim().toLowerCase();
  const found = all.filter((each) => calledInList(each).toLowerCase().includes(wanted));
  const small = 'm-0 text-[13px] leading-[18px] text-muted narrow:text-sm narrow:leading-5';
  // Taking one out passes the focus to the one that comes to its place, or to the one before it.
  const rows = useRef<HTMLUListElement>(null);
  const out = useRef<number | null>(null);
  useEffect(() => {
    if (out.current === null) return;
    const others = rows.current!.querySelectorAll<HTMLElement>('button[aria-label]');
    // With none left of what was found, it goes to the search.
    (others[Math.min(out.current, others.length - 1)] ?? rows.current!.parentElement!.querySelector<HTMLElement>('input[type=search]'))?.focus();
    out.current = null;
  }, [all.length]);
  return (
    <section aria-labelledby="yours-title" className="min-w-0">
      <h3 id="yours-title" className="m-0 mb-2 text-sm leading-5 font-semibold narrow:text-base narrow:leading-[22px]">Your workflows</h3>
      {all.length > SHOWN && <Input type="search" aria-label="Find one of your workflows" placeholder="Find one of yours" value={query} onChange={(event) => setQuery(event.target.value)} />}
      <ul ref={rows} className={`m-0 flex list-none flex-col gap-1.5 p-0 ${all.length > SHOWN ? 'mt-2' : ''}`}>
        {found.slice(0, SHOWN).map((each, index) => (
          <li key={each.id} className="flex items-stretch gap-1">
            <button type="button" onClick={() => onOpen(each)} className={`m-0 flex min-h-11 min-w-0 flex-1 cursor-pointer flex-col items-start justify-center gap-0.5 rounded-lg border border-solid border-line-soft bg-white px-2.5 py-1.5 text-left font-sans text-ink hover:border-action hover:bg-rail ${focusRing}`}>
              <b className="max-w-full truncate text-[13px] leading-[18px] font-semibold narrow:text-[15px] narrow:leading-5">{calledInList(each)}</b>
              <span className="text-xs leading-4 text-muted narrow:text-[13px] narrow:leading-[18px]">{savedWords(each.savedAt)}{(each.study || signedIn) && `, ${whoseWords(each)}`}</span>
            </button>
            <button
              type="button"
              aria-label={`Remove ${calledInList(each)} from your workflows`}
              onClick={() => {
                out.current = index;
                onRemove(each);
              }}
              className={`m-0 inline-flex w-11 shrink-0 cursor-pointer items-center justify-center rounded-lg border-0 bg-transparent text-soft hover:bg-hover ${focusRing}`}
            >
              <Trash2 aria-hidden="true" size={18} />
            </button>
          </li>
        ))}
      </ul>
      {found.length > SHOWN && <p className={`${small} mt-2`}>{found.length - SHOWN} more. Search to find them.</p>}
      {found.length === 0 && <p className={`${small} mt-2`}>None of yours is called “{query.trim()}”.</p>}
      <p className={`${small} mt-2`}>Kept in this browser, without your files.</p>
      {warning && <p className={`${small} mt-1 text-warn`}>{warning}</p>}
    </section>
  );
}
