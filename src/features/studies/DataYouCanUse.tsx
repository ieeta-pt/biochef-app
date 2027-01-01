import { Link } from 'react-router-dom';
import type { AccessRow } from '../../core/approvals';
import { dayMonth, ended, shortDay } from '../../core/studyNews';
import { Button } from '../../ui/Button';
import { focusRing } from '../../ui/focus';
import { Spinner } from '../../ui/Spinner';
import { NodeMarks, NotUpdated } from './parts';
import { ExpiredList, studyPath } from './StudiesPage';
import { accessOf, isRead, latest, loadStudies, studyName } from './study';
import type { Study } from './study';
import { useLive } from './useLive';

const load = () => loadStudies();
const COLUMNS = 'grid grid-cols-[28px_minmax(0,5fr)_minmax(0,3fr)_minmax(0,4fr)] gap-x-3';

// Until when, or why not yet. A study that ended lets nothing be used, whatever the node had approved.
function untilWords(row: AccessRow, { over, otherKeys, checked }: { over: string | null; otherKeys: boolean; checked: boolean }): { main: string; more: string | null; tone: string } {
  if (over) return { main: `Ended ${shortDay(over)}`, more: null, tone: 'text-muted' };
  if (row.until) return { main: shortDay(row.until), more: otherKeys ? 'Not with the keys in this browser' : row.before, tone: 'text-ink' };
  if (!checked) return { main: 'Not checked', more: null, tone: 'text-warn' };
  if (row.asked) return { main: 'Not approved yet', more: `Asked on ${dayMonth(row.asked)}`, tone: 'text-ink' };
  return { main: row.state, more: row.comment && `“${row.comment}”`, tone: row.tone === 'bad' ? 'text-bad' : 'text-ink' };
}

// Every dataset of the studies the person is in, with the node, the study and until when. The ones of a
// study that ended come last.
export default function DataYouCanUse() {
  const { data, problem, updatedAt, again } = useLive(load);
  if (!data) {
    if (!problem) return <Spinner label="Reading your studies" />;
    return (
      <div role="alert" className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm leading-5 text-soft">
        <span className="min-w-0 break-words">Your studies were not read. {problem}</span>
        <Button onClick={again.go}>{again.label}</Button>
      </div>
    );
  }
  const now = new Date();
  const rows = data.studies.filter(isRead).flatMap((study: Study) => {
    const version = latest(study.view);
    const over = ended(study.facts, now) ? study.facts.endsAt : null;
    return version ? accessOf(study, version, data.nodes).map((row) => ({ row, study, over })) : [];
  }).sort((a, b) => Number(a.over !== null) - Number(b.over !== null));
  const unread = data.studies.filter((s) => !isRead(s) && !s.ended).length;
  return (
    <div className="flex flex-col gap-3">
      {problem && updatedAt && <NotUpdated since={updatedAt} problem={problem} again={again} />}
      <div className="contents [&>p]:mb-0"><ExpiredList nodes={data.nodes} /></div>
      {rows.length === 0 ? (
        <p className="m-0 text-sm leading-5 text-soft">None yet. The data of the studies you are in shows here, with the day your access to it ends.</p>
      ) : (
        <div>
          <div aria-hidden="true" className={`${COLUMNS} border-0 border-b border-solid border-line-soft pb-2 text-[13px] leading-[18px] text-muted narrow:hidden`}>
            <span />
            <span>Dataset</span>
            <span>Study</span>
            <span>Until</span>
          </div>
          <ul aria-label="Data you can use" className="m-0 list-none p-0">
            {rows.map(({ row, study, over }) => {
              const words = untilWords(row, { over, otherKeys: study.otherKeys === true, checked: !data.nodes.expired });
              return (
                <li key={`${study.summary.study_id} ${row.node} ${row.dataset}`} className={`${COLUMNS} items-center border-0 border-b border-solid border-line-soft py-2.5 text-sm leading-5 last:border-b-0 narrow:grid-cols-[28px_minmax(0,1fr)] narrow:gap-y-0.5`}>
                  <NodeMarks nodes={[row.node]} list={data.nodes} />
                  <span className="[overflow-wrap:anywhere]">{row.title}</span>
                  <Link to={studyPath(study.summary.study_id)} className={`justify-self-start rounded-sm font-medium text-action-dark underline underline-offset-3 [overflow-wrap:anywhere] narrow:col-start-2 ${focusRing}`}>{studyName(study.summary)}</Link>
                  <span className="flex flex-col [overflow-wrap:anywhere] narrow:col-start-2">
                    <span className={words.tone}><span className="hidden narrow:inline">{!over && row.until ? 'Until ' : ''}</span>{words.main}</span>
                    {words.more && <span className={`text-[13px] leading-[18px] ${row.asked ? 'text-warn' : 'text-soft'}`}>{words.more}</span>}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {rows.some(({ row, study, over }) => row.until && !over && study.summary.role !== 'proposer') && (
        <p className="m-0 text-[13px] leading-[18px] text-muted">In a study someone else created, this is until when each node approved the study. Your own access to its data may still be waiting.</p>
      )}
      {data.studies.some((s) => isRead(s) && s.runs === null) && <p className="m-0 text-[13px] leading-[18px] text-warn">The coordinator did not answer, so what your last runs said about your access is not here.</p>}
      {unread > 0 && <p className="m-0 text-[13px] leading-[18px] text-warn">{unread === 1 ? 'One study' : `${unread} studies`} could not be read, so {unread === 1 ? 'its' : 'their'} data is not here. It is tried again by itself.</p>}
    </div>
  );
}
