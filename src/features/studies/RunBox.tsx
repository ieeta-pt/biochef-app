import { useState } from 'react';
import { Link } from 'react-router-dom';
import { stepsInOrder } from '../../core/approvals';
import type { ApprovedWorkflow } from '../../core/approvals';
import { NOT_CHECKED } from '../../core/approvals';
import { bar, changing, refusalReason, started, STILL, runText, runTone, why, whatHappened } from '../../core/runs';
import type { Latest, Piece, RefusalCheck, RunTone } from '../../core/runs';
import { cancelRun } from '../../services/runs';
import { Button, linkAsButton } from '../../ui/Button';
import { Dialog } from '../../ui/Dialog';
import { toast } from '../../ui/Toasts';
import { WrongLine } from './parts';
import { wrongOf } from './again';
import type { Wrong } from './again';

export const RUN_TONES: Record<RunTone, string> = { ok: 'text-ok', wait: 'text-warn', bad: 'text-bad', off: 'text-muted' };
const PIECE: Record<Piece, string> = { done: 'bg-ok', now: 'bg-warn', failed: 'bg-bad', todo: 'bg-line-soft' };

export const joinsIn = (canvas: unknown) => ((canvas as { nodes?: { type?: string }[] } | null)?.nodes ?? []).some((n) => n.type === 'combineNode');
export const stepsOf = (workflow: unknown) => stepsInOrder(workflow as ApprovedWorkflow);

// The words of a run in a node, with the reason when it is checked.
export function runWords(run: Latest, check: RefusalCheck | undefined, offline: boolean): { text: string; reason: string | null; todo: string; again: boolean } {
  const text = runText(run.task, offline);
  if (run.task.state === 'refused' && check !== 'signed') {
    return { text, reason: check === 'not checked' ? NOT_CHECKED : `Refused, but the answer is not signed by ${run.task.node}.`, todo: '', again: true };
  }
  const known = why(run.task, refusalReason(run.task));
  return { text, reason: known?.text ?? null, todo: known?.todo ?? '', again: known?.again ?? ['canceled', 'partial_delivered'].includes(run.task.state) };
}

// A piece for each step, and the block that joins in the editor. Without the step, it only says it runs.
export function Bar({ run, steps, joins }: { run: Latest; steps: number; joins: boolean }) {
  const pieces = bar(run.task, steps, joins);
  if (!pieces) return <span aria-hidden="true" className="block h-1 w-full animate-pulse rounded-full bg-tint-strong" />;
  return (
    <span aria-hidden="true" className="flex w-full gap-0.5">
      {pieces.map((piece, i) => <span key={i} className={`h-1 min-w-2 flex-1 rounded-full ${PIECE[piece]}`} />)}
    </span>
  );
}

type Mark = 'done' | 'now' | 'failed' | 'stopped' | 'todo';
function StepMark({ mark }: { mark: Mark }) {
  const look = { done: 'border-ok bg-ok', now: 'border-ok bg-white border-[3px]', failed: 'border-bad bg-bad', stopped: 'border-muted bg-muted', todo: 'border-line bg-white' }[mark];
  return <span aria-hidden="true" className={`box-border size-4 shrink-0 rounded-full border-2 border-solid ${look}`} />;
}

// The name of the block that joins, when the canvas has one.
const joinName = (canvas: unknown) => {
  const node = ((canvas as { nodes?: { type?: string; data?: { label?: unknown } }[] } | null)?.nodes ?? []).find((n) => n.type === 'combineNode');
  return node ? (typeof node.data?.label === 'string' ? node.data.label : 'The block that joins') : null;
};

const ago = (since: string, now: number) => {
  const minutes = Math.max(0, Math.round((now - Date.parse(since)) / 60_000));
  return minutes < 1 ? 'less than a minute' : minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
};

// The chosen run, beside the grid: its steps, how long it has been on the one it is on, why it stopped,
// and what the person can do.
export function RunDetail({ run, check, offline, workflow, canvas, studyId, digest, open, onChanged, titled = true }: {
  run: Latest;
  // Without its own title when the panel is titled by the run.
  titled?: boolean;
  check: RefusalCheck | undefined;
  offline: boolean;
  workflow: unknown;
  canvas: unknown;
  studyId: string;
  digest: string;
  // Whether the node would take it now: it still approves it, and the study goes on.
  open: boolean;
  onChanged: () => void;
}) {
  const [asking, setAsking] = useState(false);
  const [wrong, setWrong] = useState<Wrong | null>(null);
  const [busy, setBusy] = useState(false);
  const { job, task } = run;
  const words = runWords(run, check, offline);
  const steps = stepsOf(workflow);
  const joins = joinName(canvas);
  // Each step by the name it has on the canvas it was shared with.
  const labels = new Map(((canvas as { nodes?: { id: string; data?: { label?: unknown } }[] } | null)?.nodes ?? []).flatMap((n) => (typeof n.data?.label === 'string' ? [[n.id, n.data.label] as const] : [])));
  const at = task.step?.number;
  const past = ['partial_delivered', 'barrier_1', 'withheld'].includes(task.state);
  // Without the step from the node, nothing is said of any once it may have started.
  const unsaid = !past && at === undefined && (started(task) || task.state === 'canceled');
  // This node has nothing more to do with it, though others may still run it.
  const over = !changing(job) || !STILL.has(task.state);
  const again = over && words.again && open;
  const delivered = task.state === 'partial_delivered';
  // It does not say to run it again where that cannot be done.
  const todo = words.again && !open ? '' : words.todo;
  const copy = async () => {
    const text = whatHappened(job, task, words.text, words.reason);
    try {
      await navigator.clipboard.writeText(text);
      toast({ title: 'Copied what happened', body: `Paste it where you talk to the manager of ${task.node}.` });
    } catch {
      toast({ title: 'It was not copied', body: text, kind: 'error' });
    }
  };
  const cancel = async () => {
    setBusy(true);
    try {
      await cancelRun(job.job_id);
      setAsking(false);
      onChanged();
    } catch (error) {
      setWrong(wrongOf(error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section aria-label="The run" className={`flex flex-col gap-3 narrow:pb-20 ${titled ? 'mt-4 border-0 border-t border-solid border-line-soft pt-3' : 'mt-3'}`}>
      <div>
        {titled && <p className={`m-0 font-semibold ${RUN_TONES[runTone(task)]}`}>{words.text}</p>}
        <p className="m-0 text-[13px] leading-[18px] text-muted">Sent on {new Date(job.submitted_at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' })} UTC</p>
      </div>
      {steps.length > 0 && (
        <ol className="m-0 flex list-none flex-col p-0 text-[15px] leading-[22px]">
          {steps.map((step, i) => {
            const n = i + 1;
            const here = ({ failed: 'failed', running: 'now', canceled: 'stopped' } as Record<string, Mark>)[task.state] ?? 'todo';
            const mark: Mark = past || (at !== undefined && n < at) ? 'done' : at === n ? here : 'todo';
            const said = { done: 'Done', failed: 'Stopped with an error', now: `Running for ${ago(task.step?.since ?? '', Date.now())}`, stopped: 'Canceled', todo: unsaid ? '' : 'Not started' }[mark];
            return (
              <li key={step.id} className="flex items-center gap-3 border-0 border-b border-solid border-line-soft py-2 last:border-b-0">
                <StepMark mark={mark} />
                <span className="min-w-0 flex-1 break-words">{labels.get(step.id) ?? String(step.data?.repo ?? step.id).replace(/^biochef-plugins-/, '').replace(/@.*$/, '')}</span>
                <span className={`shrink-0 text-sm ${mark === 'failed' ? 'text-bad' : 'text-muted'}`}>{said}</span>
              </li>
            );
          })}
          {joins && (
            <li className="flex items-center gap-3 py-2">
              <StepMark mark="todo" />
              <span className="min-w-0 flex-1 break-words">{joins}</span>
              <span className="shrink-0 text-sm text-muted">in your editor</span>
            </li>
          )}
        </ol>
      )}
      {words.reason && <p className="m-0 break-words text-[15px] leading-[22px] text-soft">{words.reason}{todo && ` ${todo}.`}</p>}
      {started(task) && !words.reason?.includes('Its log stays') && <p className="m-0 text-sm leading-5 text-muted">Its log stays in {task.node}, where its manager can read it.</p>}
      {/* On a phone the buttons stay at the bottom of the screen. */}
      <div className="flex flex-wrap gap-2 empty:hidden narrow:fixed narrow:inset-x-0 narrow:bottom-0 narrow:z-50 narrow:flex-nowrap narrow:border-0 narrow:border-t narrow:border-solid narrow:border-line-soft narrow:bg-white narrow:px-3 narrow:py-3 narrow:[&>*]:min-h-12 narrow:[&>*]:flex-1">
        {/* What came is what the person looks for first, and why nothing did when the node held it back. */}
        {(delivered || task.state === 'withheld') && (
          <Link to={`/studies/${encodeURIComponent(studyId)}/results`} state={{ result: digest }} className={linkAsButton('primary')}>
            {delivered ? 'See the results' : 'See why'}
          </Link>
        )}
        {again && (
          <Link to={`/studies/${encodeURIComponent(studyId)}/run/${encodeURIComponent(digest)}`} state={{ only: task.node }} className={linkAsButton(delivered ? 'secondary' : 'primary')}>
            Run again in {task.node}
          </Link>
        )}
        {(task.state === 'failed' || task.state === 'refused' || task.state === 'withheld') && <Button onClick={() => void copy()}>Copy what happened</Button>}
        {/* The coordinator lists only the runs this person sent, and only they can cancel one. It is offered
            in a node that still has something to do, though it stops the run in every node. */}
        {!over && <Button onClick={() => setAsking(true)}>Cancel this run</Button>}
      </div>
      <WrongLine wrong={wrong} />
      <Dialog
        open={asking}
        onOpenChange={setAsking}
        title="Cancel this run?"
        description="Each node stops the next time it checks in. What already arrived stays."
        actions={
          <>
            <Button onClick={() => setAsking(false)}>Keep it running</Button>
            <Button variant="danger" busy={busy} onClick={() => void cancel()}>Cancel the run</Button>
          </>
        }
      />
    </section>
  );
}
