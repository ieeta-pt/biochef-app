import { useReactFlow } from '@xyflow/react';
import type { NodeChange, NodeMouseHandler, OnSelectionChangeFunc } from '@xyflow/react';
import { ArrowLeft, Ellipsis, Plus } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import type { ReactNode } from 'react';
import { orderTools, toolsThatFit, typesInCatalogue } from '../../core/tools';
import { typesGiven } from '../../core/workflow/connections';
import { fromFile, hasInputData, toFile } from '../../core/workflow/file';
import { titleOf } from '../../core/workflow/names';
import { boundsOf } from '../../core/workflow/graph';
import { earlierTry } from '../../core/workflow/tryTool';
import { phoneViewport } from '../../core/workflow/viewport';
import { listed } from '../../core/workflow/notices';
import type { CanvasNode } from '../../core/workflow/types';
import { chooseFile, download } from '../../services/files';
import { openWorkflow } from '../../services/openWorkflow';
import type { Tool } from '../../services/registry/types';
import { useCatalogue } from '../../services/useCatalogue';
import { workflowRules } from '../../services/workflowRules';
import { Button } from '../../ui/Button';
import { Dialog, DialogClose } from '../../ui/Dialog';
import { focusRing } from '../../ui/focus';
import { Menu } from '../../ui/Menu';
import { Problem } from '../../ui/Problem';
import { Spinner } from '../../ui/Spinner';
import { toast } from '../../ui/Toasts';
import { useNarrow, useWideEnough } from '../../ui/screen';
import { edgeTypes, nodeTypes } from './Blocks';
import { Canvas } from './Canvas';
import { frameAround } from './Frames';
import { Panel, type PanelWorkflow } from './Panel';
import { StepList } from './StepList';
import { asCanvas, showNotices, useWorkflow } from './useWorkflow';
import { useRun } from './useRun';

// The two widths where the sides of the editor go over the canvas. Below the phone width they
// take the whole screen.
const NO_LEFT = 1100;
const NO_RIGHT = 900;

const COMMON_STEPS = 'Common steps. Click a block on the canvas to see what can come after it.';

// On a phone, what is open over the canvas lives in the history entry, so that the back button
// closes it and the address stays the same.
export type Side = 'list' | 'panel';
export const sideOf = (state: unknown): Side | null => {
  const side = (state as { side?: unknown } | null)?.side;
  return side === 'list' || side === 'panel' ? side : null;
};
// The block whose panel the entry has open, so that a reload opens the same one.
export const blockOf = (state: unknown): string | null => {
  const block = (state as { block?: unknown } | null)?.block;
  return sideOf(state) === 'panel' && typeof block === 'string' ? block : null;
};

// Always in view at the bottom of a phone: two buttons that share the width, 48 px high.
const dock = 'box-border flex shrink-0 gap-2 border-0 border-t border-solid border-line-soft bg-white px-3 pt-3 pb-[calc(12px+env(safe-area-inset-bottom))] [&>button]:min-h-12 [&>button]:flex-1 [&>button]:text-base';

// A tool from Explore: to add under the chosen block, or to try on example data.
export interface ToolToAdd {
  id: string;
  tryIt: boolean;
}

interface BuilderPageProps {
  // /build?tool=<id> asks for this tool on the canvas, once.
  toolToAdd: ToolToAdd | null;
  onToolAdded: () => void;
}

function Centred({ children }: { children: ReactNode }) {
  return <div className="box-border flex h-[var(--page-height,100dvh)] items-center justify-center px-4 font-sans text-[15px] leading-[22px] text-ink">{children}</div>;
}

export default function BuilderPage(props: BuilderPageProps) {
  const { catalogue, retry } = useCatalogue();
  if (catalogue.state === 'loading') return <Centred><Spinner label="Loading the tools" /></Centred>;
  if (catalogue.state === 'unreachable') return <Centred><Problem title="The list of tools could not be loaded." retry={retry} /></Centred>;
  if (catalogue.state === 'refused') {
    return <Centred><Problem title="The list of tools did not pass its check, so none is shown." detail={catalogue.reason} retry={retry} /></Centred>;
  }
  return <Builder {...props} tools={catalogue.tools} />;
}

function Builder({ toolToAdd, onToolAdded, tools }: BuilderPageProps & { tools: Tool[] }) {
  const phone = useNarrow();
  const withLeft = useWideEnough(NO_LEFT + 1);
  const withRight = useWideEnough(NO_RIGHT + 1);
  // Which block is chosen, apart from whether its panel is open: on a phone the panel
  // closes and the block stays chosen.
  const [chosen, setChosen] = useState<string | null>(null);
  const [panelShown, setPanelShown] = useState(false);
  const [listShown, setListShown] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [clearing, setClearing] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();
  const side = phone ? sideOf(location.state) : null;
  const listOpen = phone ? side === 'list' : listShown;
  const panelOpen = phone ? side === 'panel' : panelShown;
  const openSide = useCallback(
    (next: Side, block?: string) => {
      if (!phone) return next === 'list' ? setListShown(true) : setPanelShown(true);
      const state = location.state;
      if (sideOf(state) === next && (next === 'list' || blockOf(state) === (block ?? null))) return;
      navigate({ pathname: location.pathname, search: location.search }, { state: { side: next, block }, replace: sideOf(state) !== null });
    },
    [phone, location, navigate],
  );
  // Closing a side that went over the canvas puts the focus back where it was opened from.
  const blocksButton = useRef<HTMLButtonElement>(null);
  const panelButton = useRef<HTMLButtonElement>(null);
  const closeSide = () => {
    if (sideOf(location.state)) navigate(-1);
  };
  const closeList = () => {
    if (phone) closeSide();
    else setListShown(false);
    blocksButton.current?.focus();
  };
  const closePanel = () => {
    if (phone) {
      closeSide();
      // The block stays chosen, and the focus goes back to it.
      if (chosen) document.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(chosen)}"]`)?.focus();
      return;
    }
    setPanelShown(false);
    panelButton.current?.focus();
  };

  // The tab the panel shows, kept when another block is chosen.
  const [tab, setTab] = useState('parameters');
  const workflow = useWorkflow(chosen);
  const { nodes, edges, names, opened, openDraft, addTool, show, onNodesChange } = workflow;
  const { getViewport, getNodes, setViewport } = useReactFlow();

  // On a phone, what was just added comes into view: these blocks, or the chosen ones.
  const bringIntoView = useCallback(
    (ids: string[] | null, also: string | null = null) => {
      if (!phone) return;
      setTimeout(() => {
        const all = getNodes();
        const shown = all.filter((node) => (ids ? ids.includes(node.id) : node.selected) || node.id === also);
        const room = document.querySelector('.react-flow')?.getBoundingClientRect();
        if (shown.length === 0 || !room) return;
        setViewport(phoneViewport(frameAround(boundsOf(asCanvas(shown, []).nodes), true), room), { duration: 300 });
      }, 150);
    },
    [phone, getNodes, setViewport],
  );

  // A failed step, chosen with its Output open.
  const showStep = useCallback(
    (id: string) => {
      onNodesChange(nodes.map((node): NodeChange => ({ type: 'select', id: node.id, selected: node.id === id })));
      setChosen(id);
      setTab('output');
      openSide('panel', id);
    },
    [nodes, onNodesChange, openSide],
  );
  const run = useRun({ nodes, edges, update: workflow.update, showStep });

  useEffect(() => {
    openDraft();
  }, [openDraft]);

  // On a phone only a tap opens the panel. A block that comes chosen, such as a new step, leaves
  // the canvas in view.
  const onSelectionChange: OnSelectionChangeFunc = useCallback(
    ({ nodes: selected }) => {
      const next = selected.length === 1 ? selected[0].id : null;
      setChosen(next);
      if (next && !phone) setPanelShown(true);
    },
    [phone],
  );
  const onNodeClick: NodeMouseHandler = useCallback(
    (_, node) => {
      if (!phone) return;
      setChosen(node.id);
      openSide('panel', node.id);
    },
    [phone, openSide],
  );

  // After a reload the entry still has the panel open: the same block comes chosen again, or the
  // panel closes when the block is no longer there.
  const entryBlock = phone ? blockOf(location.state) : null;
  useEffect(() => {
    if (!opened || !entryBlock || entryBlock === chosen) return;
    if (!nodes.some((node) => node.id === entryBlock)) {
      navigate({ pathname: location.pathname, search: location.search }, { replace: true, state: null });
      return;
    }
    setChosen(entryBlock);
    onNodesChange(nodes.map((node): NodeChange => ({ type: 'select', id: node.id, selected: node.id === entryBlock })));
  }, [opened, entryBlock, chosen, nodes, onNodesChange, navigate, location.pathname, location.search]);

  // The toasts stand above the buttons at the bottom of a phone.
  useLayoutEffect(() => {
    if (!phone) return;
    const root = document.documentElement.style;
    root.setProperty('--dock-height', 'calc(73px + env(safe-area-inset-bottom))');
    return () => void root.removeProperty('--dock-height');
  }, [phone]);

  // A tool sent from Explore joins once the saved workflow is on the canvas, under the block
  // that came chosen. One sent to try runs on example data, and its panel opens on Output.
  const adding = useRef(false);
  const [trying, setTrying] = useState<{ step: string; members: string[] } | null>(null);
  useEffect(() => {
    if (!toolToAdd || !opened || adding.current) return;
    const tool = tools.find((candidate) => candidate.id === toolToAdd.id);
    if (!tool) {
      toast({ title: `There is no tool called "${toolToAdd.id}" in the catalogue.`, kind: 'error' });
      onToolAdded();
      return;
    }
    adding.current = true;
    const earlier = toolToAdd.tryIt ? earlierTry(asCanvas(nodes, edges), names, tool.name) : null;
    const added = earlier ? Promise.resolve(earlier) : toolToAdd.tryIt ? workflow.addTry(tool.name) : Promise.resolve(addTool(tool.name)).then(() => null);
    added
      .then((tried) => tried && setTrying(tried))
      .finally(() => {
        adding.current = false;
        onToolAdded();
      });
  }, [toolToAdd, opened, tools, addTool, onToolAdded, nodes, edges, names, workflow]);
  // Once its blocks are on the canvas, the try runs.
  useEffect(() => {
    if (!trying || !trying.members.every((id) => nodes.some((node) => node.id === id))) return;
    setTrying(null);
    showStep(trying.step);
    bringIntoView(trying.members);
    run(trying.members);
  }, [trying, nodes, showStep, run, bringIntoView]);

  // What can come after the chosen block, or the common steps. The sentence names the first
  // type it gives, and the list takes them all.
  const chosenNode = nodes.find((node) => node.id === chosen) as unknown as CanvasNode | undefined;
  const given = chosenNode ? typesGiven(chosenNode, workflowRules) : [];
  const steps = useMemo(() => (given.length ? toolsThatFit(tools, given, workflowRules.isBinaryType) : orderTools(tools)), [tools, given.join('\n')]);
  const order = useMemo(() => typesInCatalogue(tools), [tools]);
  const context = chosenNode && given.length ? `Can come after ${chosenNode.data.label}, they take ${given[0]}` : COMMON_STEPS;

  const add = (tool: Tool) => {
    const after = chosen;
    Promise.resolve(addTool(tool.name)).then(() => bringIntoView(null, after));
    if (listOpen) closeList();
  };

  // On a phone, removing the block closes its panel.
  const panelWorkflow: PanelWorkflow = phone
    ? {
        ...workflow,
        remove: (id: string) => {
          workflow.remove(id);
          closeSide();
        },
      }
    : workflow;

  const importWorkflow = async () => {
    const file = await chooseFile('application/json');
    if (!file) return;
    const read = fromFile(await file.text());
    if ('error' in read) {
      toast({ title: read.error, kind: 'error' });
      return;
    }
    const result = await openWorkflow(read.canvas);
    if ('notLoaded' in result) {
      toast({ title: `${listed(result.notLoaded)} could not be loaded, so the file was not opened. Try again in a moment.`, kind: 'error' });
      return;
    }
    show(result.canvas, true);
    if (result.notices.length === 0) toast({ title: 'Workflow imported successfully' });
    showNotices(result.notices);
  };

  const exportWorkflow = (withData: boolean) => download('workflow.json', toFile({ ...asCanvas(nodes, edges), viewport: getViewport(), names }, { withData, rules: workflowRules }));
  const askOrExport = () => (hasInputData(asCanvas(nodes, edges)) ? setExporting(true) : exportWorkflow(false));

  const title = titleOf(asCanvas(nodes, edges), names);
  const time = workflow.savedAt?.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  const subtitle = nodes.length === 0 ? 'Nothing on the canvas yet.' : workflow.saveFailed ? 'Not saved in this browser.' : time ? `Saved only in this browser at ${time}.` : '';
  const showRight = (withRight && !phone) || panelOpen;

  useEffect(() => {
    document.title = `${title} · BioChef`;
  }, [title]);

  if (workflow.notLoaded.length > 0) {
    const notLoaded = workflow.notLoaded;
    return (
      <Centred>
        <div role="alert" className="max-w-[460px]">
          <p className="m-0">
            {listed(notLoaded)} could not be loaded, and your workflow uses {notLoaded.length === 1 ? 'it' : 'them'}. The workflow is still saved in this browser.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button variant="primary" onClick={() => openDraft()}>Try again</Button>
            <Button onClick={() => openDraft(notLoaded)}>Open it without {notLoaded.length === 1 ? 'that step' : 'those steps'}</Button>
          </div>
        </div>
      </Centred>
    );
  }
  if (!opened) return <Centred><Spinner label="Opening your workflow" /></Centred>;

  return (
    <div className="flex h-[var(--page-height,100dvh)] flex-col overflow-hidden bg-white font-sans text-ink">
      <header className="box-border flex min-h-16 shrink-0 items-center gap-4 border-0 border-b border-solid border-line-soft py-2.5 pr-4 pl-6 narrow:min-h-14 narrow:gap-2 narrow:py-1.5 narrow:pr-1 narrow:pl-4">
        <div className="min-w-0 flex-auto">
          <h1 className="m-0 truncate text-[17px] leading-6 font-semibold">{title}</h1>
          {(withRight || phone) && subtitle && <p className="m-0 truncate text-[13px] leading-[18px] text-muted">{subtitle}</p>}
        </div>
        {phone ? (
          <Menu
            trigger={
              <button type="button" aria-label="More" className={`m-0 inline-flex size-12 shrink-0 cursor-pointer items-center justify-center rounded-lg border-0 bg-transparent text-ink hover:bg-hover data-popup-open:bg-hover ${focusRing}`}>
                <Ellipsis aria-hidden="true" size={22} />
              </button>
            }
            items={[
              { label: 'Import', onClick: importWorkflow },
              { label: 'Export', onClick: askOrExport, disabled: nodes.length === 0 },
              { label: 'Clear the canvas', onClick: () => setClearing(true), disabled: nodes.length === 0, apart: true },
            ]}
          />
        ) : (
        <div className="flex shrink-0 items-center gap-2">
          {!withLeft && (
            <Button ref={blocksButton} aria-expanded={listOpen} onClick={() => (listOpen ? closeList() : setListShown(true))}>
              Blocks
            </Button>
          )}
          {!withRight && (
            <Button ref={panelButton} aria-expanded={showRight} onClick={() => (panelOpen ? closePanel() : setPanelShown(true))}>
              Test with
            </Button>
          )}
          <Button onClick={importWorkflow}>Import</Button>
          <Button disabled={nodes.length === 0} onClick={askOrExport}>Export</Button>
        </div>
        )}
      </header>
      <Dialog
        open={clearing}
        onOpenChange={setClearing}
        title="Clear the canvas?"
        description="Every block comes off the canvas. You can’t undo it."
        actions={
          <>
            <DialogClose>
              <Button>Keep it</Button>
            </DialogClose>
            <Button
              variant="danger"
              onClick={() => {
                setClearing(false);
                workflow.clear();
              }}
            >
              Clear the canvas
            </Button>
          </>
        }
      />
      <Dialog
        open={exporting}
        onOpenChange={setExporting}
        title="Include your input data?"
        description="The workflow can be exported with or without the data loaded in its Input nodes. Anyone who opens a file with data can read it."
        actions={
          <>
            <DialogClose>
              <Button>Cancel</Button>
            </DialogClose>
            <Button
              onClick={() => {
                setExporting(false);
                exportWorkflow(true);
              }}
            >
              Export with data
            </Button>
            <Button
              variant="primary"
              autoFocus
              onClick={() => {
                setExporting(false);
                exportWorkflow(false);
              }}
            >
              Export without data
            </Button>
          </>
        }
      />

      <div className="relative flex min-h-0 flex-1">
        {((withLeft && !phone) || listOpen) && (
          <aside
            aria-label="Blocks"
            onKeyDown={(event) => (phone || !withLeft) && event.key === 'Escape' && closeList()}
            className={`box-border flex w-[280px] shrink-0 flex-col border-0 border-r border-solid border-line bg-white ${phone ? 'fixed inset-0 z-30 w-full border-r-0' : withLeft ? '' : 'absolute inset-y-0 left-0 z-[14] shadow-[6px_0_24px_rgba(23,28,27,.14)]'}`}
          >
            <StepList tools={steps} context={context} add={add} loading={workflow.loading} order={[...given, ...order]} onClose={withLeft && !phone ? undefined : closeList} />
          </aside>
        )}

        <Canvas
          nodes={nodes}
          edges={edges}
          names={names}
          setNames={workflow.setNames}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          startViewport={workflow.startViewport}
          tools={tools}
          order={order}
          loading={workflow.loading}
          choice={workflow.choice}
          workflow={workflow}
          onSelectionChange={onSelectionChange}
          onNodeClick={onNodeClick}
          run={run}
        />

        {showRight && (
          <aside
            aria-label="Panel"
            onKeyDown={(event) => (phone || !withRight) && event.key === 'Escape' && closePanel()}
            className={`box-border flex w-[348px] shrink-0 flex-col overflow-y-auto border-0 border-l border-solid border-line bg-white ${phone ? 'fixed inset-0 z-30 w-full border-l-0' : withRight ? '' : 'absolute inset-y-0 right-0 z-[13] w-[320px] max-w-[92%] shadow-[-6px_0_24px_rgba(23,28,27,.14)]'}`}
          >
            {!withRight && !phone && (
              <div className="flex items-center px-2 pt-2">
                <button type="button" aria-label="Back to the canvas" onClick={closePanel} className={`m-0 inline-flex size-11 cursor-pointer items-center justify-center rounded-lg border-0 bg-transparent text-soft hover:bg-hover ${focusRing}`}>
                  <ArrowLeft aria-hidden="true" size={20} />
                </button>
              </div>
            )}
            <Panel nodes={nodes} edges={edges} names={names} chosen={chosen} tab={tab} setTab={setTab} workflow={panelWorkflow} phone={phone ? { back: closePanel, run } : undefined} />
          </aside>
        )}
      </div>
      {phone && (
        <div className={dock}>
          <Button onClick={workflow.addData}>Add data</Button>
          <Button ref={blocksButton} variant="primary" aria-expanded={listOpen} onClick={() => openSide('list')}>
            <Plus aria-hidden="true" size={18} />
            Add a step
          </Button>
        </div>
      )}
    </div>
  );
}
