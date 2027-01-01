import { X } from 'lucide-react';
import { useCallback, useState } from 'react';
import type { ReactNode } from 'react';
import { digest } from '../../core/signed';
import { emailProblem } from '../../core/studyDraft';
import { shortDay } from '../../core/studyNews';
import { ApiError } from '../../services/http';
import { session } from '../../services/login/login';
import { studies } from '../../services/studies';
import type { Invitation } from '../../services/studies';
import { keptConfirmed, keptPlan } from '../../services/studies/kept';
import { Button } from '../../ui/Button';
import { Dialog, DialogClose } from '../../ui/Dialog';
import { Field } from '../../ui/Field';
import { focusRing } from '../../ui/focus';
import { Input } from '../../ui/Input';
import { Spinner } from '../../ui/Spinner';
import { toast } from '../../ui/Toasts';
import { wrongOf } from './again';
import type { Wrong } from './again';
import { codeBox, ROLE_NAMES, when } from './Invitations';
import { INVITE_WORDS } from './inviting';
import { WrongLine } from './parts';
import { invite, inviteAll, loadPeople, unsentLink } from './people';
import type { Asking, People } from './people';
import { useLive } from './useLive';

// A used invitation shows as the request of the person who used it, and a canceled one does not show.
function invitationText(i: Invitation, linkHere: boolean): string {
  if (i.state === 'declined') return 'Said no';
  if (i.state === 'expired') return `The link ran out on ${shortDay(i.expires_at)}`;
  const works = `The link works once, until ${shortDay(i.expires_at)}`;
  if (i.state === 'sent') return `Invited${i.sent_at ? ` at ${when(i.sent_at)}` : ''}. ${works}`;
  return linkHere ? works : 'The email did not go, and the link was only shown once. Cancel this one and invite them again.';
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

// A member with new keys has the number of the next version, which goes without them if these are refused.
export function Confirm({ person, id, done, next }: { person: Asking; id: string; done: (text?: string) => void; next?: number }) {
  const [busy, setBusy] = useState<'yes' | 'no' | null>(null);
  const [wrong, setWrong] = useState<Wrong | null>(null);
  const decide = async (yes: boolean) => {
    setBusy(yes ? 'yes' : 'no');
    setWrong(null);
    try {
      await (yes ? studies.acceptJoinRequest : studies.refuseJoinRequest)(id, person.request.digest);
      // A version takes only whoever was confirmed here, by the digest of the request worked out here.
      if (yes) keptConfirmed.add(id, await digest(person.request.join_request), new Date());
      if (!yes) toast({ title: `You refused ${person.name}`, body: 'What they sent is deleted. You can invite them again.' });
      done();
    } catch (error) {
      setWrong(wrongOf(error));
    } finally {
      setBusy(null);
    }
  };
  return (
    <div role="group" aria-label={`${person.name}, to confirm`} className="box-border flex basis-full flex-col gap-2.5 rounded-[10px] border border-solid border-tint-on bg-rail px-3.5 py-3 text-sm leading-5 text-soft">
      {person.problem ? (
        <p role="alert" className="m-0 font-semibold break-words text-bad">BioChef could not check this request. {person.problem} You can only refuse it.</p>
      ) : (
        <>
          <p className="m-0 break-words">Anyone can use a name, so ask {person.name} for their key code, by phone or message, and compare it with this one.</p>
          <span><span className={codeBox}>{person.code}</span></span>
        </>
      )}
      {next !== undefined && <p className="m-0 break-words">If you refuse, they are no longer in the study, and go out with version {next}.</p>}
      <div className="flex flex-wrap gap-2 narrow:[&>button]:min-h-12 narrow:[&>button]:flex-1">
        {!person.problem && <Button variant="primary" busy={busy === 'yes'} disabled={busy !== null} onClick={() => void decide(true)}>It is the same, confirm</Button>}
        <Button busy={busy === 'no'} disabled={busy !== null} onClick={() => void decide(false)}>{person.problem ? 'Refuse' : 'It isn’t, refuse'}</Button>
      </div>
      <WrongLine wrong={wrong} />
    </div>
  );
}

// What there is to answer about someone goes under them, over the whole width.
export const row = 'flex flex-wrap items-start gap-3 border-0 border-b border-solid border-line-soft py-2.5';
const words = 'flex min-w-0 flex-1 flex-col';

export function Out({ label, busy, onClick }: { label: string; busy?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={busy}
      onClick={onClick}
      className={`-my-1.5 -mr-3 inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-[10px] border-0 bg-transparent text-soft hover:bg-line-soft ${focusRing}`}
    >
      <X aria-hidden="true" size={18} />
    </button>
  );
}

export const Role = ({ children }: { children: ReactNode }) => <span className="shrink-0 text-sm text-soft narrow:hidden">{children}</span>;

// Someone who accepted, with what to compare before they are confirmed. `mark` goes before their name.
export function Person({ person, id, refresh, mark }: { person: Asking; id: string; refresh: (text?: string) => void; mark?: ReactNode }) {
  const other = person.account && person.invited && person.account.toLowerCase() !== person.invited.toLowerCase();
  return (
    <li className={row}>
      {mark}
      <div className={words}>
        <b className="font-semibold break-words">{person.name} <span className="font-normal text-muted">({person.sub})</span></b>
        <span className="text-[13px] leading-[18px] break-words text-muted">
          {person.invited ? `Accepted the invitation sent to ${person.invited}` : 'Accepted an invitation'}
          {other ? `. Their account’s email is ${person.account}` : ''}
        </span>
        {person.request.accepted && <span className="text-[13px] leading-[18px] text-soft">Confirmed. They go into version 1 when you sign it.</span>}
      </div>
      <Role>{ROLE_NAMES[person.request.role] ?? person.request.role}</Role>
      {person.request.accepted ? <TakeOut person={person} id={id} refresh={refresh} into={1} /> : <Confirm person={person} id={id} done={refresh} />}
    </li>
  );
}

// Someone confirmed whom no version lists yet, or not with these keys, is refused after all.
export function TakeOut({ person, id, refresh, into }: { person: Asking; id: string; refresh: (text?: string) => void; into: number }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const takeOut = async () => {
    setBusy(true);
    try {
      await studies.refuseJoinRequest(id, person.request.digest);
      refresh();
    } catch (error) {
      refresh(wrongOf(error).text);
    } finally {
      setBusy(false);
      setAsking(false);
    }
  };
  return (
    <>
      <Out label={`Take ${person.name} out`} onClick={() => setAsking(true)} />
      <Dialog
        open={asking}
        onOpenChange={setAsking}
        title={`Take ${person.name} out of the study?`}
        description={`What they sent is deleted, and they do not go into version ${into}. You can invite them again.`}
        actions={
          <>
            <DialogClose><Button>Keep them</Button></DialogClose>
            <Button variant="danger" busy={busy} onClick={() => void takeOut()}>Take them out</Button>
          </>
        }
      />
    </>
  );
}

export function InvitationRow({ invitation, id, refresh, mark }: { invitation: Invitation; id: string; refresh: (text?: string) => void; mark?: ReactNode }) {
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
      refresh(error instanceof ApiError && error.status === 409 ? `${invitation.email ?? 'They'} accepted already, so the invitation cannot be canceled. Refuse their request instead.` : wrongOf(error).text);
    } finally {
      setBusy(false);
    }
  };
  return (
    <li className={row}>
      {mark}
      <div className={`${words} gap-1`}>
        <b className="font-semibold break-all">{invitation.email ?? 'Someone you invited'}</b>
        <span className="text-[13px] leading-[18px] text-muted">{invitationText(invitation, address !== null)}</span>
        {open && address && <UnsentLink address={address} />}
      </div>
      <Role>{ROLE_NAMES[invitation.role] ?? invitation.role}</Role>
      {open && <Out label={`Cancel the invitation to ${invitation.email ?? 'this address'}`} busy={busy} onClick={() => void cancel()} />}
    </li>
  );
}

export const shownInvitations = (people: People | undefined) => (people?.invitations ?? []).filter((i) => i.state !== 'canceled' && i.state !== 'used');

// The addresses written when the study was created and not invited yet, and the field that invites one
// more. The page shows the rows in its list, and the rest under it.
export function useInviting(id: string, people: People | undefined, refresh: (text?: string) => void) {
  const [email, setEmail] = useState('');
  const [problem, setProblem] = useState('');
  const [wrong, setWrong] = useState<Wrong | null>(null);
  const [busy, setBusy] = useState<'one' | 'kept' | null>(null);
  const [kept, setKept] = useState(() => keptPlan.read(id));
  const waiting = kept?.emails ?? [];
  const keepOnly = (emails: string[]) => {
    if (!kept) return;
    const next = { ...kept, emails };
    keptPlan.write(id, next);
    setKept(next);
  };
  const sendKept = async () => {
    setBusy('kept');
    setWrong(null);
    const { left, error } = await inviteAll(id, waiting);
    keepOnly(left);
    if (error) setWrong(wrongOf(error));
    setBusy(null);
    refresh();
  };
  const add = async () => {
    const typed = email.trim();
    const listed = (people?.invitations ?? []).filter((i) => i.state === 'sent' || i.state === 'not_sent').flatMap((i) => (i.email ? [i.email] : []));
    const bad = emailProblem(typed, [...listed, ...waiting, session()?.person.email ?? '']);
    setProblem(bad ?? '');
    setWrong(null);
    if (bad) return;
    setBusy('one');
    try {
      await invite(id, typed);
      setEmail('');
      refresh();
    } catch (error) {
      setWrong(wrongOf(error));
    } finally {
      setBusy(null);
    }
  };

  const rows = waiting.map((address) => (
    <li key={address} className={row}>
      <div className={words}>
        <b className="font-semibold break-all">{address}</b>
        <span className="text-[13px] leading-[18px] text-muted">Not invited yet</span>
      </div>
      <Out label={`Take ${address} out`} busy={busy === 'kept'} onClick={() => keepOnly(waiting.filter((other) => other !== address))} />
    </li>
  ));
  const send = waiting.length > 0 && (
    <div className="mt-3">
      <Button variant="primary" busy={busy === 'kept'} disabled={busy === 'one'} onClick={() => void sendKept()}>{waiting.length === 1 ? 'Send the invitation' : `Send ${waiting.length} invitations`}</Button>
    </div>
  );
  const form = (
    <>
      <div className="flex items-start gap-2">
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
        {/* Beside the field, under the height of its label. */}
        <div className="mt-6">
          <Button busy={busy === 'one'} disabled={busy === 'kept'} onClick={() => void add()}>Invite</Button>
        </div>
      </div>
      {wrong && <div className="mt-2"><WrongLine wrong={wrong} /></div>}
      <p className="m-0 mt-3 text-[13px] leading-[18px] text-muted">Each one gets an email with a link that works once, for 7 days. They sign in with LS Login and accept, so you don’t need to know if they have an account.</p>
    </>
  );
  return { rows, send, form };
}

// Before version 1, whoever created the study invites people here and confirms each one who accepts.
// It reads again by itself, so whoever accepts shows up while the two are on the phone.
export function StudyPeople({ id, ownName, onChanged }: { id: string; ownName: string; onChanged: () => void }) {
  const load = useCallback(() => loadPeople(id), [id]);
  const { data: people, problem: failed, again, reload } = useLive(load);
  const [notice, setNotice] = useState('');
  const refresh = useCallback(
    (text = '') => {
      setNotice(text);
      reload();
      onChanged();
    },
    [reload, onChanged],
  );
  const inviting = useInviting(id, people, refresh);
  return (
    <section aria-labelledby="people-heading" className="box-border rounded-[14px] border border-solid border-line-soft bg-white px-[22px] py-5 narrow:px-4">
      <h2 id="people-heading" className="m-0 text-[17px] leading-6 font-semibold">People</h2>
      <p className="m-0 mt-1 text-[15px] leading-[22px] text-soft">Each person accepts the invitation and you confirm them. Only then do they go into version 1.</p>
      {/* Once they are here, the page says by itself that it is not up to date. */}
      {failed && !people && (
        <div role="alert" className="mt-3 flex flex-wrap items-center gap-3 text-sm font-semibold text-bad">
          <span>The people did not load. {failed}</span>
          <Button onClick={again.go}>{again.label}</Button>
        </div>
      )}
      {notice && <p role="alert" className="m-0 mt-3 text-sm font-semibold break-words text-bad">{notice}</p>}
      <ul className="m-0 mt-3 list-none p-0">
        <li className={row}>
          <div className={words}>
            <b className="font-semibold">You</b>
            <span className="text-[13px] leading-[18px] text-muted break-words">{ownName}, who created the study and signs it</span>
          </div>
          <Role>{ROLE_NAMES.runs_jobs}</Role>
        </li>
        {people?.confirmed.map((p) => <Person key={p.request.digest} person={p} id={id} refresh={refresh} />)}
        {people?.asking.map((p) => <Person key={p.request.digest} person={p} id={id} refresh={refresh} />)}
        {shownInvitations(people).map((i) => <InvitationRow key={i.invitation_id} invitation={i} id={id} refresh={refresh} />)}
        {inviting.rows}
      </ul>
      {!people && !failed && <div className="mt-3"><Spinner label="Loading the people" /></div>}
      {inviting.send}
      <div className="mt-4">{inviting.form}</div>
    </section>
  );
}
