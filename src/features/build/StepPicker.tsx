import { X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ToolSummary } from '../../core/tools';
import { focusRing } from '../../ui/focus';
import { Steps } from './Steps';

const SHOWN = 8;
const WIDTH = 340;
const HEIGHT = 420;

interface StepPickerProps {
  // Where the dot was let go, inside the canvas.
  left: number;
  top: number;
  canvasWidth: number;
  canvasHeight: number;
  types: string[];
  tools: ToolSummary[];
  add: (tool: ToolSummary) => void;
  loading: string[];
  close: () => void;
  order: string[];
}

// Opens where a dot was pulled to, with only the steps that take what it gives.
export function StepPicker({ left, top, canvasWidth, canvasHeight, types, tools, add, loading, close, order }: StepPickerProps) {
  const [query, setQuery] = useState('');
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => search.current?.focus(), []);
  // The first type the dot gives names it, and the list has the steps that take any of them.
  const type = types[0] ?? 'nothing';

  return (
    <div
      role="dialog"
      aria-labelledby="step-picker-title"
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.stopPropagation();
        close();
      }}
      style={{ left: Math.max(8, Math.min(left, canvasWidth - WIDTH - 8)), top: Math.max(8, Math.min(top, canvasHeight - HEIGHT - 8)), width: WIDTH, maxHeight: HEIGHT }}
      className="absolute z-20 box-border flex flex-col rounded-xl border border-solid border-line bg-white font-sans text-ink shadow-[0_12px_32px_rgba(23,28,27,.18)]"
    >
      <div className="flex items-start gap-2 pt-3 pr-2 pb-1.5 pl-3.5">
        <h2 id="step-picker-title" className="m-0 flex-auto text-sm leading-5 font-semibold">
          Steps that take {type}
          <span className="block text-xs leading-4 font-normal text-muted">{tools.length} blocks</span>
        </h2>
        <button type="button" aria-label="Close" onClick={close} className={`m-0 inline-flex size-8 cursor-pointer items-center justify-center rounded-lg border-0 bg-transparent text-soft hover:bg-line-soft ${focusRing}`}>
          <X aria-hidden="true" size={18} />
        </button>
      </div>
      <label htmlFor="step-picker-search" className="sr-only">Search the {tools.length} that take {type}</label>
      <input
        id="step-picker-search"
        ref={search}
        type="search"
        autoComplete="off"
        value={query}
        placeholder={`Search the ${tools.length} that take ${type}`}
        onChange={(event) => setQuery(event.target.value)}
        className={`mx-3 mb-1.5 box-border min-h-9 rounded-lg border border-solid border-field bg-white px-2.5 font-sans text-sm leading-5 text-ink placeholder:text-faint focus-visible:border-action ${focusRing}`}
      />
      <p className="m-0 px-3.5 pb-1 text-xs leading-4 text-muted">Most used first, and only blocks that take {type}.</p>
      <div className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-2">
        {tools.length === 0 ? (
          <p className="m-0 px-2 py-1 text-xs leading-4 text-muted">Nothing in the catalogue takes {type}.</p>
        ) : (
          <Steps tools={tools} query={query} shown={SHOWN} add={add} loading={loading} order={[...types, ...order]} nothingMatches={`Nothing that takes ${type} matches “${query.trim()}”.`} />
        )}
      </div>
    </div>
  );
}
