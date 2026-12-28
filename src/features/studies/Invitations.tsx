import { useCallback, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { names, shortDay } from '../../core/studyNews';
import { download } from '../../services/files';
import { createKeys, finishBinding, keysWarning, passwordProblem } from '../../services/keys';
import type { ReadList } from '../../services/siteList';
import { studies } from '../../services/studies';
import type { MyInvitation } from '../../services/studies';
import { openedInvitation } from '../../services/studies/opened';
import type { Opened } from '../../services/studies/opened';
import { Button } from '../../ui/Button';
import { Dialog, DialogClose } from '../../ui/Dialog';
import { focusRing } from '../../ui/focus';
import { KeysDialog } from '../../ui/KeysDialog';
import type { KeysCopy } from '../../ui/KeysDialog';
import { useNarrow } from '../../ui/screen';
import { Spinner } from '../../ui/Spinner';
import { toast } from '../../ui/Toasts';
import { ACCEPT_NOTE, acceptInvitation, declineInvitation, INVITE_WORDS, openInvitation } from './inviting';
import type { Opening } from './inviting';
import { NodeMarks } from './parts';
import { problemText, studyName } from './study';
import type { Study } from './study';
import { timeText } from './useLive';

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
const link = `cursor-pointer rounded-sm border-0 bg-transparent p-0 font-sans text-[15px] font-medium text-action-dark underline underline-offset-3 ${focusRing}`;
const card = 'box-border flex flex-col gap-3 rounded-[14px] border border-solid border-tint-on bg-tint px-[22px] py-5 narrow:px-4';
export const codeBox = 'inline-flex min-h-9 items-center rounded-lg border border-solid border-line bg-white px-3 font-mono text-[17px] tracking-[0.06em] whitespace-nowrap text-ink';

export const when = (iso: string) => {
  const at = new Date(iso);
  return at.toDateString() === new Date().toDateString() ? timeText(at) : `${timeText(at)} on ${shortDay(iso)}`;
};

function Actions({ children }: { children: ReactNode }) {
  return <div className="flex shrink-0 flex-wrap gap-2 narrow:w-full narrow:[&>button]:min-h-12 narrow:[&>button]:flex-1">{children}</div>;
}

async function makeKeys(copyPassword?: string): Promise<KeysCopy | null> {
  const { copy } = await createKeys({ copyPassword });
  if (!copy) return null;
  const bytes = new Uint8Array(copy.bytes);
  const save = () => download(copy.name, bytes, 'application/octet-stream');
  save();
  return { name: copy.name, save };
}

// The invitation this tab opened from a link. Nothing of the study shows until it checks.
export function InviteCard({ nodes, onAnswered }: { nodes: ReadList; onAnswered: () => void }) {
  const narrow = useNarrow();
  const [stash, setStash] = useState<Opened | null>(() => openedInvitation.read());
  const [opening, setOpening] = useState<Opening | null>(null);
  const [failed, setFailed] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [keysOpen, setKeysOpen] = useState(false);
  const [declining, setDeclining] = useState(false);

  useEffect(() => {
    if (!stash) return;
    let current = true;
    setFailed('');
    openInvitation(stash).then(
      (next) => current && setOpening(next),
      (error: unknown) => current && setFailed(problemText(error)),
    );
    return () => {
      current = false;
    };
  }, [stash?.id, stash?.secret, attempt]);

  const accept = useCallback(
    async (from: Opened, role: string) => {
      setBusy(true);
      setProblem('');
      try {
        const done = await acceptInvitation(from, role);
        if (done.kind === 'needs-keys') setKeysOpen(true);
        if (done.kind === 'not-valid') setOpening({ kind: 'not-valid' });
        if (done.kind === 'sent') {
          setStash(null);
          onAnswered();
        }
      } catch (error) {
        setProblem(message(error));
        setStash(openedInvitation.read());
      } finally {
        setBusy(false);
      }
    },
    [onAnswered],
  );

  // Back from LS Login with the keys tied: accepting goes on by itself.
  useEffect(() => {
    if (opening?.kind !== 'open') return;
    finishBinding()
      .then((back) => {
        if (!back || back.note !== ACCEPT_NOTE) return;
        const current = openedInvitation.read();
        if (back.problem || !current) return setProblem(back.problem ?? INVITE_WORDS.notValid);
        void accept(current, opening.opened.role);
      })
      .catch((error: unknown) => setProblem(message(error)));
  }, [opening, accept]);

  if (!stash && opening?.kind !== 'not-valid') return null;
  const forget = () => {
    openedInvitation.clear();
    setStash(null);
    setOpening(null);
  };

  if (failed) {
    return (
      <section aria-label="Your invitation" className={card}>
        <p role="alert" className="m-0 font-semibold text-bad">The invitation did not open. {failed}</p>
        <div><Button onClick={() => setAttempt((n) => n + 1)}>Try again</Button></div>
      </section>
    );
  }
  if (!opening) return <section aria-label="Your invitation" className={card}><Spinner label="Opening the invitation" /></section>;
  if (opening.kind !== 'open') {
    const text = opening.kind === 'not-valid' ? INVITE_WORDS.notValid : `${opening.problem} Ask who sent it what happened.`;
    return (
      <section aria-label="Your invitation" className={card}>
        <p role="alert" className="m-0 font-semibold text-bad">{text}</p>
        <div><Button onClick={forget}>Close</Button></div>
      </section>
    );
  }

  const { opened, inviter } = opening;
  const draft = opened.draft;
  const titles = new Map(nodes.list.nodes.flatMap((n) => n.datasets.map((d) => [`${n.node}/${d.id}`, d.title] as const)));
  const nodeNames = draft.nodes.map((n) => n.node);
  const steps = [
    `You ask to join, signed with the key kept in this browser. ${inviter} gets your name and your public keys.`,
    `${inviter} asks you for your key code, by phone or message, to be sure it is you, and confirms you.`,
    `${inviter} signs version 1 of the study with you in it. You read it here and sign it too.`,
    `${names(nodeNames)} ${nodeNames.length === 1 ? 'decides' : 'each decide'}. From then on you run workflows in ${nodeNames.length === 1 ? 'it' : 'them'} from here.`,
  ];
  const decline = async () => {
    setBusy(true);
    try {
      await declineInvitation(stash!);
      setDeclining(false);
      setStash(null);
      toast({ title: 'You declined the invitation', body: `${inviter} sees that you said no.` });
      onAnswered();
    } catch (error) {
      setDeclining(false);
      setProblem(message(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-labelledby="invitation-name" className={card}>
      <div className="flex items-start justify-between gap-6 narrow:flex-col narrow:gap-3">
        <div className="flex min-w-0 max-w-[70ch] flex-col gap-1.5">
          <p className="m-0 text-[13px] leading-[18px] text-soft break-words">{inviter} invites you. The link works until {shortDay(opened.expires_at)}.</p>
          <h2 id="invitation-name" className="m-0 text-xl leading-7 font-semibold break-words">{draft.name?.trim() || draft.goal}</h2>
          <p className="m-0 break-words whitespace-pre-line">{draft.goal}</p>
          <ul className="m-0 mt-1 flex list-none flex-col gap-1.5 p-0 text-sm text-soft">
            {draft.nodes.map((n) => (
              <li key={n.node} className="flex items-start gap-2">
                <NodeMarks nodes={[n.node]} list={nodes} />
                <span className="min-w-0 break-words"><b className="font-semibold text-ink">{n.node}</b>{n.datasets.length > 0 && `: ${n.datasets.map((d) => titles.get(`${n.node}/${d}`) ?? d).join(', ')}`}</span>
              </li>
            ))}
          </ul>
          <p className="m-0 text-sm text-soft">Your role: Runs workflows. You add workflows, run them in the nodes and see the results.</p>
          <div><button type="button" aria-expanded={more} onClick={() => setMore(!more)} className={link}>{more ? 'Hide what happens next' : 'What happens when you accept'}</button></div>
        </div>
        <Actions>
          <Button variant="primary" busy={busy} onClick={() => void accept(stash!, opened.role)}>Accept</Button>
          <Button disabled={busy} onClick={() => setDeclining(true)}>Decline</Button>
        </Actions>
      </div>
      {more && (
        <div className="border-0 border-t border-solid border-tint-on pt-3">
          <h3 className="m-0 mb-2 text-[15px] font-semibold">What happens when you accept</h3>
          <ol className="m-0 grid list-none grid-cols-2 gap-x-8 gap-y-2 p-0 text-sm leading-5 narrow:grid-cols-1">
            {steps.map((text, index) => (
              <li key={text} className="flex gap-3"><b className="font-semibold text-action-dark">{index + 1}</b><span className="break-words">{text}</span></li>
            ))}
          </ol>
        </div>
      )}
      {problem && <p role="alert" className="m-0 text-sm font-semibold break-words text-bad">{problem}</p>}
      <KeysDialog
        open={keysOpen}
        make={makeKeys}
        passwordProblem={passwordProblem}
        warning={[narrow ? INVITE_WORDS.keysOnPhone : null, keysWarning()].filter(Boolean).join(' ') || null}
        onCancel={() => setKeysOpen(false)}
        onDone={() => {
          setKeysOpen(false);
          void accept(stash!, opened.role);
        }}
      />
      <Dialog
        open={declining}
        onOpenChange={setDeclining}
        title={`Decline the invitation to “${draft.name?.trim() || draft.goal}”?`}
        description={`${inviter} sees that you said no, and the link stops working.`}
        actions={
          <>
            <DialogClose><Button>Keep it</Button></DialogClose>
            <Button variant="danger" busy={busy} onClick={() => void decline()}>Decline</Button>
          </>
        }
      />
    </section>
  );
}

// Whoever accepted waits for the person who created the study, who asks for this code.
export function AcceptedCard({ study, onWithdrawn }: { study: Study; onWithdrawn: () => void }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  if (!study.mine) return null;
  const who = study.summary.proposer_name ?? 'Whoever created the study';
  const withdraw = async () => {
    setBusy(true);
    setProblem('');
    try {
      await studies.withdrawJoinRequest(study.summary.study_id);
      onWithdrawn();
    } catch (error) {
      setProblem(problemText(error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section aria-label={`You accepted ${studyName(study.summary)}`} className={card}>
      <div className="flex items-start justify-between gap-6 narrow:flex-col narrow:gap-3">
        <div className="flex min-w-0 max-w-[70ch] flex-col gap-1.5">
          <p className="m-0 text-[13px] leading-[18px] text-soft">You accepted at {when(study.mine.at)}</p>
          <h2 className="m-0 text-xl leading-7 font-semibold break-words">{studyName(study.summary)}</h2>
          <p className="m-0 break-words">Waiting for {who} to confirm it is you. {who} asks you for your key code, by phone or message.</p>
          <p className="m-0 mt-1 flex flex-wrap items-center gap-3 text-sm text-soft">Your key code <span className={codeBox}>{study.mine.code}</span></p>
        </div>
        <Actions><Button busy={busy} onClick={() => void withdraw()}>Withdraw</Button></Actions>
      </div>
      {problem && <p role="alert" className="m-0 text-sm font-semibold text-bad">{problem}</p>}
    </section>
  );
}

// An invitation by email whose link this browser has not opened. It is accepted from the link only.
export function EmailedInvitations({ invitations }: { invitations: MyInvitation[] }) {
  if (!invitations.length) return null;
  return (
    <ul aria-label="Invitations in your email" className="m-0 flex list-none flex-col gap-2 p-0">
      {invitations.map((i, index) => (
        <li key={`${i.name}-${index}`} className="rounded-lg bg-tint px-4 py-3 break-words">
          You have an invitation to “{i.name}” from {i.invited_by ?? 'someone without a name'}. Open the link in your email.
        </li>
      ))}
    </ul>
  );
}
