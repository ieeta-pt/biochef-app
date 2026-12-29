import { useEffect, useId, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { UNNAMED } from '../../core/approvals';
import type { Job } from '../../core/runs';
import { daysBefore, END_WORDS, endedToast, endedWords, endOf, endProblem, endsWords, endWords, leaveWords, letFinish, stopMine, stopThem } from '../../core/studyEnd';
import { ended } from '../../core/studyNews';
import { NotFound, refused } from '../../services/http';
import { session } from '../../services/login/login';
import { studies } from '../../services/studies';
import type { StudyEnd } from '../../services/studies';
import { Button } from '../../ui/Button';
import { Card } from '../../ui/Card';
import { focusRing } from '../../ui/focus';
import { toast } from '../../ui/Toasts';
import { wrongOf } from './again';
import type { Wrong } from './again';
import { NoKeys, runsGoing, sendEnd, signEnd, stopRuns, unopened } from './ending';
import { WrongLine } from './parts';
import { latest, studyName } from './study';
import type { Study } from './study';

const option = 'flex cursor-pointer items-start gap-2.5 rounded-[10px] border border-solid border-line px-3.5 py-2.5 has-checked:border-action has-checked:bg-tint has-focus-visible:outline-2 has-focus-visible:outline-action';
// On a phone the question stays on the page, in one column, with its buttons under the text.
const buttons = 'flex flex-wrap items-center gap-3 narrow:flex-col narrow:items-stretch narrow:[&>button]:min-h-12';
const title = 'm-0 mb-2 text-[17px] leading-6 font-semibold';
const text = 'm-0 text-[15px] leading-[22px] text-soft';

function Radio({ name, checked, onChange, label }: { name: string; checked: boolean; onChange: () => void; label: string }) {
  return (
    <label className={option}>
      <input type="radio" name={name} checked={checked} onChange={onChange} className="mt-1 accent-action" />
      <span className="text-[15px] leading-[22px] font-semibold break-words">{label}</span>
    </label>
  );
}

// A question asked in place takes the focus, and gives it back to its button when it closes.
function useQuestion() {
  const [asking, setAsking] = useState(false);
  const question = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const before = useRef(false);
  useEffect(() => {
    if (asking) question.current?.focus();
    else if (before.current) opener.current?.focus();
    before.current = asking;
  }, [asking]);
  return { asking, setAsking, question, opener };
}
const asked = 'mt-4 flex flex-col gap-4 outline-none';

const workflowName = (study: Study) => (job: Job) => study.view?.workflows.find((w) => w.digest === job.workflow_digest)?.about?.name ?? UNNAMED;

// Whoever created the study ends it now, or on a day before the one in its version.
export function EndStudy({ study, onEnded }: { study: Study; onEnded: () => void }) {
  const version = latest(study.view);
  const { asking, setAsking, question, opener } = useQuestion();
  const [picked, setDay] = useState<string | null>(null);
  const [stop, setStop] = useState(false);
  const [busy, setBusy] = useState(false);
  const [wrong, setWrong] = useState<Wrong | null>(null);
  const [noKeys, setNoKeys] = useState(false);
  const [left, setLeft] = useState<string[]>([]);
  // What was signed is sent again as it is: the registry takes the same document twice.
  const signed = useRef<StudyEnd | null>(null);
  // The end this page sent holds from then on, without waiting for the study to be read again.
  const [sent, setSent] = useState<string | null>(null);
  const dayId = useId();
  if (!version) return null;
  const held = study.facts.endsAt ?? version.study_version.ends_at;
  const endsAt = sent !== null && Date.parse(sent) < Date.parse(held) ? sent : held;
  const going = runsGoing(study.runs?.jobs);
  const notStopped = left.map((line) => <p key={line} role="alert" className="m-0 mt-2 text-sm leading-5 font-semibold break-words text-bad">{line}</p>);

  if (ended({ endsAt }, new Date())) {
    const stopNow = async () => {
      setBusy(true);
      setLeft(await stopRuns(going, workflowName(study)));
      setBusy(false);
      onEnded();
    };
    return (
      <Card>
        <h2 className={title}>The study ended</h2>
        <p className={text}>{endedWords(endsAt)}</p>
        {notStopped}
        {/* The end went even when its answer was lost, or a run did not stop: they can still be stopped. */}
        {going.length > 0 && (
          <div className={`mt-4 ${buttons}`}>
            <Button busy={busy} onClick={() => void stopNow()}>{stopMine(going.length)}</Button>
          </div>
        )}
      </Card>
    );
  }
  const days = daysBefore(endsAt, new Date());
  const day = days ? picked : null;
  const problem = endProblem(day, endsAt, new Date());
  const change = (next: () => void) => {
    signed.current = null;
    setWrong(null);
    setNoKeys(false);
    next();
  };

  const end = async () => {
    setBusy(true);
    setWrong(null);
    setNoKeys(false);
    try {
      const now = new Date();
      signed.current ??= await signEnd(study, endOf(day, now), now);
      await sendEnd(study.summary.study_id, signed.current);
      setSent(signed.current.ends_at);
      signed.current = null;
      // Only once the end is in the registry: a run stopped before that could not be sent again.
      const failed = stop && day === null ? await stopRuns(going, workflowName(study)) : [];
      setLeft(failed);
      setAsking(false);
      setDay(null);
      toast({ ...endedToast(day), kind: failed.length ? 'error' : 'info' });
      onEnded();
    } catch (error) {
      // A refusal is signed again on the next try, because the same bytes would be refused again.
      if (refused(error)) signed.current = null;
      if (error instanceof NoKeys) setNoKeys(true);
      setWrong(wrongOf(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <h2 className={title}>End the study</h2>
      <p className={text}>{endsWords(endsAt)}</p>
      {notStopped}
      {!asking && (
        <div className={`mt-4 ${buttons}`}>
          <Button ref={opener} variant="danger" onClick={() => setAsking(true)}>End the study</Button>
        </div>
      )}
      {asking && (
        <div ref={question} tabIndex={-1} className={asked} role="group" aria-label="End the study">
          {days && <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
            <legend className="mb-2 p-0 text-sm leading-5 font-semibold">When it ends</legend>
            <Radio name="end-when" checked={day === null} onChange={() => change(() => setDay(null))} label="End it now" />
            <Radio name="end-when" checked={day !== null} onChange={() => change(() => setDay(''))} label="On an earlier day" />
            {day !== null && (
              <div className="flex flex-col gap-1.5 pl-1">
                <label htmlFor={dayId} className="text-[13px] leading-[18px] font-semibold text-soft">The last day it runs</label>
                <input
                  id={dayId}
                  type="date"
                  value={day}
                  min={days.min}
                  max={days.max}
                  onChange={(e) => change(() => setDay(e.target.value))}
                  className={`box-border min-h-11 max-w-[220px] rounded-lg border border-solid border-line px-3 font-sans text-[15px] narrow:text-base ${focusRing}`}
                />
                {/* Said once: as the reason the day was not taken, when it is later. */}
                {problem !== END_WORDS.later && <span className="text-[13px] leading-[18px] text-muted">{END_WORDS.later}</span>}
              </div>
            )}
            {day !== null && day !== '' && problem && <p role="alert" className="m-0 text-sm leading-5 font-semibold text-bad">{problem}</p>}
          </fieldset>}
          {/* On a later day they have time to finish. */}
          {going.length > 0 && day === null && (
            <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
              <legend className="mb-2 p-0 text-sm leading-5 font-semibold">{going.length === 1 ? 'You have a run going' : `You have ${going.length} runs going`}</legend>
              <Radio name="end-runs" checked={!stop} onChange={() => setStop(false)} label={letFinish(going.length)} />
              <Radio name="end-runs" checked={stop} onChange={() => setStop(true)} label={stopThem(going.length)} />
            </fieldset>
          )}
          <ul className="m-0 flex list-disc flex-col gap-1 pl-5 text-[15px] leading-[22px] text-soft">
            {endWords(day).map((line) => <li key={line}>{line}</li>)}
          </ul>
          <WrongLine wrong={wrong} />
          {noKeys && <p className="m-0"><Link to="/account" className={`rounded-sm font-medium text-action-dark underline underline-offset-3 ${focusRing}`}>Open your account</Link></p>}
          <div className={buttons}>
            <Button variant="danger" busy={busy} disabled={problem !== null || day === ''} onClick={() => void end()}>
              {wrong && signed.current ? 'Try again' : 'End the study'}
            </Button>
            <Button onClick={() => change(() => { setAsking(false); setDay(null); })}>Keep the study open</Button>
          </div>
        </div>
      )}
    </Card>
  );
}

// The other members leave. Whoever created it ends it instead.
export function LeaveStudy({ study }: { study: Study }) {
  const navigate = useNavigate();
  const { asking, setAsking, question, opener } = useQuestion();
  const [busy, setBusy] = useState(false);
  const [wrong, setWrong] = useState<Wrong | null>(null);
  const words = leaveWords(unopened(study.runs?.jobs, session()?.person.sub), runsGoing(study.runs?.jobs).length);
  const over = ended(study.facts, new Date());
  const leave = async () => {
    setBusy(true);
    setWrong(null);
    try {
      await studies.leave(study.summary.study_id);
    } catch (error) {
      // Left already, in another tab.
      if (!(error instanceof NotFound)) {
        setWrong(wrongOf(error));
        setBusy(false);
        return;
      }
    }
    toast({ title: `You left ${studyName(study.summary)}`, body: 'Whoever created it sees that you left.' });
    navigate('/studies');
  };
  return (
    <Card>
      <h2 className={title}>Leave the study</h2>
      <p className={text}>{over && study.facts.endsAt ? endedWords(study.facts.endsAt) : 'You stop getting its results and notices.'}</p>
      {!asking && (
        <div className={`mt-4 ${buttons}`}>
          <Button ref={opener} variant="danger" onClick={() => setAsking(true)}>Leave the study</Button>
        </div>
      )}
      {asking && (
        <div ref={question} tabIndex={-1} className={asked} role="group" aria-label="Leave the study">
          <ul className="m-0 flex list-disc flex-col gap-1 pl-5 text-[15px] leading-[22px] text-soft">
            {words.map((line) => <li key={line}>{line}</li>)}
          </ul>
          <WrongLine wrong={wrong} />
          <div className={buttons}>
            <Button variant="danger" busy={busy} onClick={() => void leave()}>Leave</Button>
            <Button onClick={() => { setAsking(false); setWrong(null); }}>Stay in the study</Button>
          </div>
        </div>
      )}
    </Card>
  );
}
