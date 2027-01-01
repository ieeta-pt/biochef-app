import { ArrowLeft, ChevronDown, ChevronRight, Ellipsis, X } from 'lucide-react';
import { useState } from 'react';
import type { KeyboardEvent } from 'react';
import { Link } from 'react-router-dom';
import { accessRows, byName, cellText, NOT_CHECKED, toneOf, UNNAMED } from '../../core/approvals';
import type { Cell, Tone } from '../../core/approvals';
import { holdsUntil } from '../../core/changeover';
import { ended, shortDay } from '../../core/studyNews';
import { runTone, runWords } from '../../core/runs';
import { Bar, joinsIn, RUN_TONES, RunDetail, stepsOf } from './RunBox';
import { accessRefusals, checkKey, takesRuns } from './study';
import { session } from '../../services/login/login';
import type { ReadList } from '../../services/siteList';
import type { StoredVersion } from '../../services/studies';
import { Button } from '../../ui/Button';
import { Card } from '../../ui/Card';
import { focusRing } from '../../ui/focus';
import { Menu } from '../../ui/Menu';
import { NodeMarks } from './parts';
import type { Approvals, Study } from './study';
import type { Actions } from './workflowActions';

export type Chosen = { digest: string; node: string };

export const NOT_SENT = 'Shared, not sent to the nodes yet';
export const TAKEN_BACK = 'Taken back. It does not run again from the editor.';
export const ASK = 'Ask the nodes to approve it';

const TONES: Record<Tone, string> = { ok: 'text-ok', wait: 'text-warn', bad: 'text-bad', off: 'text-muted' };

function OthersButton({ count, open, toggle }: { count: number; open: boolean; toggle: () => void }) {
  return (
    <button
      type="button"
      aria-expanded={open}
      onClick={toggle}
      className={`m-0 inline-flex min-h-11 cursor-pointer items-center gap-1 rounded-lg border-0 bg-transparent p-0 font-sans text-[13px] font-medium text-action-dark ${focusRing}`}
    >
      <ChevronDown aria-hidden="true" size={16} className={open ? 'rotate-180' : ''} />
      {open ? 'Hide the other versions' : count === 1 ? '1 other version' : `${count} other versions`}
    </button>
  );
}

// The narrowest the grid can be without breaking a word in a box. With more nodes than fit it scrolls,
// and the page puts what goes beside it under it.
const NAME = 190;
const BOX = 84;
const GAP = 12;
const CARD_EDGE = 38;
export const gridWidth = (nodes: number) => CARD_EDGE + NAME + nodes * (GAP + BOX);

type Row = { a: Approvals; name: string; version: number; first: boolean };

// A workflow the nodes were asked about, or that runs in one with the version of the study before.
const there = ({ a }: Row) => !a.stored.withdrawn && (a.stored.asked_at !== null || a.cells.some((c) => c.on !== undefined));

function RowMenu({ row, actions }: { row: Row; actions: Actions }) {
  const ask = there(row) && row.a.stored.asked_at === null ? actions.ask(row.a.stored) : null;
  return (
    <Menu
      trigger={
        <button type="button" aria-label={`More for ${row.name}, version ${row.version}`} className={`m-0 inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-lg border-0 bg-transparent text-soft hover:bg-hover data-popup-open:bg-hover ${focusRing}`}>
          <Ellipsis aria-hidden="true" size={20} />
        </button>
      }
      items={[...(ask ? [{ label: ASK, onClick: ask }] : []), ...actions.menu(row.a.stored)]}
    />
  );
}

// A workflow that at least one node approved runs from its page, until the study ends.
function RunIt({ study, row }: { study: Study; row: Row }) {
  // Someone in no version yet runs nothing.
  const runs = !study.facts.goesIn && !row.a.stored.withdrawn && row.a.cells.some((c) => c.state === 'approved') && !ended(study.facts, new Date());
  if (!runs) return null;
  return (
    <Link
      to={`/studies/${encodeURIComponent(study.summary.study_id)}/run/${encodeURIComponent(row.a.stored.digest)}`}
      aria-label={`Run ${row.name}, version ${row.version}`}
      className={`inline-flex min-h-11 shrink-0 items-center rounded-lg px-1 text-sm leading-5 font-medium text-action-dark underline underline-offset-3 ${focusRing}`}
    >
      Run it
    </Link>
  );
}

// The run a box shows: the last one of this workflow in this node, unless the node has since refused it
// or taken its approval back, which is what decides what comes next.
const runOf = (study: Study, digest: string, cell: Cell) =>
  cell.state === 'withdrawn' || cell.state === 'refused' ? undefined : study.runs?.latest.get(digest)?.get(cell.node);

// On a computer the bar is above the words, so the bars of a row line up; on a phone, under them.
function BoxText({ study, row, cell, offline, narrow = false }: { study: Study; row: Row; cell: Cell; offline: Set<string>; narrow?: boolean }) {
  const run = runOf(study, row.a.stored.digest, cell);
  if (!run) return <span className="min-w-0 break-words">{cellText(cell)}</span>;
  const words = runWords(run, study.runs?.checks.get(checkKey(run.job.job_id, cell.node)), offline.has(cell.node));
  return (
    <span className={`flex min-w-0 flex-1 gap-1 ${narrow ? 'flex-col' : 'flex-col-reverse'} ${RUN_TONES[runTone(run.task)]}`}>
      <span className="break-words">{words.text}</span>
      <Bar run={run} steps={stepsOf(row.a.stored.workflow).length} joins={joinsIn(row.a.stored.about?.canvas)} />
    </span>
  );
}

// What there is in place of the boxes of a row the nodes have nothing of.
function NotThere({ row, actions }: { row: Row; actions: Actions }) {
  const ask = actions.ask(row.a.stored);
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-2.5 py-1.5 narrow:px-4 narrow:pb-3">
      <span className={`min-w-0 text-[13px] leading-[18px] narrow:text-[15px] narrow:leading-[22px] ${row.a.stored.withdrawn ? 'text-muted' : 'text-soft'}`}>{row.a.stored.withdrawn ? TAKEN_BACK : NOT_SENT}</span>
      {ask && <Button variant="primary" onClick={ask}>{ASK}</Button>}
    </div>
  );
}

// The workflows of the latest version, one row for each name with its newest version, and a column for
// each node of the version. On a phone each is a card, with a line for each node.
export function StudyWorkflows({ study, version, list, picked, onPick, narrow, actions, offline = new Set() }: { study: Study; version: StoredVersion; list: ReadList; picked: Chosen | null; onPick: (pick: Chosen) => void; narrow: boolean; actions: Actions; offline?: Set<string> }) {
  const [open, setOpen] = useState<Set<string>>(new Set());
  const columns = version.study_version.nodes.map((n) => n.node);
  const named = byName(study.approvals ?? [], study.view?.workflows);
  const toggle = (name: string) =>
    setOpen((last) => {
      const next = new Set(last);
      if (!next.delete(name)) next.add(name);
      return next;
    });
  const groups = named.map(({ name, main, others, versionOf }) => ({
    name,
    count: others.length,
    rows: [main, ...(open.has(name) ? others : [])].map((a): Row => ({ a, name, version: versionOf(a), first: a === main })),
  }));
  const shared = (row: Row) => `version ${row.version}, shared by ${actions.who(row.a.stored)} on ${shortDay(row.a.stored.added_at)}`;
  const boxLabel = (row: Row, cell: Cell) => {
    const run = runOf(study, row.a.stored.digest, cell);
    const said = run ? runWords(run, study.runs?.checks.get(checkKey(run.job.job_id, cell.node)), offline.has(cell.node)).text : cellText(cell);
    return `${row.name}, version ${row.version}, ${cell.node}: ${said}`;
  };
  const mineOnly = (study.runs?.jobs.length ?? 0) > 0 && <p className="m-0 text-[13px] leading-[18px] text-muted">You see the runs you started.</p>;
  const pick = (row: Row, cell: Cell) => onPick({ digest: row.a.stored.digest, node: cell.node });
  const none = (
    <p className="m-0 text-sm leading-5 text-soft">
      No workflow yet. Share one from the <Link to="/build" className={`rounded-sm font-medium text-action-dark underline underline-offset-3 ${focusRing}`}>builder</Link>, and then ask the nodes to approve it.
    </p>
  );

  if (narrow) {
    return (
      <section aria-label="Workflows in each node" className="flex flex-col gap-3">
        {groups.length === 0 && <Card><h2 className="m-0 mb-2 text-[17px] leading-6 font-semibold">Workflows in each node</h2>{none}</Card>}
        {mineOnly}
        {groups.map(({ name, count, rows }) => (
          <div key={name} className="flex flex-col gap-2">
            {rows.map((row) => (
              <div key={row.a.stored.digest} className="overflow-hidden rounded-2xl border border-solid border-line-soft bg-white">
                <div className="flex items-start gap-2 pt-2 pr-1 pb-2 pl-4">
                  <div className="min-w-0 flex-1 pt-1">
                    <h3 className="m-0 text-base leading-6 font-semibold break-words">{name}</h3>
                    <p className="m-0 text-[13px] leading-[18px] break-words text-muted">{shared(row)}</p>
                  </div>
                  <RunIt study={study} row={row} />
                  <RowMenu row={row} actions={actions} />
                </div>
                {there(row) ? (
                  <ul className="m-0 list-none p-0">
                    {row.a.cells.map((cell) => (
                      <li key={cell.node} className="border-0 border-t border-solid border-line-soft">
                        <button
                          type="button"
                          data-cell={`${row.a.stored.digest}/${cell.node}`}
                          aria-label={boxLabel(row, cell)}
                          onClick={() => pick(row, cell)}
                          className={`m-0 box-border flex min-h-14 w-full cursor-pointer items-center gap-3 border-0 bg-transparent px-4 py-2 text-left font-sans text-[15px] leading-[22px] ${focusRing}`}
                        >
                          <NodeMarks nodes={[cell.node]} list={list} />
                          <span className={`flex min-w-0 flex-1 ${TONES[toneOf(cell.state)]}`}><BoxText study={study} row={row} cell={cell} offline={offline} narrow /></span>
                          <ChevronRight aria-hidden="true" size={18} className="shrink-0 text-muted" />
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <NotThere row={row} actions={actions} />
                )}
              </div>
            ))}
            {count > 0 && <OthersButton count={count} open={open.has(name)} toggle={() => toggle(name)} />}
          </div>
        ))}
      </section>
    );
  }

  const template = { gridTemplateColumns: `minmax(${NAME}px,1.25fr) repeat(${columns.length}, minmax(${BOX}px,1fr))`, columnGap: GAP };
  return (
    <Card>
      <div className="mb-2.5 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 className="m-0 text-[17px] leading-6 font-semibold">Workflows in each node</h2>
        {groups.some(({ rows }) => rows.some(there)) && <p className="m-0 text-[13px] leading-[18px] text-muted">Click a box to see what is known</p>}
      </div>
      {mineOnly && <div className="-mt-1 mb-2">{mineOnly}</div>}
      {groups.length === 0 ? (
        none
      ) : (
        <div className="-mx-1 overflow-x-auto px-1">
          <div role="table" aria-label="Workflows in each node" style={{ minWidth: gridWidth(columns.length) - CARD_EDGE }}>
            <div role="row" className="grid items-center border-0 border-b border-solid border-line-soft pb-2 text-[13px] text-soft" style={template}>
              <span role="columnheader">Workflow</span>
              {columns.map((node) => (
                <span role="columnheader" key={node} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                  <NodeMarks nodes={[node]} list={list} />
                  <span className="min-w-0 flex-[1_1_64px] break-words">{node}</span>
                </span>
              ))}
            </div>
            {groups.map(({ name, count, rows }) => (
              <div role="rowgroup" key={name} className="border-0 border-b border-solid border-line-soft py-1.5 last:border-b-0">
                {rows.map((row) => (
                  <div role="row" key={row.a.stored.digest} className="grid items-center py-0.5" style={template}>
                    <div role="rowheader" className="flex min-w-0 items-center gap-1">
                      <div className="flex min-w-0 flex-1 flex-col">
                        {row.first && <b className="text-sm leading-5 font-semibold break-words">{name}</b>}
                        <span className="text-xs leading-4 break-words text-muted">{shared(row)}</span>
                      </div>
                      <RunIt study={study} row={row} />
                      <RowMenu row={row} actions={actions} />
                    </div>
                    {there(row) ? (
                      row.a.cells.map((cell) => {
                        const on = picked?.digest === row.a.stored.digest && picked.node === cell.node;
                        return (
                          <div role="cell" key={cell.node} className="min-w-0">
                            <button
                              type="button"
                              aria-pressed={on}
                              data-cell={`${row.a.stored.digest}/${cell.node}`}
                              aria-label={boxLabel(row, cell)}
                              onClick={() => pick(row, cell)}
                              className={`m-0 box-border flex min-h-11 w-full cursor-pointer items-center rounded-[10px] border border-solid px-2.5 py-2 text-left font-sans text-[13px] leading-[18px] ${on ? 'border-tint-strong bg-tint' : 'border-transparent bg-transparent hover:bg-hover'} ${TONES[toneOf(cell.state)]} ${focusRing}`}
                            >
                              <BoxText study={study} row={row} cell={cell} offline={offline} />
                            </button>
                          </div>
                        );
                      })
                    ) : (
                      <div role="cell" aria-colspan={columns.length} style={{ gridColumn: `span ${columns.length}` }}>
                        <NotThere row={row} actions={actions} />
                      </div>
                    )}
                  </div>
                ))}
                {count > 0 && <OthersButton count={count} open={open.has(name)} toggle={() => toggle(name)} />}
              </div>
            ))}
          </div>
        </div>
      )}
    </Card>
  );
}

function details(cell: Cell): string[] {
  const on = cell.at ? ` on ${shortDay(cell.at)}` : '';
  switch (cell.state) {
    case 'approved': return cell.on
      ? [`Its manager approved it${on}, in version ${cell.on} of the study. It runs in ${cell.node} with version ${cell.on} until ${cell.node} approves the newer one.`]
      : [`Its manager approved it${on}, so ${cell.node} runs it when a member sends it.`];
    case 'pending': return [`${cell.node} has it, and its manager has not decided yet.`];
    case 'refused': return [`Its manager refused it${on}. It goes on in the nodes that approve it.`];
    case 'withdrawn': return [`${cell.node} approved it, and took the approval back${on}. Nothing new runs there.`];
    case 'superseded': return ['A newer version replaced it.'];
    case 'not sent': return ['Nobody has asked the nodes to approve it yet.'];
    case 'not checked': return [`${NOT_CHECKED} Nothing ${cell.node} decided counts until there is a new one.`];
    case 'gone': return [`${cell.node} is no longer in the list of nodes, so nothing it decided can be checked.`];
    default: return [`The decision the registry shows does not check against ${cell.node}'s key in the list of nodes, so it does not count.`];
  }
}

// What is known of one workflow in one node. Beside the grid on a big screen, the whole screen on a phone.
export function CellPanel({ study, list, pick, onClose, phone, actions, offline = new Set(), onChanged = () => undefined }: { study: Study; list: ReadList; pick: Chosen; onClose: () => void; phone: boolean; actions: Actions; offline?: Set<string>; onChanged?: () => void }) {
  const all = byName(study.approvals ?? [], study.view?.workflows);
  const found = study.approvals?.find((a) => a.stored.digest === pick.digest);
  const cell = found?.cells.find((c) => c.node === pick.node);
  if (!found || !cell) return null;
  // The run stays here even when the node took its approval back after it.
  const run = study.runs?.latest.get(found.stored.digest)?.get(cell.node);
  // The run titles the panel, unless the node has since refused it or taken its approval back.
  const titledByRun = run && runOf(study, found.stored.digest, cell) ? run : undefined;
  const runSaid = titledByRun && runWords(titledByRun, study.runs?.checks.get(checkKey(titledByRun.job.job_id, cell.node)), offline.has(cell.node));
  const name = found.stored.about?.name ?? UNNAMED;
  const version = all.find((group) => group.name === name)?.versionOf(found) ?? 1;
  const closeOnEscape = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    onClose();
  };
  const body = (
    <>
      <div className="flex items-start gap-2">
        {phone && (
          <button type="button" autoFocus aria-label="Back to the study" onClick={onClose} className={`m-0 -ml-2 inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-[10px] border-0 bg-transparent text-ink ${focusRing}`}>
            <ArrowLeft aria-hidden="true" size={22} />
          </button>
        )}
        <div className={`flex min-w-0 flex-1 flex-col gap-0.5 ${phone ? 'pt-2' : ''}`}>
          <h2 id="cell-heading" className={`m-0 flex items-center gap-2 text-[17px] leading-6 font-semibold break-words ${titledByRun ? RUN_TONES[runTone(titledByRun.task)] : TONES[toneOf(cell.state)]}`}>
            <NodeMarks nodes={[cell.node]} list={list} />
            <span className="min-w-0">{runSaid ? runSaid.text : cellText(cell)}</span>
          </h2>
          <p className="m-0 text-[13px] leading-[18px] text-muted break-words">{name}, version {version}, in {cell.node}</p>
        </div>
        {!phone && (
          <button type="button" autoFocus aria-label="Close" onClick={onClose} className={`m-0 -mt-2 -mr-2 inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-[10px] border-0 bg-transparent text-soft hover:bg-line-soft ${focusRing}`}>
            <X aria-hidden="true" size={20} />
          </button>
        )}
      </div>
      {!titledByRun && (
        <div className="mt-3 flex flex-col gap-2 text-[15px] leading-[22px] text-soft">
          {details(cell).map((line) => <p key={line} className="m-0 break-words">{line}</p>)}
          {cell.comment && <p className="m-0 break-words whitespace-pre-line">{cell.node}’s manager wrote “{cell.comment}”</p>}
        </div>
      )}
      {cell.state === 'refused' && <div className="mt-4 narrow:[&>button]:min-h-12 narrow:[&>button]:w-full"><Button variant="primary" onClick={() => actions.open(found.stored)}>Change the workflow</Button></div>}
      {run && (
        <RunDetail
          run={run}
          check={study.runs?.checks.get(checkKey(run.job.job_id, cell.node))}
          offline={offline.has(cell.node)}
          workflow={found.stored.workflow}
          canvas={found.stored.about?.canvas}
          studyId={study.summary.study_id}
          digest={found.stored.digest}
          open={takesRuns(study, found, cell.node)}
          onChanged={onChanged}
          titled={!titledByRun}
        />
      )}
    </>
  );
  if (phone) {
    return (
      <div role="dialog" aria-modal="true" aria-labelledby="cell-heading" onKeyDown={closeOnEscape} className="fixed inset-0 z-40 box-border overflow-y-auto bg-white px-4 pt-2 pb-6 font-sans text-ink">
        {body}
      </div>
    );
  }
  return (
    <section aria-labelledby="cell-heading" onKeyDown={closeOnEscape}>
      <Card>{body}</Card>
    </section>
  );
}

// Where the request for each dataset of the study stands, as far as the node says.
export function AccessCard({ study, version, list }: { study: Study; version: StoredVersion; list: ReadList }) {
  const me = version.study_version.members.find((m) => 'ls_aai_id' in m && m.ls_aai_id === session()?.person.sub)?.member;
  const acceptance = version.acceptances.find((a) => a.member === me && a.version === version.version && a.digest === version.digest);
  const rows = accessRows({
    version,
    nodes: study.nodes,
    endsAt: study.facts.endsAt ?? version.study_version.ends_at,
    list: list.list,
    acceptedAt: acceptance ? String(acceptance.at) : null,
    goesIn: study.facts.goesIn,
    held: new Map([...study.mineHeld].map(([node, number]) => [node, { version: number, until: holdsUntil(study.view!, number), datasets: study.view!.versions.find((v) => v.version === number)!.study_version.nodes.find((n) => n.node === node)?.datasets ?? [] }])),
    proposer: study.summary.role === 'proposer',
    refusals: accessRefusals(study.runs, version),
  });
  return (
    <Card>
      <h2 className="m-0 mb-2 text-[17px] leading-6 font-semibold">Access to data</h2>
      {rows.length === 0 && <p className="m-0 text-sm text-soft">This study does not name any data.</p>}
      <ul className="m-0 list-none p-0">
        {rows.map((row) => (
          <li key={`${row.node}/${row.dataset}`} className="flex gap-3 border-0 border-b border-solid border-line-soft py-2.5 last:border-b-0">
            <span className="pt-0.5"><NodeMarks nodes={[row.node]} list={list} /></span>
            <div className="flex min-w-0 flex-col text-[13px] leading-[18px]">
              <b className="text-sm leading-5 font-semibold break-words">{row.title}</b>
              <span className={`break-words ${TONES[row.tone]}`}>
                {row.state}
                {row.comment && <>, “{row.comment}”</>}
              </span>
              {row.note && <span className="break-words text-soft">{row.note}</span>}
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}
