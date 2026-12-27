import { ArrowLeft } from 'lucide-react';
import type { ReactNode } from 'react';
import { focusRing } from '../../ui/focus';
import { TypeTag } from '../../ui/TypeTag';

// What the panels of a block share: a head with its tabs, rows of what it is, and a foot.

const rowStyle = 'grid grid-cols-[96px_1fr] gap-3 border-0 border-b border-solid border-line-soft py-2.5 text-sm leading-5';

export const textOf = (value: unknown): string | null => {
  if (typeof value !== 'object' || value === null || !('kind' in value)) return null;
  const data = value as { kind: string; data: unknown };
  return data.kind === 'text' && typeof data.data === 'string' ? data.data : null;
};

export const bytesOf = (value: unknown): number => {
  const text = textOf(value);
  if (text !== null) return new TextEncoder().encode(text).length;
  const data = (value as { data?: unknown } | undefined)?.data;
  return data instanceof Uint8Array ? data.length : 0;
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
