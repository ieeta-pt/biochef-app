import { ChevronRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { longDay, shortDay } from '../../core/studyNews';
import type { News } from '../../core/studyNews';
import { SiteListExpired } from '../../services/siteList';
import { openedInvitation } from '../../services/studies/opened';
import type { ReadList } from '../../services/siteList';
import { focusRing } from '../../ui/focus';
import { Page } from '../../ui/Page';
import { Problem } from '../../ui/Problem';
import { useNarrow } from '../../ui/screen';
import { Spinner } from '../../ui/Spinner';
import { AcceptedCard, EmailedInvitations, InviteCard } from './Invitations';
import { NewsLine, NodeMarks, NotUpdated } from './parts';
import { MemberSign } from './SignVersion';
import { isRead, latest, loadStudies, news, studyName } from './study';
import type { Study, Unread } from './study';
import { useLive } from './useLive';

const load = () => loadStudies();
const COLUMNS = 'grid grid-cols-[minmax(0,1fr)_150px_120px_120px_20px] gap-4 narrow:grid-cols-[minmax(0,1fr)_auto_20px]';
export const ROLES = { proposer: 'Created it', member: 'Runs workflows', pending: 'Runs workflows' };

export const studyPath = (id: string, tab = '') => `/studies/${encodeURIComponent(id)}${tab && `/${tab}`}`;

const newStudy = (
  <Link
    to="/studies/new"
    className={`box-border inline-flex min-h-11 items-center rounded-lg border border-solid border-action bg-action px-[18px] text-[15px] font-medium text-white no-underline hover:bg-action-dark ${focusRing}`}
  >
    New study
  </Link>
);

// The coordinator did not answer, so what the studies registry says is shown without the runs.
export function RunsMissing() {
  return <p role="status" className="m-0 mb-4 rounded-lg bg-warn-bg px-3 py-2 text-sm leading-5 text-warn">The runs did not come, because the coordinator did not answer. What the studies registry says is here.</p>;
}

export function ExpiredList({ nodes }: { nodes: ReadList }) {
  if (!nodes.expired) return null;
  return <p role="status" className="m-0 mb-4 rounded-lg bg-warn-bg px-3 py-2 text-sm leading-5 text-warn">{new SiteListExpired(nodes.list).message}</p>;
}

const UNREAD: News = { text: 'This study could not be read now. It is tried again by itself.', tone: 'problem' };

function Row({ study, nodes, narrow }: { study: Study | Unread; nodes: ReadList; narrow: boolean }) {
  const { summary } = study;
  return (
    <li>
      <Link
        to={studyPath(summary.study_id)}
        className={`${COLUMNS} box-border min-h-[72px] items-center border-0 border-b border-solid border-line-soft px-3 py-3 text-ink no-underline hover:bg-rail ${focusRing}`}
      >
        <span className="flex min-w-0 flex-col gap-0.5">
          <b className="font-semibold break-words">{studyName(summary)}</b>
          <NewsLine news={isRead(study) ? news(study) : study.ended ? { text: `Ended on ${longDay(summary.ends_at!)}`, tone: 'ended' } : UNREAD} />
        </span>
        {!narrow && <span className="text-sm text-soft">{ROLES[summary.role]}</span>}
        <NodeMarks nodes={summary.nodes} list={nodes} />
        {!narrow && <span className="text-sm text-soft">{summary.ends_at ? shortDay(summary.ends_at) : ''}</span>}
        <ChevronRight aria-hidden="true" size={18} className="text-muted" />
      </Link>
    </li>
  );
}

export default function StudiesPage() {
  const { data, problem, updatedAt, again, reload } = useLive(load);
  const narrow = useNarrow();
  const lead = 'The studies you take part in, and what is happening in each one now.';
  if (!data) {
    return (
      <Page title="Studies" lead={lead}>
        {problem ? <Problem title="The studies did not load" detail={problem} retry={again.go} label={again.label} /> : <Spinner label="Loading the studies" />}
      </Page>
    );
  }
  const count = data.studies.length;
  const read = data.studies.filter(isRead);
  const accepted = read.filter((s) => s.summary.role === 'pending');
  const toSign = read.flatMap((s) => {
    const version = latest(s.view);
    return version && !s.facts.signedByMe ? [[s, version] as const] : [];
  });
  return (
    <Page title="Studies" lead={lead} actions={newStudy}>
      {problem && updatedAt && <div className="mb-4"><NotUpdated since={updatedAt} problem={problem} again={again} /></div>}
      <ExpiredList nodes={data.nodes} />
      {data.studies.some((study) => 'runs' in study && study.runs === null) && <RunsMissing />}
      <div className="mb-6 flex flex-col gap-3 empty:hidden">
        <InviteCard nodes={data.nodes} onAnswered={reload} />
        {accepted.map((study) => <AcceptedCard key={study.summary.study_id} study={study} onWithdrawn={reload} />)}
        {toSign.map(([study, version]) => <MemberSign key={study.summary.study_id} study={study} version={version} onSigned={reload} />)}
        {/* The invitation opened from its link is the card above, and an email says nothing more. */}
        {!openedInvitation.read() && <EmailedInvitations invitations={data.invitations} />}
      </div>
      {count === 0 ? (
        <div className="flex max-w-[62ch] flex-col gap-2">
          <h2 className="m-0 text-lg leading-[26px] font-semibold">You are not in a study yet</h2>
          <p className="m-0 text-soft">
            A study is a group of researchers who run workflows on the data of some nodes, for one goal, until a date. Each node decides whether its data takes part, and only the results the study allows leave it.
          </p>
        </div>
      ) : (
        <section aria-labelledby="your-studies">
          <div className="flex items-baseline justify-between">
            <h2 id="your-studies" className="m-0 text-[15px] font-semibold">Your studies</h2>
            <span className="text-sm text-muted">{count === 1 ? '1 study' : `${count} studies`}</span>
          </div>
          <div aria-hidden="true" className={`${COLUMNS} mt-2.5 border-0 border-b border-solid border-line-soft px-3 pb-2 text-[13px] leading-[18px] text-muted`}>
            <span>Study and what is happening</span>
            {!narrow && <span>Your role</span>}
            <span>Nodes</span>
            {!narrow && <span>Ends</span>}
            <span />
          </div>
          <ul className="m-0 list-none p-0">
            {data.studies.map((study) => <Row key={study.summary.study_id} study={study} nodes={data.nodes} narrow={narrow} />)}
          </ul>
        </section>
      )}
    </Page>
  );
}
