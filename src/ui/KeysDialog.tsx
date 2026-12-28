import { useId, useRef, useState } from 'react';
import { Button } from './Button';
import { Dialog } from './Dialog';
import { Field } from './Field';
import { Input } from './Input';

export interface KeysCopy {
  name: string;
  // Hands the file to the browser again, for when the first download went nowhere.
  save: () => void;
}

export interface KeysChoiceProps {
  // Makes the keys, with a copy locked by this password or without one. It saves the copy
  // before it resolves, and rejects with a sentence to show when nothing was made.
  make: (copyPassword?: string) => Promise<KeysCopy | null>;
  // What is wrong with the password and the one typed again, or null.
  passwordProblem: (password: string, again: string) => string | null;
  // Why a copy matters more in this browser, or null.
  warning: string | null;
  onDone: (copy: KeysCopy | null) => void;
  onCancel: () => void;
}

// Asks about the copy before any key is made, because it can only be saved then.
export function KeysChoice({ make, passwordProblem, warning, onDone, onCancel }: KeysChoiceProps) {
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState<'copy' | 'none' | null>(null);
  const [failed, setFailed] = useState('');
  const [copy, setCopy] = useState<KeysCopy | null>(null);
  const heading = useId();
  const confirm = useRef<HTMLButtonElement>(null);
  const problem = passwordProblem(password, again);

  async function go(withCopy: boolean) {
    setBusy(withCopy ? 'copy' : 'none');
    setFailed('');
    try {
      const made = await make(withCopy ? password : undefined);
      setPassword('');
      setAgain('');
      if (made) {
        setCopy(made);
        requestAnimationFrame(() => confirm.current?.focus());
      } else onDone(null);
    } catch (error) {
      setFailed(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(null);
    }
  }

  const box = 'box-border flex flex-col gap-2.5 rounded-[10px] border border-solid border-line bg-rail px-3.5 py-3 font-sans text-sm leading-5 text-soft';

  if (copy) {
    return (
      <div className={box} role="group" aria-labelledby={heading}>
        <p id={heading} className="m-0">
          <b className="font-semibold text-ink">Do you have the copy?</b> Look for <code className="text-[13px]">{copy.name}</code> in
          your downloads, and keep it away from this computer. Your keys are made either way.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button ref={confirm} variant="primary" onClick={() => onDone(copy)}>
            I have the file
          </Button>
          <Button onClick={copy.save}>Save it again</Button>
        </div>
      </div>
    );
  }

  return (
    <div className={box} role="group" aria-labelledby={heading}>
      <p id={heading} className="m-0">
        <b className="font-semibold text-ink">Do you want a copy of the new keys?</b> It can only be saved now, as they are
        made. You need it if you change computer or clear this browser’s data. It is a file locked with a password you
        choose, and without that password nobody can open it, you included.
      </p>
      {warning && <p className="m-0 font-semibold text-warn">{warning}</p>}
      <Field
        label="A password for the copy, with 12 characters or more"
        help="Whoever has the file can try passwords without limit, so a long phrase is better."
      >
        <Input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
      </Field>
      <Field label="The password again" error={again ? (problem ?? undefined) : undefined}>
        <Input type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} />
      </Field>
      {failed && (
        <p role="alert" className="m-0 font-semibold text-bad">
          {failed}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" disabled={problem !== null || busy === 'none'} busy={busy === 'copy'} onClick={() => go(true)}>
          Make the keys and save the copy
        </Button>
        <Button disabled={busy === 'copy'} busy={busy === 'none'} onClick={() => go(false)}>
          Make them without a copy
        </Button>
        <Button disabled={busy !== null} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

// The same choice in a window, for where keys are made away from the account page.
// It does not close by itself while the keys are being made, or while a copy waits to be confirmed.
export function KeysDialog({ open, ...props }: KeysChoiceProps & { open: boolean }) {
  const [waiting, setWaiting] = useState(false);
  return (
    <Dialog
      title="Your keys"
      description="They sign what you send to the nodes and open the results the nodes send you."
      open={open}
      onOpenChange={(next) => !next && !waiting && props.onCancel()}
    >
      <KeysChoice
        {...props}
        make={async (password) => {
          setWaiting(true);
          let copy: KeysCopy | null = null;
          try {
            copy = await props.make(password);
            return copy;
          } finally {
            setWaiting(copy !== null);
          }
        }}
        onDone={(copy) => {
          setWaiting(false);
          props.onDone(copy);
        }}
      />
    </Dialog>
  );
}
