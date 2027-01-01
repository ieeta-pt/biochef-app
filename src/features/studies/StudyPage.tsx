import { ArrowLeft } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router-dom';
import type { VersionCell } from '../../core/approvals';
import { formFrom } from '../../core/studyDraft';
import { acceptedText, capital, ended, longDay, shortDay } from '../../core/studyNews';
import { leaveWords, planWords } from '../../core/studyWords';
import { PHRASES, session } from '../../services/login/login';
import type { ReadList } from '../../services/siteList';
import type { StoredVersion } from '../../services/studies';
import { keptPlan, keptStudy } from '../../services/studies/kept';
import { Button } from '../../ui/Button';
import { Card } from '../../ui/Card';
import { focusRing } from '../../ui/focus';
import { Page } from '../../ui/Page';
import { Problem } from '../../ui/Problem';
import { useNarrow } from '../../ui/screen';
import { Spinner } from '../../ui/Spinner';
import { Tabs } from '../../ui/Tabs';
import { AccessCard, CellPanel, gridWidth, StudyWorkflows } from './Approvals';
import type { Chosen } from './Approvals';
import { MembersAndDates, NotInYet } from './MembersAndDates';
import { MemberSign, ProposerSign, WhoSigned } from './SignVersion';
import { StudyPeople } from './StudyPeople';
import { NewsLine, NodeMarks, NotUpdated } from './parts';
import { ExpiredList, RunsMissing, studyPath } from './StudiesPage';
import { useWorkflowActions } from './workflowActions';
import { EndStudy, LeaveStudy } from './EndOrLeave';
import { endsSoon, endsSoonWords } from '../../core/studyEnd';
import { History } from './History';
import { Results } from './Results';
import { accepted, isRead, latest, loadStudies, news, personName, signedByMe, studyName } from './study';
import type { Study } from './study';
import { useLive } from './useLive';
import { useLiveStudy } from './useFollow';
import { useSites } from './useSites';
import { WorkflowVersions } from './WorkflowVersions';
import { SIGN_IN_AGAIN } from './again';

const TABS = { status: 'Status', members: 'Versions and members', results: 'Results', history: 'History' } as const;
type Tab = keyof typeof TABS;

const versionText = (study: Study) => {
  const version = latest(study.view);
  return version ? `${version.version}, ${acceptedText(study.nodes)}` : 'Not signed yet';
};

function Header({ study, narrow }: { study: Study; narrow: boolean }) {
  const { summary } = study;
  const name = studyName(summary);
  const ends = study.facts.endsAt && shortDay(study.facts.endsAt);
  if (narrow) {
    const version = latest(study.view);
    const state = version ? capital(acceptedText(study.nodes)) : 'Not signed yet';
    return (
      <header className="-mx-4 -mt-3 flex items-center gap-2 border-0 border-b border-solid border-line-soft px-1 pb-2">
        <Link to="/studies" aria-label="Back to the studies" className={`inline-flex size-11 shrink-0 items-center justify-center rounded-[10px] text-soft ${focusRing}`}>
          <ArrowLeft aria-hidden="true" size={22} />
        </Link>
        <div className="min-w-0">
          <h1 className="m-0 text-lg leading-6 font-semibold break-words">{name}</h1>
          <p className="m-0 text-[13px] leading-[18px] text-muted">{ends ? `${state}, ends ${ends}` : state}</p>
        </div>
      </header>
    );
  }
  const starts = summary.starts_at && shortDay(summary.starts_at);
  const facts: [string, string][] = [
    ['Created by', summary.role === 'proposer' ? 'You' : (summary.proposer_name ?? 'Someone without a name')],
    ['Runs', starts && ends ? `${starts} to ${ends}` : ends ? `Until ${ends}` : starts ? `From ${starts}` : 'No dates yet'],
    ['Study version', versionText(study)],
  ];
  return (
    <header className="flex flex-wrap items-end justify-between gap-x-10 gap-y-4">
      <div className="min-w-0 max-w-[70ch]">
        <Link to="/studies" className={`rounded-sm text-[15px] font-medium text-action-dark underline underline-offset-3 ${focusRing}`}>
          Studies
        </Link>
        <h1 className="m-0 mt-1 text-[28px] leading-9 font-semibold break-words">{name}</h1>
      </div>
      <dl className="m-0 flex flex-wrap gap-x-8 gap-y-2 text-[13px] leading-[18px]">
        {facts.map(([label, value]) => (
          <div key={label}>
            <dt className="text-muted">{label}</dt>
            <dd className="m-0 text-ink">{value}</dd>
          </div>
        ))}
      </dl>
    </header>
  );
}

// `held` is the version that holds there until it approves the one shown.
function decisionText(row: VersionCell, held?: number): string {
  const on = row.at ? ` on ${shortDay(row.at)}` : '';
  const before = held ? `, so version ${held} holds there` : '';
  switch (row.state) {
    case 'approved': return `Approved${on}`;
    case 'refused': return `Refused${on}${before}`;
    case 'withdrawn': return `Took back its approval${on}`;
    case 'superseded': return 'Replaced by a newer version';
    case 'pending': return `Has not decided yet${before}`;
    case 'gone': return 'no longer in the list of nodes';
    case 'not checked': return 'Not checked, because the list of nodes is past its date.';
    default: return `Not verified. ${row.node}'s signature does not match the list of nodes.`;
  }
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card>
      <h2 className="m-0 mb-3 text-[17px] leading-6 font-semibold">{title}</h2>
      {children}
    </Card>
  );
}

// Before version 1, whoever created the study can start a new draft from this one: a signed draft
// never changes, because the ID of the study is its digest.
function StartOver({ study }: { study: Study }) {
  const navigate = useNavigate();
  const plan = keptPlan.read(study.summary.study_id);
  const unfinished = keptStudy.read() !== null;
  const startOver = () => {
    const { proposer: _proposer, signature: _signature, ...draft } = study.draft;
    keptStudy.write({ form: formFrom({ ...draft, name: draft.name ?? undefined, starts_at: draft.starts_at ?? undefined }, plan), step: 0, signed: null });
    navigate('/studies/new');
  };
  return (
    <Section title="Change what it is for, or its data">
      <p className="m-0 text-[15px] leading-[22px] text-soft">You signed the draft, so it cannot change. Start a new study with the same values, change them there, and invite the people again.</p>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Button onClick={startOver}>Start over from this one</Button>
        <span className="text-sm text-muted">
          {unfinished ? 'This replaces the new study you were writing. ' : ''}This draft stays in the registry without a version, and goes by itself after a while.
        </span>
      </div>
    </Section>
  );
}

// On a phone what a box says opens over the page, and lives in the history entry, so that the back
// button closes it. A notice of the bar opens the page on a box the same way.
const chosenOf = (state: unknown): Chosen | null => {
  const cell = (state as { cell?: Partial<Chosen> } | null)?.cell;
  return typeof cell?.digest === 'string' && typeof cell.node === 'string' ? { digest: cell.digest, node: cell.node } : null;
};

function Status({ study, nodes, reload, narrow }: { study: Study; nodes: ReadList; reload: () => void; narrow: boolean }) {
  const version = latest(study.view);
  const creating = study.summary.role === 'proposer';
  if (!version) {
    return (
      <div className="flex flex-col gap-4">
        <NewsLine news={news(study)} />
        {creating && <StudyPeople id={study.summary.study_id} ownName={personName(study.draft.proposer)} onChanged={reload} />}
        {creating && <ProposerSign study={study} onSigned={reload} />}
        {creating && <StartOver study={study} />}
      </div>
    );
  }
  return <Signed study={study} version={version} nodes={nodes} reload={reload} narrow={narrow} />;
}

// What each node decided about the version. It leads the status until every node has approved, and is
// always with the version.
function NodeDecisions({ study, version, nodes }: { study: Study; version: StoredVersion; nodes: ReadList }) {
  return (
    <Section title={`What each node decided about version ${version.version}`}>
      <WhoSigned version={version} waiting={study.nodes.some((row) => row.state === 'pending')} />
      <ul className="m-0 mt-2 list-none p-0">
        {study.nodes.map((row) => (
          <li key={row.node} className="flex gap-3 border-0 border-b border-solid border-line-soft py-3 last:border-b-0">
            <NodeMarks nodes={[row.node]} list={nodes} />
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="font-semibold break-words">
                {row.node}
                {row.state === 'gone' && <span className="font-normal text-muted">, {decisionText(row)}</span>}
              </span>
              {row.state !== 'gone' && <span className={`text-sm break-words ${row.state === 'not verified' ? 'text-bad' : 'text-soft'}`}>{decisionText(row, study.held.get(row.node))}</span>}
              {row.comment && <span className="text-sm break-words text-muted">“{row.comment}”</span>}
            </div>
          </li>
        ))}
      </ul>
    </Section>
  );
}

// The status of a study that has a version.
function Signed({ study: read, version, nodes, reload, narrow }: { study: Study; version: StoredVersion; nodes: ReadList; reload: () => void; narrow: boolean }) {
  const { study, followed } = useLiveStudy(read, nodes);
  // Who is online is read again with the study, every 30 seconds.
  const sites = useSites(read);
  const offline = new Set(sites ? [...sites].filter(([, status]) => status === 'offline').map(([node]) => node) : []);
  const location = useLocation();
  const navigate = useNavigate();
  const [chosenHere, setChosenHere] = useState<Chosen | null>(null);
  const actions = useWorkflowActions(study, version, reload);
  const chosenThere = chosenOf(location.state);
  const chosen = narrow ? chosenThere : (chosenHere ?? chosenThere);
  const choose = (next: Chosen) => (narrow ? navigate(location.pathname, { state: { cell: next } }) : setChosenHere(next));
  const close = () => {
    if (narrow) {
      navigate(-1);
      return;
    }
    const back = chosen;
    setChosenHere(null);
    if (chosenThere) navigate(location.pathname, { replace: true, state: null });
    // Focus goes back to the box that opened it.
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-cell="${CSS.escape(`${back?.digest}/${back?.node}`)}"]`)?.focus());
  };
  const panel = chosen && <CellPanel study={study} list={nodes} pick={chosen} onClose={close} phone={narrow} actions={actions} offline={offline} onChanged={reload} />;
  const approved = study.nodes.every((row) => row.state === 'approved');
  const over = ended(study.facts, new Date());
  // The second column goes under the first when the grid does not fit beside it.
  return (
    <div className="flex flex-wrap items-start gap-4">
      <div className="flex grow-[999] basis-0 flex-col gap-4" style={{ minWidth: `min(100%, ${gridWidth(study.nodes.length)}px)` }}>
        <NewsLine news={news(study)} />
        {study.facts.goesIn && !over && <NotInYet study={study} version={study.facts.goesIn} />}
        {study.otherKeys && !over && (
          <p className="m-0 rounded-[10px] bg-warn-bg px-4 py-3 text-[15px] leading-[22px] text-warn">
            The keys in this browser are not the ones this study has for you, so nothing you send here would run.{' '}
            <Link to="/account" className={`rounded-sm font-medium text-action-dark underline underline-offset-3 ${focusRing}`}>{study.summary.role === 'proposer' ? 'Bring them from your copy' : 'Bring them, or send the study these'}</Link>
          </p>
        )}
        {!study.facts.signedByMe && !over && <MemberSign study={study} version={version} onSigned={reload} />}
        {!approved && <NodeDecisions study={study} version={version} nodes={nodes} />}
        {study.runs === null && <RunsMissing />}
        {followed.signedOut && <NotUpdated since={new Date()} problem={PHRASES.keepUpToDate} again={SIGN_IN_AGAIN} />}
        {!followed.signedOut && followed.since && <NotUpdated since={followed.since} problem="A run stopped coming live. The page connects again by itself." again={{ label: 'Read it now', go: reload }} />}
        <StudyWorkflows study={study} version={version} list={nodes} picked={chosen} onPick={choose} narrow={narrow} actions={actions} offline={offline} />
      </div>
      <div className="flex min-w-0 grow basis-[380px] flex-col gap-4">
        {panel}
        <AccessCard study={study} version={version} list={nodes} />
      </div>
      {actions.dialogs}
    </div>
  );
}

function Members({ study, nodes, reload }: { study: Study; nodes: ReadList; reload: () => void }) {
  const version = latest(study.view);
  const titles = new Map(nodes.list.nodes.flatMap((n) => n.datasets.map((d) => [`${n.node}/${d.id}`, d.title] as const)));
  const studyNodes = version?.study_version.nodes ?? study.draft.nodes;
  const people = version
    ? version.study_version.members.map((m) => {
        const proposer = m.member === version.study_version.proposer;
        const signed = accepted(version, m.member);
        const left = 'ls_aai_id' in m ? study.left?.get(m.ls_aai_id) : undefined;
        return {
          key: m.member,
          name: 'binding_token' in m ? personName(m) : m.member,
          role: proposer ? 'Created it, runs workflows' : 'Runs workflows',
          signed: left ? `Left on ${longDay(left)}` : signed ? `Signed version ${version.version}` : `Hasn’t signed version ${version.version} yet`,
          late: !signed && !left,
        };
      })
    : [{ key: 'proposer', name: personName(study.draft.proposer), role: 'Created it, runs workflows', signed: 'Not signed yet', late: true }];
  const me = version && !signedByMe(version, session()?.person.sub);
  const mine = study.summary.role === 'proposer';
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,440px)] items-start gap-4 max-[1100px]:grid-cols-1">
      <div className="flex min-w-0 flex-col gap-4">
        <Section title={version ? `Study version ${version.version}` : 'The draft'}>
          <dl className="m-0 flex flex-col gap-3">
            <div>
              <dt className="text-[13px] text-muted">What it is for</dt>
              <dd className="m-0 break-words whitespace-pre-line">{version?.study_version.goal ?? study.draft.goal}</dd>
            </div>
            <div>
              <dt className="text-[13px] text-muted">Data</dt>
              <dd className="m-0">
                <ul className="m-0 flex list-none flex-col gap-2 p-0">
                  {studyNodes.map((n) => (
                    <li key={n.node} className="flex gap-2">
                      <NodeMarks nodes={[n.node]} list={nodes} />
                      <span className="min-w-0 break-words">
                        <b className="font-semibold">{n.node}</b>
                        {n.datasets.length > 0 && `: ${n.datasets.map((d) => titles.get(`${n.node}/${d}`) ?? d).join(', ')}`}
                      </span>
                    </li>
                  ))}
                </ul>
              </dd>
            </div>
            {version && (
              <>
                <div>
                  <dt className="text-[13px] text-muted">What may leave</dt>
                  <dd className="m-0">{leaveWords(version.study_version.output_rules)}</dd>
                </div>
                <div>
                  <dt className="text-[13px] text-muted">Ends</dt>
                  <dd className="m-0">
                    {study.view?.end
                      ? `${longDay(study.view.end.ends_at)}, sooner than the ${longDay(version.study_version.ends_at)} of the version`
                      : longDay(version.study_version.ends_at)}
                  </dd>
                </div>
              </>
            )}
          </dl>
        </Section>
        {version && <NodeDecisions study={study} version={version} nodes={nodes} />}
        {version && <WorkflowVersions study={study} version={version} list={nodes} reload={reload} />}
      </div>
      <div className="flex min-w-0 flex-col gap-4">
      {version && mine ? <MembersAndDates study={study} reload={reload} /> : <Section title="Members">
        {study.facts.goesIn && <p className="m-0 mb-2 text-sm text-warn">{study.facts.newKeys ? 'Your new keys go in' : 'You go in'} with version {study.facts.goesIn}.</p>}
        {me && <p className="m-0 mb-2 text-sm text-warn">You have not signed this version yet.</p>}
        <ul className="m-0 list-none p-0">
          {people.map((p) => (
            <li key={p.key} className="flex flex-col gap-0.5 border-0 border-b border-solid border-line-soft py-2.5 last:border-b-0">
              <span className="font-semibold break-words">{p.name}</span>
              <span className="text-sm text-soft">{p.role}</span>
              <span className={`text-sm ${p.late ? 'text-warn' : 'text-muted'}`}>{p.signed}</span>
            </li>
          ))}
        </ul>
      </Section>}
      {version && mine && <EndStudy study={study} onEnded={reload} />}
      {study.summary.role === 'member' && <LeaveStudy study={study} />}
      </div>
    </div>
  );
}

// A study that ends while its page is open shows as ended then, without waiting for a read.
function useEndsHere(endsAt: string | null | undefined) {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!endsAt) return;
    const left = Date.parse(endsAt) - Date.now();
    // A timer holds at most about 24 days. A page open that long reads the study again before then.
    if (left <= 0 || left > 2 ** 31 - 1) return;
    const timer = setTimeout(() => setTick((n) => n + 1), left + 1000);
    return () => clearTimeout(timer);
  }, [endsAt]);
}

export default function StudyPage() {
  const { id = '', '*': rest = '' } = useParams();
  const navigate = useNavigate();
  const narrow = useNarrow();
  const load = useCallback(() => loadStudies(id), [id]);
  const { data, problem, updatedAt, again, reload } = useLive(load);
  const tab = (rest || 'status') as Tab;
  useEndsHere(data?.studies.find(isRead)?.facts.endsAt);
  if (!Object.hasOwn(TABS, tab) || rest === 'status') return <Navigate replace to={studyPath(id)} />;

  if (!data) {
    return (
      <Page title="Study">
        {problem ? <Problem title="The study did not load" detail={problem} retry={again.go} label={again.label} /> : <Spinner label="Loading the study" />}
      </Page>
    );
  }
  const study = data.studies.find(isRead);
  if (!study) {
    return (
      <Page title="This study is not in your list">
        <p className="m-0 mb-3 max-w-[62ch] text-soft">You are not in a study with this address, or the address is not complete.</p>
        <Link to="/studies" className={`rounded-sm font-medium text-action-dark underline underline-offset-3 ${focusRing}`}>See your studies</Link>
      </Page>
    );
  }
  const panels: Record<Tab, ReactNode> = {
    status: <Status study={study} nodes={data.nodes} reload={reload} narrow={narrow} />,
    members: <Members study={study} nodes={data.nodes} reload={reload} />,
    results: <Results study={study} list={data.nodes} narrow={narrow} />,
    history: <History study={study} list={data.nodes} />,
  };
  return (
    <main className="box-border min-h-[var(--page-height,100vh)] bg-white font-sans text-[15px] leading-[22px] text-ink">
      <div className="mx-auto box-border max-w-[1280px] px-4 py-6 sm:px-10 sm:pt-7 sm:pb-5">
        <Header study={study} narrow={narrow} />
        <div className="mt-5 flex flex-col gap-4">
          {problem && updatedAt && <NotUpdated since={updatedAt} problem={problem} again={again} />}
          <ExpiredList nodes={data.nodes} />
          {study.summary.role === 'proposer' && endsSoon(study.facts.endsAt, new Date()) && (
            <p className="m-0 rounded-[10px] bg-warn-bg px-4 py-3 text-[15px] leading-[22px] text-warn">{endsSoonWords(study.facts.endsAt!)}</p>
          )}
          <Tabs
            label="The study"
            value={tab}
            onValueChange={(next) => navigate(studyPath(id, next === 'status' ? '' : next))}
            tabs={(Object.keys(TABS) as Tab[]).map((value) => ({ value, label: TABS[value], panel: panels[value] }))}
          />
        </div>
      </div>
    </main>
  );
}
