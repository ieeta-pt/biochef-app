import { CircleHelp } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { download } from '../../services/files';
import {
  bindKeys,
  createKeys,
  currentKeys,
  finishBinding,
  keysSupport,
  keysWarning,
  passwordProblem,
  restoreKeys,
  SUPPORT_PHRASES,
} from '../../services/keys';
import type { CurrentKeys, Support } from '../../services/keys';
import { session } from '../../services/login/login';
import { settings } from '../../services/settings';
import { Button } from '../../ui/Button';
import { Field } from '../../ui/Field';
import { focusRing } from '../../ui/focus';
import { Input } from '../../ui/Input';
import { KeysChoice } from '../../ui/KeysDialog';
import type { KeysCopy } from '../../ui/KeysDialog';
import { Page } from '../../ui/Page';
import { Popover } from '../../ui/Popover';
import { Spinner } from '../../ui/Spinner';
import { toast } from '../../ui/Toasts';
import { StudiesKeys } from './StudiesKeys';

type Mode = 'bring' | 'warn' | 'make' | null;

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
const sameDay = (a: string, b: string) => a.slice(0, 10) === b.slice(0, 10);

// Written out, because en-GB gives Sept and the page says Sep.
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function when(iso: string): string {
  const at = new Date(iso);
  if (at.toDateString() === new Date().toDateString()) return `today at ${at.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
  const year = at.getFullYear() === new Date().getFullYear() ? '' : ` ${at.getFullYear()}`;
  return `on ${at.getDate()} ${MONTHS[at.getMonth()]}${year}`;
}

function keysLine(keys: CurrentKeys): string {
  if (keys.broughtAt) return `Brought from your copy ${when(keys.broughtAt)}, kept in this browser.`;
  const today = when(keys.madeAt).startsWith('today');
  const saved = keys.copySavedAt && sameDay(keys.copySavedAt, keys.madeAt);
  const copy = saved ? (today ? ' You saved a copy.' : ' You saved a copy that day.') : ' You didn’t save a copy, so they are only here.';
  return `Made ${when(keys.madeAt)}, kept in this browser.${copy}`;
}

function Card({ title, help, children }: { title: string; help?: ReactNode; children: ReactNode }) {
  return (
    <section className="box-border flex min-w-0 flex-col rounded-[14px] border border-solid border-line-soft bg-white px-[18px] py-4">
      <h2 className="m-0 mb-2 flex items-center gap-1 text-base leading-[22px] font-semibold">
        {title}
        {help}
      </h2>
      {children}
    </section>
  );
}

function Row({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="grid min-h-10 grid-cols-[104px_minmax(0,1fr)] items-center gap-3 sm:grid-cols-[140px_minmax(0,1fr)] border-0 border-b border-solid border-line-soft py-1 text-sm leading-5">
      <span className="text-muted">{name}</span>
      <span className="min-w-0 break-words">{children}</span>
    </div>
  );
}

const line = 'm-0 mb-3 text-sm leading-5 text-soft';
const warn = 'mt-3 box-border flex flex-col gap-2.5 rounded-[10px] bg-warn-bg px-3.5 py-3 text-sm leading-5 text-[#5c3a04]';

function Bring({ hasKeys, onBrought, onCancel }: { hasKeys: boolean; onBrought: () => void; onCancel: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const picker = useRef<HTMLInputElement>(null);

  async function bring() {
    if (!file) return;
    setBusy(true);
    setProblem('');
    try {
      await restoreKeys(file, password);
      onBrought();
    } catch (error) {
      setProblem(message(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="box-border flex flex-col gap-2.5 rounded-[10px] border border-solid border-line bg-rail px-3.5 py-3 text-sm leading-5 text-soft" role="group" aria-labelledby="bring-heading">
      <p id="bring-heading" className="m-0">
        <b className="font-semibold text-ink">Bring your keys from a copy.</b> Choose the file you saved when the keys were made, and type its password.
      </p>
      <div className="flex flex-wrap items-center gap-2.5">
        <Button onClick={() => picker.current?.click()}>Choose the file</Button>
        <input
          ref={picker}
          type="file"
          accept=".age"
          hidden
          onChange={(e) => {
            setFile(e.target.files?.[0] ?? null);
            setProblem('');
          }}
        />
        {file ? <code className="text-[13px]">{file.name}</code> : <span className="text-muted">No file chosen</span>}
      </div>
      <Field label="Its password">
        <Input type="password" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && bring()} />
      </Field>
      {problem && (
        <p role="alert" className="m-0 font-semibold text-bad">
          {problem}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" disabled={!file || !password} busy={busy} onClick={bring}>
          Bring the keys
        </Button>
        <Button disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
      </div>
      {hasKeys && <p className="m-0">The keys in this browser are replaced. You can bring them back with their own copy.</p>}
    </div>
  );
}

function YourKeys() {
  const [support, setSupport] = useState<Support | null>(null);
  const [keys, setKeys] = useState<CurrentKeys | null | undefined>(undefined);
  const [mode, setMode] = useState<Mode>(null);
  const [failed, setFailed] = useState('');
  const area = useRef<HTMLDivElement>(null);
  const moved = useRef(false);

  // The button pressed goes away with the part it opens, so the focus goes into that part.
  useEffect(() => {
    if (!moved.current) return;
    area.current?.querySelector<HTMLElement>('[data-autofocus], input:not([type=file]), button:not([disabled])')?.focus();
  }, [mode]);

  function show(next: Mode) {
    moved.current = true;
    setMode(next);
  }

  async function load() {
    // Where the browser cannot keep keys, reading them would only fail too.
    const ok = await keysSupport();
    setKeys(ok === 'ok' ? await currentKeys() : null);
    setSupport(ok);
  }

  useEffect(() => {
    finishBinding()
      .then((back) => {
        if (back?.problem) toast({ title: back.problem, kind: 'error' });
        else if (back?.note) toast({ title: back.note });
      })
      .catch((error: unknown) => toast({ title: message(error), kind: 'error' }))
      .finally(() => load().catch((error: unknown) => setFailed(message(error))));
  }, []);

  // LS Login signs a token that ties the keys to this person. The page leaves and comes back.
  function bind(note: string) {
    show(null);
    load().catch(() => undefined);
    bindKeys(note).catch((error: unknown) => toast({ title: message(error), kind: 'error' }));
  }

  async function make(copyPassword?: string): Promise<KeysCopy | null> {
    const { copy } = await createKeys({ copyPassword });
    if (!copy) return null;
    const bytes = new Uint8Array(copy.bytes);
    const save = () => download(copy.name, bytes, 'application/octet-stream');
    save();
    return { name: copy.name, save };
  }

  if (failed) return <p className={`${line} font-semibold text-bad`} role="alert">{failed}</p>;
  if (support === null || keys === undefined) return <Spinner label="Looking for your keys" />;
  if (support !== 'ok') return <p className={line} role="status">{SUPPORT_PHRASES[support]}</p>;

  return (
    <div ref={area} className="contents">
      {keys ? (
        <>
          <p className={line}>{keysLine(keys)}</p>
          {!keys.copySavedAt && keysWarning() && <p className={`${line} text-warn`}>This browser deletes them after seven days without opening BioChef.</p>}
          <div className="mb-3 border-0 border-t border-solid border-line-soft">
            <Row name="Your key code">
              <b className="font-mono font-medium whitespace-nowrap sm:tracking-[.04em]">{keys.code}</b>
            </Row>
          </div>
          {!keys.bindingToken && mode === null && (
            <div className={`${warn} mt-0 mb-3`}>
              <span>LS Login hasn’t tied these keys to you yet, so the nodes can’t trust them.</span>
              <div>
                <Button onClick={() => bind('Your keys are tied to you')}>Tie them to me</Button>
              </div>
            </div>
          )}
          {keys.bindingToken && mode === null && settings().studies && <StudiesKeys key={keys.nonce} />}
        </>
      ) : (
        <p className={line}>There are no keys in this browser yet. They are made when you create your first study or accept your first invitation. If you made them in another browser, bring them from your copy.</p>
      )}

      {mode === null && (
        <>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => show('bring')}>Bring my keys from a copy</Button>
          </div>
          {keys && (
            <div className={warn}>
              <span>New keys don’t open the results you already got, and each study you are in needs a new version.</span>
              <div>
                <Button variant="danger" onClick={() => show('warn')}>
                  Make new keys
                </Button>
              </div>
            </div>
          )}
        </>
      )}

      {mode === 'bring' && <Bring hasKeys={Boolean(keys)} onCancel={() => show(null)} onBrought={() => bind('Keys brought')} />}

      {mode === 'warn' && (
        <div className={`${warn} outline-0`} role="group" aria-labelledby="new-heading" tabIndex={-1} data-autofocus>
          <span id="new-heading">
            <b className="font-semibold">Make new keys?</b> New keys can’t open what was sent to the old ones.
          </span>
          <ul className="m-0 flex list-disc flex-col gap-1.5 pl-[18px]">
            <li>Each study you are in needs a new version with your new keys. Whoever created it confirms it is you, every member signs it, and each node accepts it and approves the workflows again. You send them the new keys from here, once they are made.</li>
            <li>A study you created can’t change to new keys. To go on with it you make a new study.</li>
          </ul>
          <span>If you have the copy of your keys, bring them from it instead.</span>
          <div className="flex flex-wrap gap-2">
            <Button variant="danger" onClick={() => show('make')}>
              Make new keys
            </Button>
            <Button onClick={() => show('bring')}>Bring my keys</Button>
            <Button onClick={() => show(null)}>Cancel</Button>
          </div>
        </div>
      )}

      {mode === 'make' && (
        <KeysChoice
          make={make}
          passwordProblem={passwordProblem}
          warning={keysWarning()}
          onCancel={() => show(null)}
          onDone={(copy) => bind(copy ? `New keys made, and ${copy.name} saved` : 'New keys made, without a copy')}
        />
      )}
    </div>
  );
}

// `data` says what data the person can use. It comes from their studies, which this page knows nothing of.
export default function AccountPage({ data }: { data?: ReactNode }) {
  const person = session()?.person;
  return (
    <Page title="Account" lead="What BioChef knows about you, and your keys.">
      <div className="grid max-w-[610px] grid-cols-1 gap-4">
        <Card title="Profile">
          <Row name="Name">{person?.name ?? 'LS Login did not give it'}</Row>
          <Row name="Email">{person?.email ?? 'LS Login did not give it'}</Row>
          <Row name="Signed in with">LS Login</Row>
        </Card>
        <Card
          title="Your keys"
          help={
            <Popover
              trigger={
                <button type="button" aria-label="What are keys?" className={`m-0 -my-1 inline-flex size-7 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent p-0 text-muted ${focusRing}`}>
                  <CircleHelp aria-hidden="true" size={18} />
                </button>
              }
            >
              Your keys sign what you send to the nodes, so each node knows it came from you, and they open the results the
              nodes send you. They live in this browser and can’t be taken out of it. The one time you can save a copy is when
              they are made.
            </Popover>
          }
        >
          <YourKeys />
        </Card>
        {data && <Card title="Data you can use">{data}</Card>}
      </div>
    </Page>
  );
}
