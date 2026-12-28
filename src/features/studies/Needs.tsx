import { Dialog } from '@base-ui/react/dialog';
import { Inbox, X } from 'lucide-react';
import { useState } from 'react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { goingWords, ringOf } from '../../core/needs';
import type { Going, Need } from '../../core/needs';
import { PHRASES } from '../../services/login/login';
import { readAgain } from '../../services/studiesFeed';
import { Button } from '../../ui/Button';
import { focusRing } from '../../ui/focus';
import { Spinner } from '../../ui/Spinner';
import { SIGN_IN_AGAIN } from './again';
import { loadPeople } from './people';
import type { Asking } from './people';
import { Confirm } from './StudyPeople';
import type { NeedsState } from './useNeeds';

const clock = (at: Date) => at.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
// "Today at 10:43", "Yesterday at 17:05", "8 Jan at 09:10".
export function whenText(iso: string | null, now = new Date()): string {
  if (!iso) return '';
  const at = new Date(iso);
  const dayOf = (d: Date) => d.toDateString();
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (dayOf(at) === dayOf(now)) return `Today at ${clock(at)}`;
  if (dayOf(at) === dayOf(yesterday)) return `Yesterday at ${clock(at)}`;
  return `${at.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} at ${clock(at)}`;
}

const closeButton = `m-0 inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-[10px] border-0 bg-transparent p-0 text-soft hover:bg-line-soft hover:text-ink ${focusRing}`;
const linkButton = `inline-flex min-h-11 items-center justify-center rounded-lg px-4 text-[15px] font-semibold no-underline ${focusRing}`;

// Beside the bar on a wide screen, and the whole screen on a phone.
function Panel({ open, onOpenChange, title, phone, children, label }: { open: boolean; onOpenChange: (open: boolean) => void; title: string; phone: boolean; children: ReactNode; label: string }) {
  return (
    <Dialog.Root open={open} onOpenChange={(next) => onOpenChange(next)}>
      <Dialog.Portal>
        {!phone && <Dialog.Backdrop className="fixed inset-0 z-40" />}
        <Dialog.Popup
          aria-label={label}
          className={`fixed z-50 box-border flex flex-col overflow-y-auto bg-white font-sans text-[15px] leading-[22px] text-ink outline-none ${
            phone
              ? 'inset-0'
              : 'top-4 bottom-4 left-[calc(var(--bar-width)+8px)] w-[420px] max-w-[calc(100vw-var(--bar-width)-16px)] rounded-xl border border-solid border-line shadow-[0_12px_32px_rgba(23,28,27,.16)]'
          }`}
        >
          <div className="sticky top-0 z-10 flex items-center gap-2 border-0 border-b border-solid border-line-soft bg-white py-2 pr-2 pl-[18px]">
            <Dialog.Title className="m-0 min-w-0 flex-1 text-[17px] leading-6 font-semibold">{title}</Dialog.Title>
            <Dialog.Close aria-label="Close" className={closeButton}>
              <X aria-hidden="true" size={20} />
            </Dialog.Close>
          </div>
          {children}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

// Confirming a person is done in the notice, with the same check as in People.
function ConfirmHere({ studyId, digest, done }: { studyId: string; digest: string; done: () => void }) {
  const [person, setPerson] = useState<Asking | null | 'reading' | 'gone'>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const read = async () => {
    setPerson('reading');
    setProblem(null);
    try {
      const people = await loadPeople(studyId);
      setPerson(people.asking.find((a) => a.request.digest === digest) ?? 'gone');
    } catch (error) {
      setPerson(null);
      setProblem(error instanceof Error ? error.message : String(error));
    }
  };
  if (person === null)
    return (
      <div className="flex flex-col gap-2">
        <span>
          <Button onClick={() => void read()}>Compare their key code</Button>
        </span>
        {problem && <p role="alert" className="m-0 text-sm font-semibold text-bad">{problem}</p>}
      </div>
    );
  if (person === 'reading') return <Spinner label="Reading who accepted" />;
  if (person === 'gone') return <p className="m-0 text-sm text-soft">They were confirmed or refused already.</p>;
  return <Confirm person={person} id={studyId} done={done} />;
}

function NeedItem({ need, seen, see, close }: { need: Need; seen: boolean; see: (need: Need) => void; close: () => void }) {
  const dot = need.acts ? 'bg-warn-dot' : seen ? 'bg-faint' : 'bg-action';
  const open = () => {
    see(need);
    close();
  };
  return (
    <li className="grid grid-cols-[8px_minmax(0,1fr)] gap-x-3 border-0 border-b border-solid border-line-soft px-[18px] py-3.5">
      <span aria-hidden="true" className={`mt-[7px] size-2 rounded-full ${dot}`} />
      <article className="flex min-w-0 flex-col gap-1.5">
        <h3 className="m-0 text-[15px] leading-[22px] font-semibold break-words">
          <Link to={need.to} state={need.state} onClick={open} className={`rounded-sm text-ink underline-offset-3 hover:underline ${focusRing}`}>
            {need.title}
          </Link>
        </h3>
        <p className="m-0 text-[13px] leading-[18px] text-muted">{[need.study, whenText(need.at)].filter(Boolean).join(' · ')}</p>
        <p className="m-0 text-sm leading-5 break-words text-soft">{need.text}</p>
        {need.again && (
          <span className="mt-1">
            <Link to={need.again.to} state={{ only: need.again.node }} onClick={open} className={`${linkButton} bg-action text-white`}>
              Run again in {need.again.node}
            </Link>
          </span>
        )}
        {need.confirm && need.studyId && (
          <ConfirmHere
            studyId={need.studyId}
            digest={need.confirm.digest}
            done={() => {
              see(need);
              readAgain();
            }}
          />
        )}
      </article>
    </li>
  );
}

export function NeedsList({ state, close }: { state: NeedsState; close: () => void }) {
  return (
    <div className="flex flex-col">
      {state.signedOut && (
        <div className="flex flex-col gap-2 border-0 border-b border-solid border-line-soft bg-warn-bg px-[18px] py-3">
          <p role="status" className="m-0 text-sm leading-5 text-warn">{PHRASES.ended}</p>
          <span>
            <Button onClick={SIGN_IN_AGAIN.go}>{SIGN_IN_AGAIN.label}</Button>
          </span>
        </div>
      )}
      {!state.signedOut && state.problem && <p role="status" className="m-0 border-0 border-b border-solid border-line-soft bg-warn-bg px-[18px] py-3 text-sm leading-5 text-warn">{state.problem}</p>}
      {state.needs.length === 0 ? (
        <p className="m-0 px-[18px] py-4 text-soft">Nothing needs you now. What comes from your studies shows here.</p>
      ) : (
        <ul className="m-0 list-none p-0">
          {state.needs.map((need) => <NeedItem key={need.id} need={need} seen={state.seen.has(need.id)} see={state.see} close={close} />)}
        </ul>
      )}
    </div>
  );
}

export function RunningList({ going, close }: { going: Going[]; close: () => void }) {
  return (
    <ul className="m-0 list-none p-0">
      {going.map((run) => (
        <li key={run.jobId} className="flex flex-col gap-2 border-0 border-b border-solid border-line-soft px-[18px] py-3.5">
          <div>
            <h3 className="m-0 text-[15px] leading-[22px] font-semibold break-words">{run.workflow}</h3>
            <p className="m-0 text-[13px] leading-[18px] text-muted">In {run.study}, started {whenText(run.at).replace(/^Today at/, 'at').replace(/^Yesterday at/, 'yesterday at')}</p>
          </div>
          <ul className="m-0 flex list-none flex-col gap-1 p-0">
            {run.nodes.map((n) => (
              <li key={n.node} className="flex flex-wrap justify-between gap-x-3 text-sm leading-5">
                <span className="font-semibold">{n.node}</span>
                <span className="text-soft">{goingWords(n)}</span>
              </li>
            ))}
          </ul>
          <span>
            <Link to={`/studies/${encodeURIComponent(run.studyId)}`} onClick={close} className={`rounded-sm text-sm font-medium text-action-dark underline underline-offset-3 ${focusRing}`}>
              Open the study
            </Link>
          </span>
        </li>
      ))}
    </ul>
  );
}

// The ring fills as the nodes of the runs finish.
export function Ring({ done, of }: { done: number; of: number }) {
  const length = 2 * Math.PI * 8;
  const part = of ? (done / of) * length : 0;
  return (
    <svg aria-hidden="true" width="22" height="22" viewBox="0 0 22 22">
      <circle cx="11" cy="11" r="8" fill="none" className="stroke-line" strokeWidth="3" />
      <circle cx="11" cy="11" r="8" fill="none" className="stroke-action" strokeWidth="3" strokeLinecap="round" strokeDasharray={`${part} ${length}`} transform="rotate(-90 11 11)" />
    </svg>
  );
}

export const needsLabel = (count: number) => (count ? `Needs you, ${count} waiting` : 'Needs you');

// The two items of the bar, and what each opens.
export function NeedsItems({ state, phone, look }: { state: NeedsState; phone: boolean; look: (here: boolean) => { item: string; pill: string } }) {
  const [open, setOpen] = useState<'needs' | 'running' | null>(null);
  const ring = ringOf(state.going);
  const close = () => setOpen(null);
  const badge = state.count > 0 && (
    <span aria-hidden="true" className="absolute -top-1 -right-1 inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-bad px-1 text-[11px] leading-none font-semibold text-white">
      {state.count}
    </span>
  );
  return (
    <>
      <button type="button" aria-label={needsLabel(state.count)} aria-expanded={open === 'needs'} onClick={() => setOpen('needs')} className={`${look(open === 'needs').item} m-0 cursor-pointer border-0 bg-transparent`}>
        <span className={`${look(open === 'needs').pill} relative`}>
          <Inbox aria-hidden="true" size={20} strokeWidth={1.8} />
          {badge}
        </span>
        <span>Needs you</span>
      </button>
      {state.going.length > 0 && (
        <button type="button" aria-label={ring.label} aria-expanded={open === 'running'} onClick={() => setOpen('running')} className={`${look(open === 'running').item} m-0 cursor-pointer border-0 bg-transparent`}>
          <span className={look(open === 'running').pill}>
            <Ring done={ring.done} of={ring.of} />
          </span>
          <span>Running</span>
        </button>
      )}
      <Panel open={open === 'needs'} onOpenChange={(next) => setOpen(next ? 'needs' : null)} title="Needs you" label="Needs you" phone={phone}>
        <NeedsList state={state} close={close} />
      </Panel>
      <Panel open={open === 'running'} onOpenChange={(next) => setOpen(next ? 'running' : null)} title="Running" label="Running" phone={phone}>
        <RunningList going={state.going} close={close} />
      </Panel>
    </>
  );
}
