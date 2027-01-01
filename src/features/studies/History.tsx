import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { KEPT_DAYS } from '../../core/results';
import { dayWords, inWeeks } from '../../core/studyHistory';
import type { Happened, Kind } from '../../core/studyHistory';
import type { ReadList } from '../../services/siteList';
import { Card } from '../../ui/Card';
import { focusRing } from '../../ui/focus';
import { Spinner } from '../../ui/Spinner';
import { loadPast } from './past';
import type { Told } from './past';
import { Changes } from './SignVersion';
import { studyPath } from './StudiesPage';
import { problemText } from './study';
import type { Study } from './study';

const KINDS: { kind: Kind; label: string; many: string; none: string; tone: string }[] = [
  { kind: 'version', label: 'Version', many: 'Versions', none: 'No versions yet.', tone: 'text-muted' },
  { kind: 'approval', label: 'Approval', many: 'Approvals', none: 'No node has decided anything yet.', tone: 'text-ok' },
  { kind: 'run', label: 'Run', many: 'Runs', none: 'You have no runs here.', tone: 'text-vcf' },
  { kind: 'results', label: 'Results', many: 'Results', none: 'No results here.', tone: 'text-action-dark' },
];

// Whole weeks are open, the newest first, until there are this many things to read.
const OPEN = 8;

const link = `m-0 inline-flex min-h-7 cursor-pointer items-center rounded-sm border-0 bg-transparent p-0 font-sans text-sm leading-5 font-medium text-action-dark underline underline-offset-3 hover:text-deep narrow:min-h-11 ${focusRing}`;

function Row({ event, id }: { event: Happened; id: string }) {
  const [open, setOpen] = useState(false);
  const { label, tone } = KINDS.find((k) => k.kind === event.kind)!;
  return (
    <li className="border-0 border-b border-solid border-line-soft py-2">
      <div className="grid grid-cols-[84px_minmax(0,1fr)_auto] items-center gap-x-3 narrow:grid-cols-1">
        <span className={`text-[13px] leading-[18px] ${event.bad ? 'text-bad' : tone}`}>{label}</span>
        <span className="py-1 text-sm leading-5 [overflow-wrap:anywhere] narrow:py-0">{event.text}</span>
        <span className="narrow:empty:hidden">
          {event.changes && (
            <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={link}>
              {open ? 'Hide what changed' : 'What changed'}
            </button>
          )}
          {event.compare && <Link to={studyPath(id, 'members')} state={{ compare: event.compare }} className={link}>What changed</Link>}
          {event.result && <Link to={studyPath(id, 'results')} state={{ result: event.result }} className={link}>See them</Link>}
        </span>
      </div>
      {open && event.changes && (
        <div className="py-2 pl-24 narrow:pl-0">
          <Changes changes={event.changes} />
        </div>
      )}
    </li>
  );
}

const events = (n: number) => `${n} ${n === 1 ? 'event' : 'events'}`;
const chip = (on: boolean) =>
  `m-0 min-h-11 cursor-pointer rounded-full border border-solid px-3.5 font-sans text-sm leading-5 ${on ? 'border-action bg-tint-strong font-semibold text-deep' : 'border-line bg-white text-ink hover:bg-hover'} ${focusRing}`;

// What happened in the study, by date. Each week before the newest ones is closed until it is asked for.
export function History({ study, list }: { study: Study; list: ReadList }) {
  const [told, setTold] = useState<Told | null>(null);
  const [kind, setKind] = useState<Kind | null>(null);
  // How many weeks the person opened, in each choice.
  const [more, setMore] = useState(0);
  useEffect(() => {
    let live = true;
    loadPast(study, list).then(
      (next) => live && setTold(next),
      (error: unknown) => live && setTold({ events: [], missing: [problemText(error)] }),
    );
    return () => {
      live = false;
    };
  }, [study, list]);
  if (!study.view) return <p className="m-0 text-soft">What happened in the study shows here once you are in it.</p>;
  if (!told) return <Spinner label="Reading what happened" />;

  const now = new Date();
  const shown = told.events.filter((e) => kind === null || e.kind === kind);
  const weeks = inWeeks(shown, now);
  let read = 0;
  const first = weeks.findIndex((week) => (read += week.count) >= OPEN);
  const open = Math.max(more, first === -1 ? weeks.length : first + 1);
  const choose = (next: Kind | null) => {
    setKind(next);
    setMore(0);
  };
  return (
    <Card>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 className="m-0 text-[17px] leading-6 font-semibold">History</h2>
        {shown.length > 0 && <span className="text-[13px] leading-[18px] text-muted">{events(shown.length)} since {dayWords(shown.at(-1)!.at, now)}</span>}
      </div>
      <div role="group" aria-label="What to show" className="mt-3 flex flex-wrap gap-2">
        <button type="button" aria-pressed={kind === null} onClick={() => choose(null)} className={chip(kind === null)}>All</button>
        {KINDS.map((k) => (
          <button key={k.kind} type="button" aria-pressed={kind === k.kind} onClick={() => choose(k.kind)} className={chip(kind === k.kind)}>{k.many}</button>
        ))}
      </div>
      {told.missing.length > 0 && (
        <ul className="m-0 mt-3 flex list-none flex-col gap-1 rounded-lg bg-warn-bg px-3 py-2.5 text-sm leading-5 text-warn">
          {told.missing.map((line) => <li key={line}>{line}</li>)}
        </ul>
      )}
      {shown.length === 0 && <p className="m-0 mt-4 text-sm leading-5 text-soft">{KINDS.find((k) => k.kind === kind)?.none}</p>}
      {weeks.slice(0, open).flatMap((week) => week.days).map((day) => (
        <section key={day.day} aria-label={day.label} className="mt-4">
          <h3 className="m-0 text-sm leading-5 font-semibold">{day.label}</h3>
          <ul className="m-0 mt-1 list-none p-0">
            {day.events.map((event) => <Row key={event.id} event={event} id={study.summary.study_id} />)}
          </ul>
        </section>
      ))}
      {open < weeks.length && (
        <div role="group" aria-label="Earlier" className="mt-4 flex flex-wrap items-center gap-2">
          <span aria-hidden="true" className="mr-1 text-sm leading-5 text-soft">Earlier</span>
          {weeks.slice(open).map((week, at) => (
            <button key={week.key} type="button" onClick={() => setMore(open + at + 1)} className={chip(false)}>
              {week.label} <span className="text-muted">{events(week.count)}</span>
            </button>
          ))}
        </div>
      )}
      {kind !== 'version' && kind !== 'approval' && study.runs !== undefined && (
        <p className="m-0 mt-4 text-[13px] leading-[18px] text-muted">The runs and results here are only yours. The coordinator keeps each for {KEPT_DAYS} days after it ends.</p>
      )}
    </Card>
  );
}
