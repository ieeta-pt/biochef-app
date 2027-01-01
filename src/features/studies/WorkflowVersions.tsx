import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { byName } from '../../core/approvals';
import type { ApprovedWorkflow, Cell, ManagersRead } from '../../core/approvals';
import { compareWorkflows } from '../../core/compareWorkflows';
import type { Compared } from '../../core/compareWorkflows';
import { names, shortDay } from '../../core/studyNews';
import { oneOfEach } from '../../core/workflow/studyForm';
import { managersRead } from '../../services/managersRead';
import type { ReadList } from '../../services/siteList';
import type { StoredVersion, StoredWorkflow } from '../../services/studies';
import { Button, linkAsButton } from '../../ui/Button';
import { Card } from '../../ui/Card';
import { focusRing } from '../../ui/focus';
import { Segmented } from '../../ui/Segmented';
import { NodeMarks } from './parts';
import { takesRuns } from './study';
import type { Study } from './study';
import { useWorkflowActions } from './workflowActions';

type Row = { stored: StoredWorkflow; version: number; cells: Cell[] | null };

// Where a version of a workflow is approved, in one line under the marks of the nodes that did.
// `newer` is the newest version the nodes were asked about after this one.
function standing({ stored, cells }: Row, newer: number | null): { yes: string[]; line: string } {
  if (stored.withdrawn) return { yes: [], line: 'Taken back' };
  if (!cells || cells.every((c) => c.state === 'not sent')) return { yes: [], line: newer ? `Replaced by version ${newer}` : 'Not sent to the nodes yet' };
  const where = (...states: Cell['state'][]) => cells.filter((c) => states.includes(c.state)).map((c) => c.node);
  const yes = where('approved');
  if (yes.length === cells.length) return { yes, line: newer ? 'Still approved, so it runs without asking again' : cells.length === 1 ? 'Approved' : 'Approved in every node' };
  const [waits, not, no, back, replaced, other] = [where('pending'), where('not sent'), where('refused'), where('withdrawn'), where('superseded'), where('not verified', 'not checked', 'gone')];
  return {
    yes,
    line: [
      waits.length && `${names(waits)} ${waits.length === 1 ? 'hasn’t' : 'haven’t'} approved it yet`,
      not.length && `${names(not)} ${not.length === 1 ? 'was' : 'were'} not asked again`,
      no.length && `${names(no)} refused it`,
      back.length && `${names(back)} took back ${back.length === 1 ? 'its' : 'their'} approval`,
      replaced.length && `${names(replaced)} approved a newer version instead`,
      other.length && `What ${names(other)} decided is not verified`,
    ].filter(Boolean).join('. '),
  };
}

// The two chosen, side by side. The names of the tools come after, from the signed catalogue.
function useCompared(before: StoredWorkflow | undefined, after: StoredWorkflow | undefined): Compared | null {
  const read = useMemo(() => (before && after ? [before, after].map((w) => managersRead(w.workflow as unknown as ApprovedWorkflow, [])) : null), [before?.digest, after?.digest]); // eslint-disable-line react-hooks/exhaustive-deps
  const [known, setKnown] = useState<{ of: typeof read; steps: ManagersRead['steps'][] } | null>(null);
  useEffect(() => {
    if (!read) return;
    let live = true;
    Promise.all(read.map((r) => r.named)).then((found) => live && setKnown({ of: read, steps: found.map((f) => f.steps) }), (error: unknown) => console.warn(error));
    return () => {
      live = false;
    };
  }, [read]);
  return useMemo(() => {
    if (!read || !before || !after) return null;
    const steps = known?.of === read ? known.steps : read.map((r) => r.now.steps);
    const side = (w: StoredWorkflow, at: number) => ({ workflow: w.workflow as unknown as ApprovedWorkflow, steps: steps[at], drawing: w.about?.canvas });
    return compareWorkflows(side(before, 0), side(after, 1));
  }, [read, known]); // eslint-disable-line react-hooks/exhaustive-deps
}

const cell = 'border-0 border-b border-solid border-line-soft px-0 py-2.5 pr-3 text-left align-top text-sm leading-5 font-normal break-words [overflow-wrap:anywhere]';
const value = 'font-mono text-[13px] narrow:text-xs';

function Changed({ before, after, of }: { before: Row; after: Row; of: Compared }) {
  const missing = <span className="font-sans text-muted">Not in it</span>;
  return (
    <section aria-labelledby="what-changed" className="mt-4">
      <h3 id="what-changed" className="m-0 text-[15px] leading-[22px] font-semibold">What changed from {before.version} to {after.version}</h3>
      <p className="m-0 mt-0.5 text-[13px] leading-[18px] text-muted">The nodes approve these changes when they approve the newer version.</p>
      <table className="mt-2 w-full table-fixed border-collapse">
        <thead>
          <tr className="text-muted">
            <th scope="col" className={`${cell} w-[40%] text-[13px] narrow:w-[34%]`}>Part</th>
            <th scope="col" className={`${cell} text-[13px]`}>Version {before.version}</th>
            <th scope="col" className={`${cell} text-[13px]`}>Version {after.version}</th>
          </tr>
        </thead>
        <tbody>
          {of.parts.map((part) => (
            <tr key={part.part}>
              <th scope="row" className={cell}>{part.part}</th>
              <td className={`${cell} ${value}`}>{part.before ?? missing}</td>
              <td className={`${cell} ${value} font-semibold text-warn`}>{part.after ?? <span className="font-sans">Not in it</span>}</td>
            </tr>
          ))}
          <tr>
            <th scope="row" className={cell}>Blocks and connections</th>
            <td className={`${cell} ${value}`}>{of.blocks.before}</td>
            <td className={`${cell} ${value} ${of.blocks.same ? '' : 'font-semibold text-warn'}`}>{of.blocks.same ? 'The same' : of.blocks.after}</td>
          </tr>
        </tbody>
      </table>
    </section>
  );
}

// A row of buttons while they fit in one line, and a list when there are more.
const FITS = 46;

// The history opens the page on two versions of one workflow.
export type ToCompareHere = { name: string; digests: [string, string] };
const askedOf = (state: unknown): ToCompareHere | null => {
  const compare = (state as { compare?: Partial<ToCompareHere> } | null)?.compare;
  return typeof compare?.name === 'string' && Array.isArray(compare.digests) ? (compare as ToCompareHere) : null;
};

// Every version of each workflow the study ever had, where each is approved, and what changed between two.
export function WorkflowVersions({ study, version, list, reload }: { study: Study; version: StoredVersion; list: ReadList; reload: () => void }) {
  const actions = useWorkflowActions(study, version, reload);
  const groups = byName(oneOfEach(study.view?.workflows ?? []).map((stored) => ({ stored })));
  const asked = askedOf(useLocation().state);
  const [name, setName] = useState<string | null>(asked?.name ?? null);
  const [ticks, setTicks] = useState<Record<string, string[]>>(asked ? { [asked.name]: asked.digests } : {});
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (asked) heading.current?.focus();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // It opens on one that has something to compare.
  const group = groups.find((g) => g.name === name) ?? groups.find((g) => g.others.length > 0) ?? groups[0];
  const rows = group
    ? [group.main, ...group.others]
        .map((item): Row => ({ stored: item.stored, version: group.versionOf(item), cells: study.approvals?.find((a) => a.stored.digest === item.stored.digest)?.cells ?? null }))
        .sort((a, b) => b.version - a.version)
    : [];
  // The two newest come ticked. A third takes the place of the one ticked first.
  const ticked = group ? (ticks[group.name] ?? rows.slice(0, 2).map((r) => r.stored.digest)) : [];
  const tick = (digest: string, on: boolean) => {
    // It stays on this one, also when another gets a newer version meanwhile.
    setName(group.name);
    setTicks((last) => ({ ...last, [group.name]: on ? [...ticked, digest].slice(-2) : ticked.filter((d) => d !== digest) }));
  };
  const [after, before] = rows.filter((r) => ticked.includes(r.stored.digest));
  const compared = useCompared(before?.stored, after?.stored);
  if (!group) return null;

  const runs = (row: Row) => (row.cells && !study.facts.goesIn ? row.cells.filter((c) => takesRuns(study, { stored: row.stored, digest: row.stored.digest, cells: row.cells! }, c.node)).length : 0);
  // The one that runs in the most nodes, the newest of them, has the button that runs it.
  const best = rows.reduce<Row | null>((most, row) => (runs(row) > (most ? runs(most) : 0) ? row : most), null);
  const sent = (row: Row) => !row.stored.withdrawn && row.stored.asked_at !== null;
  const choose = groups.map((g) => ({ value: g.name, label: g.name }));
  const fits = groups.length <= 4 && choose.reduce((n, g) => n + g.label.length, 0) <= FITS;
  return (
    <Card>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 ref={heading} tabIndex={-1} className="m-0 text-[17px] leading-6 font-semibold outline-none">Versions of each workflow</h2>
        <span className="text-[13px] leading-[18px] text-muted">{rows.length > 1 ? 'Tick two to compare them' : 'It has one version so far, so there is nothing to compare'}</span>
      </div>
      {groups.length > 1 && (
        <div className="mt-3">
          {fits ? (
            <Segmented label="Which workflow" value={group.name} onValueChange={setName} options={choose} />
          ) : (
            <label className="flex max-w-[420px] flex-col gap-1.5">
              <span className="text-[13px] leading-[18px] font-semibold text-soft">Which workflow</span>
              <select value={group.name} onChange={(e) => setName(e.target.value)} className={`box-border min-h-11 w-full rounded-lg border border-solid border-field bg-white px-3 font-sans text-base leading-6 text-ink ${focusRing}`}>
                {choose.map((g) => <option key={g.value} value={g.value}>{g.label}</option>)}
              </select>
            </label>
          )}
        </div>
      )}
      <div aria-hidden="true" className="mt-3 grid grid-cols-[44px_64px_104px_minmax(0,1fr)] gap-x-2 border-0 border-b border-solid border-line-soft pb-2 text-[13px] leading-[18px] text-muted narrow:hidden">
        <span />
        <span>Version</span>
        <span>Made on</span>
        <span>Approved in</span>
      </div>
      <ul aria-label={`Versions of ${group.name}`} className="m-0 list-none p-0 narrow:mt-3 narrow:border-0 narrow:border-t narrow:border-solid narrow:border-line-soft">
        {rows.map((row) => {
          const newer = rows.find((r) => r.version > row.version && sent(r))?.version ?? null;
          const { yes, line } = standing(row, newer);
          return (
            <li key={row.stored.digest} className="grid grid-cols-[44px_64px_104px_minmax(0,1fr)] items-center gap-x-2 gap-y-1 border-0 border-b border-solid border-line-soft py-2 narrow:grid-cols-[44px_minmax(0,1fr)]">
              <label className="flex size-11 cursor-pointer items-center justify-center">
                <input
                  type="checkbox"
                  aria-label={`Compare version ${row.version}`}
                  checked={rows.length > 1 && ticked.includes(row.stored.digest)}
                  disabled={rows.length < 2}
                  onChange={(e) => tick(row.stored.digest, e.target.checked)}
                  className="size-[18px] accent-action"
                />
              </label>
              <b className="text-[15px] leading-[22px] font-semibold"><span className="hidden narrow:inline">Version </span>{row.version}<span className="hidden font-normal text-soft narrow:inline">, {shortDay(row.stored.added_at)}</span></b>
              <span className="text-sm leading-5 text-soft narrow:hidden">{shortDay(row.stored.added_at)}</span>
              {/* The button goes under the words when the two do not fit side by side. */}
              <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 narrow:col-start-2">
                <span className="flex min-w-0 flex-1 basis-[180px] flex-col gap-1">
                  {yes.length > 0 && <NodeMarks nodes={yes} list={list} />}
                  <span className="text-[13px] leading-[18px] break-words text-soft">{line}</span>
                </span>
                {row === best ? (
                  <Link to={`/studies/${encodeURIComponent(study.summary.study_id)}/run/${encodeURIComponent(row.stored.digest)}`} className={linkAsButton('primary')}>Run version {row.version}</Link>
                ) : (
                  <Button aria-label={`Open version ${row.version} in the builder`} onClick={() => actions.open(row.stored)}>Open in the builder</Button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {rows.length > 1 && (compared && before && after ? <Changed before={before} after={after} of={compared} /> : <p className="m-0 mt-4 text-sm leading-5 text-soft">Tick two versions to see what changed between them.</p>)}
    </Card>
  );
}
