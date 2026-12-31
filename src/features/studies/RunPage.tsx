import { useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { workflows } from '../../core/workflow/graph';
import { holderOf, isFreshName, nameOf } from '../../core/workflow/names';
import { listed } from '../../core/workflow/notices';
import { goingIn, ROOM } from '../../core/workflow/room';
import { sizeOf } from '../../core/workflow/run';
import { oneWorkflow, studyForm } from '../../core/workflow/studyForm';
import type { WorkflowFile } from '../../core/workflow/file';
import { loadDraft } from '../../services/drafts';
import { library } from '../../services/library';
import { NeedsLogin } from '../../services/http';
import { PHRASES, session, startLogin, takeReturn, tokenForAction, whenSignedOut } from '../../services/login/login';
import { openWorkflow } from '../../services/openWorkflow';
import { catalogueTools } from '../../services/registry/catalog';
import { RUN, shareProblem, shareTargets, typesNeeded } from '../../services/share';
import type { Target } from '../../services/share';
import { useCatalogue } from '../../services/useCatalogue';
import { workflowRules } from '../../services/workflowRules';
import { Button } from '../../ui/Button';
import { Field } from '../../ui/Field';
import { Input } from '../../ui/Input';
import { Problem } from '../../ui/Problem';
import { useNarrow } from '../../ui/screen';
import { Spinner } from '../../ui/Spinner';
import { toast } from '../../ui/Toasts';
import { card, CheckLine, heading, Place, RunShell } from './runParts';
import { useRunChoices } from './runKept';
import { Centred, RunInStudy } from './RunInStudy';
import type { Catalogue } from './RunInStudy';

const HERE = 'here';
// Studies shown before searching for the others, as in Share.
const SHOWN = 3;

function useCatalogueState(): Catalogue {
  const { catalogue, retry } = useCatalogue();
  return { state: catalogue.state, retry };
}

// /studies/<id>/run/<digest>: a workflow the study already has.
function FromStudy() {
  const { id = '', digest = '' } = useParams();
  const navigate = useNavigate();
  const catalogue = useCatalogueState();
  return (
    <RunInStudy
      id={id}
      source={{ kind: 'study', digest }}
      catalogue={catalogue}
      narrow={useNarrow()}
      back={{ label: 'Back to the study', go: () => navigate(`/studies/${encodeURIComponent(id)}`) }}
      whatRunsNote="As the study has it"
    />
  );
}

// With the study each workflow of the library of this browser is in.
type Opened = { canvas: WorkflowFile; studies: Map<string, string> } | { problem: string } | null;

// The draft of the builder, with its tools ready, as the builder opens it.
function useDraft(ready: boolean): Opened {
  const [opened, setOpened] = useState<Opened>(null);
  useEffect(() => {
    if (!ready) return;
    let live = true;
    (async (): Promise<Opened> => {
      const read = await loadDraft();
      if (!read || 'error' in read) return { problem: 'There is nothing on the canvas of the builder to run.' };
      const tools = await openWorkflow(read.canvas);
      if ('notLoaded' in tools) return { problem: `${listed(tools.notLoaded)} could not be loaded. Try again in a moment.` };
      const kept = await library.all().catch(() => []);
      return { canvas: { ...tools.canvas, names: read.canvas.names, links: read.canvas.links }, studies: new Map(kept.flatMap((each) => (each.study ? [[each.id, each.study.id]] : []))) };
    })().then(
      (next) => live && setOpened(next),
      (error: unknown) => {
        console.error(error);
        if (live) setOpened({ problem: 'The workflow of the builder could not be read. Try again in a moment.' });
      },
    );
    return () => {
      live = false;
    };
  }, [ready]);
  return opened;
}

// /build/run: the workflow on the canvas, here or in a study.
function FromBuilder() {
  const navigate = useNavigate();
  const location = useLocation();
  const narrow = useNarrow();
  const catalogue = useCatalogueState();
  const opened = useDraft(catalogue.state === 'ready');
  const [choices, choose] = useRunChoices('build');
  const [login, setLogin] = useState<'in' | 'out' | 'ended'>(() => (session() ? 'in' : 'out'));
  useEffect(() => whenSignedOut(() => setLogin('out')), []);
  // Back from LS Login, which the person asked for to run it in a study: with the block chosen in the
  // builder, when they signed in from there, or with what was chosen here, which this tab kept.
  const [signedIn, setSignedIn] = useState<{ block: unknown } | null>(null);
  useEffect(() => {
    const then = takeReturn(RUN)?.then;
    if (then) setSignedIn({ block: then.block });
  }, []);

  const canvas = opened && 'canvas' in opened ? opened.canvas : null;
  const groups = useMemo(() => (canvas ? workflows(canvas).filter((ids) => canvas.nodes.some((n) => n.type === 'workflowNode' && ids.includes(n.id))) : []), [canvas]);
  // Coming from the builder, it is the workflow of the block chosen there, and it goes to a study,
  // whatever was chosen on this page before.
  const came = (location.state as { block?: unknown } | null) ?? signedIn;
  const fromBlock = came ? groups.findIndex((ids) => ids.includes(String(came.block))) : -1;
  const picked = Math.min(fromBlock === -1 ? (choices.picked ?? 0) : fromBlock, Math.max(groups.length - 1, 0));
  // Which one of the library of this browser each is, and the study it is in already, which comes chosen.
  const keptOf = (index: number) => canvas?.links?.[holderOf(canvas, groups[index] ?? [], canvas.names ?? {}) ?? ''];
  const studyOf = (index: number) => (opened && 'studies' in opened ? opened.studies.get(keptOf(index) ?? '') : undefined);
  const chosenWhere = came ? (studyOf(picked) ?? (choices.where === HERE ? undefined : choices.where)) : choices.where;
  useEffect(() => {
    if (!came || !canvas) return;
    choose((now) => ({ ...now, picked, where: chosenWhere }));
    // Once taken it goes, so a reload keeps what the person changed here since.
    setSignedIn(null);
    navigate(location.pathname, { replace: true, state: null });
  }, [came, canvas]);
  const members = groups[picked] ?? [];
  const one = useMemo(() => (canvas ? oneWorkflow(canvas, members) : null), [canvas, members]);
  const called = canvas ? nameOf(canvas, members, canvas.names ?? {}) : '';
  const name = isFreshName(called) ? '' : called;
  const form = useMemo(() => (one && members.length ? studyForm(one, workflowRules, catalogueTools()) : null), [one, members.length]);
  const needed = useMemo(() => (one ? typesNeeded(one, workflowRules).join('\n') : ''), [one]);

  const [targets, setTargets] = useState<Target[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  const [query, setQuery] = useState('');
  useEffect(() => {
    if (login !== 'in' || !one) return;
    let live = true;
    setProblem(null);
    tokenForAction({ kind: RUN })
      .then((token) => (token === null ? null : shareTargets(needed ? needed.split('\n') : [], workflowRules)))
      .then((found) => live && found && setTargets(found))
      .catch((error: unknown) => {
        if (!live) return;
        if (error instanceof NeedsLogin) setLogin('ended');
        else setProblem(shareProblem(error));
      });
    return () => {
      live = false;
    };
    // `one` changes with each read of the draft; what the studies need does not.
  }, [login, needed, tries, one !== null]);

  const back = { label: 'Back to the builder', go: () => navigate('/build') };
  if (catalogue.state === 'loading' || (catalogue.state === 'ready' && !opened)) return <Centred><Spinner label="Opening your workflow" /></Centred>;
  if (catalogue.state !== 'ready') return <Centred><Problem title="The list of tools could not be loaded, so the workflow can’t be checked." retry={catalogue.retry} /></Centred>;
  if (!canvas || !one) return <Centred><div className="flex flex-col items-start gap-3"><p className="m-0">{opened && 'problem' in opened ? opened.problem : ''}</p><Button onClick={back.go}>{back.label}</Button></div></Centred>;

  const fitting = targets?.filter((t) => !t.why) ?? [];
  // One chosen before that no longer takes it, as when it ended, gives way to one that does.
  const stands = chosenWhere === HERE || !targets || fitting.some((t) => t.id === chosenWhere);
  const where = (stands ? chosenWhere : undefined) ?? fitting[0]?.id ?? (targets || login !== 'in' ? HERE : undefined);
  const target = targets?.find((t) => t.id === where && !t.why);
  const setWhere = (next: string) => choose((now) => ({ ...now, where: next }));
  const signIn = () => startLogin({ then: { kind: RUN } }).catch((error: unknown) => toast({ title: error instanceof Error ? error.message : String(error), kind: 'error' }));

  const wanted = query.trim().toLowerCase();
  const matching = targets?.filter((t) => t.name.toLowerCase().includes(wanted)) ?? [];
  const top = matching.slice(0, SHOWN);
  const shown = !wanted && target && !top.includes(target) ? [target, ...top.slice(0, SHOWN - 1)] : top;
  const places: ReactNode = (
    <>
      <Place name={HERE} group="run-where" checked={where === HERE} onChange={() => setWhere(HERE)} title="This browser" sub="On files you have here" />
      {login !== 'in' && (
        <Place name="study" group="run-where" checked={false} onChange={() => void signIn()} title="A study" sub={login === 'ended' ? PHRASES.ended : 'Sign in to run it in the nodes of a study'} />
      )}
      {login === 'in' && !targets && !problem && <Spinner label="Loading your studies" />}
      {shown.map((t) =>
        t.why ? (
          <div key={t.id} className="box-border rounded-xl border border-solid border-line-soft px-3.5 py-3 opacity-70">
            <b className="block text-[15px] leading-[22px] font-semibold break-words">The study {t.name}</b>
            <span className="block text-[13px] leading-[18px] break-words text-soft">{t.why}</span>
          </div>
        ) : (
          <Place key={t.id} name={t.id} group="run-where" checked={where === t.id} onChange={() => setWhere(t.id)} title={`The study ${t.name}`} sub="On each node’s data, which never leaves the node" />
        ),
      )}
    </>
  );
  const extra = (
    <>
      {targets && targets.length > SHOWN && (
        <div className="mt-3">
          <Field label="Find a study">
            <Input type="search" value={query} onChange={(event) => setQuery(event.target.value)} />
          </Field>
          {matching.length > SHOWN && <p className="m-0 mt-1 text-[13px] leading-[18px] text-muted">{matching.length - SHOWN} more. Search to find them.</p>}
          {matching.length === 0 && <p className="m-0 mt-1 text-[13px] leading-[18px] text-muted">None of your studies is called “{query.trim()}”.</p>}
        </div>
      )}
      {targets && targets.length === 0 && <p className="m-0 mt-3 text-[13px] leading-[18px] text-muted">None of your studies can run it yet. A study runs workflows once version 1 is signed, until it ends.</p>}
      {problem && (
        <div role="alert" className="mt-3 flex flex-wrap items-center gap-3 text-sm leading-5 text-bad">
          <p className="m-0 break-words">{problem}</p>
          <Button onClick={() => setTries((n) => n + 1)}>Try again</Button>
        </div>
      )}
    </>
  );
  const which =
    groups.length > 1 ? (
      <label className="flex flex-col gap-1 text-sm leading-5">
        <span className="font-semibold">Which workflow</span>
        <select
          value={picked}
          onChange={(event) => {
            const next = Number(event.target.value);
            choose((now) => ({ ...now, picked: next, where: studyOf(next) ?? now.where }));
          }}
          className="box-border min-h-11 w-full max-w-[420px] rounded-lg border border-solid border-field bg-white px-3 font-sans text-base leading-6 text-ink"
        >
          {groups.map((ids, index) => (
            <option key={ids.join()} value={index}>{nameOf(canvas, ids, canvas.names ?? {})}</option>
          ))}
        </select>
      </label>
    ) : null;
  const title = name ? `Run ${name}` : 'Run this workflow';
  const bytes = goingIn(canvas, members, canvas.testWith);

  if (form && 'workflow' in form && target) {
    return (
      <RunInStudy
        id={target.id}
        source={{ kind: 'draft', one, workflow: form.workflow, name, target, kept: keptOf(picked) }}
        catalogue={catalogue}
        narrow={narrow}
        back={back}
        places={<>{places}</>}
        whatRunsNote="As it is on the canvas"
        above={which}
        below={extra}
      />
    );
  }

  // Here, or a workflow the nodes could not approve as it is.
  const right =
    form && 'problems' in form && where !== HERE ? (
      <section aria-labelledby="before-heading" className={card}>
        <h2 id="before-heading" className={heading}>Before it runs</h2>
        <p className="m-0 mt-2 font-semibold">The nodes could not approve it as it is.</p>
        <ul className="m-0 mt-1 list-disc pl-5">{form.problems.map((line) => <li key={line}>{line}</li>)}</ul>
      </section>
    ) : (
      <section aria-labelledby="here-heading" className={card}>
        <h2 id="here-heading" className={heading}>Run it in this browser</h2>
        <p className="m-0 mt-2 text-soft">It runs on the files on the canvas, as Test does in the builder, and nothing leaves this browser.</p>
        {bytes > ROOM && (
          <ul className="m-0 mt-3 list-none p-0">
            <CheckLine check={{ mark: 'warn', text: `${sizeOf(bytes)} goes in, and a test here has room for about ${ROOM / 1_000_000} MB, so it may stop halfway. It has room for more when the steps give back little.` }} />
          </ul>
        )}
        {!narrow && <div className="mt-4"><Button variant="primary" onClick={() => navigate('/build', { state: { runHere: members } })}>Run in this browser</Button></div>}
      </section>
    );
  return (
    <RunShell
      title={title}
      sub="As it is on the canvas"
      back={back}
      narrow={narrow}
      left={
        <section aria-labelledby="where-heading" className={card}>
          {which && <div className="mb-4">{which}</div>}
          <h2 id="where-heading" className={heading}>Where it runs</h2>
          <div className={`mt-3 grid gap-3 ${narrow ? '' : 'grid-cols-[repeat(auto-fill,minmax(200px,1fr))]'}`}>{places}</div>
          {extra}
        </section>
      }
      right={right}
      foot={narrow && where === HERE ? <Button variant="primary" onClick={() => navigate('/build', { state: { runHere: members } })}>Run in this browser</Button> : null}
    />
  );
}

export default function RunPage() {
  const { id } = useParams();
  return id ? <FromStudy /> : <FromBuilder />;
}
