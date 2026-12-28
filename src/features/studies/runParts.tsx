import { ArrowLeft, ArrowRight, Check as Tick, Ellipsis, X } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Check, Mark } from '../../core/beforeRun';
import { Button } from '../../ui/Button';
import { focusRing } from '../../ui/focus';

export const card = 'box-border rounded-[14px] border border-solid border-line-soft bg-white px-[18px] py-4 narrow:rounded-none narrow:border-0 narrow:p-0';
export const heading = 'm-0 text-base leading-6 font-semibold';

const MARKS: Record<Mark, { icon: ReactNode; colour: string; said: string }> = {
  ok: { icon: <Tick aria-hidden="true" size={12} strokeWidth={3} />, colour: 'bg-ok-bg text-ok', said: 'Passed' },
  warn: { icon: <b aria-hidden="true" className="text-xs leading-none">!</b>, colour: 'bg-warn-bg text-warn', said: 'Warning' },
  wait: { icon: <Ellipsis aria-hidden="true" size={12} strokeWidth={3} />, colour: 'bg-line-soft text-soft', said: 'Not checked here' },
  no: { icon: <X aria-hidden="true" size={12} strokeWidth={3} />, colour: 'bg-bad-bg text-bad', said: 'Stops the run' },
};

// One line of "Before it runs", with what can be done about it.
export function CheckLine({ check, act }: { check: Check; act?: ReactNode }) {
  const mark = MARKS[check.mark];
  return (
    <li className="grid grid-cols-[22px_minmax(0,1fr)] gap-x-2.5 border-0 border-t border-solid border-line-soft py-2.5 text-[15px] leading-[22px]">
      <span className={`mt-px flex size-5 items-center justify-center rounded-full ${mark.colour}`}>{mark.icon}</span>
      <span className="min-w-0 break-words">
        <span className="sr-only">{mark.said}: </span>
        {check.text}
        {act && <span className="mt-1 flex">{act}</span>}
      </span>
    </li>
  );
}

// The blocks one after the other, with the one that joins in the editor at the end.
export function Chain({ steps }: { steps: { id: string; name: string; kind: 'data' | 'step' | 'join' }[] }) {
  const look = { data: 'border-[#c9d2f1] bg-[#eef1fb]', step: 'border-line bg-white', join: 'border-[#a9e8dc] bg-tint' };
  return (
    <ol aria-label="The steps, in order" className="m-0 flex list-none flex-wrap items-center gap-x-2 gap-y-2 p-0">
      {steps.map((step, index) => (
        <li key={step.id} className="flex items-center gap-2">
          {index > 0 && <ArrowRight aria-hidden="true" size={14} className="text-muted" />}
          <span className={`box-border inline-flex min-h-8 items-center rounded-lg border border-solid px-3 text-sm leading-5 break-words ${look[step.kind]}`}>{step.name}</span>
        </li>
      ))}
    </ol>
  );
}

// A place where it runs, as a card to choose.
export function Place({ name, group, checked, onChange, title, sub }: { name: string; group: string; checked: boolean; onChange: () => void; title: string; sub: string }) {
  return (
    <label className="box-border flex min-h-11 cursor-pointer items-start gap-2.5 rounded-xl border border-solid border-line px-3.5 py-3 has-checked:border-action has-checked:bg-tint has-checked:shadow-[inset_0_0_0_1px_var(--color-action)] has-focus-visible:outline-2 has-focus-visible:outline-action">
      <input type="radio" name={group} value={name} checked={checked} onChange={onChange} className="mt-1 size-4 shrink-0 accent-action" />
      <span className="flex min-w-0 flex-col">
        <b className="text-[15px] leading-[22px] font-semibold break-words">{title}</b>
        <span className="text-[13px] leading-[18px] break-words text-soft">{sub}</span>
      </span>
    </label>
  );
}

// The page: the title, and two columns that become one on a phone, with the button that sends
// always in view at the bottom.
export function RunShell({ title, sub, back, narrow, left, right, foot }: { title: string; sub: string; back: { label: string; go: () => void }; narrow: boolean; left: ReactNode; right: ReactNode; foot: ReactNode }) {
  if (narrow) {
    return (
      <main className="box-border flex min-h-[var(--page-height,100dvh)] flex-col bg-white font-sans text-[15px] leading-[22px] text-ink">
        <header className="flex items-center gap-1 border-0 border-b border-solid border-line-soft px-1 py-2">
          <button type="button" aria-label={back.label} onClick={back.go} className={`m-0 inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-[10px] border-0 bg-transparent text-ink ${focusRing}`}>
            <ArrowLeft aria-hidden="true" size={22} />
          </button>
          <div className="min-w-0">
            <h1 className="m-0 text-lg leading-6 font-semibold break-words">{title}</h1>
            <p className="m-0 text-[13px] leading-[18px] text-muted">{sub}</p>
          </div>
        </header>
        <div className="flex flex-1 flex-col gap-6 px-4 pt-4 pb-6">
          {left}
          {right}
        </div>
        {foot && <div className="sticky bottom-0 flex flex-col gap-2 border-0 border-t border-solid border-line-soft bg-white px-4 pt-3 pb-[calc(12px+env(safe-area-inset-bottom))] [&_button]:min-h-12 [&_button]:w-full [&_button]:text-base">{foot}</div>}
      </main>
    );
  }
  return (
    <main className="box-border min-h-[var(--page-height,100vh)] bg-white font-sans text-[15px] leading-[22px] text-ink">
      <div className="mx-auto box-border max-w-[1280px] px-10 pt-7 pb-8">
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 max-w-[80ch]">
            <h1 className="m-0 text-[30px] leading-[38px] font-semibold break-words">{title}</h1>
            <p className="m-0 mt-1 text-[15px] leading-[22px] text-soft">{sub}</p>
          </div>
          <Button onClick={back.go}>{back.label}</Button>
        </header>
        <div className="mt-6 grid grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] items-start gap-5">
          <div className="flex min-w-0 flex-col gap-5">{left}</div>
          <div className="flex min-w-0 flex-col gap-5">
            {right}
          </div>
        </div>
      </div>
    </main>
  );
}
