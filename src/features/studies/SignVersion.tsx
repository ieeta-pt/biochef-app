import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { names } from '../../core/studyNews';
import type { Words } from '../../core/studyWords';
import type { StoredVersion } from '../../services/studies';
import { Button } from '../../ui/Button';
import { focusRing } from '../../ui/focus';
import { useNarrow } from '../../ui/screen';
import { Spinner } from '../../ui/Spinner';
import { toast } from '../../ui/Toasts';
import { codeBox } from './Invitations';
import { AcceptanceMissing, acceptVersion, confirmHere, loadJoining, loadProposing, SIGN_WORDS, signVersion } from './signing';
import type { Joining, Proposing } from './signing';
import { accepted, personName, problemText, studyName } from './study';
import type { Study } from './study';

const card = 'box-border flex flex-col gap-3 rounded-[14px] border border-solid border-tint-on bg-tint px-[22px] py-5 narrow:px-4';
const section = 'box-border flex flex-col gap-4 rounded-[14px] border border-solid border-line-soft bg-white px-[22px] py-5 narrow:px-4';
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
// The bottom of the page on a phone, where the button that does the next step stays in view.
const foot = 'flex flex-wrap items-center gap-3 narrow:sticky narrow:bottom-0 narrow:z-10 narrow:-mx-4 narrow:border-0 narrow:border-t narrow:border-solid narrow:border-line-soft narrow:bg-white narrow:px-4 narrow:py-3 narrow:[&>button]:min-h-12 narrow:[&>button]:flex-1';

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

function ReadBox({ read, setRead, hint }: { read: boolean; setRead: (on: boolean) => void; hint: string }) {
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

// The box unticks by itself whenever what is signed changes under it.
function useRead(signed: string): [boolean, (on: boolean) => void] {
  const [read, setRead] = useState(false);
  const last = useRef(signed);
  useEffect(() => {
    if (last.current !== signed) setRead(false);
    last.current = signed;
  }, [signed]);
  return [read, setRead];
}

const wordsText = (words: Words | null) => (words ? [words.title, ...words.points.map((p) => p.text)].join('\n') : '');

function useLoad<T>(load: () => Promise<T>): { data: T | null; failed: string; reload: () => void } {
  const [data, setData] = useState<T | null>(null);
  const [failed, setFailed] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    load().then(
      (next) => {
        if (!current) return;
        setData(next);
        setFailed('');
      },
      (error: unknown) => current && setFailed(problemText(error)),
    );
    return () => {
      current = false;
    };
  }, [load, attempt]);
  return { data, failed, reload: () => setAttempt((n) => n + 1) };
}

function Failed({ what, failed, retry }: { what: string; failed: string; retry: () => void }) {
  return (
    <div role="alert" className="flex flex-wrap items-center gap-3 text-sm font-semibold text-bad">
      <span className="break-words">{what} {failed}</span>
      <Button onClick={retry}>Try again</Button>
    </div>
  );
}

function Compare({ person, id, done }: { person: Proposing['compare'][number]; id: string; done: () => void }) {
  const [problem, setProblem] = useState('');
  const confirm = async () => {
    try {
      await confirmHere(id, person);
      done();
    } catch (error) {
      setProblem(message(error));
    }
  };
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
      {problem && <p role="alert" className="m-0 font-semibold text-bad">{problem}</p>}
    </div>
  );
}

// Whoever created the study signs version 1 here, with everyone they confirmed in this browser.
export function ProposerSign({ study, onSigned }: { study: Study; onSigned: () => void }) {
  const narrow = useNarrow();
  const load = useCallback(() => loadProposing(study), [study]);
  const { data, failed, reload } = useLoad(load);
  const [read, setRead] = useRead(data?.body ? JSON.stringify(data.body) + wordsText(data.words) : '');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const id = study.summary.study_id;

  const sign = async () => {
    if (!data) return;
    setBusy(true);
    setProblem('');
    try {
      await signVersion(study, data);
      toast({ title: 'You signed version 1', body: data.others.length ? `${names(data.others)} sign${data.others.length === 1 ? 's' : ''} it next, and then each node decides.` : 'Each node decides next.' });
      onSigned();
    } catch (error) {
      if (error instanceof AcceptanceMissing) onSigned();
      setProblem(message(error));
    } finally {
      setBusy(false);
    }
  };

  let body: ReactNode;
  if (failed) body = <Failed what="What you sign did not load." failed={failed} retry={reload} />;
  else if (!data) body = <Spinner label="Making version 1" />;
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
        {data.problems
          .filter((text) => !data.compare.some((p) => text === SIGN_WORDS.notConfirmedHere(p.name)))
          .map((text) => <p key={text} role="alert" className="m-0 text-sm font-semibold break-words text-bad">{text}</p>)}
        <p className="m-0 rounded-lg bg-warn-bg px-3 py-2.5 text-sm leading-5 break-words text-warn">
          {data.unanswered.length ? `${SIGN_WORDS.unanswered(data.unanswered.map((u) => u.email))} When you sign, ${data.unanswered.length === 1 ? 'their invitation is' : 'their invitations are'} canceled. ` : ''}
          {SIGN_WORDS.closed}
        </p>
        {data.words && (
          <div className="rounded-xl border border-solid border-tint-on bg-rail px-3 py-3">
            <h3 className="m-0 mb-2 text-[15px] font-semibold">What you are signing</h3>
            <WordsList words={data.words} />
          </div>
        )}
        <ReadBox read={read} setRead={setRead} hint={narrow ? 'The points above, the same text everyone else reads.' : 'The points above, the same text everyone in it and each node reads.'} />
        <div className={foot}>
          <Button variant="primary" busy={busy} disabled={!canSign || !read} onClick={() => void sign()}>Sign version 1 and send it</Button>
          {!narrow && <span className="text-sm text-muted">{SIGN_WORDS.both}</span>}
        </div>
        {problem && <p role="alert" className="m-0 text-sm font-semibold break-words text-bad">{problem}</p>}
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
  const { data, failed, reload } = useLoad(load);
  const [read, setRead] = useRead(version.digest + wordsText(data?.words ?? null));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const proposer = study.summary.role === 'proposer';
  const name = studyName(study.summary);
  const nodes = version.study_version.nodes.map((n) => n.node);
  const by = study.summary.proposer_name ?? 'Whoever created the study';

  if (failed) return <section aria-label={`Sign version ${version.version} of ${name}`} className={card}><Failed what="The version did not load." failed={failed} retry={reload} /></section>;
  if (!data) return <section aria-label={`Sign version ${version.version} of ${name}`} className={card}><Spinner label="Checking the version" /></section>;
  if (data.signed) return null;

  const sign = async () => {
    setBusy(true);
    setProblem('');
    try {
      await acceptVersion(study, version, data.check.member!);
      toast({ title: proposer ? 'Your acceptance is in' : `You signed version ${version.version}`, body: `${names(nodes)} ${nodes.length === 1 ? 'decides' : 'each decide'} once everyone has signed.` });
      onSigned();
    } catch (error) {
      setProblem(problemText(error));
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
            {proposer ? `You signed version ${version.version}, and the registry does not have your acceptance` : `${by} confirmed you and signed version ${version.version}`}
          </p>
          <h2 id={`sign-${version.digest}`} className="m-0 text-xl leading-7 font-semibold break-words">
            {proposer ? SIGN_WORDS.acceptanceMissing : `Sign version ${version.version} of ${name}`}
          </h2>
          <p className="m-0 break-words">
            {proposer ? `The nodes ask each member to accept the version, you too. Sign it again. No new version is made.` : `Read it and sign it too. Then ${names(nodes)} ${nodes.length === 1 ? 'decides' : 'each decide'}.`}
          </p>
        </div>
      </div>
      {data.check.problem && <CheckFailed joining={data} />}
      {data.wordsProblem && <p role="alert" className="m-0 text-sm font-semibold break-words text-bad">{data.wordsProblem}</p>}
      {canSign && data.words && (
        <>
          <div className="border-0 border-t border-solid border-tint-on pt-3">
            <h3 className="m-0 mb-1 text-[15px] font-semibold">What you are signing</h3>
            <WordsList words={data.words} />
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
      {problem && <p role="alert" className="m-0 text-sm font-semibold break-words text-bad">{problem}</p>}
    </section>
  );
}

// After version 1: who has signed it, and who is still missing.
export function WhoSigned({ version }: { version: StoredVersion }) {
  const members = version.study_version.members;
  const missing = members.filter((m) => !accepted(version, m.member));
  const done = members.length - missing.length;
  const label = (m: (typeof members)[number]) => ('binding_token' in m ? personName(m) : m.member);
  return (
    <p className="m-0 text-[15px] leading-[22px] break-words">
      <b className="font-semibold">{done} of {members.length} signed</b>
      {missing.length ? <span className="text-soft">. Waiting for {names(missing.map(label))}.</span> : <span className="text-soft">. Each node decides now.</span>}
    </p>
  );
}
