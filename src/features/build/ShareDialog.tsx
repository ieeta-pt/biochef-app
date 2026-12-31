import { useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { listed } from '../../core/workflow/notices';
import { workflows } from '../../core/workflow/graph';
import { isFreshName, nameOf } from '../../core/workflow/names';
import { heldText } from '../../core/workflow/results';
import { drawingOf, oneWorkflow, studyForm } from '../../core/workflow/studyForm';
import type { WorkflowFile } from '../../core/workflow/file';
import type { InStudy } from '../../core/workflow/inStudy';
import { NeedsLogin } from '../../services/http';
import { PHRASES, session, startLogin, tokenForAction, whenSignedOut } from '../../services/login/login';
import { catalogueTools } from '../../services/registry/catalog';
import { workflowRules } from '../../services/workflowRules';
import { Button } from '../../ui/Button';
import { Dialog } from '../../ui/Dialog';
import { Field } from '../../ui/Field';
import { Input } from '../../ui/Input';
import { Spinner } from '../../ui/Spinner';
import { toast } from '../../ui/Toasts';
import { Back, Foot } from './PanelParts';
import { asShared, plainName, SHARE, sharedNameProblem, shareProblem, shareTargets, shareWith, typesNeeded, versionNow, type Target } from '../../services/share';

interface ShareDialogProps {
  open: boolean;
  onClose: () => void;
  canvas: WorkflowFile;
  // A block of the workflow it opens with.
  block: string | null;
  // The study a workflow is in already, which comes chosen.
  studyOf: (members: string[]) => string | undefined;
  phone: boolean;
  onExport: () => void;
  // The name it was shared with, for the workflow on the canvas, and where it is now.
  onShared: (members: string[], name: string, study: InStudy) => void;
}

const option = 'flex cursor-pointer items-start gap-2.5 rounded-[10px] border border-solid border-line px-3.5 py-2.5 has-checked:border-action has-checked:bg-tint has-focus-visible:outline-2 has-focus-visible:outline-action has-disabled:cursor-default has-disabled:opacity-70';
const small = 'm-0 text-[13px] leading-[18px] text-muted';

function Choices<T extends string>({ label, name, items, value, onChange }: { label: string; name: string; items: { value: T; title: string; sub: string; off?: boolean }[]; value: T | null; onChange: (value: T) => void }) {
  return (
    <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
      <legend className="mb-2 p-0 text-sm leading-5 font-semibold">{label}</legend>
      {items.map((item) => (
        <label key={item.value} className={option}>
          <input type="radio" name={name} checked={value === item.value} disabled={item.off} onChange={() => onChange(item.value)} className="mt-1 accent-action" />
          <span className="flex min-w-0 flex-col">
            <b className="text-[15px] leading-[22px] font-semibold break-words">{item.title}</b>
            <span className="text-[13px] leading-[18px] break-words text-soft">{item.sub}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

// Studies shown before searching for the others.
const SHOWN = 3;

// Shares one workflow of the canvas with a study. The members see it there, and no node hears of
// it until someone presses Run.
export function ShareDialog({ open, onClose, canvas, block, studyOf, phone, onExport, onShared }: ShareDialogProps) {
  const navigate = useNavigate();
  const now = () => (session() ? 'in' : 'out');
  const [login, setLogin] = useState<'in' | 'out' | 'ended'>(now);
  useEffect(() => whenSignedOut(() => setLogin('out')), []);
  useEffect(() => {
    if (open) setLogin(now());
  }, [open]);

  // Worked out only while it is open: the canvas changes at each move of a block.
  const groups = useMemo(() => (open ? workflows(canvas).filter((ids) => canvas.nodes.some((node) => node.type === 'workflowNode' && ids.includes(node.id))) : []), [open, canvas]);
  // It opens with the workflow of the block it is given, until the person picks another.
  const [pick, setPick] = useState<number | null>(null);
  useEffect(() => {
    if (!open) setPick(null);
  }, [open]);
  const picked = Math.min(Math.max(pick ?? groups.findIndex((ids) => block !== null && ids.includes(block)), 0), Math.max(groups.length - 1, 0));
  const members = groups[picked] ?? [];
  const called = nameOf(canvas, members, canvas.names ?? {});
  const one = useMemo(() => oneWorkflow(canvas, members), [canvas, members]);
  const form = useMemo(() => (members.length ? studyForm(one, workflowRules, catalogueTools()) : null), [one, members.length]);
  const needed = useMemo(() => typesNeeded(one, workflowRules), [one]);

  // One the builder named has no name yet for the others.
  const first = members[0];
  const [name, setName] = useState('');
  const [tried, setTried] = useState(false);
  useEffect(() => {
    if (!open) return;
    setName(isFreshName(called) ? '' : called);
    setTried(false);
  }, [open, first, called]);

  const [targets, setTargets] = useState<Target[] | null>(null);
  const [query, setQuery] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [tries, setTries] = useState(0);
  const neededKey = needed.join('\n');
  const failed = (error: unknown) => (error instanceof NeedsLogin ? setLogin('ended') : setProblem(shareProblem(error)));
  useEffect(() => {
    if (!open || login !== 'in') return;
    let live = true;
    setTargets(null);
    setProblem(null);
    setQuery('');
    tokenForAction({ kind: SHARE, block: members[0] ?? null })
      // Without a token the page is leaving for LS Login, and comes back here.
      .then((token) => (token === null ? null : shareTargets(neededKey ? neededKey.split('\n') : [], workflowRules)))
      .then((found) => {
        if (!live || !found) return;
        setTargets(found);
        setChosen((current) => (found.some((t) => t.id === current && !t.why) ? current : (found.find((t) => !t.why)?.id ?? null)));
      })
      .catch((error: unknown) => live && failed(error));
    return () => {
      live = false;
    };
  }, [open, login, neededKey, tries]);

  const itsStudy = studyOf(members);
  useEffect(() => {
    if (open && itsStudy && (!targets || targets.some((t) => t.id === itsStudy && !t.why))) setChosen(itsStudy);
    // When the workflow changes. After that the person chooses.
  }, [open, itsStudy]);
  const target = targets?.find((t) => t.id === chosen && !t.why) ?? null;
  const nameWrong = sharedNameProblem(name);
  const share = async () => {
    setTried(true);
    if (!target || !form || !('workflow' in form) || nameWrong) return;
    setSending(true);
    setProblem(null);
    try {
      const digest = await shareWith(target, form.workflow, { name: plainName(name), canvas: drawingOf(one, workflowRules) });
      onShared(members, plainName(name), asShared(target, name, form.workflow, digest));
      onClose();
      const who = target.members.map((m) => m.name);
      toast({
        title: `Shared with ${target.name}`,
        body: `${who.length ? `${listed(who, who.length)} ${who.length === 1 ? 'sees' : 'see'} it in the study now.` : 'It is in the study now.'} It runs in the nodes only when someone presses Run.`,
        action: { label: 'Open the study', onClick: () => navigate(`/studies/${encodeURIComponent(target.id)}`) },
      });
    } catch (error) {
      failed(error);
    } finally {
      setSending(false);
    }
  };

  let body: ReactNode;
  let action: ReactNode = null;
  if (!form) {
    body = <p className="m-0 text-[15px] leading-[22px] text-soft">There is no workflow on the canvas to share yet. Start from data or a template and add a step, then share it from here.</p>;
  } else if (login !== 'in') {
    body = (
      <p className="m-0 text-[15px] leading-[22px] text-soft">
        {login === 'ended' ? PHRASES.ended : 'Sign in to share it. Without an account your workflows live only in this browser, so there is nothing for anyone else to open yet.'}
      </p>
    );
    action = (
      <>
        <Button onClick={onExport}>Export a JSON file</Button>
        <Button variant="primary" onClick={() => startLogin({ then: { kind: SHARE, block: members[0] ?? null } }).catch((error: unknown) => toast({ title: error instanceof Error ? error.message : String(error), kind: 'error' }))}>
          {login === 'ended' ? 'Sign in again' : 'Sign in with LS Login'}
        </Button>
      </>
    );
  } else {
    const wanted = query.trim().toLowerCase();
    const matching = targets?.filter((t) => t.name.toLowerCase().includes(wanted)) ?? [];
    // The one chosen stays in view, also when it was found by searching.
    const top = matching.slice(0, SHOWN);
    const shown = !wanted && target && !top.includes(target) ? [target, ...top.slice(0, SHOWN - 1)] : top;
    const held = target && 'workflow' in form ? heldText(one, target.lets, workflowRules) : null;
    const version = target ? versionNow(target, name) : 1;
    body = (
      <div className="flex flex-col gap-4">
        {groups.length > 1 && (
          <Choices
            label="Which workflow"
            name="share-workflow"
            value={String(picked)}
            onChange={(value) => setPick(Number(value))}
            items={groups.map((ids, index) => ({ value: String(index), title: nameOf(canvas, ids, canvas.names ?? {}), sub: `${ids.length} ${ids.length === 1 ? 'block' : 'blocks'}` }))}
          />
        )}
        {'problems' in form ? (
          <div role="alert" className="rounded-lg bg-warn-bg px-3 py-2.5 text-sm leading-5">
            <p className="m-0 font-semibold">The nodes could not approve it as it is.</p>
            <ul className="m-0 mt-1 list-disc pl-5">
              {form.problems.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </div>
        ) : (
          <>
            <p className="m-0 text-[15px] leading-[22px] text-soft">The members can open it, change a copy and run it in the nodes of the study.</p>
            <Field label="Name" error={(tried && nameWrong) || undefined} help={version > 1 ? `The study has “${plainName(name)}” already, so this becomes version ${version} of it.` : 'The others see it with this name.'}>
              <Input value={name} onChange={(event) => setName(event.target.value)} />
            </Field>
            {!targets && !problem && <Spinner label="Loading your studies" />}
            {targets && targets.length === 0 && <p className={small}>None of your studies can take it yet. A study takes workflows once version 1 is signed, until it ends.</p>}
            {targets && targets.length > SHOWN && (
              <Field label="Find a study">
                <Input type="search" value={query} onChange={(event) => setQuery(event.target.value)} />
              </Field>
            )}
            {shown.length > 0 && (
              <Choices
                label="Study"
                name="share-study"
                value={chosen}
                onChange={setChosen}
                items={shown.map((t) => ({ value: t.id, title: t.name, sub: t.why ?? t.about, off: t.why !== null }))}
              />
            )}
            {matching.length > SHOWN && <p className={small}>{matching.length - SHOWN} more. Search to find them.</p>}
            {targets && targets.length > 0 && matching.length === 0 && <p className={small}>None of your studies is called “{query.trim()}”.</p>}
            {target && (
              <>
                <div>
                  <p className="m-0 mb-1 text-sm leading-5 font-semibold">Who will see it</p>
                  {target.members.length === 0 && <p className={small}>Only you, for now.</p>}
                  {target.members.map((m, index) => (
                    <div key={index} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-3 border-0 border-b border-solid border-line-soft py-2 text-sm leading-5 last:border-b-0">
                      <span className="break-words">{m.name}</span>
                      <span className="text-soft">{m.role}</span>
                    </div>
                  ))}
                </div>
                {held && <p className="m-0 rounded-lg bg-warn-bg px-3 py-2.5 text-sm leading-5 break-words text-warn">{held}</p>}
                <p className="m-0 rounded-lg bg-rail px-3 py-2.5 text-sm leading-5 text-soft">Sharing doesn’t send it to the nodes. It only runs there when someone presses Run.</p>
              </>
            )}
          </>
        )}
        {problem && (
          <div role="alert" className="flex flex-col items-start gap-2 text-sm leading-5 text-bad">
            <p className="m-0 break-words">{problem}</p>
            {!targets && <Button onClick={() => setTries((n) => n + 1)}>Try again</Button>}
          </div>
        )}
      </div>
    );
    if (target && 'workflow' in form) {
      action = (
        <Button variant="primary" busy={sending} onClick={() => void share()}>Share with {target.name}</Button>
      );
    }
  }

  const title = !form || isFreshName(called) ? 'Share this workflow' : `Share “${called}”`;
  if (!phone) {
    return (
      <Dialog open={open} onOpenChange={(next) => !next && onClose()} title={title} actions={action}>
        {body}
      </Dialog>
    );
  }
  if (!open) return null;
  return (
    <section
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onKeyDown={(event) => event.key === 'Escape' && onClose()}
      className="fixed inset-0 z-40 flex flex-col overflow-y-auto bg-white font-sans text-[15px] leading-[22px] text-ink"
    >
      <div className="flex items-start gap-1 px-4 pt-2">
        <Back back={onClose} />
        <h2 className="m-0 min-w-0 pt-3 text-[17px] leading-6 font-semibold break-words">{title}</h2>
      </div>
      <div className="flex-1 px-4 pt-3 pb-5">{body}</div>
      {action && <Foot>{action}</Foot>}
    </section>
  );
}
