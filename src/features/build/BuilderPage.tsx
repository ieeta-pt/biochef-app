import { useReactFlow } from '@xyflow/react';
import type { NodeChange, OnSelectionChangeFunc } from '@xyflow/react';
import { ArrowLeft, Ellipsis, Plus } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import type { ReactNode } from 'react';
import { examplesInOrder, orderTools, toolsThatFit, typesInCatalogue, type ToolSummary } from '../../core/tools';
import { typesGiven } from '../../core/workflow/connections';
import { fromFile, inputsWithData, looksLikeWorkflow, toFile, type WorkflowFile } from '../../core/workflow/file';
import { fileNameOf, holderOf, nameOf, rename, titleOf } from '../../core/workflow/names';
import { oneWorkflow, type StudyWorkflow } from '../../core/workflow/studyForm';
import { testRan } from '../../core/workflow/whatRan';
import { blocksOf, boundsOf, workflows } from '../../core/workflow/graph';
import { earlierTry, withExampleNames } from '../../core/workflow/tryTool';
import { phoneViewport } from '../../core/workflow/viewport';
import { listed } from '../../core/workflow/notices';
import { changesOf } from '../../core/workflow/changes';
import { calledInList, isKept, savedWords, toKeep, type KeptWorkflow } from '../../core/workflow/library';
import { startingValues, valuesSet } from '../../core/workflow/parameters';
import { goingIn, ROOM } from '../../core/workflow/room';
import type { Place } from '../../core/workflow/places';
import type { CanvasNode, ToolNode } from '../../core/workflow/types';
import { chooseFile, chooseFiles, download, jsonText, overLimit, readFiles } from '../../services/files';
import { keysWarning } from '../../services/keys';
import { library } from '../../services/library';
import { openWorkflow } from '../../services/openWorkflow';
import type { Template } from '../../core/workflow/templates';
import { loadTemplate } from '../../services/templates';
import { loadTool } from '../../services/registry/catalog';
import type { Tool } from '../../services/registry/types';
import { useCatalogue } from '../../services/useCatalogue';
import { ranInStudy, studyRanWords } from '../../services/whatRan';
import { workflowRules } from '../../services/workflowRules';
import { Button } from '../../ui/Button';
import { Dialog, DialogClose } from '../../ui/Dialog';
import { ExportDialog, type ExportPart, type WhatRan } from './ExportDialog';
import { SHARE, sharedCanvas } from '../../services/share';
import { goToRun, runInLabel } from './runIn';
import { ShareDialog } from './ShareDialog';
import { takeForBuilder, waitsForBuilder } from '../../services/forBuilder';
import { session, takeReturn } from '../../services/login/login';
import { settings } from '../../services/settings';
import { EXAMPLE_TYPES, Start, type StartView } from './Start';
import { Templates } from './Templates';
import { focusRing } from '../../ui/focus';
import { Menu } from '../../ui/Menu';
import { Problem } from '../../ui/Problem';
import { Spinner } from '../../ui/Spinner';
import { toast } from '../../ui/Toasts';
import { useNarrow, useWideEnough } from '../../ui/screen';
import { edgeTypes, nodeTypes, OldResults } from './Blocks';
import { Canvas } from './Canvas';
import { outOfDate } from '../../core/workflow/stale';
import { boxOf, frameAround } from './Frames';
import { Panel, type PanelWorkflow } from './Panel';
import { StepList } from './StepList';
import { TooBig } from './TooBig';
import { asCanvas, message, showNotices, untouchedStart, useWorkflow } from './useWorkflow';
import { ApprovedChange } from './ApprovedChange';
import { useApproved, type Changed } from './useApproved';
import { useLibrary } from './useLibrary';
import { useOnlyWindow } from './useOnlyWindow';
import { useRecent } from './useRecent';
import { useRun } from './useRun';
import { withJoins } from './join';
import { WhereItGoes } from './WhereItGoes';

// The two widths where the sides of the editor go over the canvas. Below the phone width they
// take the whole screen.
const NO_LEFT = 1100;
const NO_RIGHT = 900;
// The width of the list of steps on a computer.
const LIST_WIDTH = 280;
// Below this one the name of the workflow has no room beside every button.
const FEW_BUTTONS = 960;

const COMMON_STEPS = 'Common steps. Click a block on the canvas to see what can come after it.';

// On a phone, what is open over the canvas lives in the history entry, so that the back button
// closes it and the address stays the same.
export type Side = 'list' | 'panel';
export const sideOf = (state: unknown): Side | null => {
  const side = (state as { side?: unknown } | null)?.side;
  return side === 'list' || side === 'panel' ? side : null;
};
// The block whose panel the entry has open, so that a reload opens the same one.
export const sharingOf = (state: unknown): boolean => (state as { share?: unknown } | null)?.share === true;
export const blockOf = (state: unknown): string | null => {
  const block = (state as { block?: unknown } | null)?.block;
  return sideOf(state) === 'panel' && typeof block === 'string' ? block : null;
};

// The dataset of a node that Explore asks to start from.
interface FromDataset {
  type: string;
  title: string;
  node: string;
}
const datasetOf = (state: unknown): FromDataset | null => {
  const from = (state as { startFrom?: Partial<FromDataset> } | null)?.startFrom;
  return typeof from?.type === 'string' && typeof from.title === 'string' && typeof from.node === 'string' ? (from as FromDataset) : null;
};

// What a workflow starts from, or the templates, open over the canvas. `depth` is how many entries
// of the history a phone has for it, so that closing goes back past all of them.
export interface Chooser {
  view: StartView | 'templates';
  template: string | null;
  depth?: number;
}
export const chooserOf = (state: unknown): Chooser | null => {
  const chooser = (state as { chooser?: Partial<Chooser> } | null)?.chooser;
  if (!chooser || !['start', 'examples', 'templates'].includes(chooser.view as string)) return null;
  return { view: chooser.view as Chooser['view'], template: typeof chooser.template === 'string' ? chooser.template : null, depth: typeof chooser.depth === 'number' ? chooser.depth : 0 };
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
  // /build?template=<file> asks for the templates with this one chosen, once.
  templateToShow?: string | null;
  onTemplateShown?: () => void;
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

function Builder({ toolToAdd, onToolAdded, templateToShow = null, onTemplateShown, tools }: BuilderPageProps & { tools: Tool[] }) {
  const phone = useNarrow();
  // A server without studies has nothing to share with, and nothing to sign in to.
  const withStudies = Boolean(settings().studies);
  const withLeft = useWideEnough(NO_LEFT + 1);
  const withRight = useWideEnough(NO_RIGHT + 1);
  const roomy = useWideEnough(FEW_BUTTONS + 1);
  // Which block is chosen, apart from whether its panel is open: on a phone the panel
  // closes and the block stays chosen.
  const [chosen, setChosen] = useState<string | null>(null);
  const recent = useRecent(chosen);
  const [panelShown, setPanelShown] = useState(false);
  const [listShown, setListShown] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [sharingShown, setSharingShown] = useState(false);
  const [chooserShown, setChooserShown] = useState<Chooser | null>(null);
  const [clearing, setClearing] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();
  const side = phone ? sideOf(location.state) : null;
  const listOpen = phone ? side === 'list' : listShown;
  // On a phone sharing takes the whole screen, and the back button closes it.
  const sharing = phone ? sharingOf(location.state) : sharingShown;
  const openShare = () => (phone ? navigate({ pathname: location.pathname, search: location.search }, { state: { share: true } }) : setSharingShown(true));
  const closeShare = () => (phone ? sharingOf(location.state) && navigate(-1) : setSharingShown(false));
  const chooser = phone ? chooserOf(location.state) : chooserShown;
  // On a phone the start is one entry of the history and a chosen template one more: the back
  // button goes from the template to the list, and from there to the canvas.
  const showChooser = useCallback(
    (next: Chooser | null) => {
      if (!phone) return setChooserShown(next);
      const here = { pathname: location.pathname, search: location.search };
      const current = chooserOf(location.state);
      const depth = current?.depth ?? 0;
      if (!next) return depth > 0 ? navigate(-depth) : current && navigate(here, { replace: true, state: null });
      if (current && next.template && !current.template) return navigate(here, { state: { chooser: { ...next, depth: depth + 1 } } });
      if (current?.template && !next.template && depth > 1) return navigate(-1);
      if (current) return navigate(here, { replace: true, state: { chooser: { ...next, depth } } });
      navigate(here, { replace: sideOf(location.state) !== null, state: { chooser: { ...next, depth: 1 } } });
    },
    [phone, location, navigate],
  );
  const openStart = useCallback(() => showChooser({ view: 'start', template: null }), [showChooser]);
  const panelOpen = phone ? side === 'panel' : panelShown;
  const openSide = useCallback(
    (next: Side, block?: string) => {
      if (!phone) return next === 'list' ? setListShown(true) : setPanelShown(true);
      const state = location.state;
      if (sideOf(state) === next && (next === 'list' || blockOf(state) === (block ?? null))) return;
      navigate({ pathname: location.pathname, search: location.search }, { state: { side: next, block }, replace: sideOf(state) !== null || chooserOf(state) !== null });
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
  // One window of this browser has the canvas at a time. Only that one opens and saves it.
  const only = useOnlyWindow();
  const workflow = useWorkflow(chosen, phone, only.mine);
  const { nodes, edges, names, links, opened, openDraft, addTool, show, onNodesChange } = workflow;
  const { placed, put, remove: removeKept, setStudy, works: keeps } = useLibrary(workflow, opened && only.mine);
  const { changed, answer } = useApproved(workflow, placed, setStudy);
  const { getViewport, getNodes, setViewport, fitBounds, fitView } = useReactFlow();
  const edgesNow = useRef(workflow.edges);
  edgesNow.current = workflow.edges;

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

  // What joined the canvas from a file or a template comes into view.
  const showAdded = useCallback(
    (ids: string[]) => {
      if (phone) return bringIntoView(ids);
      setTimeout(() => void fitView({ nodes: ids.map((id) => ({ id })), duration: 300, maxZoom: 1, padding: 0.2 }), 150);
    },
    [phone, bringIntoView, fitView],
  );

  // The focus goes to the block that was just added, so that Tab goes on from there and not from
  // the beginning of the page. It is not taken from a field someone is typing in, and on a phone it
  // does not go behind a panel or the list, which cover the whole screen.
  const focusNew = useCallback(
    (ids: string[] | null) => {
      setTimeout(() => {
        const id = ids ? ids[ids.length - 1] : getNodes().find((node) => node.selected)?.id;
        const typing = document.activeElement?.matches('input, textarea, select, [contenteditable="true"]');
        const covered = phone && document.querySelector('aside[aria-label="Panel"], aside[aria-label="Blocks"]');
        if (!id || typing || covered) return;
        document.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
      }, 150);
    },
    [getNodes, phone],
  );

  // What lands out of view brings the canvas with it: these blocks, or the chosen ones.
  const showNew = useCallback(
    (ids: string[] | null) => {
      focusNew(ids);
      if (phone) return bringIntoView(ids);
      setTimeout(() => {
        const added = getNodes().filter((node) => (ids ? ids.includes(node.id) : node.selected));
        const room = document.querySelector('.react-flow')?.getBoundingClientRect();
        if (added.length === 0 || !room) return;
        // As little as it takes for the boxes of what came in to be whole in view, with every box that
        // was whole in view before. When they do not fit at this zoom, it zooms out until they do.
        const canvas = asCanvas(getNodes(), edgesNow.current);
        const { x: left, y: top, zoom } = getViewport();
        const view = { x: -left / zoom, y: -top / zoom, width: room.width / zoom, height: room.height / zoom };
        const inside = (box: { x: number; y: number; width: number; height: number }) => box.x >= view.x - 1 && box.y >= view.y - 1 && box.x + box.width <= view.x + view.width + 1 && box.y + box.height <= view.y + view.height + 1;
        const wanted = workflows(canvas)
          .map((members) => ({ members, box: boxOf(canvas, members, false) }))
          .filter(({ members, box }) => members.some((id) => added.some((node) => node.id === id)) || inside(box))
          .map(({ box }) => box);
        const mine = workflows(canvas).filter((members) => members.some((id) => added.some((node) => node.id === id))).map((members) => boxOf(canvas, members, false));
        if (mine.every(inside)) return;
        const all = { x: Math.min(...wanted.map((box) => box.x)) - 24, y: Math.min(...wanted.map((box) => box.y)) - 24, right: Math.max(...wanted.map((box) => box.x + box.width)) + 24, bottom: Math.max(...wanted.map((box) => box.y + box.height)) + 24 };
        const [width, height] = [all.right - all.x, all.bottom - all.y];
        if (width > view.width || height > view.height) return void fitBounds({ x: all.x, y: all.y, width, height }, { duration: 300, padding: 0 });
        const dx = all.x < view.x ? view.x - all.x : all.right > view.x + view.width ? view.x + view.width - all.right : 0;
        const dy = all.y < view.y ? view.y - all.y : all.bottom > view.y + view.height ? view.y + view.height - all.bottom : 0;
        void setViewport({ x: left + dx * zoom, y: top + dy * zoom, zoom }, { duration: 300 });
      }, 250);
    },
    [phone, bringIntoView, focusNew, getNodes, fitBounds, setViewport, getViewport],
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
  // Cmd or Ctrl and Z puts the canvas as it was before the last change. In a field or an open window
  // the browser undoes what was typed there. The start that opens by itself over an empty canvas is
  // not such a window: it has the focus just after a Clear. There is no redo.
  const { undo, undone } = workflow;
  const bare = nodes.length === 0;
  useEffect(() => {
    const back = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey || event.key.toLowerCase() !== 'z') return;
      const at = event.target as HTMLElement;
      const inside = at.closest?.('[role=dialog], [role=alertdialog]');
      const start = bare && inside?.getAttribute('aria-labelledby') === 'start-title';
      if (at.closest?.('input, textarea, select, [contenteditable=true]') || (inside && !start)) return;
      event.preventDefault();
      undo();
    };
    document.addEventListener('keydown', back);
    return () => document.removeEventListener('keydown', back);
  }, [undo, bare]);
  // What was asked on an empty canvas closes when undo fills it again.
  const closeChooser = useRef(showChooser);
  closeChooser.current = showChooser;
  useEffect(() => {
    if (undone > 0) closeChooser.current(null);
  }, [undone]);
  const { run: runNow, stop, running, hush } = useRun({ nodes, edges, testWith: workflow.testWith, update: workflow.update, showStep });
  // A test that may not fit in this page asks first.
  const [tooBig, setTooBig] = useState<{ members: string[]; bytes: number } | null>(null);
  const run = useCallback(
    (members: string[]) => {
      const bytes = goingIn(asCanvas(nodes, edges), members, workflow.testWith);
      if (bytes <= ROOM) return void runNow(members);
      setTooBig({ members, bytes });
    },
    [nodes, edges, workflow.testWith, runNow],
  );
  // Once for each change of the canvas, and not once in each block.
  const old = useMemo(() => outOfDate(asCanvas(nodes, edges), workflowRules, workflow.testWith), [nodes, edges, workflow.testWith]);

  // A window opens the canvas when it has it, and again when it takes it back, with what the other saved.
  useEffect(() => {
    if (only.mine) openDraft();
  }, [only.mine, openDraft]);
  // A window that another one took the canvas from stops its test: nothing here is saved any more.
  useEffect(() => {
    if (only.elsewhere) stop();
  }, [only.elsewhere, stop]);

  // A canvas that opens with nothing on it asks what it starts from, once. A tool sent from
  // Explore goes there instead.
  const asked = useRef(false);
  useEffect(() => {
    if (!opened || asked.current) return;
    asked.current = true;
    if (!toolToAdd && !templateToShow && !waitsForBuilder() && !datasetOf(location.state) && (nodes.length === 0 || untouchedStart(nodes))) openStart();
  }, [opened, toolToAdd, templateToShow, nodes, openStart, location.state]);
  // A template sent from Explore opens chosen in the templates, over the canvas as it was.
  useEffect(() => {
    if (!opened || !templateToShow) return;
    showChooser({ view: 'templates', template: templateToShow });
    onTemplateShown?.();
  }, [opened, templateToShow, showChooser, onTemplateShown]);

  // Where the panel goes over the canvas, only a click or Enter on a block opens it. A block that
  // comes chosen, such as a new step, leaves the canvas in view.
  const onSelectionChange: OnSelectionChangeFunc = useCallback(({ nodes: selected }) => setChosen(selected.length === 1 ? selected[0].id : null), []);
  const onNodeOpen = useCallback(
    (id: string) => {
      setChosen(id);
      openSide('panel', id);
    },
    [openSide],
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

  // On a computer the toasts stand over the canvas, to the right of the list of steps when it is in
  // view, so they do not cover its end.
  const listInView = !phone && (withLeft || listOpen);
  useLayoutEffect(() => {
    if (!listInView) return;
    const root = document.documentElement.style;
    root.setProperty('--list-width', `${LIST_WIDTH}px`);
    return () => void root.removeProperty('--list-width');
  }, [listInView]);

  // A tool sent from Explore comes once the saved workflow is on the canvas. With somewhere to go
  // it asks where, and with nowhere it starts a workflow of its own. One sent to try runs on
  // example data, apart, and its panel opens on Output. The request already taken, so that each
  // is handled once however often the effect runs.
  const taken = useRef<ToolToAdd | null>(null);
  const [trying, setTrying] = useState<{ step: string; members: string[] } | null>(null);
  // Where a tool from Explore goes, or a tried step: its name, and the step when it is on the canvas.
  const [placing, setPlacing] = useState<{ tool: string; step?: string } | null>(null);
  const [looked, setLooked] = useState<string | null>(null);
  const { placesOf } = workflow;
  const newStep = (tool: string) => ({ id: '', type: 'workflowNode', position: { x: 0, y: 0 }, data: { label: tool, paramValues: startingValues(undefined) } }) as CanvasNode;
  useEffect(() => {
    if (!toolToAdd || !opened || taken.current === toolToAdd) return;
    taken.current = toolToAdd;
    const tool = tools.find((candidate) => candidate.id === toolToAdd.id);
    if (!tool) {
      toast({ title: `There is no tool called "${toolToAdd.id}" in the catalogue.`, kind: 'error' });
      onToolAdded();
      return;
    }
    // The start can be open when it comes, as after the canvas is cleared, and would stay over it.
    setChooserShown(null);
    if (!toolToAdd.tryIt) {
      // It comes into view as one from the list does, and the canvas stays where it is when it is in view.
      void loadTool(tool.name)
        .then(() => {
          if (placesOf(newStep(tool.name)).length > 0) return setPlacing({ tool: tool.name });
          return Promise.resolve(addTool(tool.name, { alone: true })).then(() => showNew(null));
        })
        .finally(onToolAdded);
      return;
    }
    const earlier = earlierTry(asCanvas(nodes, edges), names, tool.name);
    (earlier ? Promise.resolve(earlier) : workflow.addTry(tool.name))
      .then((tried) => tried && setTrying(tried))
      .finally(onToolAdded);
  }, [toolToAdd, opened, tools, addTool, onToolAdded, nodes, edges, names, workflow, showNew, placesOf]);

  const stopPlacing = () => {
    setPlacing(null);
    setLooked(null);
  };
  const place = (where: Place) => {
    if (!placing) return;
    stopPlacing();
    if (placing.step) {
      workflow.joinTried(placing.step, where);
      return showNew(null);
    }
    void Promise.resolve(addTool(placing.tool, { from: { node: where.node, handle: where.handle } })).then(() => showNew(null));
  };
  const placingStep = placing?.step ? (nodes.find((node) => node.id === placing.step) as unknown as CanvasNode | undefined) : undefined;
  const whereItGoes = placing && (
    <WhereItGoes
      tool={placing.tool}
      phone={phone}
      look={setLooked}
      places={placesOf(placingStep ?? newStep(placing.tool))}
      onNew={
        placing.step
          ? undefined
          : () => {
              stopPlacing();
              void Promise.resolve(addTool(placing.tool, { alone: true })).then(() => showNew(null));
            }
      }
      onPlace={place}
      onClose={stopPlacing}
    />
  );
  // A dataset of Explore starts a workflow of its own, once.
  const startsFrom = datasetOf(location.state);
  const started = useRef(false);
  useEffect(() => {
    if (!opened || started.current || !startsFrom) return;
    started.current = true;
    navigate({ pathname: location.pathname, search: location.search }, { replace: true, state: null });
    const { type, title: called, node } = startsFrom;
    const id = workflow.startFrom(type, called);
    showNew([id]);
    const example = (nodeType: string) => (EXAMPLE_TYPES.includes(nodeType) ? `This is example ${nodeType} to build with.` : `BioChef has no example of ${nodeType}, so to test here you need a file of your own.`);
    toast({ title: `Started from ${called}`, body: `${example(type)} The data of ${node} stays in the node, and the workflow runs on it in a study.` });
  }, [opened, startsFrom, location, navigate, workflow, showNew]);
  // Back from the page that runs it, where the person chose this browser, the workflow runs here once.
  const ranHere = useRef(false);
  useEffect(() => {
    // That page says when it may not fit, so it is not asked again here.
    const members = (location.state as { runHere?: unknown } | null)?.runHere;
    if (!opened || ranHere.current || !Array.isArray(members)) return;
    ranHere.current = true;
    navigate({ pathname: location.pathname, search: location.search }, { replace: true, state: null });
    const here = members.filter((id): id is string => typeof id === 'string' && nodes.some((node) => node.id === id));
    if (here.length === 0) return;
    bringIntoView(here);
    void runNow(here);
  }, [opened, location, navigate, nodes, bringIntoView, runNow]);
  // Once its blocks are on the canvas, the try runs.
  useEffect(() => {
    if (!trying || !trying.members.every((id) => nodes.some((node) => node.id === id))) return;
    setTrying(null);
    showStep(trying.step);
    showNew(trying.members);
    run(trying.members);
  }, [trying, nodes, showStep, run, showNew]);

  // What can come after the chosen block, or the common steps. The sentence names the first
  // type it gives, and the list takes them all.
  const chosenNode = nodes.find((node) => node.id === chosen) as unknown as CanvasNode | undefined;
  const given = chosenNode ? typesGiven(chosenNode, workflowRules) : [];
  const steps = useMemo(() => (given.length ? toolsThatFit(tools, given, workflowRules.isBinaryType) : orderTools(tools)), [tools, given.join('\n')]);
  const order = useMemo(() => typesInCatalogue(tools), [tools]);
  const examples = useMemo(() => examplesInOrder(EXAMPLE_TYPES, tools), [tools]);
  // The chosen step, when one of its inputs has nothing yet: its examples come first.
  const wanted = useMemo(() => {
    const step = nodes.find((node) => node.id === chosen && node.type === 'workflowNode');
    const tool = step && workflowRules.toolOf(step.data.label as string);
    if (!step || !tool) return null;
    const fed = new Set(edges.filter((edge) => edge.target === step.id).map((edge) => edge.targetHandle));
    const input = tool.io?.inputs?.find((port) => !fed.has(port.name));
    return input ? { name: step.data.label as string, types: examples.filter((type) => input.types.includes(type)) } : null;
  }, [nodes, edges, chosen, examples]);
  const context = chosenNode && given.length ? `Can come after ${chosenNode.data.label}, they take ${given[0]}` : COMMON_STEPS;

  const listedSteps = withJoins(steps, asCanvas(nodes, edges), chosenNode, workflow.testWith, workflowRules);
  // A search with a block chosen finds every step: the ones that do not take what it gives come
  // after, and join the canvas beside it, without a line.
  const fitting = new Set(steps.map((tool) => tool.name));
  const others = given.length
    ? {
        tools: orderTools(tools).filter((tool) => !fitting.has(tool.name)),
        heading: `These do not take ${given[0]}`,
        add: (tool: ToolSummary) => {
          closeStart();
          Promise.resolve(addTool(tool.name, { alone: true })).then(() => showNew(null));
          if (listOpen) closeList();
        },
      }
    : undefined;
  const stepsAfter = (id: string, types: string[]) =>
    withJoins(toolsThatFit(tools, types, workflowRules.isBinaryType), asCanvas(nodes, edges), nodes.find((node) => node.id === id) as unknown as CanvasNode | undefined, workflow.testWith, workflowRules);

  // The start stays only while there is nothing to work on.
  const closeStart = () => !phone && setChooserShown(null);
  const add = (tool: ToolSummary) => {
    const after = chosen;
    closeStart();
    Promise.resolve(addTool(tool.name)).then(() => (phone ? bringIntoView(null, after) : showNew(null)));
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

  // A file, a template or the draft opens with openWorkflow, which says what changed since it was
  // saved. A file or a template joins the canvas beside what is there.
  // Gives the blocks that joined, or null when it did not open.
  const bring = async (saved: WorkflowFile, name?: string, link?: string): Promise<string[] | null> => {
    const result = await openWorkflow(saved);
    if ('notLoaded' in result) {
      toast({ title: `${listed(result.notLoaded)} could not be loaded, so the workflow was not opened. Try again in a moment.`, kind: 'error' });
      return null;
    }
    const added = workflow.bring(result.canvas, name, link);
    recent.current = added[0] ?? recent.current;
    showAdded(added);
    showNotices(result.notices);
    return added;
  };

  // The library, read each time the start opens.
  const [yours, setYours] = useState<KeptWorkflow[]>([]);
  const atStart = chooser?.view === 'start';
  useEffect(() => {
    if (atStart) library.all().then(setYours, (error: unknown) => console.error(error));
  }, [atStart]);
  const openYours = async (kept: KeptWorkflow) => {
    showChooser(null);
    const read = fromFile(kept.file);
    if ('error' in read) return void toast({ title: `${calledInList(kept)} could not be opened.`, body: read.error, kind: 'error' });
    if (kept.study) setStudy(kept.id, kept.study);
    if (!(await bring(read.canvas, undefined, kept.id))) return;
    const when = savedWords(kept.savedAt);
    toast({ title: `Opened ${calledInList(kept)}`, body: `It is as it was ${/^(Today|Yesterday)/.test(when) ? when.toLowerCase().replace(', ', ' at ') : `on ${when}`}.${kept.files.length > 0 ? ` Choose ${listed(kept.files)} again, because your files are not kept with it.` : ''}` });
  };
  const removeYours = async (kept: KeptWorkflow) => {
    await removeKept(kept.id);
    setYours((now) => now.filter((each) => each.id !== kept.id));
    toast({ title: `Removed ${calledInList(kept)} from your workflows`, actions: [{ label: 'Undo', onClick: () => void library.put(kept).then(library.all).then(setYours) }] });
  };

  const importText = async (text: string) => {
    const read = fromFile(text);
    if ('error' in read) {
      toast({ title: read.error, kind: 'error' });
      return;
    }
    const added = await bring(read.canvas);
    if (added?.length) closeStart();
    if (added) toast(added.length > 0 ? { title: 'Workflow imported successfully' } : { title: 'There is nothing in that file to put on the canvas.', kind: 'error' });
  };

  const importWorkflow = async () => {
    const file = await chooseFile('application/json');
    if (!file) return;
    const problem = overLimit(file);
    if (problem) return void toast({ title: problem, kind: 'error' });
    await importText(await file.text());
  };

  // Data files go into data blocks. What cannot be read is said, one line for each.
  // Let go of on a data block, the first becomes its file. On a step, they are for it, and this gives
  // why one could not join it.
  const takeFiles = async (files: File[], block?: string): Promise<string | null> => {
    const { files: read, problems } = await readFiles(files);
    for (const problem of problems) toast({ title: problem, kind: 'error' });
    const onto = nodes.find((node) => node.id === block);
    if (onto?.type === 'inputWorkflowNode') {
      workflow.addFiles(read, onto.id);
      return null;
    }
    let refused: string | null = null;
    const say = onto ? (problem: string) => void (refused = problem) : undefined;
    showNew(workflow.takeFiles(read, onto?.type === 'workflowNode' ? onto.id : undefined, say));
    return refused;
  };

  // An empty data block with its panel open, to type in. On a phone the panel takes the place of
  // the start, so going back leads to the canvas.
  const typeData = () => {
    const id = workflow.addData();
    setChosen(id);
    setTab('about');
    closeStart();
    openSide('panel', id);
    if (!phone) showNew([id]);
    setTimeout(() => document.querySelector<HTMLTextAreaElement>('aside[aria-label="Panel"] textarea')?.focus(), 200);
  };

  // A workflow file let go of over the canvas is imported, and other files become data.
  // A JSON file that is a workflow joins as one. Any other file, JSON too, goes into a data block.
  const dropFiles = async (files: File[], block?: string): Promise<string | null> => {
    closeStart();
    const data: File[] = [];
    for (const file of files) {
      const text = await jsonText(file);
      if (text !== null && looksLikeWorkflow(text)) await importText(text);
      else data.push(file);
    }
    return data.length > 0 ? takeFiles(data, block) : null;
  };

  const putTemplate = async (template: Template) => {
    try {
      if (await bring(withExampleNames(await loadTemplate(template), workflowRules), template.name)) showChooser(null);
    } catch (error) {
      toast({ title: `${template.name} could not be loaded.`, body: message(error), kind: 'error' });
    }
  };

  const exportWorkflow = (fileName: string, withData: boolean, members: string[] | null, runs?: unknown[]) => {
    setExporting(false);
    const whole = { ...asCanvas(nodes, edges), names };
    const canvas = members ? oneWorkflow(whole, members) : whole;
    download(fileName, toFile({ ...canvas, viewport: getViewport(), testWith: workflow.testWith }, { withData, rules: workflowRules, runs }));
  };
  // The last test here of one workflow, and what the nodes let out of it when it is in a study.
  const readRan = async (members: string[]): Promise<WhatRan> => {
    const blocks = blocksOf(asCanvas(nodes, edges), members);
    const { nodes: counted } = oneWorkflow(blocks, members);
    const tests = await testRan(blocks, old, (id) => counted[blocks.nodes.findIndex((node) => node.id === id)].id);
    const started = tests[0]?.started_at && savedWords(tests[0].started_at);
    const lines = tests.length > 0 ? [`${tests.length > 1 ? `A test on ${tests.length} files` : 'A test'} in this browser${started ? `, ${started.replace(/^(Today|Yesterday), /, (_, day: string) => `${day.toLowerCase()} at `)}` : ''}.`] : ['No test in this browser of the workflow as it is now.'];
    const study = placed.find((each) => each.members[0] === members[0])?.study;
    if (!study) return { runs: tests, lines, missing: [] };
    if (!session()) return { runs: tests, lines, missing: [`Sign in to add what ran in ${study.name}.`] };
    const { runs, missing } = await ranInStudy(study);
    return { runs: [...tests, ...runs], lines: [...lines, ...runs.map(studyRanWords), ...(runs.length + missing.length === 0 ? [`No node of ${study.name} sent anything yet.`] : [])], missing };
  };
  // Each workflow, and all of them in one file, when there is more than one. It opens with the one
  // of the chosen block, or with all of them when no block is chosen.
  const exportParts = (): { parts: ExportPart[]; start: number } => {
    const canvas = asCanvas(nodes, edges);
    const all = workflows(canvas);
    const whole: ExportPart = { title, fileName: fileNameOf(title), blocks: nodes.length, withText: inputsWithData(canvas), members: null };
    const each = all.map((ids): ExportPart => {
      const called = nameOf(canvas, ids, names);
      const steps = canvas.nodes.filter((node): node is ToolNode => node.type === 'workflowNode' && ids.includes(node.id));
      return {
        title: called,
        fileName: fileNameOf(called),
        blocks: ids.length,
        withText: inputsWithData(blocksOf(canvas, ids)),
        members: ids,
        steps: steps.length,
        values: steps.reduce((sum, { data }) => sum + valuesSet(workflowRules.toolOf(data.label), data.paramValues ?? {}), 0),
        ran: steps.some((node) => 'run' in node.data && node.data.run && !old.has(node.id)) || placed.some((placed) => placed.members[0] === ids[0]),
      };
    });
    if (all.length < 2) return { parts: each.length > 0 ? each : [whole], start: 0 };
    const at = chosen ? all.findIndex((ids) => ids.includes(chosen)) : -1;
    return { parts: [...each, whole], start: at >= 0 ? at : each.length };
  };
  const askOrExport = () => {
    hush();
    setExporting(true);
  };

  // A workflow a member opens from a study joins the canvas once, beside what is there.
  const handed = useRef(false);
  useEffect(() => {
    if (!opened || handed.current) return;
    handed.current = true;
    const item = takeForBuilder();
    if (!item) return;
    sharedCanvas(item, workflowRules)
      .then(async (shared) => {
        if ('error' in shared) return void toast({ title: shared.error, kind: 'error' });
        // One that the library has as the study has it goes on being that one, and is not added twice.
        const all = await library.all().catch((): KeptWorkflow[] => []);
        const id = all.find((each) => each.study?.digest === item.digest && each.study.same)?.id ?? crypto.randomUUID();
        const there = workflows(asCanvas(nodes, edges)).find((ids) => ids.some((block) => links[block] === id));
        if (there) return showNew(there);
        if (item.study) setStudy(id, { ...item.study, workflow: item.workflow as StudyWorkflow, digest: item.digest, same: true });
        if (!(await bring(shared.canvas, item.name, id))) return;
        if (shared.notice) toast({ title: shared.notice });
      })
      .catch((error: unknown) => {
        console.error(error);
        toast({ title: 'The workflow did not open. Open it again from the study.', kind: 'error' });
      });
  });
  // Back from LS Login, where sharing sent the person, it goes on from where it was.
  const resumed = useRef(false);
  useEffect(() => {
    if (!opened || resumed.current) return;
    resumed.current = true;
    const back = takeReturn(SHARE);
    if (!back || !withStudies) return;
    if (typeof back.then.block === 'string') recent.current = back.then.block;
    openShare();
  });
  const canvasTypes = [...new Set(nodes.flatMap((node) => {
    const canvasNode = node as unknown as CanvasNode;
    return canvasNode.type === 'inputWorkflowNode' && inputsWithData({ nodes: [canvasNode], edges: [] }) ? typesGiven(canvasNode, workflowRules).slice(0, 1) : [];
  }))];
  const empty = nodes.length === 0 || untouchedStart(nodes) !== null;
  const clearCanvas = () => {
    workflow.clear();
    openStart();
  };
  const startWorkflow = { ...workflow, addData: openStart, clear: clearCanvas };
  // A copy to test: what is on the canvas becomes a workflow of its own, and the one the nodes
  // approved goes back to the library as the study has it.
  const copyToTest = ({ id, members, study, was }: Changed) => {
    const canvas = asCanvas(nodes, edges);
    const holder = holderOf(canvas, members, names);
    if (!holder) return;
    const original = oneWorkflow({ ...asCanvas(was.nodes, was.edges), names: was.names }, was.members);
    put({ id, ...toKeep(original, workflowRules), study: { ...study, same: true }, savedAt: new Date().toISOString() });
    workflow.setLinks((now) => ({ ...now, [holder]: crypto.randomUUID() }));
    workflow.setNames(rename(canvas, members, names, `${nameOf(canvas, members, names)}, copy`));
    toast({ title: 'A copy to test', body: `Version ${study.version} in ${study.name} stays as it is, and it is in your workflows.` });
  };
  const approvedChange = changed && (
    <ApprovedChange
      name={nameOf(asCanvas(nodes, edges), changed.members, names)}
      study={changed.study}
      changes={changesOf(blocksOf(asCanvas(changed.was.nodes, changed.was.edges), changed.was.members), blocksOf(asCanvas(nodes, edges), changed.members), workflowRules)}
      covered={panelOpen && !phone && !withRight}
      onNew={() => answer(changed.id)}
      onCopy={() => copyToTest(changed)}
      onUndo={() => workflow.putBack(changed.members, changed.was, changed.was.members)}
    />
  );

  const title = titleOf(asCanvas(nodes, edges), names);
  // Worked out only while the dialog is open, which goes on showing it as it closes.
  const exportable = useRef<ReturnType<typeof exportParts>>({ parts: [], start: 0 });
  if (exporting) exportable.current = exportParts();
  // Whether what is cleared can be opened again. A tool being tried is not kept.
  const opensAgain = keeps && workflows(asCanvas(nodes, edges)).some((members) => isKept(asCanvas(nodes, edges), members, names));
  // Running in a study needs an account, and studies in the settings.
  const runLabel = runInLabel({ studies: withStudies, signedIn: session() !== null });
  const runIn = runLabel && {
    label: runLabel,
    go: () =>
      void goToRun(session() !== null, recent.current, navigate).catch((error: unknown) => toast({ title: error instanceof Error ? error.message : String(error), kind: 'error' })),
  };
  // What goes under More when the header has no room for a button for each.
  const files = [
    { label: 'Import', onClick: importWorkflow },
    { label: 'Export', onClick: askOrExport, disabled: nodes.length === 0 },
    ...(withStudies ? [{ label: 'Share', onClick: openShare }] : []),
  ];
  const more = (look: string) => (
    <button type="button" aria-label="More" className={`m-0 inline-flex shrink-0 cursor-pointer items-center justify-center rounded-lg border border-solid bg-white text-ink hover:bg-hover data-popup-open:bg-hover ${look} ${focusRing}`}>
      <Ellipsis aria-hidden="true" size={22} />
    </button>
  );
  const time = workflow.savedAt?.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  // Where the workflow of the chosen block, or the only one, is in its study.
  const study = placed.find(({ members }) => (chosen ? members.includes(chosen) : members.length === nodes.length))?.study;
  const approved = study?.approved.length ? `approved by ${listed(study.approved, study.approved.length)}` : 'not approved yet';
  const stands = !study ? '' : study.same ? `Version ${study.version} in ${study.name}, ${approved}. ` : `Changed since version ${study.version} in ${study.name}. `;
  const subtitle = nodes.length === 0 ? 'Nothing on the canvas yet.' : workflow.saveFailed ? 'Not saved in this browser.' : time ? `${stands}Saved only in this browser at ${time}.` : '';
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
  if (only.elsewhere)
    return (
      <Centred>
        <div role="status" className="max-w-md px-6 text-center font-sans text-ink">
          <p className="m-0 text-base leading-6 font-semibold">Your canvas is open in another window.</p>
          <p className="m-0 mt-1 text-sm leading-5 text-soft">Only one window at a time can change it, so that neither undoes the work of the other.</p>
          <div className="mt-4">
            <Button variant="primary" onClick={only.takeOver}>
              Use it here
            </Button>
          </div>
        </div>
      </Centred>
    );
  if (!opened) return <Centred><Spinner label="Opening your workflow" /></Centred>;

  return (
    <OldResults.Provider value={old}>
    <div className="flex h-[var(--page-height,100dvh)] flex-col overflow-hidden bg-white font-sans text-ink">
      <header className="box-border flex min-h-16 shrink-0 items-center gap-4 border-0 border-b border-solid border-line-soft py-2.5 pr-4 pl-6 narrow:min-h-14 narrow:gap-2 narrow:py-1.5 narrow:pr-1 narrow:pl-4">
        <div className="min-w-0 flex-auto">
          <h1 className="m-0 truncate text-[17px] leading-6 font-semibold">{title}</h1>
          {(withRight || phone) && subtitle && <p className="m-0 truncate text-[13px] leading-[18px] text-muted">{subtitle}</p>}
        </div>
        {phone ? (
          <Menu
            trigger={more('size-12 border-transparent')}
            items={[
              { label: 'Test with', onClick: () => openSide('panel') },
              ...files,
              ...(runIn ? [{ label: runIn.label, onClick: runIn.go }] : []),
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
          {roomy ? (
            <>
              <Button onClick={importWorkflow}>Import</Button>
              <Button disabled={nodes.length === 0} onClick={askOrExport}>Export</Button>
              {withStudies && (
                <Button aria-haspopup="dialog" aria-expanded={sharing} onClick={openShare}>
                  Share
                </Button>
              )}
            </>
          ) : (
            <Menu trigger={more('size-11 border-line')} items={files} />
          )}
          {runIn && <Button variant="primary" onClick={runIn.go}>{runIn.label}</Button>}
        </div>
        )}
      </header>
      <Dialog
        open={clearing}
        onOpenChange={setClearing}
        title="Clear the canvas?"
        description={`Every block comes off the canvas.${opensAgain ? ' You can open each workflow again from Your workflows.' : ''}`}
        actions={
          <>
            <DialogClose>
              <Button>Keep it</Button>
            </DialogClose>
            <Button
              variant="danger"
              onClick={() => {
                setClearing(false);
                clearCanvas();
              }}
            >
              Clear the canvas
            </Button>
          </>
        }
      />
      <TooBig
        bytes={tooBig?.bytes ?? null}
        onClose={() => setTooBig(null)}
        onRun={() => {
          setTooBig(null);
          if (tooBig) void runNow(tooBig.members);
        }}
      />
      <ExportDialog open={exporting} onOpenChange={setExporting} {...exportable.current} readRan={readRan} onExport={exportWorkflow} />
      {withStudies && (
      <ShareDialog
        open={sharing}
        onClose={closeShare}
        canvas={{ ...asCanvas(nodes, edges), names, testWith: workflow.testWith }}
        block={recent.current}
        phone={phone}
        onExport={() => {
          closeShare();
          askOrExport();
        }}
        studyOf={(members) => placed.find((each) => each.members[0] === members[0])?.study.id}
        onShared={(members, name, study) => {
          const canvas = asCanvas(nodes, edges);
          const holder = holderOf(canvas, members, names);
          const id = (holder && links[holder]) || crypto.randomUUID();
          if (holder) workflow.setLinks((now) => ({ ...now, [holder]: id }));
          setStudy(id, study);
          workflow.setNames(rename(canvas, members, names, name));
        }}
      />
      )}

      <div className="relative flex min-h-0 flex-1">
        {((withLeft && !phone) || listOpen) && (
          <aside
            aria-label="Blocks"
            onKeyDown={(event) => (phone || !withLeft) && event.key === 'Escape' && closeList()}
            style={phone ? undefined : { width: LIST_WIDTH }}
            className={`box-border flex shrink-0 flex-col border-0 border-r border-solid border-line bg-white ${phone ? 'fixed inset-0 z-30 w-full border-r-0' : withLeft ? '' : 'absolute inset-y-0 left-0 z-[14] shadow-[6px_0_24px_rgba(23,28,27,.14)]'}`}
          >
            <StepList tools={listedSteps} context={context} add={add} loading={workflow.loading} order={[...given, ...order]} onClose={withLeft && !phone ? undefined : closeList} others={others} />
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
          stepsAfter={stepsAfter}
          order={order}
          loading={workflow.loading}
          choice={workflow.choice}
          workflow={startWorkflow}
          onSelectionChange={onSelectionChange}
          onNodeOpen={onNodeOpen}
          run={run}
          stop={stop}
          running={running}
          onDropFiles={dropFiles}
          onJoin={(step) => setPlacing({ tool: (nodes.find((node) => node.id === step)?.data as { label: string }).label, step })}
          looked={looked}
          overlay={<>
            {approvedChange}
            {whereItGoes ||
            chooser &&
            (chooser.view === 'templates' ? (
              <Templates
                phone={phone}
                canvasTypes={canvasTypes}
                chosen={chooser.template}
                choose={(template) => showChooser({ view: 'templates', template })}
                onPut={(template) => void putTemplate(template)}
                onClose={() => showChooser(null)}
              />
            ) : (
              <Start
                view={chooser.view}
                setView={(view) => showChooser({ view, template: null })}
                phone={phone}
                closeLabel={empty ? 'Start with an empty canvas' : 'Close'}
                onFile={async () => {
                  const files = await chooseFiles();
                  if (files.length === 0) return;
                  showChooser(null);
                  await takeFiles(files);
                }}
                onType={typeData}
                examples={examples}
                wanted={wanted}
                onExample={(type) => {
                  showChooser(null);
                  showNew([workflow.addExample(type)]);
                }}
                onTemplates={() => showChooser({ view: 'templates', template: null })}
                onImport={() => {
                  showChooser(null);
                  void importWorkflow();
                }}
                yours={yours.filter((kept) => !Object.values(links).includes(kept.id))}
                onYours={(kept) => void openYours(kept)}
                onRemove={(kept) => void removeYours(kept)}
                signedIn={withStudies && session() !== null}
                warning={keysWarning() && 'This browser deletes them after seven days without opening BioChef. Export the ones you want to keep.'}
                onClose={() => showChooser(null)}
              />
            ))}
          </>}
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
            <Panel nodes={nodes} edges={edges} names={names} chosen={phone ? entryBlock : chosen} tab={tab} setTab={setTab} workflow={panelWorkflow} phone={phone ? { back: closePanel, run, stop, running } : undefined} />
          </aside>
        )}
      </div>
      {phone && (
        <div className={dock}>
          <Button onClick={openStart}>Add data</Button>
          <Button ref={blocksButton} variant="primary" aria-expanded={listOpen} onClick={() => openSide('list')}>
            <Plus aria-hidden="true" size={18} />
            Add a step
          </Button>
        </div>
      )}
    </div>
    </OldResults.Provider>
  );
}
