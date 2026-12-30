import { ArrowLeft, Play } from 'lucide-react';
import type { ReactNode } from 'react';
import { workflows } from '../../core/workflow/graph';
import type { Canvas } from '../../core/workflow/types';
import { Button } from '../../ui/Button';
import { focusRing } from '../../ui/focus';
import { TypeTag } from '../../ui/TypeTag';

// What the panels of a block share: a head with its tabs, rows of what it is, and a foot.

// On a phone the panel takes the whole screen: an arrow back, and in it what the frame around the
// workflow does on a big screen.
export interface PhonePanel {
  back: () => void;
  run: (members: string[]) => void;
  stop: () => void;
  // The workflow that runs now.
  running: string[] | null;
}

const rowStyle = 'grid grid-cols-[96px_1fr] gap-3 border-0 border-b border-solid border-line-soft py-2.5 text-sm leading-5';

export const textOf = (value: unknown): string | null => {
  if (typeof value !== 'object' || value === null || !('kind' in value)) return null;
  const data = value as { kind: string; data: unknown };
  return data.kind === 'text' && typeof data.data === 'string' ? data.data : null;
};

export function Row({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className={rowStyle}>
      <span className="text-muted">{name}</span>
      <span className="min-w-0 break-words text-ink">{children}</span>
    </div>
  );
}

export function Types({ types }: { types: string[] }) {
  return <span className="inline-flex flex-wrap gap-1">{types.length ? types.map((type) => <TypeTag key={type} type={type} />) : 'Not known'}</span>;
}

export function Back({ back }: { back: () => void }) {
  return (
    <button type="button" autoFocus aria-label="Back to the canvas" onClick={back} className={`m-0 -ml-3 inline-flex size-12 shrink-0 cursor-pointer items-center justify-center rounded-lg border-0 bg-transparent text-ink hover:bg-hover ${focusRing}`}>
      <ArrowLeft aria-hidden="true" size={20} />
    </button>
  );
}

export function Head({ kind, name, meta, back, children }: { kind: string; name: string; meta: string; back?: () => void; children: ReactNode }) {
  return (
    <>
      <div className={`flex items-start gap-1 px-5 ${back ? 'pt-2' : 'pt-5'}`}>
        {back && <Back back={back} />}
        <div className={`min-w-0 ${back ? 'pt-2' : ''}`}>
          <p className="m-0 text-xs leading-4 font-semibold text-deep">{kind}</p>
          <h2 className="m-0 mt-0.5 text-[17px] leading-6 font-semibold break-words">{name}</h2>
          {meta && <p className="m-0 text-[13px] leading-[18px] text-muted">{meta}</p>}
        </div>
      </div>
      <div className="flex-1 px-5 pt-3 pb-5">{children}</div>
    </>
  );
}

// On a phone its buttons share the width, 48 px high, above the edge of the screen.
export function Foot({ children }: { children: ReactNode }) {
  return (
    <div className="sticky bottom-0 flex gap-2 border-0 border-t border-solid border-line-soft bg-white px-5 py-4 narrow:px-3 narrow:pt-3 narrow:pb-[calc(12px+env(safe-area-inset-bottom))] narrow:[&>*]:min-h-12 narrow:[&>*]:flex-1 narrow:[&>*]:text-base">
      {children}
    </div>
  );
}

// Tests the workflow of a block, or stops it while it runs. `before` goes to where it is seen.
export function TestIt({ id, canvas, phone, before }: { id: string; canvas: Canvas; phone: PhonePanel; before: () => void }) {
  if (phone.running?.includes(id)) {
    return (
      <Button variant="danger" onClick={phone.stop}>
        Stop
      </Button>
    );
  }
  return (
    <Button
      variant="primary"
      onClick={() => {
        before();
        phone.run(workflows(canvas).find((ids) => ids.includes(id)) ?? [id]);
      }}
    >
      <Play aria-hidden="true" size={14} fill="currentColor" />
      Test it
    </Button>
  );
}

// Over a result that something changed under, in the Output of a step and of a block that joins.
export function BeforeTheChange() {
  return (
    <p role="status" className="m-0 rounded-lg bg-warn-bg px-3 py-2 text-[13px] leading-[18px] text-warn">
      This is from before you changed it. Run it again to see what it gives now.
    </p>
  );
}
