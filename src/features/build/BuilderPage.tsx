import { useReactFlow } from '@xyflow/react';
import type { NodeChange, OnSelectionChangeFunc } from '@xyflow/react';
import { ArrowLeft } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { orderTools, toolsThatFit, typesInCatalogue } from '../../core/tools';
import { typesGiven } from '../../core/workflow/connections';
import { fromFile, hasInputData, toFile } from '../../core/workflow/file';
import { titleOf } from '../../core/workflow/names';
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
import { Problem } from '../../ui/Problem';
import { Spinner } from '../../ui/Spinner';
import { toast } from '../../ui/Toasts';
import { useWideEnough } from '../../ui/useWideEnough';
import { edgeTypes, nodeTypes } from './Blocks';
import { Canvas } from './Canvas';
import { Panel } from './Panel';
import { StepList } from './StepList';
import { asCanvas, showNotices, useWorkflow } from './useWorkflow';
import { useRun } from './useRun';

// The one width where the editor changes for a phone, and the two where its sides go over the canvas.
const NARROW = 760;
const NO_LEFT = 1100;
const NO_RIGHT = 900;

const COMMON_STEPS = 'Common steps. Click a block on the canvas to see what can come after it.';

interface BuilderPageProps {
  // /build?tool=<id> asks for this tool on the canvas, once.
  toolToAdd: string | null;
  onToolAdded: () => void;
}

function Centred({ children }: { children: ReactNode }) {
  return <div className="box-border flex h-[var(--page-height,100dvh)] items-center justify-center px-4 font-sans text-[15px] leading-[22px] text-ink">{children}</div>;
}

export default function BuilderPage(props: BuilderPageProps) {
  const wide = useWideEnough(NARROW + 1);
  const { catalogue, retry } = useCatalogue();

  if (!wide) {
    return (
      <Centred>
        <div className="max-w-sm text-center">
          <h1 className="m-0 text-lg leading-[26px] font-semibold">Not supported on mobile</h1>
          <p className="m-0 mt-2 text-sm leading-5 text-soft">This workflow builder currently requires a larger screen. Please use a desktop or tablet device.</p>
        </div>
      </Centred>
    );
  }
  if (catalogue.state === 'loading') return <Centred><Spinner label="Loading the tools" /></Centred>;
  if (catalogue.state === 'unreachable') return <Centred><Problem title="The list of tools could not be loaded." retry={retry} /></Centred>;
  if (catalogue.state === 'refused') {
    return <Centred><Problem title="The list of tools did not pass its check, so none is shown." detail={catalogue.reason} retry={retry} /></Centred>;
  }
  return <Builder {...props} tools={catalogue.tools} />;
}

function Builder({ toolToAdd, onToolAdded, tools }: BuilderPageProps & { tools: Tool[] }) {
  const withLeft = useWideEnough(NO_LEFT + 1);
  const withRight = useWideEnough(NO_RIGHT + 1);
  // Which block is chosen, apart from whether its panel is open: on a phone the panel
  // closes and the block stays chosen.
  const [chosen, setChosen] = useState<string | null>(null);
  const [panelOpen, setPanelOpen] = useState(false);
  const [listOpen, setListOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  // Closing a side that went over the canvas puts the focus back on the button that opened it.
  const blocksButton = useRef<HTMLButtonElement>(null);
  const panelButton = useRef<HTMLButtonElement>(null);
  const closeList = () => {
    setListOpen(false);
    blocksButton.current?.focus();
  };
  const closePanel = () => {
    setPanelOpen(false);
    panelButton.current?.focus();
  };

  // The tab the panel shows, kept when another block is chosen.
  const [tab, setTab] = useState('parameters');
  const workflow = useWorkflow(chosen);
  const { nodes, edges, names, opened, openDraft, addTool, show, onNodesChange } = workflow;
  const { getViewport } = useReactFlow();

  // A failed step, chosen with its Output open.
  const showStep = useCallback(
    (id: string) => {
      onNodesChange(nodes.map((node): NodeChange => ({ type: 'select', id: node.id, selected: node.id === id })));
      setChosen(id);
      setTab('output');
      setPanelOpen(true);
    },
    [nodes, onNodesChange],
  );
  const run = useRun({ nodes, edges, update: workflow.update, showStep });

  useEffect(() => {
    openDraft();
  }, [openDraft]);

  const onSelectionChange: OnSelectionChangeFunc = useCallback(({ nodes: selected }) => {
    const next = selected.length === 1 ? selected[0].id : null;
    setChosen(next);
    if (next) setPanelOpen(true);
  }, []);

  // A tool sent from Explore joins once the saved workflow is on the canvas, under the block
  // that came chosen.
  const adding = useRef(false);
  useEffect(() => {
    if (!toolToAdd || !opened || adding.current) return;
    const tool = tools.find((candidate) => candidate.id === toolToAdd);
    if (!tool) {
      toast({ title: `There is no tool called "${toolToAdd}" in the catalogue.`, kind: 'error' });
      onToolAdded();
      return;
    }
    adding.current = true;
    Promise.resolve(addTool(tool.name)).finally(() => {
      adding.current = false;
      onToolAdded();
    });
  }, [toolToAdd, opened, tools, addTool, onToolAdded]);

  // What can come after the chosen block, or the common steps. The sentence names the first
  // type it gives, and the list takes them all.
  const chosenNode = nodes.find((node) => node.id === chosen) as unknown as CanvasNode | undefined;
  const given = chosenNode ? typesGiven(chosenNode, workflowRules) : [];
  const steps = useMemo(() => (given.length ? toolsThatFit(tools, given, workflowRules.isBinaryType) : orderTools(tools)), [tools, given.join('\n')]);
  const order = useMemo(() => typesInCatalogue(tools), [tools]);
  const context = chosenNode && given.length ? `Can come after ${chosenNode.data.label}, they take ${given[0]}` : COMMON_STEPS;

  const add = (tool: Tool) => {
    addTool(tool.name);
    if (listOpen) closeList();
  };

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
  const showRight = withRight || panelOpen;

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
      <header className="box-border flex min-h-16 shrink-0 items-center gap-4 border-0 border-b border-solid border-line-soft py-2.5 pr-4 pl-6">
        <div className="min-w-0 flex-auto">
          <h1 className="m-0 truncate text-[17px] leading-6 font-semibold">{title}</h1>
          {withRight && subtitle && <p className="m-0 truncate text-[13px] leading-[18px] text-muted">{subtitle}</p>}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {!withLeft && (
            <Button ref={blocksButton} aria-expanded={listOpen} onClick={() => setListOpen(!listOpen)}>
              Blocks
            </Button>
          )}
          {!withRight && (
            <Button ref={panelButton} aria-expanded={showRight} onClick={() => setPanelOpen(!panelOpen)}>
              Test with
            </Button>
          )}
          <Button onClick={importWorkflow}>Import</Button>
          <Button disabled={nodes.length === 0} onClick={askOrExport}>Export</Button>
        </div>
      </header>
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
        {(withLeft || listOpen) && (
          <aside
            aria-label="Blocks"
            onKeyDown={(event) => !withLeft && event.key === 'Escape' && closeList()}
            className={`box-border flex w-[280px] shrink-0 flex-col border-0 border-r border-solid border-line bg-white ${withLeft ? '' : 'absolute inset-y-0 left-0 z-[14] shadow-[6px_0_24px_rgba(23,28,27,.14)]'}`}
          >
            <StepList tools={steps} context={context} add={add} loading={workflow.loading} order={[...given, ...order]} onClose={withLeft ? undefined : closeList} />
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
          run={run}
        />

        {showRight && (
          <aside
            aria-label="Panel"
            onKeyDown={(event) => !withRight && event.key === 'Escape' && closePanel()}
            className={`box-border flex w-[348px] shrink-0 flex-col overflow-y-auto border-0 border-l border-solid border-line bg-white ${withRight ? '' : 'absolute inset-y-0 right-0 z-[13] w-[320px] max-w-[92%] shadow-[-6px_0_24px_rgba(23,28,27,.14)]'}`}
          >
            {!withRight && (
              <div className="flex items-center px-2 pt-2">
                <button type="button" aria-label="Back to the canvas" onClick={closePanel} className={`m-0 inline-flex size-11 cursor-pointer items-center justify-center rounded-lg border-0 bg-transparent text-soft hover:bg-hover ${focusRing}`}>
                  <ArrowLeft aria-hidden="true" size={20} />
                </button>
              </div>
            )}
            <Panel nodes={nodes} edges={edges} names={names} chosen={chosen} tab={tab} setTab={setTab} workflow={workflow} />
          </aside>
        )}
      </div>
    </div>
  );
}
