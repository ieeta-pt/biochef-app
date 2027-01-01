import { useCallback, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { Change } from '../../core/nextVersion';
import { datesProblem, formFrom, stepProblems, studyPlan } from '../../core/studyDraft';
import type { StudyForm } from '../../core/studyDraft';
import { names } from '../../core/studyNews';
import type { Words } from '../../core/studyWords';
import type { StoredVersion } from '../../services/studies';
import { keptPlan } from '../../services/studies/kept';
import { Button } from '../../ui/Button';
import { Field } from '../../ui/Field';
import { focusRing } from '../../ui/focus';
import { Input } from '../../ui/Input';
import { useNarrow } from '../../ui/screen';
import { Spinner } from '../../ui/Spinner';
import { toast } from '../../ui/Toasts';
import { wrongOf } from './again';
import type { Wrong } from './again';
import { codeBox } from './Invitations';
import { Leaves } from './NewStudySteps';
import { WrongLine } from './parts';
import { AcceptanceMissing, acceptVersion, confirmHere, loadJoining, loadProposing, SIGN_WORDS, signVersion } from './signing';
import type { Joining, Proposing } from './signing';
import { memberName, studyName, unsigned } from './study';
import type { Study } from './study';
import { useRead } from './useRead';

const card = 'box-border flex flex-col gap-3 rounded-[14px] border border-solid border-tint-on bg-tint px-[22px] py-5 narrow:px-4';
const section = 'box-border flex flex-col gap-4 rounded-[14px] border border-solid border-line-soft bg-white px-[22px] py-5 narrow:px-4';
// The bottom of the page on a phone, where the button that does the next step stays in view.
export const foot = 'flex flex-wrap items-center gap-3 narrow:sticky narrow:bottom-0 narrow:z-10 narrow:-mx-4 narrow:border-0 narrow:border-t narrow:border-solid narrow:border-line-soft narrow:px-4 narrow:py-3 narrow:[&>button]:min-h-12 narrow:[&>button]:flex-1';

export function WordsList({ words }: { words: Words }) {
  return (
    <div className="flex flex-col gap-2">
      <p className="m-0 text-[13px] leading-[18px] break-words text-soft">{words.title}</p>
      <ol className="m-0 flex list-none flex-col gap-1 p-0 [counter-reset:point]">
        {words.points.map((point, index) => (
          <li
            key={point.fields.join() || index}
            className="relative box-border py-1.5 pr-2 pl-9 text-sm leading-5 break-words whitespace-pre-line [counter-increment:point] before:absolute before:left-3 before:font-semibold before:text-action-dark before:content-[counter(point)]"
          >
            {point.text}
          </li>
        ))}
      </ol>
    </div>
  );
}

// What a version changes from the one before, one card for each thing.
export function Changes({ changes }: { changes: Change[] }) {
  return (
    <ul className="m-0 flex list-none flex-col gap-2 p-0">
      {changes.map(({ title, text }) => (
        <li key={title} className="box-border rounded-md border-0 border-l-4 border-solid border-warn-dot bg-warn-bg px-3 py-2.5">
          <b className="block text-[15px] leading-[22px] font-semibold break-words text-ink">{title}</b>
          <span className="block text-sm leading-5 break-words whitespace-pre-line text-warn">{text}</span>
        </li>
      ))}
    </ul>
  );
}

// All of a version, closed until the person asks for it, when what it changes is already said.
export function WholeVersion({ version, words }: { version: number; words: Words }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-col gap-2">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={`m-0 min-h-11 cursor-pointer self-start rounded-sm border-0 bg-transparent p-0 font-sans text-sm leading-5 font-medium text-action-dark underline underline-offset-3 ${focusRing}`}>
        {open ? `Hide the rest of version ${version}` : `Read all of version ${version}`}
      </button>
      {open && <div className="rounded-xl border border-solid border-tint-on bg-rail px-3 py-3"><WordsList words={words} /></div>}
    </div>
  );
}

export function ReadBox({ read, setRead, hint }: { read: boolean; setRead: (on: boolean) => void; hint: string }) {
  return (
    <label className="box-border flex cursor-pointer items-start gap-3 rounded-[10px] border border-solid border-line-soft bg-white px-3 py-3 has-checked:border-action focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-action">
      <input type="checkbox" className="mt-0.5 size-[18px] shrink-0 accent-action" checked={read} onChange={(e) => setRead(e.target.checked)} />
      <span className="flex flex-col">
        <b className="text-[15px] leading-[22px] font-semibold">I read what I am signing</b>
        <span className="text-[13px] leading-[18px] text-muted">{hint}</span>
      </span>
    </label>
  );
}

export const wordsText = (words: Words | null) => (words ? [words.title, ...words.points.map((p) => p.text)].join('\n') : '');

// What was read stays while it is read again, also when that fails: the person may be in the middle of it.
function useLoad<T>(load: () => Promise<T>): { data: T | null; wrong: Wrong | null; reload: () => void } {
  const [data, setData] = useState<T | null>(null);
  const [wrong, setWrong] = useState<Wrong | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    load().then(
      (next) => {
        if (!current) return;
        setData(next);
        setWrong(null);
      },
      (error: unknown) => current && setWrong(wrongOf(error)),
    );
    return () => {
      current = false;
    };
  }, [load, attempt]);
  return { data, wrong, reload: () => setAttempt((n) => n + 1) };
}

function Failed({ what, wrong, retry }: { what: string; wrong: Wrong; retry: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <WrongLine wrong={{ ...wrong, text: `${what} ${wrong.text}` }} />
      {!wrong.login && <Button onClick={retry}>Try again</Button>}
    </div>
  );
}

export function Compare({ person, id, done }: { person: Proposing['compare'][number]; id: string; done: () => void }) {
  const [wrong, setWrong] = useState<Wrong | null>(null);
  const confirm = () => confirmHere(id, person).then(done, (error: unknown) => setWrong(wrongOf(error)));
  return (
    <div role="group" aria-label={`${person.name}, to compare`} className="flex flex-col gap-2.5 rounded-[10px] border border-solid border-warn-dot bg-warn-bg px-3.5 py-3 text-sm leading-5 text-warn">
      <p className="m-0 font-semibold break-words">{SIGN_WORDS.notConfirmedHere(person.name)}</p>
      {person.problem ? (
        <p className="m-0 break-words text-bad">BioChef could not check their request. {person.problem}</p>
      ) : (
        <>
          <p className="m-0 break-words text-soft">Ask {person.name} ({person.sub}) for their key code, by phone or message, and compare it with this one.</p>
          <span><span className={codeBox}>{person.code}</span></span>
          <div><Button variant="primary" onClick={() => void confirm()}>It is the same, confirm</Button></div>
        </>
      )}
      <WrongLine wrong={wrong} />
    </div>
  );
}

// The end and what may leave stay in the browser where the study was created. In another one, or when
// the end has passed, they are chosen here.
function ChooseAgain({ study, text, done }: { study: Study; text: string; done: () => void }) {
  const id = study.summary.study_id;
  const [form, setForm] = useState<StudyForm>(() => {
    const { proposer: _proposer, signature: _signature, ...draft } = study.draft;
    return { ...formFrom({ ...draft, name: draft.name ?? undefined, starts_at: undefined }, keptPlan.read(id)), ends: '' };
  });
  const [tried, setTried] = useState(false);
  const ends = datesProblem(form, new Date());
  const leaves = stepProblems(form, null, new Date())[2];
  const use = () => {
    setTried(true);
    if (ends || leaves) return;
    keptPlan.write(id, studyPlan(form));
    done();
  };
  return (
    <div role="group" aria-label="The end and what may leave" className="flex flex-col gap-4 rounded-[10px] border border-solid border-warn-dot bg-white px-3.5 py-3">
      <p className="m-0 text-sm leading-5 font-semibold break-words text-warn">{text}</p>
      <div className="max-w-[260px]">
        <Field label="Ends" error={tried && ends ? ends : undefined}>
          <Input type="date" value={form.ends} onChange={(e) => setForm({ ...form, ends: e.target.value })} />
        </Field>
      </div>
      <Leaves form={form} change={(part) => setForm({ ...form, ...part })} problem={tried ? leaves : null} />
      <div><Button variant="primary" onClick={use}>Use these</Button></div>
    </div>
  );
}

// Whoever created the study signs version 1 here, with everyone they confirmed in this browser.
export function ProposerSign({ study, onSigned }: { study: Study; onSigned: () => void }) {
  const narrow = useNarrow();
  const load = useCallback(() => loadProposing(study), [study]);
  const { data, wrong: failed, reload } = useLoad(load);
  const [read, setRead] = useRead(data?.body ? JSON.stringify(data.body) + wordsText(data.words) : '');
  const [busy, setBusy] = useState(false);
  const [wrong, setWrong] = useState<Wrong | null>(null);
  const id = study.summary.study_id;

  const sign = async () => {
    if (!data) return;
    setBusy(true);
    setWrong(null);
    try {
      await signVersion(study, data);
      toast({ title: 'You signed version 1', body: data.others.length ? `${names(data.others)} sign${data.others.length === 1 ? 's' : ''} it next, and then each node decides.` : 'Each node decides next.' });
      onSigned();
    } catch (error) {
      setWrong({ ...wrongOf(error), login: wrongOf(error instanceof AcceptanceMissing ? error.cause : error).login });
      onSigned();
    } finally {
      setBusy(false);
    }
  };

  let body: ReactNode;
  if (!data) body = failed ? <Failed what="What you sign did not load." wrong={failed} retry={reload} /> : <Spinner label="Making version 1" />;
  else {
    const steps: [string, string][] = [
      ['1', SIGN_WORDS.both],
      ...data.others.map((name, index): [string, string] => [String(index + 2), `${name} reads the same version and signs it too.`]),
      ['Then', `${names(data.nodes)} ${data.nodes.length === 1 ? 'decides' : 'each decide'}, once everyone has signed. When ${data.nodes.length === 1 ? 'it has' : 'every node has'} accepted, you add workflows from the builder, and each one needs each node’s approval.`],
    ];
    const canSign = data.problems.length === 0 && data.words !== null;
    body = (
      <>
        <div className="flex flex-col gap-1">
          <h3 className="m-0 text-[13px] leading-[18px] font-semibold text-soft">What happens next</h3>
          <ol className="m-0 list-none p-0">
            {steps.map(([n, text]) => (
              <li key={n} className="flex gap-4 border-0 border-b border-solid border-line-soft py-2.5 text-sm leading-5 last:border-b-0">
                <b className="w-10 shrink-0 font-semibold">{n}</b>
                <span className="min-w-0 break-words">{text}</span>
              </li>
            ))}
          </ol>
        </div>
        {data.compare.map((person) => <Compare key={person.request.digest} person={person} id={id} done={reload} />)}
        {data.choose && <ChooseAgain study={study} text={data.choose} done={reload} />}
        {data.problems
          .filter((text) => text !== data.choose && !data.compare.some((p) => text === SIGN_WORDS.notConfirmedHere(p.name)))
          .map((text) => <p key={text} role="alert" className="m-0 text-sm font-semibold break-words text-bad">{text}</p>)}
        <p className="m-0 rounded-lg bg-warn-bg px-3 py-2.5 text-sm leading-5 break-words text-warn">
          {data.unanswered.length ? `${SIGN_WORDS.unanswered(data.unanswered)} ` : ''}
          {SIGN_WORDS.later}
        </p>
        {data.words && (
          <div className="rounded-xl border border-solid border-tint-on bg-rail px-3 py-3">
            <h3 className="m-0 mb-2 text-[15px] font-semibold">What you are signing</h3>
            <WordsList words={data.words} />
          </div>
        )}
        {data.words && (
          <>
            <ReadBox read={read} setRead={setRead} hint="The points above, the same text everyone in it and each node reads." />
            <div className={`${foot} narrow:bg-white`}>
              <Button variant="primary" busy={busy} disabled={!canSign || !read} onClick={() => void sign()}>Sign version 1 and send it</Button>
              {!narrow && <span className="text-sm text-muted">{SIGN_WORDS.both}</span>}
            </div>
          </>
        )}
        {/* What stops it now, said above, comes before why the last try did not work. */}
        {data.problems.length === 0 && <WrongLine wrong={wrong} />}
      </>
    );
  }
  return (
    <section aria-labelledby="sign-heading" className={section}>
      <div>
        <h2 id="sign-heading" className="m-0 text-[17px] leading-6 font-semibold">Sign version 1</h2>
        <p className="m-0 mt-1 text-[15px] leading-[22px] text-soft">Read what you are signing. The people in it and each node read the same.</p>
      </div>
      {body}
    </section>
  );
}

function CheckFailed({ joining }: { joining: Joining }) {
  const { check } = joining;
  return (
    <div role="alert" className="flex flex-col gap-1.5 text-sm leading-5 font-semibold break-words text-bad">
      <p className="m-0">BioChef does not let you sign this version. {check.problem}</p>
      {check.changes.length > 0 && (
        <ul className="m-0 flex list-disc flex-col gap-1 pl-5 font-normal">
          {check.changes.map((text) => <li key={text}>{text}</li>)}
        </ul>
      )}
      {check.otherBrowser && (
        <p className="m-0"><Link to="/account" className={`rounded-sm text-action-dark underline underline-offset-3 ${focusRing}`}>Bring your keys to this browser</Link></p>
      )}
    </div>
  );
}

// A member reads the version whoever created the study signed, and signs it too. Whoever created
// it sees the same card when their acceptance did not reach the registry.
export function MemberSign({ study, version, onSigned }: { study: Study; version: StoredVersion; onSigned: () => void }) {
  const narrow = useNarrow();
  const load = useCallback(() => loadJoining(study, version), [study, version]);
  const { data, wrong: failed, reload } = useLoad(load);
  const [read, setRead] = useRead(version.digest + wordsText(data?.words ?? null));
  const [busy, setBusy] = useState(false);
  const [wrong, setWrong] = useState<Wrong | null>(null);
  const proposer = study.summary.role === 'proposer';
  const first = version.version === 1;
  const name = studyName(study.summary);
  const nodes = version.study_version.nodes.map((n) => n.node);
  const by = study.summary.proposer_name ?? 'Whoever created the study';

  if (!data) {
    return (
      <section aria-label={`Sign version ${version.version} of ${name}`} className={card}>
        {failed ? <Failed what="The version did not load." wrong={failed} retry={reload} /> : <Spinner label="Checking the version" />}
      </section>
    );
  }
  if (data.signed) return null;

  const sign = async () => {
    setBusy(true);
    setWrong(null);
    try {
      await acceptVersion(study, version, data.check.member!);
      toast({ title: proposer ? 'Your acceptance is in' : `You signed version ${version.version}`, body: `${names(nodes)} ${nodes.length === 1 ? 'decides' : 'each decide'} once everyone has signed.` });
      onSigned();
    } catch (error) {
      setWrong(wrongOf(error));
    } finally {
      setBusy(false);
    }
  };
  const canSign = !data.check.problem && data.words !== null;
  return (
    <section aria-labelledby={`sign-${version.digest}`} className={card}>
      <div className="flex items-start justify-between gap-6 narrow:flex-col narrow:gap-3">
        <div className="flex min-w-0 max-w-[70ch] flex-col gap-1.5">
          <p className="m-0 text-[13px] leading-[18px] text-soft break-words">
            {proposer ? `You signed version ${version.version}, and the registry does not have your acceptance` : data.changes ? `${by} signed version ${version.version}` : `${by} confirmed you and signed version ${version.version}`}
          </p>
          <h2 id={`sign-${version.digest}`} className="m-0 text-xl leading-7 font-semibold break-words">
            {proposer ? SIGN_WORDS.acceptanceMissing : `Sign version ${version.version} of ${name}`}
          </h2>
          <p className="m-0 break-words">
            {proposer ? `The nodes ask each member to accept the version, you too. Sign it again. No new version is made.` : `Read it and sign it too. Then ${names(nodes)} ${nodes.length === 1 ? 'decides' : 'each decide'}.${first ? '' : ' Until a node accepts it, what it accepted before holds there.'}`}
          </p>
        </div>
      </div>
      {data.check.problem && <CheckFailed joining={data} />}
      {data.wordsProblem && <p role="alert" className="m-0 text-sm font-semibold break-words text-bad">{data.wordsProblem}</p>}
      {canSign && data.words && (
        <>
          <div className="flex flex-col gap-2 border-0 border-t border-solid border-tint-on pt-3">
            {data.changes ? (
              <>
                <h3 className="m-0 text-[15px] font-semibold">What changes from version {version.version - 1}</h3>
                <Changes changes={data.changes} />
                <WholeVersion version={version.version} words={data.words} />
              </>
            ) : (
              <>
                <h3 className="m-0 text-[15px] font-semibold">What you are signing</h3>
                {/* They read the draft when they accepted, and a version since may have changed it. */}
                {data.check.changes.length > 0 && <p className="m-0 text-sm leading-5 break-words text-warn">It is not the same as the draft you accepted. {data.check.changes.join(' ')}</p>}
                <WordsList words={data.words} />
              </>
            )}
          </div>
          <ReadBox read={read} setRead={setRead} hint={`You sign with the key kept in this browser. The other members and ${names(nodes)} see who signed and when.`} />
          <div className={`${foot} narrow:bg-tint`}>
            <Button variant="primary" busy={busy} disabled={!read} onClick={() => void sign()}>
              {proposer ? 'Sign your acceptance' : `Sign version ${version.version}`}
            </Button>
            {!narrow && proposer && <span className="text-sm text-muted">{SIGN_WORDS.both}</span>}
          </div>
        </>
      )}
      <WrongLine wrong={wrong} />
    </section>
  );
}

// After version 1: who has signed it, and who is still missing.
export function WhoSigned({ version, waiting }: { version: StoredVersion; waiting: boolean }) {
  const members = version.study_version.members;
  const missing = unsigned(version);
  const done = members.length - missing.length;
  return (
    <p className="m-0 text-[15px] leading-[22px] break-words">
      <b className="font-semibold">{done} of {members.length} signed</b>
      {missing.length > 0 && <span className="text-soft">. Waiting for {names(missing.map(memberName))}.</span>}
      {missing.length === 0 && waiting && <span className="text-soft">. {version.study_version.nodes.length === 1 ? 'The node decides now.' : 'Each node decides now.'}</span>}
    </p>
  );
}
