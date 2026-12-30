import { useEffect, useRef } from 'react';
import type { Place } from '../../core/workflow/places';
import { focusRing } from '../../ui/focus';

const option = `m-0 box-border flex min-h-11 w-full cursor-pointer items-center rounded-lg border border-solid border-line bg-white px-3 py-2 text-left font-sans text-sm leading-5 text-ink hover:border-action hover:bg-rail ${focusRing}`;

interface WhereItGoesProps {
  tool: string;
  places: Place[];
  // A tool from Explore can also start a workflow of its own. A tried step already has one.
  onNew?: () => void;
  onPlace: (place: Place) => void;
  onClose: () => void;
  // The block of the choice under the pointer or the focus, or null.
  look: (node: string | null) => void;
  phone: boolean;
}

// Where a tool from Explore goes, or a step that was tried: a workflow of its own, or after one of
// the blocks that give what it takes. Nothing is joined without the person choosing it.
export function WhereItGoes({ tool, places, onNew, onPlace, onClose, look, phone }: WhereItGoesProps) {
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => first.current?.focus(), []);
  const box = phone
    ? 'fixed inset-x-0 bottom-0 z-40 max-h-[80dvh] rounded-t-2xl pb-[calc(16px+env(safe-area-inset-bottom))]'
    : 'absolute top-3 left-3 z-20 max-h-[calc(100%-24px)] w-[360px] rounded-xl border border-solid border-line';
  const shows = (node: string) => ({ onMouseEnter: () => look(node), onMouseLeave: () => look(null), onFocus: () => look(node), onBlur: () => look(null) });
  return (
    <div
      role="dialog"
      aria-labelledby="where-title"
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.stopPropagation();
        onClose();
      }}
      className={`pointer-events-auto box-border overflow-y-auto bg-white p-4 font-sans text-ink shadow-[0_12px_32px_rgba(23,28,27,.18)] ${box}`}
    >
      <h2 id="where-title" className="m-0 mb-3 text-base leading-6 font-semibold">
        Where does {tool} go?
      </h2>
      <div className="flex flex-col gap-2">
        {onNew && (
          <button ref={first} type="button" className={`${option} font-semibold`} onClick={onNew}>
            Start a new workflow
          </button>
        )}
        {places.map((place, index) => (
          <button key={`${place.node} ${place.handle}`} ref={!onNew && index === 0 ? first : undefined} type="button" className={option} onClick={() => onPlace(place)} {...shows(place.node)}>
            {place.label}
          </button>
        ))}
      </div>
      <button type="button" className={`m-0 mt-3 min-h-11 cursor-pointer border-0 bg-transparent p-0 font-sans text-sm font-semibold text-action-dark underline underline-offset-3 ${focusRing}`} onClick={onClose}>
        Cancel
      </button>
    </div>
  );
}
