import { useState } from 'react';
import { groupTools, searchTools, type ToolSummary } from '../../core/tools';
import { focusRing } from '../../ui/focus';
import { Spinner } from '../../ui/Spinner';
import { ToolFlow } from '../../ui/ToolFlow';

export const TOOL_DRAG_TYPE = 'application/x-biochef-tool';

const linkStyle = `m-0 block w-full cursor-pointer rounded-lg border-0 bg-transparent px-2 py-2 text-left font-sans text-[13px] leading-[18px] font-semibold text-action-dark hover:bg-hover ${focusRing}`;
const smallStyle = 'm-0 px-2 py-1 text-xs leading-4 text-muted';

interface StepsProps<T extends ToolSummary> {
  // Already in the order they are shown.
  tools: T[];
  query: string;
  shown: number;
  add: (tool: T) => void;
  // The names of the tools being added.
  loading: string[];
  nothingMatches: string;
  // The list on the left lets a step be dragged onto the canvas.
  draggable?: boolean;
  // The types to show first on each row: the one the chosen block gives, then the most used.
  order: string[];
  // The steps that do not fit, which a search also finds, under their heading, after the others.
  others?: { tools: T[]; heading: string; add: (tool: T) => void };
}

// The steps, the first few of them, and all of them by what they do. Give it a new key when the
// list changes, so it goes back to the first view.
export function Steps<T extends ToolSummary>({ tools, query, shown, add, loading, nothingMatches, draggable = false, order, others }: StepsProps<T>) {
  const [view, setView] = useState<{ groups: boolean; group: string | null }>({ groups: false, group: null });
  const row = (tool: T, adding = add) => <StepRow key={tool.name} tool={tool} add={adding} loading={loading.includes(tool.name)} draggable={draggable} order={order} />;

  if (query.trim()) {
    const found = searchTools(tools, query);
    const elsewhere = others ? searchTools(others.tools, query) : [];
    if (found.length === 0 && elsewhere.length === 0) return <p className={smallStyle}>{nothingMatches}</p>;
    const more = (list: T[]) => list.length > shown && <p className={smallStyle}>{list.length - shown} more match. Type a little more to narrow them.</p>;
    return (
      <>
        {found.slice(0, shown).map((tool) => row(tool))}
        {more(found)}
        {others && elsewhere.length > 0 && (
          <>
            <h3 className="m-0 mt-2 px-2 py-1 text-xs leading-4 font-semibold text-soft">{others.heading}</h3>
            {elsewhere.slice(0, shown).map((tool) => row(tool, others.add))}
            {more(elsewhere)}
          </>
        )}
      </>
    );
  }

  if (view.group !== null) {
    const group = groupTools(tools).find((candidate) => candidate.name === view.group);
    return (
      <>
        <button type="button" className={linkStyle} onClick={() => setView({ groups: true, group: null })}>
          Back to the groups
        </button>
        <h3 className="m-0 px-2 py-1 text-xs leading-4 font-semibold text-soft">{view.group}</h3>
        {group?.tools.map((tool) => row(tool))}
      </>
    );
  }

  if (view.groups) {
    return (
      <>
        <button type="button" className={linkStyle} onClick={() => setView({ groups: false, group: null })}>
          Back to the list
        </button>
        <div className="grid grid-cols-2 gap-1.5 p-0.5">
          {groupTools(tools).map((group) => (
            <button
              key={group.name}
              type="button"
              onClick={() => setView({ groups: true, group: group.name })}
              className={`m-0 flex cursor-pointer flex-col items-start gap-0.5 rounded-lg border border-solid border-line bg-white p-2.5 text-left font-sans text-[13px] leading-[18px] font-semibold text-ink hover:border-action hover:bg-hover ${focusRing}`}
            >
              {group.name}
              <span className="text-xs leading-4 font-normal text-muted">{group.tools.length}</span>
            </button>
          ))}
        </div>
      </>
    );
  }

  return (
    <>
      {tools.slice(0, shown).map((tool) => row(tool))}
      {tools.length > shown && (
        <button type="button" className={linkStyle} onClick={() => setView({ groups: true, group: null })}>
          See all {tools.length} by what they do
        </button>
      )}
    </>
  );
}

function StepRow<T extends ToolSummary>({ tool, add, loading, draggable, order }: { tool: T; add: (tool: T) => void; loading: boolean; draggable: boolean; order: string[] }) {
  return (
    <button
      type="button"
      title={tool.description}
      aria-busy={loading || undefined}
      draggable={draggable && !loading}
      onDragStart={(event) => {
        event.dataTransfer.setData(TOOL_DRAG_TYPE, tool.name);
        event.dataTransfer.effectAllowed = 'copy';
      }}
      // While it loads a second click does nothing, and the button keeps its focus.
      onClick={() => !loading && add(tool)}
      className={`m-0 box-border flex min-h-12 w-full cursor-pointer flex-wrap items-center gap-x-2.5 gap-y-1 rounded-lg border-0 bg-transparent px-2 py-[7px] text-left font-sans text-[13px] leading-[18px] text-ink hover:bg-hover ${focusRing}`}
    >
      {/* The types go to a line of their own when the name needs the room. The description takes the
          width the name leaves, so a long one moves nothing. */}
      <span className="flex max-w-full min-w-0 flex-auto items-center gap-2.5">
        <span aria-hidden="true" className="box-border size-2.5 shrink-0 rounded-[3px] border-[1.5px] border-solid border-faint" />
        <span className="flex min-w-0 flex-auto flex-col">
          <span className="font-semibold">{tool.name}</span>
          <span className="w-0 min-w-full truncate text-xs leading-4 text-muted">{tool.description}</span>
        </span>
      </span>
      <span className="ml-auto">{loading ? <Spinner size="small" label="Adding" /> : <ToolFlow tool={tool} order={order} />}</span>
    </button>
  );
}
