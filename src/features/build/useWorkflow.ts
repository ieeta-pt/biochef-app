import { addEdge, applyEdgeChanges, applyNodeChanges, useReactFlow, useStoreApi } from '@xyflow/react';
import type { Edge, EdgeChange, Node, NodeChange, Viewport, XYPosition } from '@xyflow/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { COMBINE_KINDS, COMBINE_NAMES } from '../../core/combine';
import { keepApart } from '../../core/workflow/apart';
import { resolveCollisions } from '../../core/workflow/collisions';
import { BESIDE, besideWorkflows, BLOCK_HEIGHT, BLOCK_WIDTH, placeBeside, placeUnder, UNDER, workflows } from '../../core/workflow/graph';
import { after, connectInput, connectionFits, connectionProblem, handlesOf, joinWhenAdded, landOn, type Landing } from '../../core/workflow/connections';
import { placesFor, type Place } from '../../core/workflow/places';
import { MOST_NODES, type WorkflowFile } from '../../core/workflow/file';
import { filesOf, holding, type TestWith } from '../../core/workflow/nodeFiles';
import { freshIds, newId } from '../../core/workflow/ids';
import { freeName, nameOf, settleLinks, settleNames, type Links, type Names } from '../../core/workflow/names';
import type { Notice } from '../../core/workflow/notices';
import { needsFile, startingValues } from '../../core/workflow/parameters';
import { setResult } from '../../core/workflow/results';
import { exampleIn, exampleName, examplesFor, examplesOnlyFor, ownName, triedStep, tryName } from '../../core/workflow/tryTool';
import type { Canvas, CanvasEdge, CanvasNode } from '../../core/workflow/types';
import { loadDraft, savedText, saveDraft } from '../../services/drafts';
import type { ReadFile } from '../../services/files';
import { openWorkflow } from '../../services/openWorkflow';
import { getTool, loadTool, toolReferenceOf } from '../../services/registry/catalog';
import type { Tool } from '../../services/registry/types';
import { workflowRules } from '../../services/workflowRules';
import { closeToast, toast } from '../../ui/Toasts';
import { boxOf } from './Frames';
import { getTypeExampleInput } from '../../core/types/typeDefinitions';

// Enough for two frames side by side, the head of one and the edge of the other.
const FRAME_ROOM = 80;

// React Flow keeps its own node type, with the same fields the workflow rules read.
export const asCanvas = (nodes: Node[], edges: Edge[]): Canvas => ({ nodes: nodes as unknown as CanvasNode[], edges: edges as CanvasEdge[] });
const asNodes = (nodes: CanvasNode[]) => nodes as unknown as Node[];
const asEdges = (edges: CanvasEdge[]) => edges as Edge[];

export const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

// A step that more than one input of the new block could take.
export interface Choice {
  source: string;
  sourceHandle: string;
  target: string;
  tool: string;
  inputs: string[];
}

export function showNotices(notices: Notice[]) {
  for (const { text, severity } of notices) toast({ title: text, kind: severity === 'warning' ? 'error' : 'info' });
}

const sameNames = (a: Names, b: Names) => JSON.stringify(a) === JSON.stringify(b);

// Whether a data block holds anything, typed or read from a file.
const textIn = (value: unknown) => {
  const data = (value as { data?: unknown } | undefined)?.data;
  return typeof data === 'string' ? data.length > 0 : data instanceof Uint8Array ? data.length > 0 : false;
};

// An empty data block that is alone on the canvas, as a draft saved by an earlier version can have.
// What comes in next takes its place.
export function untouchedStart(nodes: Node[]): string | null {
  const [only, ...others] = nodes as unknown as CanvasNode[];
  if (!only || others.length > 0 || only.type !== 'inputWorkflowNode') return null;
  return only.data.fileName || only.data.readAs || textIn(only.data.outputs?.out) ? null : only.id;
}

// Where a new block goes: where it was dropped, under the block it joins, or beside what is there
// without joining the chosen block.
type Where = { position?: XYPosition; from?: { node: string; handle: string }; alone?: boolean };

// The canvas as it was last saved, with what the tests gave and where the person was, kept while the
// page of the browser is open, so that going to another page and back shows it all as it was.
// `text` is what was written then. When it is no longer what is saved, another window changed it,
// and what is saved opens.
let kept: { text: string | null; nodes: Node[]; edges: Edge[]; names: Names; links: Links; testWith: TestWith; viewport: Viewport; past: Snapshot[] } | null = null;
// What can be undone: the canvas as it was before each change of the person, the last 50 of them.
interface Snapshot { nodes: Node[]; edges: Edge[]; names: Names; links: Links; testWith: TestWith }
const MOST_PAST = 50;
// What a test gave a step. Undo leaves it as it is now, and the rule of results from before a change says the rest.
const RUN_FIELDS = ['outputs', 'run', 'nodeRuns', 'ran', 'isRunning', 'progress'] as const;
type Data = Record<string, unknown>;
// What a block holds apart from what a test gave it. The outputs of a data block are what it holds.
const own = (node: Node): Data => {
  const data = { ...(node.data as Data) };
  for (const field of RUN_FIELDS) if (field !== 'outputs' || node.type === 'workflowNode') delete data[field];
  return data;
};
// Whether two values of a block are the same. The bytes of a file are the same only as the same
// object: nothing changes them in place, and writing a large file out to compare it brings the page down.
const same = (a: unknown, b: unknown): boolean => {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b || ArrayBuffer.isView(a) || ArrayBuffer.isView(b)) return false;
  return firstDiffering(a as Data, b as Data) === undefined;
};
const firstDiffering = (a: Data, b: Data) => [...new Set([...Object.keys(a), ...Object.keys(b)])].find((key) => !same(a[key], b[key]));
// What the person changed from one canvas to the next, or null when only a test or the drawing did.
// The change is found by comparing the two, so that a new action can be undone without anyone
// having to say so.
function changeOf(was: Snapshot, now: Snapshot): string | null {
  const before = new Map(was.nodes.map((node) => [node.id, node]));
  const here = new Set(now.nodes.map((node) => node.id));
  if (was.nodes.some((node) => !here.has(node.id))) return 'removed';
  if (now.nodes.some((node) => !before.has(node.id))) return 'added';
  const line = (edge: Edge) => `${edge.source} ${edge.sourceHandle} ${edge.target} ${edge.targetHandle}`;
  if (was.edges.map(line).sort().join() !== now.edges.map(line).sort().join()) return 'lines';
  for (const node of now.nodes) {
    const old = before.get(node.id)!;
    if (old.data === node.data) continue;
    const key = firstDiffering(own(old), own(node));
    if (key) return `typed ${node.id} ${key}`;
  }
  const moved = now.nodes.filter((node) => { const old = before.get(node.id)!; return old.position.x !== node.position.x || old.position.y !== node.position.y; });
  if (moved.length > 0) return `moved ${moved.map((node) => node.id).join(' ')}`;
  if (was.testWith !== now.testWith) return 'test with';
  return JSON.stringify(was.names) === JSON.stringify(now.names) ? null : 'names';
}

// What is kept to undo a change. A step that is still there has what its test gave when the change is
// undone, so only one that was taken away brings it back, and old results do not stay in memory.
export function remembered(was: Snapshot, now: Snapshot): Snapshot {
  const here = new Set(now.nodes.map((node) => node.id));
  return { ...was, nodes: was.nodes.map((node) => (node.type === 'workflowNode' && here.has(node.id) ? { ...node, data: own(node) } : node)) };
}

// A test stops when the builder is left, so a step kept while it ran no longer runs.
const quiet = (node: Node): Node => ({ ...node, dragging: false, ...(node.type === 'workflowNode' ? { data: { ...node.data, isRunning: false, progress: undefined } } : {}) });

// A block as it was, with what a test gave the one that is there now. One that was taken away since is
// not left running, and nothing comes back chosen.
function withResults(node: Node, here: Node | undefined): Node {
  if (!here) return { ...quiet(node), selected: false };
  const measured = here.measured ?? node.measured;
  if (node.type !== 'workflowNode') return { ...node, dragging: false, selected: false, measured };
  const gave = Object.fromEntries(RUN_FIELDS.map((field) => [field, (here.data as Data)[field]]));
  return { ...node, dragging: false, selected: false, measured, data: { ...node.data, ...gave } };
}

// The canvas, its names and its draft, and the ways to change them. `chosen` is the block the
// person chose last, kept apart from whether a panel shows it. `saves` is false in a window that does
// not have the canvas, so that it cannot write over the work of the one that does.
export function useWorkflow(chosen: string | null, phone = false, saves = true) {
  const [nodes, setNodes] = useState<Node[]>([]);
  const [edges, setEdges] = useState<Edge[]>([]);
  const [names, setNames] = useState<Names>({});
  const [links, setLinks] = useState<Links>({});
  const [testWith, setTestWith] = useState<TestWith>('example');
  const [opened, setOpened] = useState(false);
  const [startViewport, setStartViewport] = useState<Viewport | undefined>();
  // The tools of the draft that are in the catalogue and did not load.
  const [notLoaded, setNotLoaded] = useState<string[]>([]);
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [saveFailed, setSaveFailed] = useState(false);
  const [loading, setLoading] = useState<string[]>([]);
  const [choice, setChoice] = useState<Choice | null>(null);

  const store = useStoreApi();
  const { getViewport, setViewport, screenToFlowPosition } = useReactFlow();

  // What async work reads: the state of the last render, and the tools being added right now.
  const latest = useRef({ nodes, edges, chosen });
  latest.current = { nodes, edges, chosen };
  const namesNow = useRef(names);
  namesNow.current = names;
  const adding = useRef(new Set<string>());
  // The block moved or added last. Its workflow stays where the person put it when boxes meet.
  const heldBlock = useRef<string | null>(null);
  const [draggingBox, setDraggingBox] = useState(false);
  // The history. `present` is the canvas the last change left. `tidied` says that the next change is
  // the editor tidying, which goes with the change of the person that caused it.
  const past = useRef<Snapshot[]>([]);
  const present = useRef<Snapshot | null>(null);
  const tidied = useRef(false);
  const lastChange = useRef({ what: '', at: 0 });
  // What leaves with nothing said, as the examples of a try, and a Clear, which says it otherwise.
  const unsaid = useRef(false);
  const clearing = useRef(false);
  // Goes up at each undo, so that the page can close what it asked on an empty canvas.
  const [undone, setUndone] = useState(0);
  // The notice of what was taken away last. Its Undo is for that alone, so it goes with the next change.
  const removedNotice = useRef<string | null>(null);
  const closeRemoved = () => {
    if (removedNotice.current) closeToast(removedNotice.current);
    removedNotice.current = null;
  };
  const undoNow = useRef<() => void>(() => {});
  const before = useRef<Canvas | null>(null);

  const show = useCallback(
    (canvas: WorkflowFile, mounted: boolean) => {
      setNodes(asNodes(canvas.nodes));
      setEdges(asEdges(canvas.edges));
      setNames(settleNames(null, canvas, canvas.names ?? {}));
      setLinks(settleLinks(null, canvas, canvas.names ?? {}, canvas.links ?? {}));
      setTestWith(canvas.testWith ?? 'example');
      before.current = canvas;
      if (mounted && canvas.viewport) setViewport(canvas.viewport);
      if (!mounted) setStartViewport(canvas.viewport);
    },
    [setViewport],
  );

  // Each opening has a turn. One that is no longer the last, as when the page mounts twice,
  // shows nothing and says nothing, so it cannot open the draft over what joined since.
  const turn = useRef(0);
  const openDraft = useCallback(
    async (without: string[] = []) => {
      const mine = ++turn.current;
      setNotLoaded([]);
      const last = kept && savedText() === kept.text ? kept : null;
      // What is kept still goes through openWorkflow, because each page reads the catalogue anew and
      // the tools come back without their recipe.
      const draft = last ? { canvas: { ...asCanvas(last.nodes.map(quiet), last.edges), names: last.names, links: last.links, testWith: last.testWith, viewport: last.viewport } } : await loadDraft();
      if (mine !== turn.current) return;
      if (draft && 'error' in draft) {
        toast({ title: 'The workflow saved in this browser could not be opened.', body: draft.error, kind: 'error' });
      }
      let canvas: WorkflowFile = { nodes: [], edges: [] };
      if (draft && 'canvas' in draft) {
        const result = await openWorkflow(draft.canvas, without);
        if (mine !== turn.current) return;
        // The canvas stays closed, because opening it would save the draft without those steps.
        if ('notLoaded' in result) {
          setNotLoaded([...without, ...result.notLoaded]);
          return;
        }
        canvas = result.canvas;
        showNotices(result.notices);
      }
      show(canvas, false);
      past.current = last ? last.past : [];
      present.current = null;
      setOpened(true);
    },
    [show],
  );

  // Each change of the person is one step back. This comes before the effects that tidy, so that what
  // they do next is seen as part of the change that caused it. Typing on in the same field, with less
  // than a second between letters, is one step, and so are a drag of many blocks and the arrow keys
  // that move one on.
  useEffect(() => {
    if (!opened || draggingBox || nodes.some((node) => node.dragging)) return;
    const now = { nodes, edges, names, links, testWith };
    const was = present.current;
    present.current = now;
    if (!was) return;
    const what = changeOf(was, now);
    if (!what) return;
    // Names the editor gives a workflow come a render after the change that made it.
    if (tidied.current || (what === 'names' && Date.now() - lastChange.current.at < 100)) {
      tidied.current = false;
      return;
    }
    const again = /^(typed|moved) /.test(what) && what === lastChange.current.what && Date.now() - lastChange.current.at < 1000;
    lastChange.current = { what, at: Date.now() };
    if (again) return;
    past.current = [...past.current, remembered(was, now)].slice(-MOST_PAST);
    closeRemoved();
    if (what === 'removed' && !unsaid.current) {
      const gone = was.nodes.filter((node) => !now.nodes.some((each) => each.id === node.id));
      const title = clearing.current ? 'Cleared the canvas' : gone.length === 1 ? `Removed ${(gone[0].data as { label: string }).label}` : `Removed ${gone.length} blocks`;
      removedNotice.current = toast({ title, actions: [{ label: 'Undo', onClick: () => undoNow.current() }] });
    }
    clearing.current = false;
    unsaid.current = false;
  }, [nodes, edges, names, links, testWith, opened, draggingBox]);

  // Each change keeps one name on each workflow.
  useEffect(() => {
    if (!opened) return;
    const previous = before.current;
    const canvas = asCanvas(nodes, edges);
    before.current = canvas;
    setLinks((current) => {
      const next = settleLinks(previous, canvas, namesNow.current, current);
      return sameNames(next, current) ? current : next;
    });
    setNames((current) => {
      const next = settleNames(previous, canvas, current);
      if (sameNames(next, current)) return current;
      tidied.current = true;
      return next;
    });
  }, [nodes, edges, opened]);

  // The question of which input takes a line goes when one of its two blocks leaves the canvas.
  useEffect(() => {
    if (choice && !(nodes.some((node) => node.id === choice.source) && nodes.some((node) => node.id === choice.target))) setChoice(null);
  }, [choice, nodes]);

  // A window that no longer has the canvas closes it. It opens it again when it takes it back, so that
  // what it held from before is never saved over what the other window saved since.
  useEffect(() => {
    if (!saves) setOpened(false);
  }, [saves]);

  const saveFailureShown = useRef(false);
  useEffect(() => {
    if (!opened || !saves) return;
    const now = { nodes, edges, names, links, testWith, viewport: getViewport() };
    try {
      kept = { text: saveDraft({ ...now, ...asCanvas(nodes, edges) }), ...now, past: past.current };
      setSavedAt(new Date());
      setSaveFailed(false);
      saveFailureShown.current = false;
    } catch (error) {
      // It is kept all the same, over what was saved last, so that only a reload loses it, as the notice says.
      kept = { text: kept?.text ?? null, ...now, past: past.current };
      setSaveFailed(true);
      if (!saveFailureShown.current) {
        saveFailureShown.current = true;
        toast({ title: 'The workflow could not be saved in the browser, so it will not survive a reload.', body: message(error), kind: 'error' });
      }
    }
  }, [nodes, edges, names, links, testWith, opened, saves, getViewport]);

  const onNodesChange = useCallback((changes: NodeChange[]) => {
    // Dragged, or moved with the arrow keys.
    for (const change of changes) if (change.type === 'position') heldBlock.current = change.id;
    setNodes((previous) => applyNodeChanges(changes, previous));
  }, []);
  const onEdgesChange = useCallback((changes: EdgeChange[]) => setEdges((previous) => applyEdgeChanges(changes, previous)), []);
  // Blocks of one workflow do not cover each other. Between workflows, the boxes see to it.
  const settle = useCallback(
    () =>
      setNodes((previous) => {
        const placed = new Map(workflows(asCanvas(previous, latest.current.edges)).flatMap((members) => resolveCollisions(previous.filter((node) => members.includes(node.id)), { maxIterations: 100, overlapThreshold: 0.5, margin: 5 })).map((node) => [node.id, node]));
        return previous.map((node) => placed.get(node.id) ?? node);
      }),
    [],
  );

  // The blocks of a workflow taken by its box, from where they were. Null when it is let go of.
  const moveBy = useCallback((members: string[], start: Map<string, XYPosition> | null, dx: number, dy: number) => {
    if (!start) return setDraggingBox(false);
    setDraggingBox(true);
    heldBlock.current = members[0];
    setNodes((previous) => previous.map((node) => { const from = start.get(node.id); return from ? { ...node, position: { x: from.x + dx, y: from.y + dy } } : node; }));
  }, []);

  const centre = useCallback((): XYPosition => {
    const rect = store.getState().domNode?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    const middle = screenToFlowPosition({ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 });
    return { x: middle.x - BLOCK_WIDTH / 2, y: middle.y - BLOCK_HEIGHT / 2 };
  }, [store, screenToFlowPosition]);

  // The example of a try that leaves when this block takes its place in an input of the step.
  const exampleLeft = (edge: CanvasEdge, canvas = asCanvas(latest.current.nodes, latest.current.edges)): string | null => {
    const example = exampleIn(canvas, edge.target, edge.targetHandle ?? null, namesNow.current);
    return example === edge.source ? null : example;
  };

  // An input takes from one place only, so a new edge to it takes the place of the old. The example
  // a try put there leaves with its line, when that was its last. With a tool let go of on that line
  // (`between`) it stays, because it feeds the tool now.
  const connect = useCallback((edge: CanvasEdge, between = false) => {
    heldBlock.current = edge.target;
    const leaves = between ? null : exampleLeft(edge);
    if (leaves) {
      unsaid.current = true;
      setNodes((previous) => previous.filter((node) => node.id !== leaves));
    }
    const sameInput = (other: Edge) => other.target === edge.target && (other.targetHandle ?? null) === (edge.targetHandle ?? null);
    setEdges((previous) => addEdge({ ...edge, type: 'workflowEdge' } as Edge, previous.filter((other) => !sameInput(other) && other.source !== leaves)));
  }, []);

  // A new block goes where it was dropped, or under the one it joins, or in the middle.
  // A data block is never joined to anything by itself.
  const insert = useCallback(
    (node: CanvasNode, { position, from, choose = true, alone: beside = false }: Where & { choose?: boolean }) => {
      setChoice(null);
      const { nodes: current, edges: currentEdges, chosen: chosenId } = latest.current;
      const sourceId = from?.node ?? (position || beside ? undefined : chosenId ?? undefined);
      const source = current.find((candidate) => candidate.id === sourceId) as unknown as CanvasNode | undefined;
      const canvas = asCanvas(current, currentEdges);
      const size = { width: BLOCK_WIDTH, height: BLOCK_HEIGHT };
      const joining = source && node.type !== 'inputWorkflowNode' ? joinWhenAdded(source, node, canvas.edges, workflowRules, from?.handle) : null;
      const under = source && joining ? placeUnder(canvas, source, size) : undefined;
      const alone = position ?? under ?? besideWorkflows(canvas, { ...centre(), ...size }, FRAME_ROOM);
      const placed = { ...node, position: alone, selected: choose } as CanvasNode;
      heldBlock.current = placed.id;
      setNodes((previous) => [...(choose ? previous.map((other) => ({ ...other, selected: false })) : previous), placed as unknown as Node]);
      if (!source || !joining) return;
      if ('edge' in joining) connect(joining.edge);
      else setChoice({ source: source.id, sourceHandle: joining.choose.sourceHandle, target: placed.id, tool: placed.data.label, inputs: joining.choose.inputs });
    },
    [centre, connect],
  );

  const ids = () => latest.current.nodes.map((node) => node.id);

  // A tool let go of on a block goes after it, under it and joined. On a line it goes between the
  // two ends, and the second and all after it go down as far as it takes. When it does not fit it
  // goes apart, and this gives why.
  const addTool = useCallback(
    async (name: string, where: Where & { onto?: string; into?: string } = {}): Promise<string | null> => {
      // The blocks that join what the nodes sent are in the lists with the tools, and no registry has them.
      const kind = COMBINE_KINDS.find((each) => COMBINE_NAMES[each] === name);
      if (kind) {
        insert({ id: newId('join', ids()), type: 'combineNode', position: { x: 0, y: 0 }, data: { label: name, kind } }, where);
        return null;
      }
      if (adding.current.has(name)) return null;
      adding.current.add(name);
      setLoading([...adding.current]);
      try {
        const loaded = await loadTool(name);
        const tool: Tool | undefined = loaded ? getTool(name) : undefined;
        if (!tool) throw new Error('The registry did not send it.');
        const node = {
          id: newId(tool.id ?? tool.name, ids()),
          type: 'workflowNode',
          position: { x: 0, y: 0 },
          data: { label: tool.name, outputs: {}, repo: toolReferenceOf(tool), version: tool.version, paramValues: startingValues(tool) },
        } as CanvasNode;
        const canvas = asCanvas(latest.current.nodes, latest.current.edges);
        const line = where.into ? canvas.edges.find((edge) => edge.id === where.into) : undefined;
        const over = canvas.nodes.find((each) => each.id === (line?.source ?? where.onto));
        if (!over) {
          insert(node, where);
          return null;
        }
        const joining = joinWhenAdded(over, node, canvas.edges, workflowRules, line?.sourceHandle ?? undefined);
        const next = line && canvas.nodes.find((each) => each.id === line.target);
        const gives = next && handlesOf(node, workflowRules)[1].find((output) => connectionFits(node, output, next, line.targetHandle, workflowRules));
        if (!joining || (next && !gives)) {
          insert(node, { alone: true });
          const withIt = { nodes: [...canvas.nodes, node], edges: [] };
          const landing = !joining
            ? landOn(withIt, over, line?.sourceHandle ?? handlesOf(over, workflowRules)[1][0] ?? 'out', node, workflowRules)
            : landOn(withIt, node, handlesOf(node, workflowRules)[1][0] ?? 'out', next!, workflowRules);
          return 'problem' in landing ? landing.problem : `${node.data.label} does not fit there.`;
        }
        const handle = 'edge' in joining ? joining.edge.sourceHandle! : joining.choose.sourceHandle;
        if (!next || !line) {
          insert(node, { from: { node: over.id, handle } });
          return null;
        }
        const top = over.position.y + (over.measured?.height ?? BLOCK_HEIGHT) + UNDER;
        const down = Math.max(0, top + BLOCK_HEIGHT + UNDER - next.position.y);
        const later = after(canvas, next.id);
        setEdges((previous) => previous.filter((edge) => edge.id !== line.id));
        setNodes((previous) => previous.map((each) => (later.has(each.id) ? { ...each, position: { x: each.position.x, y: each.position.y + down } } : each)));
        insert(node, { position: { x: over.position.x, y: top } });
        connect({ source: node.id, sourceHandle: gives!, target: next.id, targetHandle: line.targetHandle ?? null }, true);
        if ('edge' in joining) connect(joining.edge);
        else setChoice({ source: over.id, sourceHandle: handle, target: node.id, tool: node.data.label, inputs: joining.choose.inputs });
      } catch (error) {
        toast({ title: `${name} could not be added.`, body: message(error), kind: 'error' });
      } finally {
        adding.current.delete(name);
        setLoading([...adding.current]);
      }
      return null;
    },
    [insert, connect],
  );

  // A tool with example data in each of its inputs, beside what is on the canvas, in a workflow
  // named after it. Gives its step and the blocks of its workflow, or nothing when it cannot be tried.
  const addTry = useCallback(async (name: string): Promise<{ step: string; members: string[] } | null> => {
    try {
      const loaded = await loadTool(name);
      const tool: Tool | undefined = loaded ? getTool(name) : undefined;
      if (!tool) throw new Error('The registry did not send it.');
      const examples = examplesFor(tool.io?.inputs ?? [], (type) => getTypeExampleInput(type) as string);
      if (!examples) {
        toast({ title: `${tool.name} has no example data for each of its inputs, so it cannot be tried here.`, kind: 'error' });
        return null;
      }
      // An empty data block that is alone gives way to the try.
      const untouched = untouchedStart(latest.current.nodes) !== null;
      const current = untouched ? [] : latest.current.nodes;
      const currentEdges = untouched ? [] : latest.current.edges;
      const width = Math.max(examples.length, 1) * (BLOCK_WIDTH + 40);
      const place = besideWorkflows(asCanvas(current, currentEdges), { ...centre(), width, height: BLOCK_HEIGHT * 2 + UNDER }, FRAME_ROOM);
      const taken = current.map((node) => node.id);
      const data: CanvasNode[] = examples.map((example, index) => {
        const id = newId('input', taken);
        taken.push(id);
        return {
          id,
          type: 'inputWorkflowNode',
          position: { x: place.x + index * (BLOCK_WIDTH + 40), y: place.y },
          data: { label: exampleName(example.type), outputs: { out: { kind: 'text', data: example.text } }, readAs: example.type },
        };
      });
      const step = {
        id: newId(tool.id ?? tool.name, taken),
        type: 'workflowNode',
        position: { x: place.x, y: place.y + (examples.length ? BLOCK_HEIGHT + UNDER : 0) },
        data: { label: tool.name, outputs: {}, repo: toolReferenceOf(tool), version: tool.version, paramValues: startingValues(tool) },
      } as CanvasNode;
      const joins = examples.map((example, index) => ({ id: `${data[index].id}-${step.id}-${example.input}`, type: 'workflowEdge', source: data[index].id, sourceHandle: 'out', target: step.id, targetHandle: example.input }) as Edge);
      const added = [...data, step];
      setChoice(null);
      setNodes((previous) => [...(untouched ? [] : previous.map((node) => ({ ...node, selected: false }))), ...asNodes(added)]);
      setEdges((previous) => [...(untouched ? [] : previous), ...joins]);
      setNames((previous) => ({ ...previous, [added[0].id]: tryName(tool.name) }));
      return { step: step.id, members: added.map((node) => node.id) };
    } catch (error) {
      toast({ title: `${name} could not be tried.`, body: message(error), kind: 'error' });
      return null;
    }
  }, [centre]);

  // A workflow from a file or a template joins the canvas as one more workflow, with new ids, and
  // takes the place of the empty starting block. One from the library goes on being that one (`link`).
  // Gives the ids of its blocks.
  const bring = useCallback(
    (incoming: WorkflowFile, name?: string, link?: string): string[] => {
      const untouched = untouchedStart(latest.current.nodes) !== null;
      const current = untouched ? { nodes: [], edges: [] } : asCanvas(latest.current.nodes, latest.current.edges);
      const fresh = freshIds(incoming, current.nodes.map((node) => node.id), (label) => getTool(label)?.id);
      const nodes = untouched ? fresh.nodes : placeBeside(current, fresh.nodes, centre(), FRAME_ROOM);
      const named = Object.keys(fresh.names ?? {}).length > 0;
      const top = [...nodes].sort((a, b) => a.position.y - b.position.y || a.position.x - b.position.x)[0];
      setChoice(null);
      setNodes((previous) => [...(untouched ? [] : previous.map((node) => ({ ...node, selected: false }))), ...asNodes(nodes.map((node) => ({ ...node, selected: false })))]);
      setEdges((previous) => [...(untouched ? [] : previous), ...asEdges(fresh.edges.map((edge) => ({ ...edge, type: 'workflowEdge' })))]);
      const wanted = named ? fresh.names! : name && top ? { [top.id]: name } : {};
      setNames((previous) => {
        const names = untouched ? {} : { ...previous };
        for (const [id, text] of Object.entries(wanted)) names[id] = freeName(text, Object.values(names));
        return names;
      });
      const holder = Object.keys(wanted)[0] ?? top?.id;
      setLinks((previous) => ({ ...(untouched ? {} : previous), ...(link && holder ? { [holder]: link } : {}) }));
      if (untouched && incoming.viewport) setViewport(incoming.viewport);
      return nodes.map((node) => node.id);
    },
    [centre, setViewport],
  );

  // The step that new data is for: the chosen one, when one of its inputs is empty.
  const stepToFeed = () => {
    const step = latest.current.nodes.find((node) => node.id === latest.current.chosen) as unknown as CanvasNode | undefined;
    if (step?.type !== 'workflowNode') return null;
    const [inputs] = handlesOf(step, workflowRules);
    return inputs.some((input) => !latest.current.edges.some((edge) => edge.target === step.id && (edge.targetHandle ?? undefined) === input)) ? step.id : null;
  };

  // New data blocks. For a step: above it, joined to the empty input that takes each, asking which
  // when more than one does, one question at a time. Let go of on the step (`over`), data can take
  // the place of what an input had. What cannot join stays apart, as all of it does without a step.
  // Gives why the first that could not join did not.
  const putData = useCallback(
    (data: CanvasNode[], step: string | null, { over = false, choose = true }: { over?: boolean; choose?: boolean } = {}): string | null => {
      const canvas = asCanvas([...latest.current.nodes], [...latest.current.edges]);
      const target = canvas.nodes.find((node) => node.id === step);
      const size = { width: BLOCK_WIDTH, height: BLOCK_HEIGHT };
      const joined: CanvasEdge[] = [];
      const left = new Set<string>();
      let asked = false;
      let problem: string | null = null;
      const placed = data.map((node) => {
        let landing: Landing | null = null;
        if (target) {
          const [inputs] = handlesOf(target, workflowRules);
          const fed = (input: string | null | undefined) => canvas.edges.some((edge) => edge.target === target.id && (edge.targetHandle ?? undefined) === (input ?? undefined));
          const empty = inputs.filter((input): input is string => input !== undefined && !fed(input));
          // Text still to type has no type yet: the only empty input, or the person chooses.
          if (needsFile(node)) landing = empty.length === 0 ? null : empty.length === 1 ? { edge: { source: node.id, sourceHandle: 'out', target: target.id, targetHandle: empty[0] } } : { choose: { sourceHandle: 'out', inputs: empty } };
          else if (over || empty.length > 0) {
            landing = landOn(canvas, node, 'out', target, workflowRules);
            const { edge } = landing as { edge?: CanvasEdge };
            if (!over && edge && fed(edge.targetHandle)) landing = { problem: connectionProblem(node, 'out', target, empty[0], workflowRules) ?? `${target.data.label} does not take what this gives.` };
            // Of several files let go of together, one does not take the place of another.
            else if (edge && joined.some((other) => other.targetHandle === edge.targetHandle)) landing = null;
          }
        }
        if (landing && 'problem' in landing) problem ??= landing.problem;
        const joins = landing !== null && !('problem' in landing) && !('choose' in landing && asked);
        let at = besideWorkflows(canvas, { ...centre(), ...size }, FRAME_ROOM);
        if (joins && target) {
          at = { x: target.position.x, y: target.position.y - size.height - UNDER };
          for (let tries = 0; tries <= canvas.nodes.length; tries += 1) {
            const inTheWay = canvas.nodes.find((other) => { const w = other.measured?.width ?? size.width, h = other.measured?.height ?? size.height; return at.x < other.position.x + w && other.position.x < at.x + size.width && at.y < other.position.y + h && other.position.y < at.y + size.height; });
            if (!inTheWay) break;
            at = { x: inTheWay.position.x + (inTheWay.measured?.width ?? size.width) + BESIDE, y: at.y };
          }
        }
        const block = { ...node, position: at } as CanvasNode;
        canvas.nodes.push({ ...block, measured: size });
        if (joins && landing && 'edge' in landing) {
          const example = exampleLeft(landing.edge, canvas);
          if (example) left.add(example);
          joined.push(landing.edge);
          canvas.edges.push(landing.edge);
        } else if (joins && landing && 'choose' in landing && target) {
          asked = true;
          setChoice({ source: node.id, sourceHandle: 'out', target: target.id, tool: target.data.label, inputs: landing.choose.inputs });
        }
        return block;
      });
      if (!asked) setChoice(null);
      if (left.size > 0) unsaid.current = true;
      heldBlock.current = target?.id ?? placed[0]?.id ?? null;
      // The step stays chosen, for its next input. Text to type is chosen itself, to be typed.
      const typing = data.some(needsFile);
      const chosenId = !choose ? null : target && !typing ? target.id : placed[0]?.id;
      setNodes((previous) => [...previous.filter((node) => !left.has(node.id)).map((node) => (choose ? { ...node, selected: node.id === chosenId } : node)), ...asNodes(placed.map((node) => ({ ...node, selected: choose && node.id === chosenId })))]);
      if (joined.length > 0) setEdges((previous) => joined.reduce((all, edge) => addEdge({ ...edge, type: 'workflowEdge' } as Edge, all.filter((other) => !(other.target === edge.target && (other.targetHandle ?? null) === (edge.targetHandle ?? null)))), previous));
      return problem;
    },
    [centre],
  );

  const fileBlocks = (files: ReadFile[]): CanvasNode[] => {
    const taken = ids();
    return files.map((file) => {
      const id = newId('input', taken);
      taken.push(id);
      return { id, type: 'inputWorkflowNode', position: { x: 0, y: 0 }, data: { label: 'Input', fileName: file.name, outputs: { out: file.value }, ...(file.unzippedFrom && { unzippedFrom: file.unzippedFrom }) } };
    });
  };

  // An empty data block, to type or paste what goes in it. Gives its id.
  const addData = useCallback((): string => {
    const start = untouchedStart(latest.current.nodes);
    if (start) return start;
    const id = newId('input', ids());
    putData([{ id, type: 'inputWorkflowNode', position: { x: 0, y: 0 }, data: { label: 'Input' } }], stepToFeed());
    return id;
  }, [putData]);

  // Changes to one block, as the panel and a run make them.
  const update = useCallback((id: string, patch: Record<string, unknown>) => {
    setNodes((previous) => previous.map((node) => (node.id === id ? { ...node, data: { ...node.data, ...patch } } : node)));
  }, []);

  const remove = useCallback((id: string) => {
    setNodes((previous) => previous.filter((node) => node.id !== id));
    setEdges((previous) => previous.filter((edge) => edge.source !== id && edge.target !== id));
  }, []);

  const setInput = useCallback((step: string, input: string, source: { node: string; handle: string } | null) => {
    const leaves = source && exampleLeft({ source: source.node, sourceHandle: source.handle, target: step, targetHandle: input });
    if (leaves) {
      unsaid.current = true;
      setNodes((previous) => previous.filter((node) => node.id !== leaves));
    }
    setEdges((previous) => asEdges(connectInput(previous as CanvasEdge[], step, input, source)));
  }, []);

  // Turns one result of a step on or off, or says why it cannot.
  const setResultOf = useCallback((step: string, output: string, on: boolean): string | null => {
    const result = setResult(asCanvas(latest.current.nodes, latest.current.edges), step, output, on, workflowRules);
    if ('error' in result) return result.error;
    setNodes(asNodes(result.canvas.nodes));
    return null;
  }, []);

  // The first file goes into the data block, and each of the others into a new one.
  const addFiles = useCallback(
    (files: ReadFile[], into: string) => {
      const [first, ...others] = files;
      if (!first) return;
      const block = latest.current.nodes.find((node) => node.id === into) as unknown as CanvasNode | undefined;
      update(into, { outputs: { out: first.value }, fileName: first.name, readAs: undefined, unzippedFrom: first.unzippedFrom, ...(block && { label: ownName(block.data.label) }) });
      putData(fileBlocks(others), null, { choose: false });
    },
    [putData, update],
  );

  // Files for the nodes of a test: each one after those the data block has. The first takes the
  // place of data that is not a file.
  const addNodeFiles = useCallback((into: string, files: ReadFile[]) => {
    const taken = files.map((file) => ({ fileName: file.name, unzippedFrom: file.unzippedFrom, out: file.value }));
    setNodes((previous) =>
      previous.map((node) => {
        const block = node as unknown as CanvasNode;
        if (node.id !== into || block.type !== 'inputWorkflowNode') return node;
        const kept = filesOf(block);
        return { ...node, data: { ...node.data, label: ownName(block.data.label), ...holding([...kept, ...taken].slice(0, MOST_NODES)), readAs: kept.length > 0 ? block.data.readAs : undefined } };
      }),
    );
  }, []);

  const removeNodeFile = useCallback((from: string, index: number) => {
    setNodes((previous) =>
      previous.map((node) => {
        const block = node as unknown as CanvasNode;
        if (node.id !== from || block.type !== 'inputWorkflowNode') return node;
        return { ...node, data: { ...node.data, ...holding(filesOf(block).filter((_, at) => at !== index)) } };
      }),
    );
  }, []);

  // A data block with the example of a type, in an empty block that is alone or in a new one.
  // Gives its id.
  const addExample = useCallback(
    (type: string): string => {
      const data = { label: exampleName(type), outputs: { out: { kind: 'text', data: getTypeExampleInput(type) as string } }, readAs: type, fileName: undefined, unzippedFrom: undefined };
      const start = untouchedStart(latest.current.nodes);
      if (start) {
        update(start, data);
        return start;
      }
      const id = newId('input', ids());
      const problem = putData([{ id, type: 'inputWorkflowNode', position: { x: 0, y: 0 }, data }], stepToFeed());
      if (problem) toast({ title: problem, kind: 'error' });
      return id;
    },
    [putData, update],
  );

  // A workflow of its own, called after a dataset of a node. Its data stays there, so the block has
  // example data of the same type, or waits for a file when there is no example.
  const startFrom = useCallback(
    (type: string, called: string): string => {
      const example = getTypeExampleInput(type) as string;
      const data = example ? { label: exampleName(type), outputs: { out: { kind: 'text', data: example } }, readAs: type } : { label: 'Input', outputs: {}, readAs: type };
      const canvas = asCanvas(latest.current.nodes, latest.current.edges);
      const taken = workflows(canvas).map((members) => nameOf(canvas, members, namesNow.current));
      const start = untouchedStart(latest.current.nodes);
      const id = start ?? newId('input', ids());
      if (start) update(start, data);
      else putData([{ id, type: 'inputWorkflowNode', position: { x: 0, y: 0 }, data }], null);
      setNames((previous) => ({ ...previous, [id]: freeName(called, taken) }));
      return id;
    },
    [putData, update],
  );

  // Files chosen at the start: each in a data block of its own, the first into an empty block that
  // is alone. With a step chosen, or let go of on one (`over`), they are for that step. Says why one
  // could not join. Gives the ids of their blocks.
  const takeFiles = useCallback(
    (files: ReadFile[], over?: string, say: (problem: string) => void = (problem) => toast({ title: problem, kind: 'error' })): string[] => {
      const start = untouchedStart(latest.current.nodes);
      const [first, ...others] = files;
      if (!first) return [];
      if (!start) {
        const blocks = fileBlocks(files);
        const problem = putData(blocks, over ?? stepToFeed(), { over: over !== undefined });
        if (problem) say(problem);
        return blocks.map((node) => node.id);
      }
      update(start, { outputs: { out: first.value }, fileName: first.name, readAs: undefined, unzippedFrom: first.unzippedFrom });
      const blocks = fileBlocks(others);
      putData(blocks, null, { choose: false });
      return [start, ...blocks.map((node) => node.id)];
    },
    [putData, update],
  );

  const clear = useCallback(() => {
    clearing.current = true;
    setNodes([]);
    setEdges([]);
    setNames({});
    setLinks({});
    setTestWith('example');
    setChoice(null);
  }, []);

  // Asks which input of a block takes a line, when more than one could.
  const askWhich = useCallback((asked: Choice) => setChoice(asked), []);

  const choose = useCallback(
    (input: string | null) => {
      const there = (id: string) => latest.current.nodes.some((node) => node.id === id);
      if (choice && input !== null && there(choice.source) && there(choice.target)) connect({ source: choice.source, sourceHandle: choice.sourceHandle, target: choice.target, targetHandle: input });
      setChoice(null);
    },
    [choice, connect],
  );

  // Where a step can go: after each block, in another workflow, that gives what it takes.
  const placesOf = useCallback((step: CanvasNode): Place[] => placesFor(asCanvas(latest.current.nodes, latest.current.edges), namesNow.current, step, workflowRules), []);
  const canJoin = useCallback((id: string) => {
    const step = latest.current.nodes.find((node) => node.id === id) as unknown as CanvasNode | undefined;
    return step !== undefined && placesOf(step).length > 0;
  }, [placesOf]);

  // A tried step goes under the block it comes after, joined to it, with the values it had. The
  // examples it was tried on leave, when they give to nothing else.
  const joinTried = useCallback((id: string, place: { node: string; handle: string }) => {
    const canvas = asCanvas(latest.current.nodes, latest.current.edges);
    const step = canvas.nodes.find((node) => node.id === id);
    const source = canvas.nodes.find((node) => node.id === place.node);
    if (!step || !source) return;
    const examples = new Set(examplesOnlyFor(canvas, id));
    const rest = { nodes: canvas.nodes.filter((node) => node.id !== id && !examples.has(node.id)), edges: canvas.edges.filter((edge) => edge.target !== id && !examples.has(edge.source)) };
    const joining = joinWhenAdded(source, step, rest.edges, workflowRules, place.handle);
    const at = placeUnder(rest, source, { width: step.measured?.width ?? BLOCK_WIDTH, height: step.measured?.height ?? BLOCK_HEIGHT });
    setChoice(null);
    heldBlock.current = place.node;
    if (examples.size > 0) unsaid.current = true;
    setNodes((previous) => previous.filter((node) => !examples.has(node.id)).map((node) => (node.id === id ? { ...node, position: at, selected: true } : { ...node, selected: false })));
    setEdges((previous) => previous.filter((edge) => !examples.has(edge.source)));
    if (joining && 'edge' in joining) connect(joining.edge);
    else if (joining) setChoice({ source: source.id, sourceHandle: joining.choose.sourceHandle, target: id, tool: step.data.label, inputs: joining.choose.inputs });
  }, [connect]);

  // The boxes keep apart. Once nobody is dragging and every block has its size, what the workflow
  // touched last runs into goes aside, whole.
  useEffect(() => {
    if (!opened || draggingBox || nodes.some((node) => node.dragging || !node.measured?.width)) return;
    const canvas = asCanvas(nodes, edges);
    const moved = keepApart(canvas, (members) => { const tried = triedStep(canvas, members, names); return boxOf(canvas, members, phone, tried !== null && canJoin(tried)); }, heldBlock.current);
    if (moved.size === 0) return;
    tidied.current = true;
    setNodes((previous) => previous.map((node) => { const by = moved.get(node.id); return by ? { ...node, position: { x: node.position.x + by.x, y: node.position.y + by.y } } : node; }));
  }, [opened, draggingBox, nodes, edges, names, phone, canJoin]);

  // Puts one workflow as it was in an earlier canvas, with what a test gave since. What was added to it
  // since goes, and another workflow that was joined to it is again one of its own, with its name. It
  // can be undone as any change.
  const putBack = useCallback((members: string[], was: Pick<Snapshot, 'nodes' | 'edges' | 'names' | 'links'>, its: string[]) => {
    const { nodes: current, edges: currentEdges } = latest.current;
    const now = new Map(current.map((node) => [node.id, node]));
    const there = new Set(was.nodes.map((node) => node.id));
    const gone = new Set([...its, ...members.filter((id) => !there.has(id))]);
    const left = current.filter((node) => !gone.has(node.id));
    const ids = new Set([...its, ...left.map((node) => node.id)]);
    const again = (then: Record<string, string>) => (kept: Record<string, string>) => ({
      ...Object.fromEntries(Object.entries(then).filter(([id]) => ids.has(id))),
      ...Object.fromEntries(Object.entries(kept).filter(([id]) => !gone.has(id))),
    });
    setNodes([...left, ...was.nodes.filter((node) => its.includes(node.id)).map((node) => ({ ...withResults(node, now.get(node.id)), selected: now.get(node.id)?.selected ?? false }))]);
    setEdges([...currentEdges.filter((edge) => !gone.has(edge.source) && !gone.has(edge.target)), ...was.edges.filter((edge) => its.includes(edge.source) && its.includes(edge.target))]);
    setNames(again(was.names));
    setLinks(again(was.links));
    setChoice(null);
    unsaid.current = true;
  }, []);

  // Puts the canvas as it was before the last change, with what a test gave since. A step that comes
  // back from before it was taken away is not left running. Nothing comes back chosen, so that on a
  // phone the panel stays closed.
  const undo = useCallback((): boolean => {
    const was = past.current.pop();
    if (!was) return false;
    closeRemoved();
    const now = new Map(latest.current.nodes.map((node) => [node.id, node]));
    const back = was.nodes.map((node) => withResults(node, now.get(node.id)));
    present.current = { ...was, nodes: back };
    setNodes(back);
    setEdges(was.edges);
    setNames(was.names);
    // One kept since goes on being the same in the library.
    setLinks((now) => ({ ...now, ...was.links }));
    setTestWith(was.testWith);
    setChoice(null);
    setUndone((count) => count + 1);
    return true;
  }, []);
  undoNow.current = undo;

  return {
    undo,
    undone,
    putBack,
    moveBy,
    placesOf,
    canJoin,
    joinTried,
    nodes,
    edges,
    names,
    setNames,
    links,
    setLinks,
    testWith,
    setTestWith,
    opened,
    startViewport,
    notLoaded,
    savedAt,
    saveFailed,
    loading,
    choice,
    openDraft,
    show,
    onNodesChange,
    onEdgesChange,
    settle,
    connect,
    addTool,
    addTry,
    addData,
    addExample,
    startFrom,
    takeFiles,
    bring,
    clear,
    update,
    remove,
    setInput,
    setResultOf,
    addFiles,
    addNodeFiles,
    removeNodeFile,
    choose,
    askWhich,
  };
}
