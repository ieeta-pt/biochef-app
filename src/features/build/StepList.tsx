import { ArrowLeft } from 'lucide-react';
import { useState } from 'react';
import type { ToolSummary } from '../../core/tools';
import { focusRing } from '../../ui/focus';
import { useNarrow } from '../../ui/screen';
import { Steps } from './Steps';

const SHOWN = 10;

interface StepListProps {
  // Ordered already: what can come after the chosen block, or the common steps.
  tools: ToolSummary[];
  // "Can come after ..." or the common steps, read above the list.
  context: string;
  add: (tool: ToolSummary) => void;
  loading: string[];
  order: string[];
  // Over the canvas, below 1100 px, with a way back.
  onClose?: () => void;
  // The steps that do not take what the chosen block gives, which a search finds after the others.
  others?: { tools: ToolSummary[]; heading: string; add: (tool: ToolSummary) => void };
}

export function StepList({ tools, context, add, loading, order, onClose, others }: StepListProps) {
  const [query, setQuery] = useState('');
  const phone = useNarrow();
  return (
    <>
      {onClose && (
        <div className="flex items-center gap-1 px-2 pt-2">
          <button type="button" autoFocus={phone} aria-label="Back to the canvas" onClick={onClose} className={`m-0 inline-flex size-11 cursor-pointer items-center justify-center rounded-lg border-0 bg-transparent text-soft hover:bg-hover ${focusRing}`}>
            <ArrowLeft aria-hidden="true" size={20} />
          </button>
          <h2 className="m-0 text-[15px] leading-[22px] font-semibold">Add a step</h2>
        </div>
      )}
      <div className="px-3 pt-3 pb-1">
        <label htmlFor="find-a-step" className="sr-only">Find a step</label>
        <input
          id="find-a-step"
          // Over the canvas the list opens on its search. On a phone the keyboard would cover the
          // steps, so there it opens on the way back.
          autoFocus={Boolean(onClose) && !phone}
          type="search"
          autoComplete="off"
          value={query}
          placeholder="Find a step"
          onChange={(event) => setQuery(event.target.value)}
          className={`box-border min-h-11 w-full rounded-lg border border-solid border-field bg-white px-3 font-sans text-[15px] leading-[22px] text-ink placeholder:text-faint narrow:text-base focus-visible:border-action ${focusRing}`}
        />
      </div>
      <p className="m-0 px-4 pt-1.5 pb-2 text-xs leading-4 text-muted">{context}</p>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        <Steps
          key={context}
          tools={tools}
          query={query}
          shown={SHOWN}
          add={(tool) => {
            // What comes after the new step is another list, and what was typed was for this one.
            setQuery('');
            add(tool);
          }}
          loading={loading}
          draggable
          order={order}
          nothingMatches={`Nothing matches “${query.trim()}”.`}
          others={
            others && {
              ...others,
              add: (tool) => {
                setQuery('');
                others.add(tool);
              },
            }
          }
        />
      </div>
    </>
  );
}
