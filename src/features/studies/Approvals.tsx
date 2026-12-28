import { ArrowLeft, ChevronDown, ChevronRight, X } from 'lucide-react';
import { useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import { accessRows, cellText, NOT_CHECKED, toneOf } from '../../core/approvals';
import type { Cell, Tone } from '../../core/approvals';
import { longDay } from '../../core/studyNews';
import { nodeLetter } from '../../core/siteData';
import { versionsByName } from '../../core/workflow/studyForm';
import { session } from '../../services/login/login';
import type { ReadList } from '../../services/siteList';
import type { StoredVersion } from '../../services/studies';
import { Card } from '../../ui/Card';
import { focusRing } from '../../ui/focus';
import { NodeMark } from '../../ui/NodeMark';
import { UNNAMED } from './SharedWorkflows';
import type { Approvals, Study } from './study';

export type Chosen = { digest: string; node: string };

const TONES: Record<Tone, string> = { ok: 'text-ok', wait: 'text-warn', bad: 'text-bad', off: 'text-muted' };

const nameOf = (a: Approvals) => a.stored.about?.name ?? UNNAMED;
const indexOf = (list: ReadList, node: string) => list.list.nodes.findIndex((n) => n.node === node);

function Mark({ node, list }: { node: string; list: ReadList }) {
  return <NodeMark index={indexOf(list, node)} letter={nodeLetter(node)} name={node} size="small" />;
}

// One row per name, with its newest version. The older ones open with a click.
function groups(approvals: Approvals[]): { name: string; rows: { a: Approvals; version: number }[] }[] {
  const shown = approvals.filter((a) => !a.stored.withdrawn);
  const versions = versionsByName(shown.map((a) => a.stored));
  const byName = new Map<string, { a: Approvals; version: number }[]>();
  for (const a of shown) byName.set(nameOf(a), [...(byName.get(nameOf(a)) ?? []), { a, version: versions.get(a.stored.digest) ?? 1 }]);
  return [...byName.entries()]
    .map(([name, rows]) => ({ name, rows: rows.sort((x, y) => y.version - x.version) }))
    .sort((x, y) => Date.parse(y.rows[0].a.stored.added_at) - Date.parse(x.rows[0].a.stored.added_at));
}

function CellButton({ cell, picked, onPick, label, cellKey }: { cell: Cell; picked: boolean; onPick: () => void; label: string; cellKey: string }) {
  return (
    <button
      type="button"
      aria-pressed={picked}
      data-cell={cellKey}
      aria-label={`${label}, ${cell.node}: ${cellText(cell)}`}
      onClick={onPick}
      className={`m-0 box-border flex min-h-11 w-full cursor-pointer items-center rounded-[10px] border border-solid px-2.5 py-2 text-left font-sans text-[13px] leading-[18px] ${picked ? 'border-tint-strong bg-tint' : 'border-transparent bg-transparent hover:bg-hover'} ${TONES[toneOf(cell.state)]} ${focusRing}`}
    >
      <span className="min-w-0 break-words">{cellText(cell)}</span>
    </button>
  );
}

function OlderButton({ count, open, toggle }: { count: number; open: boolean; toggle: () => void }) {
  return (
    <button
      type="button"
      aria-expanded={open}
      onClick={toggle}
      className={`m-0 inline-flex min-h-11 cursor-pointer items-center gap-1 rounded-lg border-0 bg-transparent p-0 font-sans text-[13px] font-medium text-action-dark ${focusRing}`}
    >
      <ChevronDown aria-hidden="true" size={16} className={open ? 'rotate-180' : ''} />
      {open ? 'Hide the older versions' : count === 1 ? '1 older version' : `${count} older versions`}
    </button>
  );
}

// The workflows of the latest version, one row each, a column for each node of the version.
export function WorkflowGrid({ study, version, list, picked, onPick, narrow }: { study: Study; version: StoredVersion; list: ReadList; picked: Chosen | null; onPick: (pick: Chosen) => void; narrow: boolean }) {
  const [open, setOpen] = useState<Set<string>>(new Set());
  const columns = version.study_version.nodes.map((n) => n.node);
  const named = groups(study.approvals ?? []);
  const toggle = (name: string) => setOpen((last) => {
    const next = new Set(last);
    if (!next.delete(name)) next.add(name);
    return next;
  });
  const isPicked = (digest: string, node: string) => picked?.digest === digest && picked.node === node;
  const hint = named.length === 0 ? 'Each workflow you ask the nodes to approve gets a row' : 'Click a box to see what is known';

  if (narrow) {
    return (
      <section aria-label="Workflows in each node" className="flex flex-col gap-3">
        {named.length === 0 && <p className="m-0 text-sm text-soft">{hint}.</p>}
        {named.map(({ name, rows }) => (
          <div key={name} className="flex flex-col gap-2">
            {rows.map(({ a, version: n }, index) => (index === 0 || open.has(name)) && (
              <div key={a.stored.digest} className="overflow-hidden rounded-2xl border border-solid border-line-soft bg-white">
                <h3 className="m-0 px-4 pt-3 pb-2 text-base leading-6 font-semibold break-words">
                  {name} <span className="text-[13px] font-normal text-muted">version {n}</span>
                </h3>
                <ul className="m-0 list-none p-0">
                  {a.cells.map((cell) => (
                    <li key={cell.node} className="border-0 border-t border-solid border-line-soft">
                      <button
                        type="button"
                        data-cell={`${a.stored.digest}/${cell.node}`}
                        aria-label={`${name}, version ${n}, ${cell.node}: ${cellText(cell)}`}
                        onClick={() => onPick({ digest: a.stored.digest, node: cell.node })}
                        className={`m-0 box-border flex min-h-14 w-full cursor-pointer items-center gap-3 border-0 bg-transparent px-4 py-2 text-left font-sans text-[15px] leading-[22px] ${focusRing}`}
                      >
                        <Mark node={cell.node} list={list} />
                        <span className={`min-w-0 flex-1 break-words ${TONES[toneOf(cell.state)]}`}>{cellText(cell)}</span>
                        <ChevronRight aria-hidden="true" size={18} className="shrink-0 text-muted" />
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
            {rows.length > 1 && <OlderButton count={rows.length - 1} open={open.has(name)} toggle={() => toggle(name)} />}
          </div>
        ))}
      </section>
    );
  }

  const template = { gridTemplateColumns: `minmax(150px,1.1fr) repeat(${columns.length}, minmax(0,1fr))` };
  return (
    <Card>
      <div className="mb-2.5 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 className="m-0 text-[17px] leading-6 font-semibold">Workflows in each node</h2>
        <p className="m-0 text-[13px] leading-[18px] text-muted">{hint}</p>
      </div>
      <div role="table" aria-label="Workflows in each node">
        <div role="row" className="grid items-center gap-3 border-0 border-b border-solid border-line-soft pb-2 text-[13px] text-soft" style={template}>
          <span role="columnheader">Workflow</span>
          {columns.map((node) => (
            <span role="columnheader" key={node} className="flex min-w-0 items-center gap-2">
              <Mark node={node} list={list} />
              <span className="min-w-0 break-words">{node}</span>
            </span>
          ))}
        </div>
        {named.map(({ name, rows }) => (
          <div role="rowgroup" key={name} className="border-0 border-b border-solid border-line-soft py-1.5 last:border-b-0">
            {rows.map(({ a, version: n }, index) => (index === 0 || open.has(name)) && (
              <div role="row" key={a.stored.digest} className="grid items-center gap-3 py-0.5" style={template}>
                <div role="rowheader" className="flex min-w-0 flex-col">
                  <b className="text-sm leading-5 font-semibold break-words">{index === 0 ? name : ''}</b>
                  <span className="text-xs leading-4 text-muted">version {n}</span>
                </div>
                {a.cells.map((cell) => (
                  <div role="cell" key={cell.node} className="min-w-0">
                    <CellButton cellKey={`${a.stored.digest}/${cell.node}`} cell={cell} label={`${name}, version ${n}`} picked={isPicked(a.stored.digest, cell.node)} onPick={() => onPick({ digest: a.stored.digest, node: cell.node })} />
                  </div>
                ))}
              </div>
            ))}
            {rows.length > 1 && <OlderButton count={rows.length - 1} open={open.has(name)} toggle={() => toggle(name)} />}
          </div>
        ))}
      </div>
      {named.length === 0 && <p className="m-0 mt-3 text-sm text-soft">No workflow has been sent to the nodes yet.</p>}
    </Card>
  );
}

function details(cell: Cell): ReactNode[] {
  const lines: ReactNode[] = [];
  if (cell.state === 'not verified') lines.push(`The decision the registry shows does not check against ${cell.node}'s key in the list of nodes, so it does not count.`);
  if (cell.state === 'not checked') lines.push(`${NOT_CHECKED} Nothing ${cell.node} decided counts until the list is read again.`);
  if (cell.state === 'not sent') lines.push('Nobody has asked the nodes to approve it yet.');
  if (cell.state === 'pending') lines.push(`${cell.node} has it, and its manager has not decided yet.`);
  if (cell.state === 'withdrawn') lines.push(`${cell.node} approved it, and then took the approval back. Nothing new runs there.`);
  if (cell.state === 'superseded') lines.push('A newer version replaced it.');
  if (cell.state === 'gone') lines.push(`${cell.node} is no longer in the list of nodes, so nothing it decided can be checked.`);
  if (cell.at && (cell.state === 'refused' || cell.state === 'withdrawn')) lines.push(`On ${longDay(cell.at)}.`);
  return lines;
}

// What is known of one workflow in one node. Beside the grid on a big screen, the whole screen on a phone.
export function CellPanel({ study, list, pick, onClose, phone }: { study: Study; list: ReadList; pick: Chosen; onClose: () => void; phone: boolean }) {
  const found = (study.approvals ?? []).find((a) => a.stored.digest === pick.digest);
  const cell = found?.cells.find((c) => c.node === pick.node);
  if (!found || !cell) return null;
  const versions = versionsByName((study.approvals ?? []).filter((a) => !a.stored.withdrawn).map((a) => a.stored));
  const closeOnEscape = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      onClose();
    }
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
          <h2 id="cell-heading" className={`m-0 flex items-center gap-2 text-[17px] leading-6 font-semibold break-words ${TONES[toneOf(cell.state)]}`}>
            <Mark node={cell.node} list={list} />
            <span className="min-w-0">{cellText(cell)}</span>
          </h2>
          <p className="m-0 text-[13px] leading-[18px] text-muted break-words">
            {nameOf(found)} {versions.get(found.stored.digest) ?? 1}, in {cell.node}
          </p>
        </div>
        {!phone && (
          <button type="button" autoFocus aria-label="Close" onClick={onClose} className={`m-0 -mt-2 -mr-2 inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-[10px] border-0 bg-transparent text-soft hover:bg-line-soft ${focusRing}`}>
            <X aria-hidden="true" size={20} />
          </button>
        )}
      </div>
      <div className="mt-3 flex flex-col gap-2 text-[15px] leading-[22px] text-soft">
        {cell.comment && (
          <p className="m-0 break-words whitespace-pre-line">
            {cell.node}’s manager wrote: “{cell.comment}”
          </p>
        )}
        {details(cell).map((line, index) => (
          <p key={index} className="m-0 break-words">{line}</p>
        ))}
      </div>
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
    version: version as unknown as Parameters<typeof accessRows>[0]['version'],
    cells: study.versionCells ?? [],
    list: list.list,
    acceptedAt: acceptance ? String(acceptance.at) : null,
    proposer: study.summary.role === 'proposer',
  });
  return (
    <Card>
      <h2 className="m-0 mb-2 text-[17px] leading-6 font-semibold">Access to data</h2>
      {rows.length === 0 && <p className="m-0 text-sm text-soft">This study does not name any data.</p>}
      <ul className="m-0 list-none p-0">
        {rows.map((row) => (
          <li key={`${row.node}/${row.dataset}`} className="flex gap-3 border-0 border-b border-solid border-line-soft py-2.5 last:border-b-0">
            <span className="pt-0.5">
              <Mark node={row.node} list={list} />
            </span>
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
