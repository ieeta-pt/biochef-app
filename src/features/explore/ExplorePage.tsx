import { ChevronRight, Search, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Navigate, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { groupTools, orderTools, searchTools, sideWithTools, toolsThatGive, toolsThatTake, typesInCatalogue, type Side } from '../../core/tools';
import type { Tool } from '../../services/registry/types';
import { settings } from '../../services/settings';
import { Button } from '../../ui/Button';
import { Problem } from '../../ui/Problem';
import { ToolFlow } from '../../ui/ToolFlow';
import { focusRing } from '../../ui/focus';
import { Page } from '../../ui/Page';
import { Segmented } from '../../ui/Segmented';
import { Tabs } from '../../ui/Tabs';
import { DatasetView } from './DatasetView';
import { NodesTab } from './NodesTab';
import { ToolSheet } from './ToolSheet';
import { useCatalogue } from '../../services/useCatalogue';
import { useSiteList } from '../../services/useSiteList';
import { useWideEnough } from '../../ui/screen';
import { useNodeStatus } from './useNodeStatus';

const SHOWN = 10;
const MAIN_TYPES = 8;
const ASK_FOR_A_TOOL = 'https://github.com/ieeta-pt/biochef-recipes/issues/new';
const linkStyle = `cursor-pointer border-0 bg-transparent p-0 font-sans text-sm font-medium text-action-dark underline underline-offset-3 hover:text-deep ${focusRing}`;

function TypeChoice({ types, chosen, choose }: { types: string[]; chosen: string | null; choose: (type: string | null) => void }) {
  const [more, setMore] = useState(chosen !== null && types.indexOf(chosen) >= MAIN_TYPES);
  const chip = (value: string | null, label: string) => (
    <button
      key={label}
      type="button"
      aria-pressed={chosen === value}
      onClick={() => choose(value)}
      className={`min-h-11 cursor-pointer rounded-full border border-solid px-3 font-sans text-sm ${chosen === value ? 'border-action bg-tint-strong font-semibold text-deep' : 'border-line bg-white text-ink hover:bg-hover'} ${focusRing}`}
    >
      {label}
    </button>
  );
  return (
    <div role="group" aria-label="Data type" className="mt-3 flex flex-wrap items-center gap-2">
      {chip(null, 'All')}
      {types.slice(0, MAIN_TYPES).map((type) => chip(type, type))}
      {more ? types.slice(MAIN_TYPES).map((type) => chip(type, type)) : (
        <button type="button" onClick={() => setMore(true)} className={linkStyle}>
          More types
        </button>
      )}
    </div>
  );
}

function ToolsTab({ tools }: { tools: Tool[] }) {
  const navigate = useNavigate();
  const location = useLocation();
  const id = useParams()['*'] || null;
  const [params, setParams] = useSearchParams();
  // The type chosen, and whether the list has the tools that take it or the ones that give it. An
  // address from before said only the type.
  const before = params.get('type');
  const chosen = params.get('takes') ?? params.get('gives') ?? before;
  const side: Side = params.has('takes') ? 'takes' : params.has('gives') ? 'gives' : before ? sideWithTools(tools, before, 'takes') : 'takes';
  // The search and the group open are kept in the address, so that the way back, or a reload,
  // shows the same list. The field reads its own state, because the address changes a moment
  // after each key, and a key does not make an entry in the history.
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
  const view: 'common' | 'groups' | string = params.get('group') ?? (params.has('groups') ? 'groups' : 'common');
  const withView = (next: URLSearchParams, to: string) => {
    next.delete('group');
    next.delete('groups');
    if (to === 'groups') next.set('groups', '');
    else if (to !== 'common') next.set('group', to);
    return next;
  };
  const setView = (to: string) => setParams((current) => withView(new URLSearchParams(current), to));
  const [filterOpen, setFilterOpen] = useState(chosen !== null);
  const list = useRef<HTMLDivElement>(null);
  // The tool open when the page comes back is in view in the list.
  useEffect(() => {
    if (id) list.current?.querySelector(`[data-tool="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest' });
    // Only when the page comes, and not when a tool is chosen in it.
  }, []);
  const besideTheList = useWideEnough(1280);

  const types = useMemo(() => typesInCatalogue(tools), [tools]);
  const ofType = useMemo(() => orderTools(!chosen ? tools : side === 'takes' ? toolsThatTake(tools, chosen) : toolsThatGive(tools, chosen)), [tools, side, chosen]);
  const found = searchTools(ofType, query);
  const groups = useMemo(() => groupTools(ofType), [ofType]);
  const searching = query.trim() !== '';
  // A search looks in every group, so the group open under it steps aside.
  const group = searching ? undefined : groups.find((g) => g.name === view);
  const shown = searching ? found : group ? group.tools : found.slice(0, SHOWN);
  const selected = id ? tools.find((tool) => tool.id === id) : undefined;

  const choose = (type: string | null, on: Side = side) => {
    const next = new URLSearchParams(params);
    for (const key of ['takes', 'gives', 'type']) next.delete(key);
    if (type) next.set(on, type);
    setParams(withView(next, 'common'));
  };
  const open = (tool: Tool) => navigate({ pathname: `/explore/tools/${encodeURIComponent(tool.id ?? '')}`, search: location.search });
  const close = () => {
    navigate({ pathname: '/explore/tools', search: location.search });
    requestAnimationFrame(() => list.current?.querySelector<HTMLElement>(`[data-tool="${CSS.escape(id ?? '')}"]`)?.focus());
  };

  const one = ofType.length === 1;
  const verb = `${side === 'takes' ? 'take' : 'give'}${one || ofType.length === 0 ? 's' : ''}`;
  const count = chosen && ofType.length === 0
    ? `No tool in the catalogue ${verb} ${chosen}.`
    : `${searching ? `${found.length} of ` : ''}${ofType.length} ${one ? 'tool' : 'tools'}${chosen ? ` ${verb} ${chosen}` : ''}`;

  return (
    <>
      <div className="flex flex-wrap gap-2.5">
        <label className="relative min-w-[220px] grow">
          <span className="sr-only">Search the tools</span>
          <Search aria-hidden="true" size={18} className="pointer-events-none absolute top-1/2 left-4 -translate-y-1/2 text-faint" />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => event.key === 'Escape' && query && (event.stopPropagation(), setQuery(''))}
            placeholder={`Search ${tools.length} tools by name or by what they do`}
            className={`box-border min-h-11 w-full rounded-lg border border-solid border-field bg-white py-2.5 pr-11 pl-11 font-sans text-[15px] leading-[22px] text-ink placeholder:text-muted narrow:text-base focus-visible:border-action [&::-webkit-search-cancel-button]:hidden ${focusRing}`}
          />
          {query && (
            <button type="button" aria-label="Clear the search" onClick={() => setQuery('')} className={`absolute top-1/2 right-0 inline-flex size-11 -translate-y-1/2 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent text-soft hover:bg-hover ${focusRing}`}>
              <X aria-hidden="true" size={16} />
            </button>
          )}
        </label>
        <Button
          aria-expanded={filterOpen}
          onClick={() => {
            if (chosen) choose(null);
            setFilterOpen(chosen ? false : !filterOpen);
          }}
        >
          {chosen ? 'Clear the filter' : filterOpen ? 'Hide the filter' : 'Filter by data type'}
        </Button>
      </div>
      {filterOpen && <TypeChoice types={types} chosen={chosen} choose={(type) => choose(type, type ? sideWithTools(tools, type, side) : side)} />}
      {chosen && (
        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
          <span className="text-sm leading-5 text-soft">Show tools that</span>
          <Segmented label="Show tools that" value={side} onValueChange={(on) => choose(chosen, on)} options={[{ value: 'takes', label: `take ${chosen}` }, { value: 'gives', label: `give ${chosen}` }]} />
        </div>
      )}

      <div className={`mt-4 ${id ? 'min-[1280px]:grid min-[1280px]:grid-cols-[minmax(0,1fr)_560px] min-[1280px]:gap-7' : ''}`}>
        <div ref={list}>
          <div className="flex min-h-9 flex-wrap items-center justify-between gap-2 border-0 border-b border-solid border-line pb-2 text-sm leading-5">
            <p className="m-0 font-semibold" aria-live="polite">{group ? `${group.name}, ${group.tools.length} ${group.tools.length === 1 ? 'tool' : 'tools'}` : count}</p>
            {!searching && view === 'common' && ofType.length > 0 && <span className="text-[13px] text-muted">Common tools first</span>}
            {!searching && view !== 'common' && (
              <button type="button" className={linkStyle} onClick={() => setView(group ? 'groups' : 'common')}>
                {group ? 'All groups' : 'Back to common tools'}
              </button>
            )}
          </div>

          {!searching && view === 'groups' ? (
            <ul className="m-0 mt-3 grid list-none grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-2.5 p-0">
              {groups.map((g) => (
                <li key={g.name}>
                  <button type="button" onClick={() => setView(g.name)} className={`box-border flex h-full w-full cursor-pointer flex-col gap-0.5 rounded-lg border border-solid border-line bg-white px-3.5 py-3 text-left font-sans hover:bg-hover ${focusRing}`}>
                    <span className="text-[15px] leading-[22px] font-semibold text-ink">{g.name}</span>
                    <span className="text-[13px] leading-5 text-muted">{g.tools.length} {g.tools.length === 1 ? 'tool' : 'tools'}</span>
                    <span className="truncate text-[13px] leading-5 text-soft">{g.tools.slice(0, 4).map((tool) => tool.name).join(', ')}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <ul className="m-0 list-none p-0">
              {shown.map((tool) => (
                <li key={tool.id ?? tool.name} className="border-0 border-b border-solid border-line">
                  <button
                    type="button"
                    data-tool={tool.id}
                    aria-current={tool.id === id || undefined}
                    onClick={() => (tool.id === id ? close() : open(tool))}
                    className={`box-border grid w-full cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 border-0 sm:grid-cols-[minmax(0,1fr)_auto_auto] border-l-[3px] border-solid px-3 py-2.5 text-left font-sans hover:bg-hover ${tool.id === id ? 'border-l-action bg-tint' : 'border-l-transparent bg-white'} ${focusRing}`}
                  >
                    <span className="min-w-0">
                      <span className="block text-[15px] leading-[22px] font-semibold text-ink">{tool.name}</span>
                      <span className="block truncate text-[13px] leading-5 text-soft">{tool.description}</span>
                    </span>
                    {/* On a phone the types go under the description. */}
                    <span className="row-start-2 sm:col-start-2 sm:row-start-1"><ToolFlow tool={tool} chosen={chosen} order={types} /></span>
                    <ChevronRight aria-hidden="true" size={18} className="col-start-2 row-span-2 row-start-1 shrink-0 text-faint sm:col-start-3 sm:row-span-1" />
                  </button>
                </li>
              ))}
            </ul>
          )}

          {searching && found.length === 0 && (
            <div className="pt-3">
              <p className="m-0 text-[13px] leading-5 text-soft">Nothing matches "{query.trim()}".</p>
            </div>
          )}
          {(searching || chosen) && found.length === 0 && (
            <p className="m-0 mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-rail px-3 py-2 text-sm leading-5">
              <b>Can't find the tool you need?</b>
              <span className="text-soft">The BioChef team can add it.</span>
              <a href={ASK_FOR_A_TOOL} target="_blank" rel="noreferrer" className={`font-medium text-action-dark underline underline-offset-3 ${focusRing}`}>
                Ask for it<span className="sr-only"> (opens in a new tab)</span>
              </a>
            </p>
          )}
          {!searching && view === 'common' && ofType.length > SHOWN && (
            <button type="button" className={`${linkStyle} mt-4 ml-3`} onClick={() => setView('groups')}>
              See all {ofType.length} by what they do
            </button>
          )}
        </div>

        {id && <ToolSheet id={id} tool={selected} tools={tools} onClose={close} floating={!besideTheList} />}
      </div>
    </>
  );
}

function Loading() {
  return (
    <ul aria-label="Loading the tools" aria-busy="true" className="m-0 mt-[66px] list-none p-0">
      {Array.from({ length: SHOWN }, (_, n) => (
        <li key={n} className="flex flex-col gap-2 border-0 border-b border-solid border-line px-3 py-3.5">
          <span className="block h-3.5 w-48 rounded bg-line-soft" />
          <span className="block h-3 w-80 max-w-full rounded bg-line-soft" />
        </li>
      ))}
    </ul>
  );
}

function NodesAndData() {
  const { list, retry } = useSiteList();
  const statuses = useNodeStatus();
  // From the address as it is, since a name could hold an encoded slash.
  const [node, id] = useLocation().pathname.replace(/^\/explore\/data\/?/, '').split('/').map(decoded);
  if (list.state === 'loading') {
    return <p aria-busy="true" className="m-0 py-6 text-sm leading-5 text-soft">Loading the list of nodes…</p>;
  }
  if (list.state === 'failed') return <Problem title="No node is shown." detail={list.reason} retry={retry} />;
  if (node && id) return <DatasetView list={list.list} expired={list.expired} node={node} id={id} />;
  return <NodesTab list={list.list} expired={list.expired} statuses={statuses} />;
}

function decoded(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

type Tab = 'tools' | 'data';

export default function ExplorePage() {
  const { catalogue, retry } = useCatalogue();
  const navigate = useNavigate();
  const tab: Tab = useLocation().pathname.startsWith('/explore/data') ? 'data' : 'tools';
  // Without the key of the list, no list can be trusted, so the tab is not there.
  const withData = Boolean(settings().siteListPublicKey);
  if (tab === 'data' && !withData) return <Navigate to="/explore/tools" replace />;

  let panel;
  if (catalogue.state === 'loading') panel = <Loading />;
  else if (catalogue.state === 'unreachable') panel = <Problem title="The list of tools could not be loaded." retry={retry} />;
  else if (catalogue.state === 'refused') panel = <Problem title="The list of tools did not pass its check, so none is shown." detail={catalogue.reason} retry={retry} />;
  else panel = <ToolsTab tools={catalogue.tools} />;

  const tabs: { value: Tab; label: string; panel: ReactNode }[] = [{ value: 'tools', label: 'Tools', panel: tab === 'tools' ? panel : null }];
  if (withData) tabs.push({ value: 'data', label: 'Nodes and data', panel: tab === 'data' ? <NodesAndData /> : null });

  return (
    // Without studies there is no account to speak of.
    <Page title="Explore" lead={`Find the tools and data you can use.${settings().studies ? ' Looking around needs no account.' : ''}`}>
      <Tabs label="Explore" value={tab} onValueChange={(next) => navigate(next === 'data' ? '/explore/data' : '/explore/tools')} tabs={tabs} />
    </Page>
  );
}
