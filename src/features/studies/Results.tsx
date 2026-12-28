import { ArrowLeft } from 'lucide-react';
import { useEffect, useMemo, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { byName, UNNAMED } from '../../core/approvals';
import { columnsOf, combine, type ColumnUse, type CombineKind, type Sent } from '../../core/combine';
import { checkPartial, LOCKED, NO_KEYS, withheldWords, type Checked, type Partial } from '../../core/partial';
import { fileNameOf, kindOf, typesOf } from '../../core/result';
import { dayOf, fromWords, keptWords, listed, missingWords, notLeft, outputsOf, resultRuns, type FromNode, type Output } from '../../core/results';
import { whatHappened, type Task } from '../../core/runs';
import { download } from '../../services/files';
import { sendToBuilder } from '../../services/forBuilder';
import { currentKeys, openResult } from '../../services/keys';
import { session, whenSignedOut } from '../../services/login/login';
import { readPartials } from '../../services/results';
import type { ReadList } from '../../services/siteList';
import type { StoredWorkflow } from '../../services/studies';
import { Button, linkAsButton } from '../../ui/Button';
import { focusRing } from '../../ui/focus';
import { JoinColumns, JoinedResult } from '../../ui/JoinParts';
import { ResultView } from '../../ui/ResultView';
import { Spinner } from '../../ui/Spinner';
import { Tabs } from '../../ui/Tabs';
import { toast } from '../../ui/Toasts';
import { markOpened } from './opened';
import { problemText, takesRuns, type Study } from './study';

// What was opened stays in memory, for as long as the page is open, and never on the disk of the browser.
const opened = new Map<string, Promise<Checked>>();
const partials = new Map<string, ReturnType<typeof readPartials>>();
whenSignedOut(() => {
  opened.clear();
  partials.clear();
});
const keyOf = (from: FromNode) => `${from.job.job_id}/${from.node}`;

function partialsOf(jobId: string) {
  const found = partials.get(jobId) ?? readPartials(jobId);
  partials.set(jobId, found);
  found.catch(() => partials.delete(jobId));
  return found;
}

export const NOT_THERE = (node: string) => `${node}'s result is not at the coordinator any more.`;

function openFrom(from: FromNode, study: Study, list: ReadList): Promise<Checked> {
  const key = keyOf(from);
  const known = opened.get(key);
  if (known) return known;
  const checking = (async (): Promise<Checked> => {
    const newest = (all: Partial[]) => all.filter((p) => p.node === from.node).sort((a, b) => b.attempt - a.attempt)[0];
    // What a run has grows as its nodes send: a node not there yet is asked for again.
    let sent = newest(await partialsOf(from.job.job_id));
    if (!sent) {
      partials.delete(from.job.job_id);
      sent = newest(await partialsOf(from.job.job_id));
    }
    if (!sent) return { problem: NOT_THERE(from.node) };
    const digest = study.view?.versions.find((v) => v.version === from.job.study_version)?.digest ?? '';
    const run = { request_id: from.job.request_id, study_digest: digest, workflow_digest: from.job.workflow_digest };
    const found = await checkPartial(sent, run, { nodes: list.list.nodes, expired: list.expired }, openResult);
    if ('problem' in found && found.problem === LOCKED && !(await currentKeys())) return { problem: NO_KEYS };
    return found;
  })();
  opened.set(key, checking);
  // What did not open is tried again, as once the person brings their keys or there is a new list.
  checking.then((found) => 'problem' in found && opened.delete(key), () => opened.delete(key));
  return checking;
}

// `from` is what each node sent, `held` what it held back since, and `newest` when the run of the last of them was sent.
type Row = { stored: StoredWorkflow; name: string; version: number; from: FromNode[]; held: FromNode[]; asked: Map<string, Task>; newest: string };

const bySent = (a: { submitted_at: string }, b: { submitted_at: string }) => Date.parse(a.submitted_at) - Date.parse(b.submitted_at);

const placesOf = (list: ReadList) => new Map(list.list.nodes.map((n, at) => [n.node, at]));

// A row for each workflow with an answer from at least one node, the newest first.
function rowsOf(study: Study, list: ReadList): Row[] {
  const places = placesOf(list);
  const inOrder = (all: Map<string, FromNode>) => [...all.values()].sort((a, b) => (places.get(a.node) ?? 99) - (places.get(b.node) ?? 99));
  const jobs = study.runs?.jobs ?? [];
  const all = study.view?.workflows ?? [];
  const named = byName(all.map((stored) => ({ stored })));
  return all
    .flatMap((stored): Row[] => {
      const runs = resultRuns(jobs, stored.digest);
      const from = inOrder(runs.sent);
      const held = inOrder(runs.held);
      if (!from.length && !held.length) return [];
      const mine = jobs.filter((j) => j.workflow_digest === stored.digest).sort(bySent);
      const asked = new Map<string, Task>();
      for (const job of mine) for (const task of job.tasks) asked.set(task.node, task);
      const name = stored.about?.name ?? UNNAMED;
      const version = named.find((group) => group.name === name)?.versionOf({ stored }) ?? 1;
      const newest = (from.length ? from : held).map((f) => f.job).sort(bySent).pop()!.submitted_at;
      return [{ stored, name, version, from, held, asked, newest }];
    })
    .sort((a, b) => Date.parse(b.newest) - Date.parse(a.newest));
}

function rowWords(row: Row): { said: string; tag: string; tone: string } {
  if (row.from.length) return { said: `${dayOf(row.newest)}, from ${listed(row.from.map((f) => f.node))}`, tag: 'Ready', tone: 'bg-ok-bg text-ok' };
  const held = listed(row.held.map((f) => f.node));
  return { said: `${dayOf(row.newest)}, held back by ${held}`, tag: `Held back by ${held}`, tone: 'bg-bad-bg text-bad' };
}

// Which result is open. On a phone it lives in the history entry, so the back button of the phone
// closes it, and the address stays the same. The panel of a run opens this page on its result.
type Place = { result: string; fromList?: boolean };
const placeOf = (state: unknown): Place | null => {
  const place = state as { result?: unknown } | null;
  return typeof place?.result === 'string' ? (place as Place) : null;
};

export function Results({ study, list, narrow }: { study: Study; list: ReadList; narrow: boolean }) {
  const rows = useMemo(() => rowsOf(study, list), [study, list]);
  const navigate = useNavigate();
  const location = useLocation();
  const place = placeOf(location.state);
  const [pickedHere, setPickedHere] = useState<string | null>(null);
  const picked = narrow ? place?.result : (pickedHere ?? place?.result);
  const pick = (result: string) => (narrow ? navigate(location.pathname, { state: { result, fromList: true } satisfies Place }) : setPickedHere(result));
  const back = () => {
    const digest = picked;
    if (place?.fromList) navigate(-1);
    else navigate(location.pathname, { replace: true, state: null });
    // Focus goes back to the card that opened it.
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-result="${CSS.escape(digest ?? '')}"]`)?.focus());
  };
  if (study.runs === null) return <p className="m-0 text-soft">The runs did not come, because the coordinator did not answer. Try again in a moment.</p>;
  if (!rows.length) return <p className="m-0 text-soft">No results yet. What the workflows send back from the nodes comes here.</p>;
  const chosen = rows.find((r) => r.stored.digest === picked) ?? (narrow ? undefined : rows[0]);
  return (
    <div className="flex items-start gap-5 narrow:flex-col">
      <ul aria-label="Results" className="m-0 flex w-80 shrink-0 list-none flex-col gap-2 p-0 narrow:w-full">
        {rows.map((row) => {
          const words = rowWords(row);
          const on = row === chosen;
          return (
            <li key={row.stored.digest}>
              <button
                type="button"
                aria-current={on || undefined}
                data-result={row.stored.digest}
                onClick={() => pick(row.stored.digest)}
                className={`box-border flex w-full cursor-pointer flex-col items-start gap-1 rounded-xl border border-solid px-4 py-3 text-left font-sans ${on ? 'border-brand bg-tint' : 'border-line bg-white hover:bg-hover'} ${focusRing}`}
              >
                <span className="text-[15px] leading-[22px] font-semibold break-words text-ink">
                  {row.name}, version {row.version}
                </span>
                <span className="text-[13px] leading-[18px] text-soft">{words.said}</span>
                <span className={`mt-1 rounded-md px-2 py-0.5 text-[13px] leading-[18px] font-medium ${words.tone}`}>{words.tag}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {chosen && (
        <ResultPanel key={chosen.stored.digest} row={chosen} study={study} list={list} phone={narrow} onBack={back} />
      )}
    </div>
  );
}

// The text of a file, or null for bytes, read once for each, with a number that tells it from the others.
const texts = new WeakMap<Uint8Array, { text: string | null; number: number }>();
let numbered = 0;
function readFile(bytes: Uint8Array): { text: string | null; number: number } {
  const known = texts.get(bytes);
  if (known) return known;
  let text: string | null = null;
  try {
    if (!bytes.includes(0)) text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    // Not text.
  }
  const read = { text, number: ++numbered };
  texts.set(bytes, read);
  return read;
}

// What was opened, by run and node. The same map stays while nothing in it changed, so a new read of
// the study does not join everything again.
type Opened = Map<string, Checked>;
const sameAs = (a: Checked | undefined, b: Checked) => a === b || (a !== undefined && 'problem' in a && 'problem' in b && a.problem === b.problem);
const keepSame = (last: Opened | null, next: Opened) => (last && last.size === next.size && [...next].every(([key, found]) => sameAs(last.get(key), found)) ? last : next);

function ResultPanel({ row: read, study, list, phone, onBack }: { row: Row; study: Study; list: ReadList; phone: boolean; onBack: () => void }) {
  // What is shown is of one read of the study. A newer one takes its place once all of it is opened,
  // so the words and the numbers always go together.
  const [shown, setShown] = useState<{ row: Row; checked: Opened } | null>(null);
  const { row, checked } = shown ?? { row: read, checked: null };
  useEffect(() => {
    let live = true;
    void Promise.all([...read.from, ...read.held].map(async (f) => [keyOf(f), await openFrom(f, study, list).catch((error: unknown): Checked => ({ problem: problemText(error) }))] as const)).then((entries) => {
      if (!live) return;
      const found = new Map(entries);
      setShown((last) => ({ row: read, checked: keepSame(last?.checked ?? null, found) }));
      const sub = session()?.person.sub;
      if (sub)
        for (const f of read.from) {
          const c = found.get(keyOf(f));
          if (c && 'files' in c) markOpened(sub, f.job.job_id);
        }
    });
    return () => {
      live = false;
    };
  }, [read, study, list]);
  const outputs = useMemo(() => outputsOf(row.stored.workflow, row.stored.about?.canvas), [row.stored]);
  const places = placesOf(list);
  const nodes = [...row.asked.keys()].sort((a, b) => (places.get(a) ?? 99) - (places.get(b) ?? 99));
  const openedFrom = row.from.filter((f) => {
    const c = checked?.get(keyOf(f));
    return c !== undefined && 'files' in c;
  });
  const heading = `${row.name}, version ${row.version}`;
  const closeOnEscape = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    onBack();
  };

  return (
    <section
      aria-label={heading}
      {...(phone ? { role: 'dialog', 'aria-modal': true, onKeyDown: closeOnEscape } : {})}
      className="box-border flex min-w-0 flex-1 flex-col gap-4 rounded-xl border border-solid border-line bg-white p-5 narrow:fixed narrow:inset-0 narrow:z-40 narrow:overflow-auto narrow:rounded-none narrow:border-0 narrow:p-4 narrow:pb-28"
    >
      <div className="flex items-start gap-2">
        {phone && (
          <button type="button" autoFocus aria-label="Back to the results" onClick={onBack} className={`m-0 -ml-2 inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-[10px] border-0 bg-transparent text-ink ${focusRing}`}>
            <ArrowLeft aria-hidden="true" size={22} />
          </button>
        )}
        <div className={`flex min-w-0 flex-col gap-0.5 ${phone ? 'pt-2' : ''}`}>
          <h2 className="m-0 text-[17px] leading-6 font-semibold break-words">{heading}</h2>
          {openedFrom.length > 0 && <p className="m-0 text-[13px] leading-[18px] text-soft">{fromWords(openedFrom)} Opened with your key in this browser.</p>}
        </div>
      </div>
      {!checked ? (
        <Spinner label="Checking and opening what the nodes sent" />
      ) : (
        <>
          <Problems row={row} checked={checked} />
          <Held row={row} checked={checked} study={study} />
          {/* With nothing opened, what is above says why, and there is nothing to join. */}
          {openedFrom.length > 0 &&
            outputs.map((output) => <OutputResult key={output.file} output={output} several={outputs.length > 1} row={row} nodes={nodes} checked={checked} places={places} phone={phone} />)}
          <NotLeft row={row} checked={checked} outputs={outputs} />
          {openedFrom.length > 0 && <p className="m-0 text-[13px] leading-[18px] text-muted">{keptWords(openedFrom)}</p>}
        </>
      )}
    </section>
  );
}

// What did not open and why, said once for all the nodes it is the same for.
function Problems({ row, checked }: { row: Row; checked: Opened }) {
  const failed = new Map<string, string[]>();
  for (const f of [...row.from, ...row.held]) {
    const c = checked.get(keyOf(f));
    if (c && 'problem' in c) failed.set(c.problem, [...new Set([...(failed.get(c.problem) ?? []), f.node])]);
  }
  if (!failed.size) return null;
  return (
    <div role="alert" className="flex flex-col items-start gap-2 rounded-lg bg-bad-bg p-3 text-sm leading-5 text-bad">
      <ul className="m-0 flex list-none flex-col gap-1 p-0">
        {[...failed].map(([problem, nodes]) => (
          <li key={problem}>
            <span className="font-semibold">{listed(nodes)}:</span> {problem}
          </li>
        ))}
      </ul>
      {failed.has(NO_KEYS) && <Link to="/account" className={`rounded-sm font-medium text-action-dark underline underline-offset-3 ${focusRing}`}>Open your account</Link>}
    </div>
  );
}

// A node that held back what it had, why, and what the person can do.
function Held({ row, checked, study }: { row: Row; checked: Opened; study: Study }) {
  const navigate = useNavigate();
  const held = row.held.flatMap((f) => {
    const c = checked.get(keyOf(f));
    return c && 'withheld' in c ? [{ from: f, words: withheldWords(c.withheld, f.node), before: row.from.find((other) => other.node === f.node) }] : [];
  });
  if (!held.length) return null;
  const approvals = study.approvals?.find((a) => a.stored.digest === row.stored.digest);
  const takes = (node: string) => approvals !== undefined && takesRuns(study, approvals, node);
  const copy = async (from: FromNode, text: string) => {
    const said = whatHappened(from.job, from.task, `Held back by ${from.node}`, text);
    try {
      await navigator.clipboard.writeText(said);
      toast({ title: 'Copied what happened', body: `Paste it where you talk to the manager of ${from.node}.` });
    } catch {
      toast({ title: 'It was not copied', body: said, kind: 'error' });
    }
  };
  return (
    <>
      {held.map(({ from, words, before }) => (
        <div key={from.node} className="flex flex-col gap-2 rounded-lg border border-solid border-line-soft p-3">
          <p className="m-0 text-[15px] leading-[22px] font-semibold text-bad">Held back by {from.node}</p>
          <p className="m-0 text-sm leading-5 text-soft">
            {words.text}
            {before && ` The result here from ${from.node} is of an earlier run, sent on ${dayOf(before.job.submitted_at)}.`}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {words.action === 'change' && (
              <Button
                onClick={() => {
                  sendToBuilder({ name: row.stored.about?.name ?? UNNAMED, drawing: row.stored.about?.canvas ?? null, workflow: row.stored.workflow, digest: row.stored.digest });
                  navigate('/build');
                }}
              >
                Change the workflow
              </Button>
            )}
            {words.action === 'write' && <Button onClick={() => void copy(from, words.text)}>Copy what happened</Button>}
            {words.action === 'again' && takes(from.node) && (
              <Link
                to={`/studies/${encodeURIComponent(study.summary.study_id)}/run/${encodeURIComponent(row.stored.digest)}`}
                state={{ only: from.node }}
                className={linkAsButton('primary')}
              >
                Run again in {from.node}
              </Link>
            )}
            {words.action === 'ask' && <p className="m-0 text-sm leading-5 text-ink">{words.todo}{study.facts.proposerName ? `, ${study.facts.proposerName}` : ''}.</p>}
            {words.action === 'write' && <span className="text-[13px] leading-[18px] text-muted">{words.todo}</span>}
          </div>
        </div>
      ))}
    </>
  );
}

function NotLeft({ row, checked, outputs }: { row: Row; checked: Opened; outputs: Output[] }) {
  const lines = row.from.flatMap((f) => {
    const c = checked.get(keyOf(f));
    if (!c || !('files' in c)) return [];
    const missing = outputs.filter((o) => !c.files.some((file) => file.name === o.file)).length;
    return missing ? [notLeft(missing, outputs.length, f.node)] : [];
  });
  return lines.map((line) => (
    <p key={line} className="m-0 text-sm leading-5 text-warn">
      {line}
    </p>
  ));
}

const BELOW: Record<CombineKind | 'none', string> = {
  sum: 'Each node sent its own table. Your editor added them up.',
  mean: 'Each node sent its own table. Your editor took their mean.',
  side: 'Each node sent its own result. Your editor put them side by side.',
  none: 'Each node sent its own result.',
};

type Saved = { kind?: CombineKind; columns?: Record<string, ColumnUse> };
const savedKey = (digest: string, file: string) => `biochef.results.join.${digest}.${file}`;
function readSaved(digest: string, file: string): Saved {
  try {
    return JSON.parse(localStorage.getItem(savedKey(digest, file)) ?? '{}') as Saved;
  } catch {
    return {};
  }
}

// One result of the workflow: what each node sent of it, and what the block that joins makes of them.
function OutputResult({ output, several, row, nodes, checked, places, phone }: { output: Output; several: boolean; row: Row; nodes: string[]; checked: Opened; places: Map<string, number>; phone: boolean }) {
  const digest = row.stored.digest;
  const [saved, setSaved] = useState<Saved>(() => readSaved(digest, output.file));
  const [left, setLeft] = useState<string[]>([]);
  const [showColumns, setShowColumns] = useState(false);
  // Joining calls Node A only A in its columns: the colour goes with both names.
  const marks = Object.fromEntries(nodes.flatMap((n) => [[n, places.get(n) ?? 0] as const, [n.replace(/^Node /, ''), places.get(n) ?? 0] as const]));

  const fileOf = (node: string) => {
    const from = row.from.find((f) => f.node === node);
    const c = from && checked.get(keyOf(from));
    return c && 'files' in c ? c.files.find((f) => f.name === output.file) : undefined;
  };
  const why = (node: string): string => {
    const from = row.from.find((f) => f.node === node);
    if (!from) return row.held.some((f) => f.node === node) ? `${node} held it back.` : missingWords(node, row.asked.get(node));
    const c = checked.get(keyOf(from));
    if (c && 'problem' in c) return `${node}'s result was not opened.`;
    return `${output.name} did not leave ${node}.`;
  };
  // What each node sent. It is joined again when any file is another one, and not at each read of the
  // study: a node that ran again can send another number of the same length.
  const files = nodes.map((node) => {
    const bytes = fileOf(node)?.bytes;
    return bytes ? readFile(bytes) : undefined;
  });
  const sent = useMemo(
    () => nodes.map((node, at): Sent => (!files[at] ? { name: node } : files[at].text === null ? { name: node, binary: true } : { name: node, text: files[at].text })),
    [nodes.map((node, at) => `${node}\t${files[at]?.number ?? ''}`).join('\n')], // eslint-disable-line react-hooks/exhaustive-deps
  );
  // A node left out comes in once it sends its result.
  const leaveOut = useMemo(() => left.filter((node) => sent.some((s) => s.name === node && s.text === undefined && !s.binary)), [left, sent]);
  const join = output.join;
  const kind = saved.kind ?? join?.kind ?? 'sum';
  const uses = saved.columns ?? join?.columns ?? {};
  const combined = useMemo(() => (join ? combine(kind, sent, uses, leaveOut, 'How it joins') : null), [join, kind, sent, uses, leaveOut]);
  const keep = (next: Saved) => {
    setSaved(next);
    try {
      localStorage.setItem(savedKey(digest, output.file), JSON.stringify(next));
    } catch {
      // Without storage it lasts as long as the page.
    }
  };
  const columns = useMemo(() => (join ? columnsOf(kind, sent.filter((s) => s.text !== undefined), uses) : []), [join, kind, sent, uses]);
  // With one result on the page, saving it stays at the bottom of a phone. With more, each has its own.
  const atBottom = phone && !several;

  const perNode = nodes.flatMap((node, at) => {
    const file = fileOf(node);
    if (!file) return [];
    const text = files[at]?.text ?? null;
    const types = text === null ? [] : typesOf(text);
    const extension = types.includes('JSON') ? '.json' : '.txt';
    return [
      {
        value: node,
        label: node,
        panel: (
          <ResultView
            name={`${output.name} from ${node}`}
            kind={kindOf(types, text !== null)}
            text={text}
            bytes={file.bytes.length}
            type=""
            choose={phone}
            atBottom={atBottom}
            onSave={() => download(fileNameOf(`${output.name} ${node}`, null, extension), file.bytes.slice() as Uint8Array<ArrayBuffer>, extension === '.json' ? 'application/json' : 'text/plain')}
          />
        ),
      },
    ];
  });

  const joined = combined && (
    <div className="flex flex-col gap-3">
      {'missing' in combined && (
        <>
          <p className="m-0 text-sm leading-5 text-ink">{combined.missing.map(why).join(' ')}</p>
          <div>
            <Button variant="primary" onClick={() => setLeft(combined.missing)}>{combined.only}</Button>
          </div>
        </>
      )}
      {'refused' in combined && (
        <>
          <p className="m-0 text-sm leading-5 font-semibold text-bad">{combined.refused}</p>
          {combined.side && kind !== 'side' && (
            <div>
              <Button onClick={() => keep({ ...saved, kind: 'side' })}>Keep side by side instead</Button>
            </div>
          )}
        </>
      )}
      {'file' in combined && (
        <>
          {leaveOut.length > 0 && <p className="m-0 text-sm leading-5 text-soft">{leaveOut.map(why).join(' ')}</p>}
          <JoinedResult
            name={output.name}
            combined={combined}
            marks={marks}
            choose={phone}
            atBottom={atBottom}
            onSave={() => {
              const reasons = leaveOut.map(why).join(' ');
              download(fileNameOf(output.name, null, '.txt'), reasons ? `${reasons}\n${combined.file}` : combined.file, 'text/plain');
            }}
          />
          <p className="m-0 text-sm leading-5 text-soft">{BELOW[kind]}</p>
        </>
      )}
      <div className="flex flex-col gap-2">
        <button
          type="button"
          aria-expanded={showColumns}
          onClick={() => setShowColumns(!showColumns)}
          className={`m-0 self-start cursor-pointer rounded-sm border-0 bg-transparent p-0 font-sans text-sm leading-5 font-medium text-action-dark underline underline-offset-3 ${focusRing}`}
        >
          How it joins
        </button>
        {showColumns && (
          <JoinColumns
            id={`${digest.slice(7, 19)}-${output.file}`}
            kind={kind}
            columns={columns}
            onUse={(key, use) => keep({ ...saved, columns: { ...uses, [key]: use } })}
            empty="What the nodes sent has no columns to choose."
          />
        )}
      </div>
    </div>
  );

  return (
    <section aria-label={output.name} className="flex flex-col gap-3">
      {several && <h3 className="m-0 text-[15px] leading-[22px] font-semibold">{output.name}</h3>}
      {join ? (
        <ResultTabs tabs={[{ value: ' joined', label: 'Joined', panel: joined }, ...perNode]} label={`${output.name}, joined and from each node`} />
      ) : perNode.length === 0 ? (
        <p className="m-0 text-sm leading-5 text-soft">{nodes.map(why).join(' ')}</p>
      ) : (
        <>
          {perNode.length === 1 ? perNode[0].panel : <ResultTabs tabs={perNode} label={`${output.name} from each node`} />}
          <p className="m-0 text-sm leading-5 text-soft">{BELOW.none}</p>
        </>
      )}
      {!join && nodes.some((n) => !fileOf(n)) && perNode.length > 0 && <p className="m-0 text-sm leading-5 text-soft">{nodes.filter((n) => !fileOf(n)).map(why).join(' ')}</p>}
    </section>
  );
}

function ResultTabs({ tabs, label }: { tabs: { value: string; label: string; panel: ReactNode }[]; label: string }) {
  const [value, setValue] = useState(tabs[0].value);
  return <Tabs label={label} value={value} onValueChange={setValue} tabs={tabs} />;
}
