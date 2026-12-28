import { Search, ShieldCheck, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { countText, dayText, nodeLetter, searchNodes } from '../../core/siteData';
import type { SiteList, SiteNode } from '../../services/siteList';
import { Badge } from '../../ui/Badge';
import type { BadgeTone } from '../../ui/Badge';
import { DatasetCard } from '../../ui/DatasetCard';
import { focusRing } from '../../ui/focus';
import { NodeMark } from '../../ui/NodeMark';
import type { NodeStatus } from './useNodeStatus';

const SHOWN = 5;
const STATUS: Record<NodeStatus, { tone: BadgeTone; text: string }> = {
  online: { tone: 'ok', text: 'Online' },
  degraded: { tone: 'warn', text: 'Having trouble' },
  offline: { tone: 'warn', text: 'Not answering' },
};
const linkStyle = `cursor-pointer border-0 bg-transparent p-0 font-sans text-sm font-medium text-action-dark underline underline-offset-3 hover:text-deep ${focusRing}`;

export function datasetAddress(node: string, id: string): string {
  return `/explore/data/${encodeURIComponent(node)}/${encodeURIComponent(id)}`;
}

export function ExpiredNotice({ expiresAt }: { expiresAt: string }) {
  return (
    <p role="status" className="m-0 mb-4 rounded-[10px] bg-warn-bg px-3.5 py-3 text-sm leading-5 text-[#5c3a04]">
      This list ended on {dayText(expiresAt)}. The nodes wait for a new one before they accept anything.
    </p>
  );
}

function NodeCard({ node, index, status, searching, opened }: { node: SiteNode; index: number; status?: NodeStatus; searching: boolean; opened?: string }) {
  const navigate = useNavigate();
  const location = useLocation();
  // Coming back from a dataset past the first ones shows them all, so the focus can go back to it.
  const [all, setAll] = useState(() => node.datasets.findIndex((dataset) => `${node.node}\n${dataset.id}` === opened) >= SHOWN);
  const shown = searching || all ? node.datasets : node.datasets.slice(0, SHOWN);
  return (
    <section aria-labelledby={`node-${index}`} className="box-border flex min-w-0 flex-col gap-3 rounded-2xl border border-solid border-line bg-white p-[18px]">
      <header className="flex items-center gap-3">
        <NodeMark index={index} letter={nodeLetter(node.node)} name={node.node} nameShown />
        <h2 id={`node-${index}`} className="m-0 min-w-0 grow text-lg leading-[26px] font-semibold break-words">{node.node}</h2>
        {status && <Badge tone={STATUS[status].tone}>{STATUS[status].text}</Badge>}
      </header>
      {node.datasets.length === 0 ? (
        <p className="m-0 text-sm leading-5 text-soft">This node publishes no datasets yet.</p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-2.5 p-0">
          {shown.map((dataset) => (
            <li key={dataset.id} data-dataset={`${node.node}\n${dataset.id}`}>
              <DatasetCard dataset={dataset} onOpen={() => navigate({ pathname: datasetAddress(node.node, dataset.id), search: location.search })} />
            </li>
          ))}
        </ul>
      )}
      {shown.length < node.datasets.length && (
        <button type="button" className={`${linkStyle} self-start`} onClick={() => setAll(true)}>
          Show the other {node.datasets.length - shown.length}
        </button>
      )}
    </section>
  );
}

export function NodesTab({ list, expired, statuses }: { list: SiteList; expired: boolean; statuses: Map<string, NodeStatus> }) {
  // The search is kept in the address, so the way back from a dataset finds it. The field reads
  // its own state, because the address changes a moment after each key.
  const [params, setParams] = useSearchParams();
  const [query, setText] = useState(() => params.get('q') ?? '');
  const setQuery = (text: string) => {
    setText(text);
    setParams((current) => {
      const next = new URLSearchParams(current);
      if (text) next.set('q', text);
      else next.delete('q');
      return next;
    }, { replace: true });
  };
  const searching = query.trim() !== '';
  const nodes = searchNodes(list.nodes, query);
  const datasets = nodes.reduce((sum, node) => sum + node.datasets.length, 0);
  const opened = (useLocation().state as { opened?: string } | null)?.opened;
  const grid = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (opened) grid.current?.querySelector<HTMLElement>(`[data-dataset="${CSS.escape(opened)}"] button`)?.focus();
  }, [opened]);
  // The colour of a node comes from where it is in the whole list, so a search does not change it.
  const place = new Map(list.nodes.map((node, index) => [node.node, index]));

  return (
    <>
      {expired && <ExpiredNotice expiresAt={list.expires_at} />}
      <label className="relative block">
        <span className="sr-only">Search what the nodes publish</span>
        <Search aria-hidden="true" size={18} className="pointer-events-none absolute top-1/2 left-4 -translate-y-1/2 text-faint" />
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => event.key === 'Escape' && query && (event.stopPropagation(), setQuery(''))}
          placeholder="Search what the nodes publish"
          className={`box-border min-h-11 w-full rounded-lg border border-solid border-field bg-white py-2.5 pr-11 pl-11 font-sans text-[15px] leading-[22px] text-ink placeholder:text-muted narrow:text-base focus-visible:border-action [&::-webkit-search-cancel-button]:hidden ${focusRing}`}
        />
        {query && (
          <button type="button" aria-label="Clear the search" onClick={() => setQuery('')} className={`absolute top-1/2 right-0 inline-flex size-11 -translate-y-1/2 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent text-soft hover:bg-hover ${focusRing}`}>
            <X aria-hidden="true" size={16} />
          </button>
        )}
      </label>
      <div className="mt-4 mb-3 flex flex-wrap items-center justify-between gap-2 text-sm leading-5">
        <p className="m-0 font-semibold" aria-live="polite">{countText(datasets, nodes.length)}</p>
        <p className="m-0 flex items-center gap-1.5 text-soft">
          <ShieldCheck aria-hidden="true" size={16} />
          From the site list the hub signs
        </p>
      </div>
      {searching && nodes.length === 0 && <p className="m-0 text-[13px] leading-5 text-soft">Nothing matches "{query.trim()}".</p>}
      <div ref={grid} className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,340px),1fr))] items-start gap-5">
        {nodes.map((node) => (
          <NodeCard key={node.node} node={node} index={place.get(node.node) ?? 0} status={statuses.get(node.node)} searching={searching} opened={opened} />
        ))}
      </div>
    </>
  );
}
