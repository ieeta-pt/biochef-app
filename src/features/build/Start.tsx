import { ArrowLeft } from 'lucide-react';
import { useEffect, useRef } from 'react';
import type React from 'react';
import { Button } from '../../ui/Button';
import { focusRing } from '../../ui/focus';
import { TypeTag } from '../../ui/TypeTag';
import { getAllTypeExampleInputs } from '../../core/types/typeDefinitions';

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
  onClose: () => void;
  // `Start with an empty canvas`, or `Close` when the canvas has something.
  closeLabel: string;
}

const choice = `m-0 flex cursor-pointer flex-col items-start gap-1 rounded-[10px] border border-solid border-line bg-white px-4 py-3.5 text-left font-sans text-[13px] leading-[18px] text-ink hover:border-action hover:bg-rail narrow:text-sm narrow:leading-5 ${focusRing}`;
const choiceName = 'text-[15px] leading-5 font-semibold narrow:text-base narrow:leading-[22px]';
const link = `m-0 min-h-11 cursor-pointer border-0 bg-transparent p-0 font-sans text-sm font-semibold text-action-dark underline underline-offset-3 ${focusRing}`;

export const EXAMPLE_TYPES = Object.keys(getAllTypeExampleInputs() as Record<string, string>);

// What a workflow starts from, over the empty canvas. On a phone it takes the whole screen.
export function Start({ view, setView, phone, onFile, onType, onExample, examples, wanted, onTemplates, onImport, onClose, closeLabel }: StartProps) {
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => first.current?.focus(), [view]);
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
            <div className="mt-4 border-0 border-t border-solid border-line-soft pt-3.5">
              <h3 className="m-0 mb-2 text-sm leading-5 font-semibold narrow:text-base narrow:leading-[22px]">Import</h3>
              <div className="narrow:[&>button]:min-h-12 narrow:[&>button]:w-full narrow:[&>button]:text-base">
                <Button onClick={onImport}>A JSON file</Button>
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
