import { Dialog } from '@base-ui/react/dialog';
import { Inbox, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { goingWords, ringOf } from '../../core/needs';
import type { Going, Need, NeedKind } from '../../core/needs';
import { PHRASES } from '../../services/login/login';
import { Button, linkAsButton } from '../../ui/Button';
import { focusRing } from '../../ui/focus';
import { Spinner } from '../../ui/Spinner';
import { SIGN_IN_AGAIN, wrongOf } from './again';
import type { Wrong } from './again';
import { WrongLine } from './parts';
import { loadPeople } from './people';
import type { Asking } from './people';
import { Confirm } from './StudyPeople';
import type { NeedsState } from './useNeeds';

const clock = (at: Date) => at.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
// "today at 10:43", "yesterday at 17:05", "on 8 Jan at 09:10".
export function whenText(iso: string, now = new Date()): string {
  const at = new Date(iso);
  const dayOf = (d: Date) => d.toDateString();
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (dayOf(at) === dayOf(now)) return `today at ${clock(at)}`;
  if (dayOf(at) === dayOf(yesterday)) return `yesterday at ${clock(at)}`;
  return `on ${at.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} at ${clock(at)}`;
}
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
// Of a run, when it was sent. Of anything else, when it happened.
const whenOf = ({ at, sent }: Need) => (at === null ? null : sent ? `Sent ${whenText(at)}` : capital(whenText(at).replace(/^on /, '')));

const closeButton = `m-0 inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-[10px] border-0 bg-transparent p-0 text-soft hover:bg-line-soft hover:text-ink ${focusRing}`;

export type Panels = 'needs' | 'running' | null;
// Which of the two is open. On a phone it covers the page, and lives in the history entry, so the back
// button closes it, and coming back from where a notice led comes back to the notices.
export function usePanels(phone: boolean): [Panels, (next: Panels) => void] {
  const location = useLocation();
  const navigate = useNavigate();
  const [here, setHere] = useState<Panels>(null);
  // Going to another page, as from a toast, closes it.
  useEffect(() => setHere(null), [location.pathname]);
  if (!phone) return [here, setHere];
  const state = location.state as { bar?: unknown } | null;
  const open = state?.bar === 'needs' || state?.bar === 'running' ? state.bar : null;
  return [
    open,
    (next) => {
      if (next) navigate({ pathname: location.pathname, search: location.search }, { state: { ...state, bar: next }, replace: open !== null });
      else if (open) navigate(-1);
    },
  ];
}

// Beside the bar on a wide screen, and the whole screen on a phone.
function Panel({ open, close, title, phone, children }: { open: boolean; close: () => void; title: string; phone: boolean; children: ReactNode }) {
  return (
    <Dialog.Root open={open} onOpenChange={(next) => !next && close()}>
      <Dialog.Portal>
        {!phone && <Dialog.Backdrop className="fixed inset-0 z-40" />}
        <Dialog.Popup
          className={`fixed z-50 box-border flex flex-col overflow-y-auto bg-white font-sans text-[15px] leading-[22px] text-ink outline-none ${
            phone
              ? 'inset-0'
              : 'top-4 left-[calc(var(--bar-width)+8px)] max-h-[calc(100vh-32px)] w-[420px] max-w-[calc(100vw-var(--bar-width)-16px)] rounded-xl border border-solid border-line shadow-[0_12px_32px_rgba(23,28,27,.16)]'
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
function ConfirmHere({ studyId, digest }: { studyId: string; digest: string }) {
  const [person, setPerson] = useState<Asking | null | 'reading' | 'gone' | 'answered'>(null);
  const [wrong, setWrong] = useState<Wrong | null>(null);
  const read = async () => {
    setPerson('reading');
    setWrong(null);
    try {
      const people = await loadPeople(studyId);
      setPerson(people.asking.find((a) => a.request.digest === digest) ?? 'gone');
    } catch (error) {
      setPerson(null);
      setWrong(wrongOf(error));
    }
  };
  if (person === 'reading') return <Spinner label="Reading who accepted" />;
  if (person === 'gone') return <p className="m-0 text-sm text-soft">They were confirmed or refused already.</p>;
  // The notice goes with the next read, a moment later.
  if (person === 'answered') return <p role="status" className="m-0 text-sm text-soft">Your answer is in the study.</p>;
  if (person) return <Confirm person={person} id={studyId} done={() => setPerson('answered')} />;
  return (
    <div className="flex flex-col gap-2">
      <span>
        <Button variant="primary" onClick={() => void read()}>Compare their key code</Button>
      </span>
      <WrongLine wrong={wrong} />
    </div>
  );
}

const BAD = new Set<NeedKind>(['refused', 'failed', 'access']);

function NeedItem({ need, seen, see, close }: { need: Need; seen: boolean; see: (need: Need) => void; close: () => void }) {
  // Only what waits for the person, or can be run again, asks for attention with its button.
  const first = !need.confirm && !seen && (need.acts || need.ways.length > 1);
  const dot = need.acts ? 'bg-warn-dot' : seen ? 'bg-faint' : BAD.has(need.kind) ? 'bg-bad-dot' : 'bg-action';
  return (
    <li className="grid grid-cols-[8px_minmax(0,1fr)] gap-x-3 border-0 border-b border-solid border-line-soft px-[18px] py-3.5">
      <span aria-hidden="true" className={`mt-[7px] size-2 rounded-full ${dot}`} />
      <article className="flex min-w-0 flex-col gap-1.5">
        <h3 className="m-0 text-[15px] leading-[22px] font-semibold break-words">{need.title}</h3>
        <p className="m-0 text-[13px] leading-[18px] break-words text-muted">{[need.study, whenOf(need)].filter(Boolean).join('. ')}</p>
        <p className="m-0 text-sm leading-5 break-words text-soft">{need.text}</p>
        {need.confirm && need.studyId && <ConfirmHere studyId={need.studyId} digest={need.confirm.digest} />}
        <div className="mt-1 flex flex-wrap gap-2">
          {need.ways.map((way, i) => (
            <Link
              key={way.label}
              to={way.to}
              state={way.state}
              onClick={() => {
                see(need);
                close();
              }}
              className={linkAsButton(i === 0 && first ? 'primary' : 'secondary')}
            >
              {way.label}
            </Link>
          ))}
        </div>
      </article>
    </li>
  );
}

const line = 'm-0 border-0 border-b border-solid border-line-soft bg-warn-bg px-[18px] py-3 text-sm leading-5 text-warn';

export function NeedsList({ state, close }: { state: NeedsState; close: () => void }) {
  return (
    <div className="flex flex-col">
      {state.signedOut && (
        <div className={`flex flex-col gap-2 ${line}`}>
          <p role="status" className="m-0">{PHRASES.ended}</p>
          <span>
            <Button onClick={SIGN_IN_AGAIN.go}>{SIGN_IN_AGAIN.label}</Button>
          </span>
        </div>
      )}
      {!state.signedOut && state.problem && <p role="status" className={line}>{state.problem}</p>}
      {!state.read ? (
        !state.signedOut && !state.problem && <div className="px-[18px] py-4"><Spinner label="Reading your studies" /></div>
      ) : state.needs.length === 0 ? (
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
  // The last one can end while this is open.
  if (going.length === 0) return <p className="m-0 px-[18px] py-4 text-soft">Nothing is running now.</p>;
  return (
    <ul className="m-0 list-none p-0">
      {going.map((run) => (
        <li key={run.jobId} className="flex flex-col gap-2 border-0 border-b border-solid border-line-soft px-[18px] py-3.5">
          <div>
            <h3 className="m-0 text-[15px] leading-[22px] font-semibold break-words">{run.workflow}</h3>
            <p className="m-0 text-[13px] leading-[18px] break-words text-muted">{run.study}. Sent {whenText(run.at)}</p>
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
            <Link to={run.way.to} state={run.way.state} onClick={close} className={linkAsButton()}>
              {run.way.label}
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
      {part > 0 && <circle cx="11" cy="11" r="8" fill="none" className="stroke-action" strokeWidth="3" strokeLinecap="round" strokeDasharray={`${part} ${length}`} transform="rotate(-90 11 11)" />}
    </svg>
  );
}

export const needsLabel = (count: number) => (count ? `Needs you, ${count} waiting` : 'Needs you');
const MOST = 99;
// The number over an icon of the bar. It is said in the name of the button, so a screen reader skips it.
export const Badge = ({ count, className }: { count: number; className: string }) =>
  count > 0 ? (
    <span aria-hidden="true" className={`inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-bad-dot px-1 text-[11px] leading-none font-semibold text-white ${className}`}>
      {count > MOST ? `${MOST}+` : count}
    </span>
  ) : null;

// The two items of the bar. The second is there only while something runs.
export function NeedsItems({ state, open, onOpen, wide, look }: { state: NeedsState; open: Panels; onOpen: (panel: 'needs' | 'running') => void; wide: boolean; look: (here: boolean) => { item: string; pill: string } }) {
  const ring = ringOf(state.going);
  const item = 'm-0 cursor-pointer border-0 bg-transparent';
  return (
    <>
      <button type="button" aria-label={needsLabel(state.count)} aria-haspopup="dialog" aria-expanded={open === 'needs'} onClick={() => onOpen('needs')} className={`${look(open === 'needs').item} ${item}`}>
        <span className={`${look(open === 'needs').pill} relative`}>
          <Inbox aria-hidden="true" size={20} strokeWidth={1.8} />
          {!wide && <Badge count={state.count} className="absolute -top-1 -right-1" />}
        </span>
        <span>Needs you</span>
        {wide && <Badge count={state.count} className="ml-auto h-[22px] min-w-[22px] text-xs" />}
      </button>
      {state.going.length > 0 && (
        <button type="button" aria-label={ring.label} aria-haspopup="dialog" aria-expanded={open === 'running'} onClick={() => onOpen('running')} className={`${look(open === 'running').item} ${item}`}>
          <span className={look(open === 'running').pill}>
            <Ring done={ring.done} of={ring.of} />
          </span>
          <span>Running</span>
        </button>
      )}
    </>
  );
}

// What each of them opens. On a phone, going where a notice leads leaves the panel in its own entry of
// the history, so there is nothing to close.
export function NeedsPanels({ state, open, onOpen, phone }: { state: NeedsState; open: Panels; onOpen: (panel: Panels) => void; phone: boolean }) {
  const close = () => onOpen(null);
  const left = phone ? () => {} : close;
  return (
    <>
      <Panel open={open === 'needs'} close={close} title="Needs you" phone={phone}>
        <NeedsList state={state} close={left} />
      </Panel>
      <Panel open={open === 'running'} close={close} title="Running" phone={phone}>
        <RunningList going={state.going} close={left} />
      </Panel>
    </>
  );
}
