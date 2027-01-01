import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { byName } from '../../core/approvals';
import { noEdits } from '../../core/nextVersion';
import type { Edits } from '../../core/nextVersion';
import { picked } from '../../core/studyDraft';
import { dayMonth, ended, longDay, names, shortDay } from '../../core/studyNews';
import type { VersionDoc } from '../../core/studyWords';
import { keptConfirmed, keptEdits } from '../../services/studies/kept';
import type { ListState } from '../../services/useSiteList';
import { Button } from '../../ui/Button';
import { Card } from '../../ui/Card';
import { Field } from '../../ui/Field';
import { focusRing } from '../../ui/focus';
import { Initials } from '../../ui/Initials';
import { Input } from '../../ui/Input';
import { Spinner } from '../../ui/Spinner';
import { toast } from '../../ui/Toasts';
import { wrongOf } from './again';
import type { Wrong } from './again';
import { ROLE_NAMES, when } from './Invitations';
import { Data } from './NewStudySteps';
import { WrongLine } from './parts';
import { AcceptanceMissing, askAgain, endPassed, heldEnd, makeNext, readNext, SIGN_WORDS, signVersion, standingOf } from './signing';
import type { NextFacts, Proposing } from './signing';
import { Changes, Compare, foot, ReadBox, wordsText, WholeVersion } from './SignVersion';
import { accepted, latest, memberName, personName, unsigned } from './study';
import type { Study } from './study';
import { Confirm, InvitationRow, Out, Person, Role, row, shownInvitations, TakeOut, useInviting } from './StudyPeople';
import { useLive } from './useLive';
import { useRead } from './useRead';

const section = 'box-border flex flex-col gap-4 rounded-[14px] border border-solid border-line-soft bg-white px-[18px] py-4 narrow:px-4';
const title = 'm-0 text-[17px] leading-6 font-semibold';
const small = 'text-[13px] leading-[18px] break-words';
const link = `m-0 min-h-11 cursor-pointer self-start rounded-sm border-0 bg-transparent p-0 font-sans text-[15px] leading-[22px] font-medium text-action-dark underline underline-offset-3 ${focusRing}`;
const dayOf = (iso: string) => iso.slice(0, 10);
const sign = (many: string[]) => (many.length === 1 ? 'signs' : 'sign');

// What is chosen here stays in this browser until it is signed or undone.
function useEdits(id: string) {
  const [edits, setEdits] = useState<Edits>(() => ({ ...noEdits(), ...keptEdits.read(id) }));
  const change = (part: Partial<Edits>) => {
    const next = { ...edits, ...part };
    setEdits(next);
    keptEdits.write(id, next);
  };
  const undo = () => {
    setEdits(noEdits());
    keptEdits.write(id, null);
  };
  return { edits, change, undo };
}

// The datasets asked of each node, by node.
type NodeData = Record<string, string[]>;
const dataOf = (doc: VersionDoc): NodeData => Object.fromEntries(doc.nodes.map((n) => [n.node, n.datasets]));
const withSome = (data: NodeData): NodeData => Object.fromEntries(Object.entries(data).filter(([, ids]) => ids.length));
const sameData = (a: NodeData, b: NodeData) => Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([node, ids]) => ids.length === b[node]?.length && ids.every((id) => b[node].includes(id)));
const dataWords = (data: NodeData) => {
  const count = picked({ data });
  return `${count} ${count === 1 ? 'dataset' : 'datasets'} in ${names(Object.keys(data))}`;
};

// The next version as it would be signed now, made again whenever something it comes from changes.
function useNext(study: Study, facts: NextFacts | undefined, edits: Edits) {
  const [made, setMade] = useState<{ next: Proposing | null; wrong: Wrong | null }>({ next: null, wrong: null });
  useEffect(() => {
    if (!facts) return;
    let live = true;
    makeNext(study, facts, edits).then(
      (next) => live && setMade({ next, wrong: null }),
      (error: unknown) => live && setMade({ next: null, wrong: wrongOf(error) }),
    );
    return () => {
      live = false;
    };
  }, [study, facts, edits]);
  return made;
}

// Who is in a study that has a version, and until when it runs, for whoever created it. Any change is a
// new version, which they read and sign here.
export function MembersAndDates({ study, reload }: { study: Study; reload: () => void }) {
  const id = study.summary.study_id;
  const version = latest(study.view)!;
  const doc = version.study_version as unknown as VersionDoc;
  const load = useCallback(() => readNext(id), [id]);
  const { data: facts, problem: failed, again, reload: readPeople } = useLive(load);
  const { edits, change, undo } = useEdits(id);
  const { next, wrong } = useNext(study, facts, edits);
  const [notice, setNotice] = useState('');
  const [inviting, setInviting] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [picking, setPicking] = useState(false);
  const [open, setOpen] = useState(false);
  const refresh = useCallback(
    (text = '') => {
      setNotice(text);
      readPeople();
      reload();
    },
    [readPeople, reload],
  );
  const invite = useInviting(id, facts?.people, refresh);

  const missing = unsigned(version);
  const undecided = study.nodes.filter((n) => n.state === 'pending').map((n) => n.node);
  const out = edits.out.filter((name) => doc.members.some((m) => m.member === name));
  const over = ended(study.facts, new Date());
  // Once signed, the panel says what is waited for, and changing it again is one press away.
  const waits = !over && (missing.length > 0 || undecided.length > 0);
  const editing = !waits || open || out.length > 0 || edits.ends !== null || edits.data !== null;
  const number = version.version + 1;
  const into = `version ${number}`;

  if (reviewing && next) {
    return (
      <SignNext
        study={study}
        next={next}
        reread={readPeople}
        onCancel={() => setReviewing(false)}
        onSigned={() => {
          setReviewing(false);
          setOpen(false);
          undo();
          refresh();
        }}
      />
    );
  }

  const dataNow = withSome(dataOf(doc));
  if (picking) {
    const sites: ListState = facts ? { state: 'ready', ...facts.sites } : failed ? { state: 'failed', reason: failed } : { state: 'loading' };
    return (
      <PickData
        number={number}
        start={edits.data ?? dataNow}
        sites={sites}
        retry={readPeople}
        onCancel={() => setPicking(false)}
        onDone={(data) => {
          setPicking(false);
          change({ data: sameData(data, dataNow) ? null : data });
        }}
      />
    );
  }

  const held = heldEnd(study);
  const endProblem = endPassed(edits.ends ? `${edits.ends}T23:59:59Z` : held, edits, new Date());
  // An earlier end set before is in the next version too, and by itself asks for none.
  // Someone confirmed where this browser did not see it goes in once compared here, in the review.
  const changed = (next?.changes.some((c) => c.field !== 'ends_at' || edits.ends !== null) ?? false) || (next?.compare.length ?? 0) > 0;
  const newKeys = facts?.people.asking.some((p) => doc.members.some((m) => m.ls_aai_id === p.sub)) ?? false;
  const listed = new Set(doc.members.map((m) => m.ls_aai_id));
  const confirmedOn = (digest: string) => {
    const at = keptConfirmed.read(id).find((c) => c.digest === digest)?.at;
    return at ? ` on ${dayMonth(at)}` : '';
  };

  const members = doc.members.map((m) => {
    const name = memberName(m as never);
    if (m.member === doc.proposer) return <MemberRow key={m.member} name={name} shown="You" role="Created it, runs workflows" />;
    const { standing, request } = facts ? standingOf(m, facts.requests) : { standing: 'in' as const, request: undefined };
    const role = m.signing_key ? 'Runs workflows' : 'Gets results';
    const asking = facts?.people.asking.find((p) => p.request.digest === request?.digest);
    const confirmed = facts?.people.confirmed.find((p) => p.request.digest === request?.digest);
    if (standing === 'left') {
      const at = study.left?.get(m.ls_aai_id ?? '');
      return <MemberRow key={m.member} name={name} role={role} gone line={`${at ? `Left on ${longDay(at)}` : 'No longer in the study'}. They go out with ${into}.`} />;
    }
    if (standing === 'new keys' && asking) return <MemberRow key={m.member} name={name} role={role} line="Has new keys"><Confirm person={asking} id={id} done={refresh} next={number} /></MemberRow>;
    // Who was to go out before their new keys came still goes out once these are confirmed.
    if (out.includes(m.member)) {
      return <MemberRow key={m.member} name={name} role={role} gone line={`Goes out with ${into}`} act={<Button onClick={() => change({ out: out.filter((o) => o !== m.member) })}>Keep</Button>} />;
    }
    if (standing === 'new keys, confirmed' && confirmed) {
      return <MemberRow key={m.member} name={name} role={role} line={`New keys, confirmed${confirmedOn(confirmed.request.digest)}`} act={<TakeOut person={confirmed} id={id} refresh={refresh} into={number} />} />;
    }
    const signed = accepted(version, m.member);
    return (
      <MemberRow
        key={m.member}
        name={name}
        role={role}
        line={missing.length === 0 ? null : signed ? `Signed version ${version.version}` : `Hasn’t signed version ${version.version} yet`}
        late={!signed}
        act={editing && <Out label={`Take ${name} out`} onClick={() => change({ out: [...out, m.member] })} />}
      />
    );
  });

  // The version each node is on now holds there until it approves the next one, while the study goes on.
  const holds = (nodes: string[]) => {
    const on = nodes.map((node) => (study.nodes.some((n) => n.node === node && n.state === 'approved') ? version.version : study.held.get(node)));
    const numbers = [...new Set(on.filter((number) => number !== undefined))];
    return numbers.length && !over ? [`Until a node does, ${numbers.length === 1 ? `version ${numbers[0]}` : 'the version it approved before'} holds there.`] : [];
  };
  const mine = version.acceptances.find((a) => a.member === doc.proposer);
  const next_ = missing.map(memberName);
  const status = [
    `You signed version ${version.version}${mine ? ` at ${when(mine.at)}` : ''}.`,
    ...(next_.length ? [`${names(next_)} ${sign(next_)} it next.`] : []),
    ...(undecided.length ? [`${next_.length ? 'Then ' : ''}${names(undecided)} ${undecided.length === 1 ? 'approves' : 'approve'} it${next_.length ? '' : ' next'}.`] : []),
    ...holds(undecided),
  ].join(' ');
  // What changes without anyone choosing it, because the list of nodes is not the same since.
  const sites = facts?.sites.list.nodes;
  const asks = [
    ...(sites ? doc.nodes.filter((n) => !sites.some((s) => s.node === n.node)).map((n) => `${n.node} is no longer in the list of nodes, so ${into} goes without it.`) : []),
    ...(next?.changes ?? []).filter((c) => c.field === 'nodes' && c.title.endsWith('has a new key')).map((c) => `${c.title} in the list of nodes, and ${into} names it.`),
    `Every member signs ${into}. Then each node approves it, the access to its data, and the workflows again.`,
    ...holds(study.nodes.map((n) => n.node)),
  ].join(' ');

  return (
    <section aria-labelledby="members-heading" className={section}>
      <h2 id="members-heading" className={title}>Members, data and dates</h2>
      {failed && !facts && (
        <div role="alert" className="flex flex-wrap items-center gap-3 text-sm font-semibold text-bad">
          <span>Who joined since did not load. {failed}</span>
          <Button onClick={again.go}>{again.label}</Button>
        </div>
      )}
      {notice && <p role="alert" className="m-0 text-sm font-semibold break-words text-bad">{notice}</p>}
      <ul className="m-0 list-none p-0">
        {members}
        {facts?.people.confirmed.filter((p) => !listed.has(p.sub)).map((p) => (
          <MemberRow key={p.request.digest} name={p.name} role={ROLE_NAMES[p.request.role] ?? p.request.role} line={`New, confirmed${confirmedOn(p.request.digest)}`} act={<TakeOut person={p} id={id} refresh={refresh} into={number} />} />
        ))}
        {facts?.people.asking.filter((p) => !listed.has(p.sub)).map((p) => <Person key={p.request.digest} person={p} id={id} refresh={refresh} mark={<Initials name={p.name} />} />)}
        {shownInvitations(facts?.people).map((i) => <InvitationRow key={i.invitation_id} invitation={i} id={id} refresh={refresh} mark={<Initials name={i.email ?? '?'} />} />)}
        {invite.rows}
      </ul>
      {!facts && !failed && <Spinner label="Reading who joined since" />}
      {invite.send}
      {editing && !over && (inviting ? invite.form : <button type="button" className={link} onClick={() => setInviting(true)}>Invite someone</button>)}

      <div className="grid grid-cols-2 gap-4 narrow:grid-cols-1">
        {doc.starts_at && (
          <div className="flex flex-col gap-1.5">
            <span className="text-[13px] leading-[18px] font-semibold text-soft">Starts</span>
            <span className="py-2.5 text-[15px] leading-[22px]">{shortDay(doc.starts_at)}</span>
          </div>
        )}
        {editing ? (
          <Field label="Ends" error={endProblem ?? undefined}>
            <Input type="date" value={edits.ends ?? dayOf(held)} min={dayOf(new Date().toISOString())} onChange={(e) => change({ ends: e.target.value === dayOf(held) ? null : e.target.value || null })} />
          </Field>
        ) : (
          <div className="flex flex-col gap-1.5">
            <span className="text-[13px] leading-[18px] font-semibold text-soft">Ends</span>
            <span className="py-2.5 text-[15px] leading-[22px]">{shortDay(held)}</span>
          </div>
        )}
      </div>
      {edits.ends && !endProblem && edits.ends < dayOf(held) && (
        <p className="m-0 text-[13px] leading-[18px] text-muted">To end it sooner you don’t need a new version. End the study, below, holds at once in every node.</p>
      )}
      {!over && (
        <div className="flex flex-col">
          <span className="text-[13px] leading-[18px] font-semibold text-soft">Data</span>
          <span className="pt-1.5 text-[15px] leading-[22px] break-words">{dataWords(edits.data ?? dataNow)}</span>
          {edits.data && <span className="text-[13px] leading-[18px] break-words text-muted">Before, {dataWords(dataNow)}</span>}
          {editing && <button type="button" className={link} onClick={() => setPicking(true)}>Change the data</button>}
        </div>
      )}

      {wrong && <WrongLine wrong={wrong} />}
      {editing && changed ? (
        <>
          <p className="m-0 rounded-lg bg-warn-bg px-3 py-2.5 text-sm leading-5 break-words text-warn">{asks}</p>
          <div className={`${foot} narrow:bg-white`}>
            <Button variant="primary" disabled={endProblem !== null || newKeys} onClick={() => setReviewing(true)}>Review and sign {into}</Button>
            {(out.length > 0 || edits.ends !== null || edits.data !== null) && <Button onClick={undo}>Undo changes</Button>}
          </div>
          {newKeys && <p className="m-0 text-[13px] leading-[18px] text-warn">Confirm the new keys first, or refuse them.</p>}
        </>
      ) : (
        waits && (
          <>
            <p role="status" className="m-0 rounded-lg bg-tint px-3 py-2.5 text-sm leading-5 break-words text-deep">{status}</p>
            {!editing && <div><Button onClick={() => setOpen(true)}>Change it again</Button></div>}
          </>
        )
      )}
    </section>
  );
}

// The nodes and the datasets the next version asks for, in place of the panel while they are chosen.
function PickData({ number, start, sites, retry, onCancel, onDone }: { number: number; start: NodeData; sites: ListState; retry: () => void; onCancel: () => void; onDone: (data: NodeData) => void }) {
  const [data, setData] = useState(start);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return (
    <section aria-labelledby="data-heading" className={section}>
      <div>
        <h2 id="data-heading" ref={heading} tabIndex={-1} className={`${title} outline-none`}>Data in version {number}</h2>
        <p className="m-0 mt-1 text-[15px] leading-[22px] text-soft">Tick what the study needs from each node. One you add is asked to take part, and its manager says yes or no.</p>
      </div>
      <Data form={{ data }} change={(next) => setData(next.data)} list={sites} retry={retry} />
      <div className={`${foot} narrow:bg-white`}>
        <Button variant="primary" disabled={picked({ data }) === 0} onClick={() => onDone(withSome(data))}>Done</Button>
        <Button onClick={onCancel}>Cancel</Button>
      </div>
    </section>
  );
}

function MemberRow({ name, shown = name, role, line = null, late = false, gone = false, act, children }: { name: string; shown?: string; role: string; line?: string | null; late?: boolean; gone?: boolean; act?: ReactNode; children?: ReactNode }) {
  return (
    <li className={row}>
      <Initials name={name} />
      <div className="flex min-w-0 flex-1 flex-col pt-1">
        <span className={`font-semibold break-words ${gone ? 'text-muted line-through' : ''}`}>{shown}</span>
        <span className={`${small} hidden text-soft narrow:block`}>{role}</span>
        {line && <span className={`${small} ${late ? 'text-warn' : 'text-muted'}`}>{line}</span>}
      </div>
      <span className="pt-1"><Role>{role}</Role></span>
      {act}
      {children}
    </li>
  );
}

// The workflows that go on in the next version, and in which nodes each runs now. The nodes approve again
// the ones left ticked.
function useAgain(study: Study) {
  const rows = byName(study.approvals ?? [], study.view?.workflows).flatMap(({ name, main, versionOf }) => {
    if (main.stored.withdrawn) return [];
    const approved = main.cells.filter((c) => c.state === 'approved').map((c) => c.node);
    const asked = main.stored.asked_at !== null && !main.cells.every((c) => c.state === 'refused');
    return [{ digest: main.stored.digest, name: `${name}, version ${versionOf(main)}`, approved, asked }];
  });
  const [changed, setChanged] = useState<Record<string, boolean>>({});
  const ticked = rows.filter((w) => changed[w.digest] ?? w.asked);
  return { rows, ticked, tick: (digest: string, on: boolean) => setChanged((last) => ({ ...last, [digest]: on })) };
}

function SignNext({ study, next, reread, onCancel, onSigned }: { study: Study; next: Proposing; reread: () => void; onCancel: () => void; onSigned: () => void }) {
  const id = study.summary.study_id;
  const again = useAgain(study);
  const [read, setRead] = useRead(next.body ? JSON.stringify(next.body) + wordsText(next.words) : '');
  const [busy, setBusy] = useState(false);
  const [wrong, setWrong] = useState<Wrong | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  const many = again.ticked.length;
  const each = { field: 'nodes', title: 'Each node approves it again', text: many ? `The study, the access to its data, and ${many === 1 ? 'its workflow' : `its ${many} workflows`}` : 'The study, and the access to its data' };

  const signIt = async () => {
    setBusy(true);
    setWrong(null);
    let missing: AcceptanceMissing | null = null;
    try {
      await signVersion(study, next).catch((error: unknown) => {
        // The version is there, so what follows it goes on, and the page asks for the acceptance.
        if (!(error instanceof AcceptanceMissing)) throw error;
        missing = error;
      });
      const left = await askAgain(id, again.ticked.map((w) => w.digest));
      const others = next.others;
      toast({ title: `You signed version ${next.version}`, body: others.length ? `${names(others)} ${sign(others)} it next, and then each node decides.` : 'Each node decides next.' });
      if (missing) toast({ title: (missing as AcceptanceMissing).message, kind: 'error' });
      if (left.length) toast({ title: `${names(again.rows.filter((w) => left.includes(w.digest)).map((w) => w.name))} did not go to the nodes. Ask them from the study.`, kind: 'error' });
      onSigned();
    } catch (error) {
      setWrong(wrongOf(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-labelledby="next-heading" className={section}>
      <div>
        <h2 id="next-heading" ref={heading} tabIndex={-1} className={`${title} outline-none`}>Sign version {next.version} of the study</h2>
        <p className="m-0 mt-1 text-[15px] leading-[22px] text-soft">What changes from version {next.version - 1}. The other members read the same before they sign.</p>
      </div>
      <Changes changes={[...next.changes, each]} />
      {again.rows.length > 0 && (
        <fieldset className="m-0 flex flex-col gap-1 border-0 p-0">
          <legend className="mb-1 p-0 text-sm leading-5 font-semibold">The workflows the nodes approve again</legend>
          {again.rows.map((w) => (
            <label key={w.digest} className="flex min-h-11 cursor-pointer items-start gap-3 py-1.5">
              <input type="checkbox" className="mt-0.5 size-[18px] shrink-0 accent-action" checked={again.ticked.includes(w)} onChange={(e) => again.tick(w.digest, e.target.checked)} />
              <span className="flex min-w-0 flex-col">
                <span className="text-[15px] leading-[22px] break-words">{w.name}</span>
                <span className={`${small} text-muted`}>{w.approved.length ? `Runs in ${names(w.approved)} now` : 'No node approved it yet'}</span>
              </span>
            </label>
          ))}
          <p className="m-0 text-[13px] leading-[18px] text-muted">One you untick stays in the study, and you can ask the nodes for it later.</p>
        </fieldset>
      )}
      {next.compare.map((person) => <Compare key={person.request.digest} person={person} id={id} done={reread} />)}
      {next.problems.filter((text) => !next.compare.some((p) => text === SIGN_WORDS.notConfirmedHere(p.name))).map((text) => <p key={text} role="alert" className="m-0 text-sm font-semibold break-words text-bad">{text}</p>)}
      {next.words && <WholeVersion version={next.version} words={next.words} />}
      <ReadBox read={read} setRead={setRead} hint="You sign with the key kept in this browser." />
      <WrongLine wrong={wrong} />
      <div className={`${foot} narrow:bg-white`}>
        <Button variant="primary" busy={busy} disabled={!read || next.problems.length > 0 || !next.body} onClick={() => void signIt()}>Sign version {next.version}</Button>
        <Button disabled={busy} onClick={onCancel}>Cancel</Button>
      </div>
    </section>
  );
}

// Someone confirmed after the last version was signed is in the study, and in no version of it yet.
export function NotInYet({ study, version }: { study: Study; version: number }) {
  const by = study.summary.proposer_name ?? 'Whoever created the study';
  const keys = study.facts.newKeys;
  return (
    <Card>
      <h2 className={title}>{keys ? 'Your new keys go in' : 'You go in'} with version {version}</h2>
      <p className="m-0 mt-2 text-[15px] leading-[22px] text-soft">
        {by} confirmed {keys ? 'them, and signs a new version with them' : 'you, and signs a new version with you in it'}. You sign it too, and each node approves it. Then you run workflows here{keys ? ' again' : ''}.
      </p>
    </Card>
  );
}
