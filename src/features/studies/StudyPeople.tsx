import { X } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { digest } from '../../core/signed';
import { emailProblem } from '../../core/studyDraft';
import { shortDay } from '../../core/studyNews';
import { ApiError } from '../../services/http';
import { studies } from '../../services/studies';
import type { Invitation } from '../../services/studies';
import { keptConfirmed, keptPlan } from '../../services/studies/kept';
import { Button } from '../../ui/Button';
import { Field } from '../../ui/Field';
import { focusRing } from '../../ui/focus';
import { Input } from '../../ui/Input';
import { Spinner } from '../../ui/Spinner';
import { toast } from '../../ui/Toasts';
import { codeBox, when } from './Invitations';
import { INVITE_WORDS } from './inviting';
import { invite, inviteAll, loadPeople, unsentLink } from './people';
import type { Asking, People } from './people';
import { problemText } from './study';

const STATES: Record<Invitation['state'], string> = {
  sent: 'Invited',
  not_sent: 'The email did not go',
  used: 'Accepted',
  declined: 'Said no',
  expired: 'The link ran out',
  canceled: 'Canceled',
};

function invitationText(i: Invitation): string {
  if (i.state === 'sent' && i.sent_at) return `Invited at ${when(i.sent_at)}. The link works once, until ${shortDay(i.expires_at)}`;
  if (i.state === 'sent' || i.state === 'not_sent') return `${STATES[i.state]}. The link works once, until ${shortDay(i.expires_at)}`;
  if (i.state === 'expired') return `The link ran out on ${shortDay(i.expires_at)}`;
  return STATES[i.state];
}

function UnsentLink({ address }: { address: string }) {
  const [copied, setCopied] = useState('');
  const copy = () =>
    navigator.clipboard.writeText(address).then(
      () => setCopied('Copied.'),
      () => setCopied('The browser did not let BioChef copy it. Select the link and copy it yourself.'),
    );
  return (
    <div className="flex flex-col gap-2 rounded-lg bg-warn-bg px-3 py-2.5 text-sm leading-5 text-warn">
      <p className="m-0 font-semibold">{INVITE_WORDS.notEmailed}</p>
      <div className="flex items-center gap-2 narrow:flex-col narrow:items-stretch">
        <Input readOnly aria-label="The link" value={address} onFocus={(e) => e.target.select()} />
        <Button onClick={() => void copy()}>Copy the link</Button>
      </div>
      {copied && <p role="status" className="m-0">{copied}</p>}
    </div>
  );
}

function Confirm({ person, id, done }: { person: Asking; id: string; done: (text?: string) => void }) {
  const [busy, setBusy] = useState<'yes' | 'no' | null>(null);
  const [problem, setProblem] = useState('');
  const decide = async (yes: boolean) => {
    setBusy(yes ? 'yes' : 'no');
    setProblem('');
    try {
      await (yes ? studies.acceptJoinRequest : studies.refuseJoinRequest)(id, person.request.digest);
      // Version 1 takes only whoever was confirmed here, by the digest of the request worked out here.
      if (yes) keptConfirmed.add(id, await digest(person.request.join_request), new Date());
      if (!yes) toast({ title: `You refused ${person.name}`, body: 'What they sent is deleted. You can invite them again.' });
      done();
    } catch (error) {
      setProblem(problemText(error));
    } finally {
      setBusy(null);
    }
  };
  return (
    <div role="group" aria-label={`${person.name}, to confirm`} className="mt-2 flex flex-col gap-2.5 rounded-[10px] border border-solid border-tint-on bg-rail px-3.5 py-3 text-sm leading-5 text-soft">
      {person.problem ? (
        <p role="alert" className="m-0 font-semibold break-words text-bad">BioChef could not check this request. {person.problem} You can only refuse it.</p>
      ) : (
        <>
          <p className="m-0 break-words">Anyone can use a name, so ask {person.name} for their key code, by phone or message, and compare it with this one.</p>
          <span><span className={codeBox}>{person.code}</span></span>
        </>
      )}
      <div className="flex flex-wrap gap-2 narrow:[&>button]:min-h-12 narrow:[&>button]:flex-1">
        {!person.problem && <Button variant="primary" busy={busy === 'yes'} disabled={busy !== null} onClick={() => void decide(true)}>It is the same, confirm</Button>}
        <Button busy={busy === 'no'} disabled={busy !== null} onClick={() => void decide(false)}>{person.problem ? 'Refuse' : 'It isn’t, refuse'}</Button>
      </div>
      {problem && <p role="alert" className="m-0 font-semibold text-bad">{problem}</p>}
    </div>
  );
}

const row = 'flex items-start gap-3 border-0 border-b border-solid border-line-soft py-2.5 narrow:flex-wrap';

function Person({ person, id, refresh }: { person: Asking; id: string; refresh: () => void }) {
  const other = person.account && person.invited && person.account.toLowerCase() !== person.invited.toLowerCase();
  return (
    <li className={row}>
      <div className="flex min-w-0 grow flex-col">
        <b className="font-semibold break-words">{person.name} <span className="font-normal text-muted">({person.sub})</span></b>
        <span className="text-[13px] leading-[18px] break-words text-muted">
          {person.invited ? `Accepted the invitation sent to ${person.invited}` : 'Accepted an invitation'}
          {other ? `. Their account’s email is ${person.account}` : ''}
        </span>
        {person.request.accepted ? (
          <span className="text-[13px] leading-[18px] text-soft">Confirmed. They go into version 1 when you sign it.</span>
        ) : (
          <Confirm person={person} id={id} done={refresh} />
        )}
      </div>
      <span className="shrink-0 text-sm text-soft narrow:hidden">Runs workflows</span>
    </li>
  );
}

function InvitationRow({ invitation, id, refresh }: { invitation: Invitation; id: string; refresh: (text?: string) => void }) {
  const [busy, setBusy] = useState(false);
  const open = invitation.state === 'sent' || invitation.state === 'not_sent';
  const address = unsentLink(invitation.invitation_id);
  const cancel = async () => {
    setBusy(true);
    try {
      await studies.cancelInvitation(id, invitation.invitation_id);
      refresh();
    } catch (error) {
      // They accepted in the meantime: what is left to do is refuse their request.
      refresh(error instanceof ApiError && error.status === 409 ? `${invitation.email ?? 'They'} accepted already, so the invitation cannot be canceled. Refuse their request instead.` : problemText(error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <li className={row}>
      <div className="flex min-w-0 grow flex-col gap-1">
        <b className="font-semibold break-all">{invitation.email ?? 'An address that was deleted'}</b>
        <span className="text-[13px] leading-[18px] text-muted">{invitationText(invitation)}</span>
        {open && address && <UnsentLink address={address} />}
      </div>
      <span className="shrink-0 text-sm text-soft narrow:hidden">Runs workflows</span>
      {open && (
        <button
          type="button"
          aria-label={`Cancel the invitation to ${invitation.email ?? 'this address'}`}
          disabled={busy}
          onClick={() => void cancel()}
          className={`-my-1.5 inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-[10px] border-0 bg-transparent text-soft hover:bg-line-soft ${focusRing}`}
        >
          <X aria-hidden="true" size={18} />
        </button>
      )}
    </li>
  );
}

// Before version 1, whoever created the study invites people here and confirms each one who accepts.
export function StudyPeople({ id, ownName, onChange }: { id: string; ownName: string; onChange?: () => void }) {
  const [people, setPeople] = useState<People | null>(null);
  const [failed, setFailed] = useState('');
  const [notice, setNotice] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [email, setEmail] = useState('');
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const [kept, setKept] = useState(() => keptPlan.read(id));
  const refresh = useCallback((text?: string) => {
    setNotice(text ?? '');
    setAttempt((n) => n + 1);
    onChange?.();
  }, [onChange]);

  useEffect(() => {
    let current = true;
    loadPeople(id).then(
      (next) => {
        if (!current) return;
        setPeople(next);
        setFailed('');
      },
      (error: unknown) => current && setFailed(problemText(error)),
    );
    return () => {
      current = false;
    };
  }, [id, attempt]);

  const waiting = kept?.emails ?? [];
  const sendKept = async () => {
    setBusy(true);
    const { left, problem: wrong } = await inviteAll(id, waiting);
    if (kept) {
      const next = { ...kept, emails: left };
      keptPlan.write(id, next);
      setKept(next);
    }
    setProblem(wrong ?? '');
    setBusy(false);
    refresh();
  };
  const add = async () => {
    const typed = email.trim();
    const listed = (people?.invitations ?? []).filter((i) => i.state === 'sent' || i.state === 'not_sent').flatMap((i) => (i.email ? [i.email] : []));
    const wrong = emailProblem(typed, [...listed, ...waiting]);
    setProblem(wrong ?? '');
    if (wrong) return;
    setBusy(true);
    try {
      await invite(id, typed);
      setEmail('');
      refresh();
    } catch (error) {
      setProblem(problemText(error));
    } finally {
      setBusy(false);
    }
  };

  // A used invitation shows as the request of the person who used it.
  const shown = (people?.invitations ?? []).filter((i) => i.state !== 'canceled' && i.state !== 'used');
  return (
    <section aria-labelledby="people-heading" className="box-border rounded-[14px] border border-solid border-line-soft bg-white px-[22px] py-5 narrow:px-4">
      <h2 id="people-heading" className="m-0 text-[17px] leading-6 font-semibold">People</h2>
      <p className="m-0 mt-1 text-[15px] leading-[22px] text-soft">Each person accepts the invitation and you confirm them. Only then do they go into version 1.</p>
      {failed && (
        <div role="alert" className="mt-3 flex flex-wrap items-center gap-3 text-sm font-semibold text-bad">
          <span>The people did not load. {failed}</span>
          <Button onClick={() => refresh()}>Try again</Button>
        </div>
      )}
      {notice && <p role="alert" className="m-0 mt-3 text-sm font-semibold break-words text-bad">{notice}</p>}
      <ul className="m-0 mt-3 list-none p-0">
        <li className={row}>
          <div className="flex min-w-0 grow flex-col">
            <b className="font-semibold">You</b>
            <span className="text-[13px] leading-[18px] text-muted break-words">{ownName}, who created the study and signs it</span>
          </div>
          <span className="shrink-0 text-sm text-soft narrow:hidden">Runs workflows</span>
        </li>
        {people?.confirmed.map((p) => <Person key={p.request.digest} person={p} id={id} refresh={refresh} />)}
        {people?.asking.map((p) => <Person key={p.request.digest} person={p} id={id} refresh={refresh} />)}
        {shown.map((i) => <InvitationRow key={i.invitation_id} invitation={i} id={id} refresh={refresh} />)}
        {waiting.map((address) => (
          <li key={address} className={row}>
            <div className="flex min-w-0 grow flex-col">
              <b className="font-semibold break-all">{address}</b>
              <span className="text-[13px] leading-[18px] text-muted">Not invited yet</span>
            </div>
          </li>
        ))}
      </ul>
      {!people && !failed && <div className="mt-3"><Spinner label="Loading the people" /></div>}
      {waiting.length > 0 && (
        <div className="mt-3">
          <Button variant="primary" busy={busy} onClick={() => void sendKept()}>{waiting.length === 1 ? 'Send the invitation' : `Send ${waiting.length} invitations`}</Button>
        </div>
      )}
      <div className="mt-4 flex items-end gap-2">
        <div className="min-w-0 grow">
          <Field label="Add someone by email" error={problem || undefined}>
            <Input
              type="email"
              autoComplete="off"
              placeholder="name@institution.org"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void add();
                }
              }}
            />
          </Field>
        </div>
        <div className={problem ? 'mb-[26px]' : ''}>
          <Button busy={busy} onClick={() => void add()}>Invite</Button>
        </div>
      </div>
      <p className="m-0 mt-3 text-[13px] leading-[18px] text-muted">Each one gets an email with a link that works once, for 7 days. They sign in with LS Login and accept, so you don’t need to know if they have an account.</p>
    </section>
  );
}
