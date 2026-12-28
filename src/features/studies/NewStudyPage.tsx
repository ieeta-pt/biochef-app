import { ArrowLeft, Check, ChevronDown } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { datesProblem, draftBody, emptyForm, endsAt, outputRules, stepProblems } from '../../core/studyDraft';
import type { Proposer, StudyForm } from '../../core/studyDraft';
import { draftWords, planWords } from '../../core/studyWords';
import type { Words } from '../../core/studyWords';
import { download } from '../../services/files';
import { createKeys, currentKeys, finishBinding, keysWarning, passwordProblem } from '../../services/keys';
import { session } from '../../services/login/login';
import { readSiteList, SiteListError, SiteListExpired } from '../../services/siteList';
import { keptStudy, NotKept } from '../../services/studies/kept';
import type { KeptStudy } from '../../services/studies/kept';
import { Button } from '../../ui/Button';
import { focusRing } from '../../ui/focus';
import { KeysDialog } from '../../ui/KeysDialog';
import type { KeysCopy } from '../../ui/KeysDialog';
import { useNarrow } from '../../ui/screen';
import { BIND_NOTE, signAndSend, StepProblem } from './newStudy';
import { Data, LEADS, Leaves, People, Purpose, Signing, stepSummary, TITLES } from './NewStudySteps';
import type { Change, ListState } from './NewStudySteps';
import { studyPath } from './StudiesPage';

type Sheet = 'signing' | 'steps';
const sheetOf = (state: unknown): Sheet | null => {
  const sheet = (state as { sheet?: unknown } | null)?.sheet;
  return sheet === 'signing' || sheet === 'steps' ? sheet : null;
};
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
const link = `rounded-sm font-medium text-action-dark underline underline-offset-3 ${focusRing}`;

function useSiteList(): [ListState, () => void] {
  const [attempt, setAttempt] = useState(0);
  const [list, setList] = useState<ListState>({ state: 'loading' });
  useEffect(() => {
    let current = true;
    const retry = () => setAttempt((n) => n + 1);
    readSiteList().then(
      (read) => current && setList({ state: 'ready', read }),
      (error: unknown) => {
        if (!(error instanceof SiteListError)) console.error(error);
        if (current) setList({ state: 'failed', reason: error instanceof SiteListError ? error.message : 'The list of nodes could not be read. Try again in a moment.', retry });
      },
    );
    return () => {
      current = false;
    };
  }, [attempt]);
  return [list, useCallback(() => setAttempt((n) => n + 1), [])];
}

// What the form holds, kept in this browser on every change. A change after signing drops the
// signed draft, because it no longer says what the form says.
function useKept(): [KeptStudy, (next: KeptStudy) => void, string] {
  const [kept, setKept] = useState<KeptStudy>(() => keptStudy.read() ?? { form: emptyForm(), step: 0, signed: null });
  const [notKept, setNotKept] = useState('');
  const save = useCallback((next: KeptStudy) => {
    setKept(next);
    try {
      keptStudy.write(next);
      setNotKept('');
    } catch (error) {
      setNotKept(error instanceof NotKept ? error.message : message(error));
    }
  }, []);
  return [kept, save, notKept];
}

function wordsOf(form: StudyForm, list: ListState, proposer: Proposer | undefined): Words | Error {
  try {
    return draftWords(draftBody(form, list.state === 'ready' ? list.read.list.nodes : [], proposer, new Date()), (node, id) =>
      list.state === 'ready' ? list.read.list.nodes.find((n) => n.node === node)?.datasets.find((d) => d.id === id)?.title : undefined,
    );
  } catch (error) {
    return error instanceof Error ? error : new Error(String(error));
  }
}

function laterOf(form: StudyForm): string[] {
  const ends = form.ends && !datesProblem({ starts: '', ends: form.ends }, new Date(0)) ? endsAt(form.ends) : null;
  const [end, ...rest] = planWords({ ends_at: ends ?? '1970-01-01T00:00:00Z', output_rules: outputRules(form), emails: form.emails });
  return [ends ? end : 'The end day is not chosen yet.', ...rest];
}

function StepButton({ index, step, done, summary, onPick }: { index: number; step: number; done: boolean; summary: string; onPick: () => void }) {
  const on = index === step;
  return (
    <button
      type="button"
      aria-current={on ? 'step' : undefined}
      onClick={onPick}
      className={`flex min-h-14 w-full cursor-pointer items-start gap-3 rounded-[10px] border-0 px-3 py-2.5 text-left font-sans ${on ? 'bg-tint' : 'bg-transparent hover:bg-hover'} ${focusRing}`}
    >
      <span
        aria-hidden="true"
        className={`mt-0.5 box-border flex size-7 shrink-0 items-center justify-center rounded-full border-[1.5px] border-solid text-[13px] font-semibold ${on ? 'border-action bg-action text-white' : done ? 'border-tint-on bg-tint text-action-dark' : 'border-line text-soft'}`}
      >
        {done && !on ? <Check size={14} strokeWidth={3} /> : index + 1}
      </span>
      <span className="flex min-w-0 flex-col">
        <b className="text-[15px] leading-[22px] font-semibold text-ink">{TITLES[index]}</b>
        <span className="truncate text-[13px] leading-[18px] text-soft">{summary}</span>
      </span>
    </button>
  );
}

export default function NewStudyPage() {
  const narrow = useNarrow();
  const navigate = useNavigate();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const [list, reloadList] = useSiteList();
  const [kept, save, notKept] = useKept();
  const [proposer, setProposer] = useState<Proposer>();
  const [read, setRead] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [tried, setTried] = useState<number | null>(null);
  // What signing found wrong in a step, with the list of nodes read again just then.
  const [found, setFound] = useState<{ step: number; text: string } | null>(null);
  const [keysOpen, setKeysOpen] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const sheet = narrow ? sheetOf(location.state) : null;
  const { form, step } = kept;

  const nodes = list.state === 'ready' && !list.read.expired ? list.read.list.nodes : null;
  const problems = useMemo(() => {
    const found = stepProblems(form, nodes, new Date());
    if (list.state === 'ready' && list.read.expired && !found[1]) found[1] = new SiteListExpired(list.read.list).message;
    return found;
  }, [form, nodes, list]);
  const words = useMemo(() => wordsOf(form, list, proposer), [form, list, proposer]);
  const later = useMemo(() => laterOf(form), [form]);

  const change: Change = (part) => {
    save({ ...kept, form: { ...form, ...part }, signed: null });
    setProblem('');
    setFound(null);
  };
  const go = (next: number) => {
    save({ ...kept, step: next });
    setTried(null);
    setProblem('');
    setFound(null);
    requestAnimationFrame(() => heading.current?.focus());
  };

  // A dataset page opens this with the dataset picked.
  useEffect(() => {
    const node = params.get('node');
    const dataset = params.get('dataset');
    if (!node || !dataset) return;
    const ids = form.data[node] ?? [];
    save({ ...kept, step: 1, form: { ...form, data: { ...form.data, [node]: ids.includes(dataset) ? ids : [...ids, dataset] } }, signed: null });
    setParams({}, { replace: true });
  }, [params]);

  useEffect(() => {
    currentKeys()
      .then((keys) => {
        const person = session()?.person;
        if (keys?.bindingToken && person) setProposer({ ls_aai_id: person.sub, signing_key: keys.signingKey, result_key: keys.resultKey, binding_token: keys.bindingToken });
      })
      .catch(() => undefined);
  }, []);

  const sign = useCallback(
    async (current: KeptStudy) => {
      setBusy(true);
      setProblem('');
      try {
        const done = await signAndSend(current);
        if (done.kind === 'needs-keys') setKeysOpen(true);
        if (done.kind === 'created') navigate(studyPath(done.id), { replace: true });
      } catch (error) {
        if (error instanceof StepProblem) {
          save({ ...current, step: error.step });
          setTried(error.step);
          setFound({ step: error.step, text: error.message });
          reloadList();
        } else setProblem(message(error));
        // What signAndSend kept is read back, so a second try sends the draft it signed.
        const back = keptStudy.read();
        if (back) save(back);
      } finally {
        setBusy(false);
      }
    },
    [navigate, save, reloadList],
  );

  // Back from LS Login with the keys tied: signing goes on by itself.
  useEffect(() => {
    finishBinding()
      .then((back) => {
        if (!back || back.note !== BIND_NOTE) return;
        const current = keptStudy.read();
        if (back.problem || !current) {
          setProblem(back.problem ?? 'The draft was not found in this browser.');
          return;
        }
        save({ ...current, step: 4 });
        setRead(true);
        void sign({ ...current, step: 4 });
      })
      .catch((error: unknown) => setProblem(message(error)));
  }, [save, sign]);

  async function makeKeys(copyPassword?: string): Promise<KeysCopy | null> {
    const { copy } = await createKeys({ copyPassword });
    if (!copy) return null;
    const bytes = new Uint8Array(copy.bytes);
    const saveCopy = () => download(copy.name, bytes, 'application/octet-stream');
    saveCopy();
    return { name: copy.name, save: saveCopy };
  }

  const next = () => {
    if (problems[step]) {
      setTried(step);
      return;
    }
    go(step + 1);
  };
  const press = () => {
    if (!read) {
      setTried(4);
      return;
    }
    void sign(kept);
  };

  const openSheet = (which: Sheet) => navigate(location.pathname, { state: { sheet: which } });
  const closeSheet = () => navigate(-1);
  const saved = kept.signed ? 'Draft signed, not sent yet' : 'Draft, kept in this browser';
  const hint = tried === step ? (step === 4 ? 'Tick the box first, then sign.' : found?.step === step ? found.text : problems[step]) : '';

  const keysDialog = (
    <KeysDialog
      open={keysOpen}
      make={makeKeys}
      passwordProblem={passwordProblem}
      warning={keysWarning()}
      onCancel={() => setKeysOpen(false)}
      onDone={() => {
        setKeysOpen(false);
        void sign(kept);
      }}
    />
  );

  const body: ReactNode = [
    <Purpose key="0" form={form} change={change} problem={tried === 0 ? problems[0] : null} />,
    <Data key="1" form={form} change={change} list={list} />,
    <Leaves key="2" form={form} change={change} problem={tried === 2 ? problems[2] : null} />,
    <People key="3" form={form} change={change} />,
    <SignStep key="4" narrow={narrow} words={words} later={later} read={read} setRead={setRead} />,
  ][step];

  const status = (
    <>
      {notKept && <p role="alert" className="m-0 text-sm font-semibold text-bad">{notKept}</p>}
      {hint && <p role="status" className="m-0 text-sm leading-5 font-semibold text-bad">{hint}</p>}
      {problem && <p role="alert" className="m-0 text-sm leading-5 font-semibold text-bad break-words">{problem}</p>}
    </>
  );
  const buttons = (
    <>
      {step > 0 && <Button onClick={() => go(step - 1)}>Back</Button>}
      {step < 4 ? (
        <Button variant="primary" onClick={next}>Next, {TITLES[step + 1].toLowerCase()}</Button>
      ) : (
        <Button variant="primary" busy={busy} onClick={press}>Sign and send</Button>
      )}
    </>
  );

  if (narrow) {
    if (sheet) {
      return (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="sheet-heading"
          onKeyDown={(e) => e.key === 'Escape' && closeSheet()}
          className="box-border flex h-[var(--page-height,100dvh)] flex-col bg-white font-sans text-[15px] leading-[22px] text-ink"
        >
          <header className="flex items-center gap-2 border-0 border-b border-solid border-line-soft px-1 py-1.5">
            <button type="button" aria-label="Back to the new study" onClick={closeSheet} className={`inline-flex size-11 cursor-pointer items-center justify-center rounded-[10px] border-0 bg-transparent text-soft ${focusRing}`}>
              <ArrowLeft aria-hidden="true" size={22} />
            </button>
            <h2 id="sheet-heading" className="m-0 text-lg leading-6 font-semibold">{sheet === 'signing' ? 'What you are signing' : 'The five steps'}</h2>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
            {sheet === 'signing' ? (
              <Signing words={words} later={later} step={null} />
            ) : (
              <nav aria-label="Steps" className="flex flex-col gap-1">
                {TITLES.map((title, index) => (
                  <StepButton
                    key={title}
                    index={index}
                    step={step}
                    done={!problems[index] && index < 4}
                    summary={stepSummary(index, form, kept.signed !== null)}
                    onPick={() => {
                      closeSheet();
                      go(index);
                    }}
                  />
                ))}
              </nav>
            )}
          </div>
        </div>
      );
    }
    return (
      <main className="box-border flex h-[var(--page-height,100dvh)] flex-col bg-white font-sans text-[15px] leading-[22px] text-ink">
        <header className="flex items-center gap-2 border-0 border-b border-solid border-line-soft py-1.5 pr-4 pl-1">
          <Link to="/studies" aria-label="Back to the studies" className={`inline-flex size-11 shrink-0 items-center justify-center rounded-[10px] text-soft ${focusRing}`}>
            <ArrowLeft aria-hidden="true" size={22} />
          </Link>
          <div className="min-w-0 grow">
            <h1 className="m-0 text-lg leading-6 font-semibold">New study</h1>
            <p className="m-0 text-[13px] leading-[18px] text-muted">{saved}</p>
          </div>
          {step < 4 && (
            <button type="button" onClick={() => openSheet('signing')} className={`min-h-11 cursor-pointer border-0 bg-transparent p-0 text-[15px] font-semibold ${link}`}>
              What you sign
            </button>
          )}
        </header>
        <button
          type="button"
          aria-label={`Step ${step + 1} of 5, ${TITLES[step]}. See the five steps`}
          onClick={() => openSheet('steps')}
          className={`flex min-h-12 shrink-0 cursor-pointer flex-col gap-2 border-0 border-b border-solid border-line-soft bg-white px-4 pt-3 pb-3 text-left font-sans ${focusRing}`}
        >
          <span className="flex w-full items-center gap-2">
            <span className="text-sm text-muted">{step + 1} of 5</span>
            <b className="grow text-[15px] font-semibold text-ink">{TITLES[step]}</b>
            <ChevronDown aria-hidden="true" size={18} className="text-soft" />
          </span>
          <span aria-hidden="true" className="grid w-full grid-cols-5 gap-1">
            {TITLES.map((title, index) => (
              <i key={title} className={`h-1 rounded-full ${index === step ? 'bg-action' : index < step ? 'bg-tint-on' : 'bg-line-soft'}`} />
            ))}
          </span>
        </button>
        <section aria-labelledby="step-heading" className="min-h-0 flex-1 overflow-y-auto px-4 pt-4 pb-4">
          <h2 ref={heading} id="step-heading" tabIndex={-1} className="sr-only">{TITLES[step]}</h2>
          {step < 4 && <p className="m-0 mb-4 text-[15px] leading-[22px] text-soft">{LEADS[step]}</p>}
          {body}
          <div className="mt-3 flex flex-col gap-2">{status}</div>
        </section>
        <div className="box-border flex shrink-0 gap-2 border-0 border-t border-solid border-line-soft bg-white px-3 pt-3 pb-[calc(12px+env(safe-area-inset-bottom))] [&>button]:min-h-12 [&>button]:text-base [&>button:last-child]:flex-1">
          {buttons}
        </div>
        {keysDialog}
      </main>
    );
  }

  return (
    <main className="box-border min-h-[var(--page-height,100vh)] bg-white font-sans text-[15px] leading-[22px] text-ink">
      <div className="mx-auto box-border max-w-[1280px] px-10 pt-7 pb-5">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <Link to="/studies" className={`text-[15px] ${link}`}>Studies</Link>
            <h1 className="m-0 mt-1 text-[28px] leading-9 font-semibold">New study</h1>
          </div>
          <p className="m-0 text-[13px] leading-[18px] text-muted">{saved}</p>
        </header>
        <div className="mt-5 grid grid-cols-[232px_minmax(0,1fr)_340px] items-start gap-6 max-[1180px]:grid-cols-[200px_minmax(0,1fr)_280px] max-[1180px]:gap-4 max-[900px]:grid-cols-[200px_minmax(0,1fr)]">
          <nav aria-label="Steps" className="flex flex-col gap-1">
            {TITLES.map((title, index) => (
              <StepButton key={title} index={index} step={step} done={!problems[index] && index < 4} summary={stepSummary(index, form, kept.signed !== null)} onPick={() => go(index)} />
            ))}
          </nav>
          <section aria-labelledby="step-heading" className="box-border flex min-w-0 flex-col rounded-[14px] border border-solid border-line-soft bg-white px-[26px] pt-6 pb-4">
            <h2 ref={heading} id="step-heading" tabIndex={-1} className="m-0 text-[22px] leading-[30px] font-semibold outline-none">{TITLES[step]}</h2>
            <p className="m-0 mt-1 mb-5 text-[15px] leading-[22px] text-soft">{LEADS[step]}</p>
            {body}
            <div className="mt-6 flex flex-col gap-3 border-0 border-t border-solid border-line-soft pt-4">
              {status}
              <div className="flex flex-wrap justify-end gap-2">{buttons}</div>
            </div>
          </section>
          <aside
            aria-labelledby="signing-heading"
            className="box-border rounded-[14px] border-2 border-solid border-tint-on bg-rail px-6 pt-6 pb-4 max-[900px]:col-span-2 max-[900px]:col-start-2"
          >
            <h2 id="signing-heading" className="m-0 mb-1 text-lg leading-[26px] font-semibold">What you are signing</h2>
            <Signing words={words} later={later} step={step} />
            <p className="m-0 mt-4 border-0 border-t border-solid border-line-soft pt-3 text-[13px] leading-[18px] text-soft">
              You sign with the key kept in this browser. Whoever you invite sees who signed it and when.
            </p>
          </aside>
        </div>
      </div>
      {keysDialog}
    </main>
  );
}

function SignStep({ narrow, words, later, read, setRead }: { narrow: boolean; words: Words | Error; later: string[]; read: boolean; setRead: (on: boolean) => void }) {
  return (
    <div className="flex flex-col gap-4">
      {narrow ? (
        <>
          <h3 className="m-0 text-lg leading-6 font-semibold">What you are signing</h3>
          <div className="rounded-xl border border-solid border-tint-on bg-rail px-3 py-3">
            <Signing words={words} later={later} step={null} />
          </div>
        </>
      ) : (
        <ol className="m-0 flex list-decimal flex-col gap-1.5 pl-5 text-sm leading-5 text-soft">
          <li>You sign the draft with the key kept in this browser, and the study is created. Nothing goes to the nodes.</li>
          <li>The invitations go out, and you confirm each person who accepts on the study’s page.</li>
          <li>You sign version 1, with the end, what may leave and the people. Then each node decides.</li>
        </ol>
      )}
      <label className="box-border flex cursor-pointer items-start gap-3 rounded-[10px] border border-solid border-line-soft px-3 py-3 has-checked:border-action has-checked:bg-tint focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-action">
        <input type="checkbox" className="mt-0.5 size-[18px] shrink-0 accent-action" checked={read} onChange={(e) => setRead(e.target.checked)} />
        <span className="flex flex-col">
          <b className="text-[15px] leading-[22px] font-semibold">I read what I am signing</b>
          <span className="text-[13px] leading-[18px] text-muted">{narrow ? 'The points above, the same text everyone else reads.' : 'The points on the right, the same text everyone else reads.'}</span>
        </span>
      </label>
    </div>
  );
}
