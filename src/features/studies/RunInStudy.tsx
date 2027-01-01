import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { stepsInOrder, UNNAMED } from '../../core/approvals';
import type { ApprovedWorkflow, Cell } from '../../core/approvals';
import { holdsUntil } from '../../core/changeover';
import { approvedText, beforeRun, datasetsFor, inputsOf, nodeReason, sendText, stops } from '../../core/beforeRun';
import type { Check, Chosen, Keys, RunFacts } from '../../core/beforeRun';
import { sentText } from '../../core/jobRequest';
import { digest as digestOf, keysNonce } from '../../core/signed';
import { nodeLetter } from '../../core/siteData';
import { names, shortDay } from '../../core/studyNews';
import { toolReference } from '../../core/workflow/file';
import type { WorkflowFile } from '../../core/workflow/file';
import { listed } from '../../core/workflow/notices';
import { heldBack, heldText } from '../../core/workflow/results';
import { drawingOf, versionsByName } from '../../core/workflow/studyForm';
import type { StudyWorkflow } from '../../core/workflow/studyForm';
import type { CanvasNode } from '../../core/workflow/types';
import { keepShared } from '../../services/inStudy';
import { currentKeys } from '../../services/keys';
import { comeBack, forgetUnsent, lastInputs, sendAgain, startSend, unsentOf } from '../../services/submitJob';
import type { Plan, Sent } from '../../services/submitJob';
import type { Unsent } from '../../services/sendStore';
import { session } from '../../services/login/login';
import { managersRead } from '../../services/managersRead';
import { catalogueTools } from '../../services/registry/catalog';
import { asShared, plainName, sharedCanvas, sharedNameProblem, shareProblem, shareWith, versionNow } from '../../services/share';
import type { Target } from '../../services/share';
import type { StoredVersion, StoredWorkflow } from '../../services/studies';
import { openWorkflow } from '../../services/openWorkflow';
import { workflowRules } from '../../services/workflowRules';
import { Badge } from '../../ui/Badge';
import type { BadgeTone } from '../../ui/Badge';
import { Button } from '../../ui/Button';
import { Dialog, DialogClose } from '../../ui/Dialog';
import { Field } from '../../ui/Field';
import { focusRing } from '../../ui/focus';
import { Input } from '../../ui/Input';
import { NodeMark } from '../../ui/NodeMark';
import { Problem } from '../../ui/Problem';
import { Spinner } from '../../ui/Spinner';
import { toast } from '../../ui/Toasts';
import { WhatManagersRead } from '../../ui/WhatManagersRead';
import { wrongOf } from './again';
import type { Wrong } from './again';
import { NotUpdated, WrongLine } from './parts';
import { card, Chain, CheckLine, heading, Place, RunShell } from './runParts';
import { datasetKey, useRunChoices } from './runKept';
import type { RunChoices } from './runKept';
import { isRead, latest, loadStudies, studyName } from './study';
import type { Study } from './study';
import { useLive } from './useLive';
import { useSites } from './useSites';
import { useWorkflowActions } from './workflowActions';

// What runs: from the builder, the workflow on the canvas; from the study, one it already has.
export type Source =
  | { kind: 'draft'; one: WorkflowFile; workflow: StudyWorkflow; name: string; target: Target; kept?: string }
  | { kind: 'study'; digest: string };

export type Catalogue = { state: 'loading' | 'ready' | 'unreachable' | 'refused'; retry: () => void };

type Props = { id: string; source: Source; catalogue: Catalogue; narrow: boolean; back: { label: string; go: () => void }; places?: ReactNode; above?: ReactNode; below?: ReactNode; whatRunsNote: string };

// Whether the keys of this browser are the ones the version has for this person.
function useKeys(version: StoredVersion | undefined): Keys {
  const [keys, setKeys] = useState<Keys>('reading');
  const digest = version?.digest;
  useEffect(() => {
    if (!version) return;
    let live = true;
    const me = version.study_version.members.find((m) => 'ls_aai_id' in m && m.ls_aai_id === session()?.person.sub);
    (async (): Promise<Keys> => {
      if (!me || !('signing_key' in me)) return 'not a member';
      const mine = await currentKeys().catch(() => null);
      if (!mine) return 'none';
      return mine.nonce === (await keysNonce(me.signing_key, me.result_key)) ? 'same' : 'other';
    })().then((state) => live && setKeys(state), () => live && setKeys('none'));
    return () => {
      live = false;
    };
    // The version changes only with its digest.
  }, [digest]);
  return keys;
}

function useAsync<T>(make: () => Promise<T> | null, deps: unknown[]): T | null {
  const [value, setValue] = useState<T | null>(null);
  useEffect(() => {
    const promise = make();
    if (!promise) return;
    let live = true;
    promise.then((next) => live && setValue(next), (error: unknown) => console.error(error));
    return () => {
      live = false;
    };
  }, deps);
  return value;
}

export const Centred = ({ children }: { children: ReactNode }) => <div className="box-border flex min-h-[var(--page-height,100dvh)] items-center justify-center p-6 font-sans text-[15px] leading-[22px] text-ink">{children}</div>;

// The drawing saved with the workflow, or the workflow itself, with each step matched to its tool in the catalogue.
async function studyCanvas(stored: StoredWorkflow): Promise<{ canvas: WorkflowFile } | { error: string }> {
  const shared = await sharedCanvas({ name: stored.about?.name ?? UNNAMED, drawing: stored.about?.canvas ?? null, workflow: stored.workflow, digest: stored.digest }, workflowRules);
  if ('error' in shared) return shared;
  const opened = await openWorkflow(shared.canvas);
  return 'canvas' in opened ? { canvas: opened.canvas } : { error: `${listed(opened.notLoaded)} did not load. Try again in a moment.` };
}

// Running again in one node, from the study: only that node is ticked, with the version of the study it
// runs with, and the datasets it had the last time, when that run was sent from this browser.
function useAgainIn(version: StoredVersion, digest: string | null, runsWith: (node: string) => number, choose: (change: (now: RunChoices) => RunChoices) => void) {
  const location = useLocation();
  const navigate = useNavigate();
  const only = (location.state as { only?: unknown } | null)?.only;
  useEffect(() => {
    if (typeof only !== 'string' || !digest) return;
    navigate(location.pathname, { replace: true, state: null });
    const others = version.study_version.nodes.map((n) => n.node).filter((node) => node !== only);
    choose((now) => ({ ...now, version: runsWith(only), unticked: others }));
    lastInputs(version.study_version.study_id, digest).then(
      (inputs) => {
        const last = inputs?.[only];
        if (last) choose((now) => ({ ...now, datasets: { ...now.datasets, ...Object.fromEntries(Object.entries(last).map(([input, dataset]) => [datasetKey(only, input), dataset])) } }));
      },
      (error: unknown) => console.warn('The datasets of the last run were not read', error),
    );
  }, [only, digest, version, choose, navigate, location.pathname]); // eslint-disable-line react-hooks/exhaustive-deps
}

// Sends what was chosen, goes on with it after LS Login, and keeps a run the coordinator did not answer.
function useSend(id: string, digest: string | null) {
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [wrong, setWrong] = useState<Wrong | null>(null);
  const [unsent, setUnsent] = useState<Unsent[]>([]);
  // A second press before the first answer sends nothing more.
  const going = useRef(false);
  const refresh = useCallback(() => {
    unsentOf(id).then((all) => setUnsent(all.filter((u) => u.digest === digest)), (error: unknown) => console.warn('The runs not sent were not read', error));
  }, [id, digest]);
  const run = useCallback(
    async (work: () => Promise<Sent | null>) => {
      if (going.current) return;
      going.current = true;
      setBusy(true);
      setWrong(null);
      try {
        const sent = await work();
        if (sent) {
          toast({ title: sentText(sent.nodes), body: 'Its runs show in the study.' });
          navigate(`/studies/${encodeURIComponent(sent.studyId)}`);
        }
      } catch (error) {
        setWrong(wrongOf(error));
      } finally {
        going.current = false;
        setBusy(false);
        refresh();
      }
    },
    [navigate, refresh],
  );
  useEffect(() => {
    refresh();
    void run(comeBack);
  }, [refresh, run]);
  return { busy, wrong, unsent, send: (plan: Plan) => run(() => startSend(plan)), again: (u: Unsent) => run(() => sendAgain(u)), forget: (u: Unsent) => forgetUnsent(u).then(refresh) };
}

const TONE: Record<string, BadgeTone> = { Approved: 'ok', 'Needs approval': 'warn', Refused: 'bad', 'Approval taken back': 'neutral', 'Not verified': 'neutral' };
const THREE_DAYS = 3 * 24 * 3600_000;

// Whether a node runs this workflow now, with the newest version of the study or with the one before it.
const takesIt = (study: Study, cells: Cell[], node: string) => {
  const cell = cells.find((c) => c.node === node);
  return cell?.state === 'approved' && (cell.on !== undefined || study.nodes.find((n) => n.node === node)?.state === 'approved');
};

export function RunInStudy(props: Props) {
  const { id, source } = props;
  const load = useCallback(() => loadStudies(id), [id]);
  const live = useLive(load);
  const study = live.data?.studies.find(isRead);
  if (!study) {
    if (live.problem) return <Centred><Problem title={live.problem} retry={live.again.go} label={live.again.label} /></Centred>;
    if (live.data) return <Centred><p className="m-0">This study is not one of yours, or it is no longer there.</p></Centred>;
    return <Centred><Spinner label="Reading the study" /></Centred>;
  }
  const version = latest(study.view);
  if (!version) return <Centred><p className="m-0">This study has no signed version yet, so nothing runs in it.</p></Centred>;
  return <Loaded {...props} study={study} version={version} live={live} key={`${id}\n${source.kind === 'study' ? source.digest : 'draft'}`} />;
}

function Loaded({ id, source, catalogue, narrow, back, places, above, below, whatRunsNote, study, version: newest, live }: Props & { study: Study; version: StoredVersion; live: ReturnType<typeof useLive<Awaited<ReturnType<typeof loadStudies>>>> }) {
  const navigate = useNavigate();
  const list = live.data!.nodes;
  const view = study.view!;

  // The workflow the nodes approve, its digest, and the canvas it is drawn from.
  const draftDigest = useAsync(() => (source.kind === 'draft' ? digestOf(source.workflow) : null), [source]);
  const digest = source.kind === 'study' ? source.digest : draftDigest;
  const stored = view.workflows.find((w) => w.digest === digest && w.study_version === newest.version);
  const fromStudy = useAsync(
    () => (source.kind === 'study' && stored && catalogue.state === 'ready' ? studyCanvas(stored) : null),
    [stored?.digest, catalogue.state],
  );
  const canvas = source.kind === 'draft' ? source.one : fromStudy && 'canvas' in fromStudy ? fromStudy.canvas : null;
  const workflow = (source.kind === 'draft' ? source.workflow : stored?.workflow) as ApprovedWorkflow | undefined;
  // Once in the study, it has the name it was shared with.
  const name = stored?.about?.name ?? (source.kind === 'draft' ? source.name : UNNAMED);
  const workflowVersion = stored ? (versionsByName(view.workflows).get(stored.digest) ?? 1) : source.kind === 'draft' ? versionNow(source.target, source.name) : 1;

  const [choices, choose] = useRunChoices(`${id}\n${digest ?? 'draft'}`);
  // Each node runs with the version of the study it approved last, and a run goes only to nodes that are
  // on the same. The one most of them are on comes chosen.
  const cells = study.approvals?.find((a) => a.stored.digest === digest)?.cells ?? [];
  const runsWith = (node: string) => cells.find((c) => c.node === node)?.on ?? newest.version;
  const able = newest.study_version.nodes.map((n) => n.node).filter((node) => takesIt(study, cells, node));
  const numbers = [...new Set(able.map(runsWith))].sort((a, b) => able.filter((n) => runsWith(n) === b).length - able.filter((n) => runsWith(n) === a).length || b - a);
  const number = numbers.includes(choices.version ?? -1) ? choices.version! : (numbers[0] ?? newest.version);
  const version = view.versions.find((v) => v.version === number) ?? newest;
  const lets = version.study_version.output_rules.types;
  useAgainIn(newest, digest, runsWith, choose);
  const sites = useSites(live.updatedAt?.getTime());
  const keys = useKeys(version);
  const actions = useWorkflowActions(study, newest, live.reload);
  const [sharing, setSharing] = useState(false);
  const sending = useSend(id, digest);

  // Each node of the study, whether it can run this workflow, and what goes to each input.
  const inputs = useMemo(() => (canvas ? inputsOf(canvas, workflowRules) : []), [canvas]);
  const inputName = (input: string) => (canvas?.nodes.find((n) => n.id === input) as CanvasNode | undefined)?.data.label ?? 'Data';
  const rows = newest.study_version.nodes.map((inNewest) => {
    const { node } = inNewest;
    const cell = cells.find((c) => c.node === node);
    const other = able.includes(node) && runsWith(node) !== number;
    const reason = other ? `Runs with version ${runsWith(node)}` : nodeReason(cell?.on ? 'approved' : (study.nodes.find((c) => c.node === node)?.state ?? 'pending'), cell?.state);
    // The data it runs on is what the version it runs with names there.
    const { datasets } = version.study_version.nodes.find((n) => n.node === node) ?? inNewest;
    const listed = list.list.nodes.find((n) => n.node === node);
    const described = datasets.map((dataset) => listed?.datasets.find((d) => d.id === dataset) ?? { id: dataset, title: dataset });
    return { node, reason, listed, described, ticked: reason === null && !choices.unticked.includes(node) };
  });
  const ticked = rows.filter((r) => r.ticked);
  const runnable = rows.filter((r) => r.reason === null);

  const datasets: RunFacts['datasets'] = ticked.flatMap((row) =>
    inputs.map(({ id: input, accepts }) => {
      const options = datasetsFor(row.described, accepts);
      const chosen = options.length === 1 ? options[0] : options.find((d) => d.id === choices.datasets[datasetKey(row.node, input)]);
      if (!chosen) return { node: row.node, input, inputName: inputName(input), missing: true as const };
      return { node: row.node, input, inputName: inputName(input), dataset: chosen.id, title: chosen.title, type: 'data_type' in chosen ? chosen.data_type : undefined, references: 'references' in chosen ? chosen.references : undefined, accepts };
    }),
  );

  const tools: RunFacts['tools'] =
    catalogue.state === 'ready' && workflow
      ? stepsInOrder(workflow).map((n) => {
          const found = catalogueTools().find((t) => toolReference(t.repo, t.digest) === n.data?.repo);
          return { name: found?.name ?? (n.data?.repo ?? n.id).split('@')[0], listed: found !== undefined };
        })
      : null;
  const ends = holdsUntil(view, version.version);
  const held = canvas ? { text: heldText(canvas, lets, workflowRules), all: heldBack(canvas, lets, workflowRules).all } : { text: null, all: false };
  const checks = beforeRun({
    tools,
    held,
    datasets,
    endsAt: ends,
    version: version.version,
    keys,
    joins: canvas?.nodes.some((n) => n.type === 'combineNode') ?? false,
    minCount: version.study_version.output_rules.min_count,
    now: new Date(),
  });

  const fix = (check: Check): ReactNode => {
    if (!check.fix) return null;
    if (check.fix.kind === 'retry') return <Button variant="link" onClick={catalogue.retry}>Try again</Button>;
    if (check.fix.kind === 'account') return <Link to="/account" className={`rounded-sm font-medium text-action-dark underline underline-offset-3 ${focusRing}`}>Open your account</Link>;
    const node = check.fix.node;
    return <Button variant="link" onClick={() => choose((now) => ({ ...now, unticked: [...now.unticked, node] }))}>Leave {node} out of this run</Button>;
  };

  const studyTitle = studyName(study.summary);
  const waiting = rows.filter((r) => r.reason === 'Needs approval').map((r) => r.node);
  const sub = narrow ? `Version ${workflowVersion}, in ${studyTitle}` : approvedText(workflowVersion, studyTitle, able, waiting);

  // What the button does, from where the workflow stands in the study.
  let action: ReactNode;
  let note: string | null = null;
  if (catalogue.state === 'ready' && source.kind === 'study' && stored && !canvas && fromStudy && 'error' in fromStudy) {
    note = fromStudy.error;
  } else if (!stored && source.kind === 'draft') {
    action = <Button variant="primary" onClick={() => setSharing(true)}>Share it and ask for approval</Button>;
    note = 'Each node decides before it runs anything. You can leave this page while they decide.';
  } else if (!stored) {
    note = 'This study does not have this workflow.';
  } else if (stored.withdrawn) {
    note = 'This workflow was taken back, so it does not run again. Share a new version of it from the builder.';
  } else if (stored.asked_at === null) {
    const ask = actions.ask(stored);
    action = ask && <Button variant="primary" onClick={ask}>Ask the nodes to approve it</Button>;
    note = ask ? 'It is in the study, and no node was asked to approve it yet.' : 'It is in the study, and no node was asked to approve it yet. Only a member can ask.';
  } else if (runnable.length === 0) {
    note = waiting.length
      ? 'Each node decides first. You can leave this page, and run it from the study once they approve it.'
      : 'No node of the study runs it now. The page of the study says what each one decided.';
  } else {
    // A node is asked only for data the study names, so one with nothing chosen gets nothing.
    const without = ticked.filter((r) => !datasets.some((d) => d.node === r.node && !('missing' in d))).map((r) => r.node);
    const blocked = stops(checks) || ticked.length === 0 || without.length > 0;
    action = (
      <>
        <Button variant="primary" disabled={blocked} busy={sending.busy} onClick={() => digest && void sending.send({ studyId: id, version: version.version, digest, nodes: ticked.map((r) => ({ node: r.node, inputs: Object.fromEntries(datasets.filter((d): d is Chosen => d.node === r.node && !('missing' in d)).map((d) => [d.input, d.dataset])) })) })}>
          {ticked.length ? sendText(ticked.map((r) => r.node)) : 'Choose a node'}
        </Button>
        {!narrow && <Button onClick={back.go}>Cancel</Button>}
      </>
    );
    note =
      ticked.length === 0
        ? 'Tick at least one node.'
        : stops(checks)
          ? 'It does not go while a line above has a cross.'
          : !canvas
            ? 'It does not go until the page has read which data each input takes.'
            : without.length
              ? `It does not go until ${names(without)} ${without.length === 1 ? 'has' : 'have'} data for this workflow.`
              : null;
  }

  const before = (
    <section aria-labelledby="before-heading" className={card}>
      <h2 id="before-heading" className={heading}>Before it runs</h2>
      <ul className="m-0 mt-2 list-none p-0">
        {checks.map((check, index) => (
          <CheckLine key={index} check={check} act={fix(check)} />
        ))}
      </ul>
      {sending.unsent.map((u) => (
        <div key={u.key} role="status" className="mt-2 flex flex-col gap-2 rounded-lg bg-warn-bg px-3 py-2.5 text-sm leading-5 text-warn">
          <p className="m-0 break-words">A run to {names(u.nodes)} was not sent, or its answer did not come back. Send it again to send the same request.</p>
          <div className="flex flex-wrap gap-2">
            <Button busy={sending.busy} onClick={() => void sending.again(u)}>Send again</Button>
            <Button onClick={() => void sending.forget(u)}>Forget it</Button>
          </div>
        </div>
      ))}
      {sending.wrong && <div className="mt-2"><WrongLine wrong={sending.wrong} /></div>}
      {!narrow && (action || note) && (
        <div className="mt-1 flex flex-col gap-2 border-0 border-t border-solid border-line-soft pt-4">
          {action && <div className="flex flex-wrap gap-2">{action}</div>}
          {note && <p className="m-0 text-[13px] leading-[18px] text-soft">{note}</p>}
        </div>
      )}
    </section>
  );

  const steps = workflow ? stepsInOrder(workflow) : [];
  // As the drawing calls each step, or its tool until the drawing is there.
  const stepName = (step: { id: string; data?: { repo?: string } }, at: number) => (canvas?.nodes.find((n) => n.id === step.id) as CanvasNode | undefined)?.data.label ?? tools?.[at]?.name ?? step.data?.repo?.split('@')[0] ?? step.id;
  const joins = canvas?.nodes.filter((n) => n.type === 'combineNode') ?? [];
  const whatRuns = !narrow && (
    <section aria-labelledby="what-heading" className={card}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id="what-heading" className={heading}>What runs</h2>
        <p className="m-0 text-[13px] leading-[18px] text-soft">{whatRunsNote}</p>
      </div>
      <div className="mt-3">
        <Chain steps={[{ id: 'data', name: 'Data in the nodes', kind: 'data' }, ...steps.map((s, at) => ({ id: s.id, name: stepName(s, at), kind: 'step' as const })), ...joins.map((j) => ({ id: j.id, name: `${j.data.label}, in your editor`, kind: 'join' as const }))]} />
      </div>
    </section>
  );

  const waitsUntil = (row: (typeof rows)[number]) =>
    row.listed?.member_token === 'none' || !row.listed ? `until ${shortDay(new Date(Math.min(Date.now() + THREE_DAYS, Date.parse(ends))).toISOString())}` : 'while your sign-in for it lasts';

  // While the nodes change version, those on the other one, and the way to run there instead.
  const others = numbers.filter((n) => n !== number);
  const changing = others.length > 0 && (
    <div role="status" className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg bg-rail px-3 py-2 text-sm leading-5 text-soft">
      <p className="m-0 min-w-0 flex-1 basis-[280px] break-words">
        This run goes with version {number} of the study. {others.map((n) => `${names(able.filter((node) => runsWith(node) === n))} ${able.filter((node) => runsWith(node) === n).length === 1 ? 'runs' : 'run'} with version ${n}`).join(', and ')}, and one run goes only to nodes on the same version.
      </p>
      {others.map((n) => <Button key={n} onClick={() => choose((now) => ({ ...now, version: n }))}>Run with version {n} instead</Button>)}
    </div>
  );

  const nodes = (
    <section aria-labelledby="nodes-heading" className={narrow ? '' : 'border-0 border-t border-solid border-line-soft pt-4'}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id="nodes-heading" className="m-0 text-[15px] leading-[22px] font-semibold">Nodes of {studyTitle}</h2>
        <p className="m-0 text-[13px] leading-[18px] text-soft">Untick a node to leave it out of this run</p>
      </div>
      {sites === false && <p className="m-0 mt-2 rounded-lg bg-rail px-3 py-2 text-[13px] leading-[18px] text-soft">The coordinator did not answer, so this page does not know which nodes are online. The rest is as the study says.</p>}
      {changing}
      <ul className="m-0 mt-1 list-none p-0">
        {rows.map((row) => {
          const index = list.list.nodes.findIndex((n) => n.node === row.node);
          const offline = sites && sites.get(row.node) === 'offline';
          const choosing = row.ticked ? inputs.map((input) => ({ input, options: datasetsFor(row.described, input.accepts) })).filter((c) => c.options.length > 1) : [];
          return (
            <li key={row.node} className="border-0 border-b border-solid border-line-soft py-2 last:border-b-0">
              <div className="grid grid-cols-[44px_28px_minmax(0,1fr)_auto] items-center gap-x-1">
                <label className="flex size-11 cursor-pointer items-center justify-center has-disabled:cursor-default">
                  <input
                    type="checkbox"
                    aria-label={`Run in ${row.node}`}
                    checked={row.ticked}
                    disabled={row.reason !== null}
                    onChange={(event) => {
                      const on = event.target.checked;
                      choose((now) => ({ ...now, unticked: on ? now.unticked.filter((n) => n !== row.node) : [...now.unticked, row.node] }));
                    }}
                    className="size-[22px] accent-action"
                  />
                </label>
                <NodeMark index={index} letter={nodeLetter(row.node)} name={row.node} size="small" />
                <div className="min-w-0 pl-1.5">
                  <p className="m-0 text-[15px] leading-[22px] font-semibold break-words">{row.node}</p>
                  <p className="m-0 text-[13px] leading-[18px] break-words text-soft">{row.described.map((d) => d.title).join(', ') || 'No datasets in the study'}</p>
                  {offline && <p className="m-0 text-[13px] leading-[18px] break-words text-warn">Offline. The request waits for it {waitsUntil(row)}.</p>}
                </div>
                <Badge tone={TONE[row.reason ?? 'Approved'] ?? 'neutral'}>{row.reason ?? 'Approved'}</Badge>
              </div>
              {choosing.map(({ input, options }) => (
                <label key={input.id} className="mt-1 ml-[73px] flex flex-col gap-1 text-[13px] leading-[18px] narrow:ml-0">
                  <span className="font-semibold text-ink">Data of {row.node} for {inputName(input.id)}</span>
                  <select
                    value={choices.datasets[datasetKey(row.node, input.id)] ?? ''}
                    onChange={(event) => {
                      const value = event.target.value;
                      choose((now) => ({ ...now, datasets: { ...now.datasets, [datasetKey(row.node, input.id)]: value } }));
                    }}
                    className={`box-border min-h-11 w-full max-w-[420px] rounded-lg border border-solid border-field bg-white px-3 font-sans text-base leading-6 text-ink ${focusRing}`}
                  >
                    <option value="" disabled>Choose the data</option>
                    {options.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.title}
                        {'data_type' in d && d.data_type ? `, ${d.data_type}` : ''}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </li>
          );
        })}
      </ul>
    </section>
  );

  const where = (
    <section aria-labelledby="where-heading" className={card}>
      {above && <div className="mb-4">{above}</div>}
      <h2 id="where-heading" className={heading}>Where it runs</h2>
      <div className={`mt-3 grid gap-3 ${narrow ? '' : 'grid-cols-[repeat(auto-fill,minmax(200px,1fr))]'}`}>
        {places ?? <Place name={id} group="run-where" checked onChange={() => {}} title={`The study ${studyTitle}`} sub="On each node’s data, which never leaves the node" />}
      </div>
      {below}
      <div className={narrow ? 'mt-6' : 'mt-4'}>{nodes}</div>
    </section>
  );

  const problems = live.problem && live.updatedAt && <NotUpdated since={live.updatedAt} problem={live.problem} again={live.again} />;
  return (
    <>
      <RunShell
        title={name ? `Run ${name}` : 'Run this workflow'}
        sub={sub}
        back={back}
        narrow={narrow}
        left={
          <>
            {problems}
            {whatRuns}
            {where}
          </>
        }
        right={before}
        foot={narrow && (action || note) ? <>{action}{note && <p className="m-0 text-[13px] leading-[18px] text-soft">{note}</p>}</> : null}
      />
      {actions.dialogs}
      {source.kind === 'draft' && (
        <ShareAndAsk
          open={sharing}
          onClose={() => setSharing(false)}
          source={source}
          lets={lets}
          done={() => {
            setSharing(false);
            live.reload();
          }}
        />
      )}
    </>
  );
}

// Shares the workflow of the canvas with the study and asks its nodes to approve it, in one request.
function ShareAndAsk({ open, onClose, source, lets, done }: { open: boolean; onClose: () => void; source: Extract<Source, { kind: 'draft' }>; lets: string[]; done: () => void }) {
  const [name, setName] = useState(source.name);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [wrong, setWrong] = useState<Wrong | null>(null);
  const read = useMemo(() => (open ? managersRead(source.workflow as unknown as ApprovedWorkflow, lets) : null), [open, source.workflow, lets]);
  useEffect(() => {
    if (!open) return;
    setName(source.name);
    setTried(false);
    setWrong(null);
  }, [open, source.name]);
  const nameWrong = sharedNameProblem(name);
  const version = versionNow(source.target, name);
  const send = async () => {
    setTried(true);
    if (nameWrong || busy) return;
    setBusy(true);
    setWrong(null);
    try {
      const digest = await shareWith(source.target, source.workflow, { name: plainName(name), canvas: drawingOf(source.one, workflowRules) }, true);
      if (source.kept) await keepShared(source.kept, source.one, plainName(name), asShared(source.target, name, source.workflow, digest));
      toast({ title: `Shared with ${source.target.name}`, body: `Its nodes were asked to approve it. This page changes when one does.` });
      done();
    } catch (error) {
      setWrong({ ...wrongOf(error), text: shareProblem(error) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => !next && onClose()}
      title={`Share it with ${source.target.name}, and ask for approval`}
      description="The members see it in the study, and the manager of each node reads this and decides. It runs in a node only after that node approves it."
      actions={
        <>
          <DialogClose><Button>Not now</Button></DialogClose>
          <Button variant="primary" busy={busy} onClick={() => void send()}>Share and ask</Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label="Name" error={(tried && nameWrong) || undefined} help={version > 1 ? `The study has “${plainName(name)}” already, so this becomes version ${version} of it.` : 'The others see it with this name.'}>
          <Input value={name} onChange={(event) => setName(event.target.value)} />
        </Field>
        {read && <WhatManagersRead read={read} />}
        <WrongLine wrong={wrong} />
      </div>
    </Dialog>
  );
}

