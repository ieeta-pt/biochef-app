import { addEdge, applyEdgeChanges, applyNodeChanges, useReactFlow, useStoreApi } from '@xyflow/react';
import type { Edge, EdgeChange, Node, NodeChange, Viewport, XYPosition } from '@xyflow/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { COMBINE_KINDS, COMBINE_NAMES } from '../../core/combine';
import { resolveCollisions } from '../../core/workflow/collisions';
import { besideWorkflows, BLOCK_HEIGHT, BLOCK_WIDTH, placeBeside, placeUnder, UNDER, workflows } from '../../core/workflow/graph';
import { connectInput, joinWhenAdded } from '../../core/workflow/connections';
import { placesFor, type Place } from '../../core/workflow/places';
import { MOST_NODES, type WorkflowFile } from '../../core/workflow/file';
import { filesOf, holding, type TestWith } from '../../core/workflow/nodeFiles';
import { freshIds, newId } from '../../core/workflow/ids';
import { freeName, settleNames, type Names } from '../../core/workflow/names';
import type { Notice } from '../../core/workflow/notices';
import { startingValues } from '../../core/workflow/parameters';
import { setResult } from '../../core/workflow/results';
import { exampleName, examplesFor, examplesOnlyFor, ownName, triedStep, tryName } from '../../core/workflow/tryTool';
import type { Canvas, CanvasEdge, CanvasNode } from '../../core/workflow/types';
import { loadDraft, saveDraft } from '../../services/drafts';
import type { ReadFile } from '../../services/files';
import { openWorkflow } from '../../services/openWorkflow';
import { getTool, loadTool, toolReferenceOf } from '../../services/registry/catalog';
import type { Tool } from '../../services/registry/types';
import { workflowRules } from '../../services/workflowRules';
import { toast } from '../../ui/Toasts';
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
  return only.data.fileName || textIn(only.data.outputs?.out) ? null : only.id;
}

// Where a new block goes: where it was dropped, under the block it joins, or beside what is there
// without joining the chosen block.
type Where = { position?: XYPosition; from?: { node: string; handle: string }; alone?: boolean };

// The canvas, its names and its draft, and the ways to change them. `chosen` is the block the
// person chose last, kept apart from whether a panel shows it.
export function useWorkflow(chosen: string | null) {
  const [nodes, setNodes] = useState<Node[]>([]);
  const [edges, setEdges] = useState<Edge[]>([]);
  const [names, setNames] = useState<Names>({});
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
  const before = useRef<Canvas | null>(null);

  const show = useCallback(
    (canvas: WorkflowFile, mounted: boolean) => {
      setNodes(asNodes(canvas.nodes));
      setEdges(asEdges(canvas.edges));
      setNames(settleNames(null, canvas, canvas.names ?? {}));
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
      const draft = await loadDraft();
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
      setOpened(true);
    },
    [show],
  );

  // Each change keeps one name on each workflow.
  useEffect(() => {
    if (!opened) return;
    const previous = before.current;
    const canvas = asCanvas(nodes, edges);
    before.current = canvas;
    setNames((current) => {
      const next = settleNames(previous, canvas, current);
      return sameNames(next, current) ? current : next;
    });
  }, [nodes, edges, opened]);

  // The question of which input takes a line goes when one of its two blocks leaves the canvas.
  useEffect(() => {
    if (choice && !(nodes.some((node) => node.id === choice.source) && nodes.some((node) => node.id === choice.target))) setChoice(null);
  }, [choice, nodes]);

  const saveFailureShown = useRef(false);
  useEffect(() => {
    if (!opened) return;
    try {
      saveDraft({ ...asCanvas(nodes, edges), viewport: getViewport(), names, testWith });
      setSavedAt(new Date());
      setSaveFailed(false);
      saveFailureShown.current = false;
    } catch (error) {
      setSaveFailed(true);
      if (!saveFailureShown.current) {
        saveFailureShown.current = true;
        toast({ title: 'The workflow could not be saved in the browser, so it will not survive a reload.', body: message(error), kind: 'error' });
      }
    }
  }, [nodes, edges, names, testWith, opened, getViewport]);

  const onNodesChange = useCallback((changes: NodeChange[]) => setNodes((previous) => applyNodeChanges(changes, previous)), []);
  const onEdgesChange = useCallback((changes: EdgeChange[]) => setEdges((previous) => applyEdgeChanges(changes, previous)), []);
  const settle = useCallback(() => setNodes((previous) => resolveCollisions(previous, { maxIterations: 100, overlapThreshold: 0.5, margin: 5 })), []);

  const centre = useCallback((): XYPosition => {
    const rect = store.getState().domNode?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    const middle = screenToFlowPosition({ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 });
    return { x: middle.x - BLOCK_WIDTH / 2, y: middle.y - BLOCK_HEIGHT / 2 };
  }, [store, screenToFlowPosition]);

  // An input takes from one place only, so a new edge to it takes the place of the old. The example
  // a try put there leaves with its line, when that was its last.
  const connect = useCallback((edge: CanvasEdge) => {
    const canvas = asCanvas(latest.current.nodes, latest.current.edges);
    const old = canvas.edges.find((other) => other.target === edge.target && (other.targetHandle ?? null) === (edge.targetHandle ?? null) && other.source !== edge.source);
    const members = workflows(canvas).find((each) => each.includes(edge.target)) ?? [];
    const last = old && canvas.edges.filter((other) => other.source === old.source).length === 1;
    const leaves = old && last && triedStep(canvas, members, namesNow.current) === edge.target && examplesOnlyFor(canvas, edge.target).includes(old.source) ? old.source : null;
    if (leaves) setNodes((previous) => previous.filter((node) => node.id !== leaves));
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
      setNodes((previous) =>
        resolveCollisions([...(choose ? previous.map((other) => ({ ...other, selected: false })) : previous), placed as unknown as Node], {
          maxIterations: 100,
          overlapThreshold: 0.5,
          margin: 5,
        }),
      );
      if (!source || !joining) return;
      if ('edge' in joining) connect(joining.edge);
      else setChoice({ source: source.id, sourceHandle: joining.choose.sourceHandle, target: placed.id, tool: placed.data.label, inputs: joining.choose.inputs });
    },
    [centre, connect],
  );

  const ids = () => latest.current.nodes.map((node) => node.id);

  const addTool = useCallback(
    async (name: string, where: Where = {}) => {
      // The blocks that join what the nodes sent are in the lists with the tools, and no registry has them.
      const kind = COMBINE_KINDS.find((each) => COMBINE_NAMES[each] === name);
      if (kind) return insert({ id: newId('join', ids()), type: 'combineNode', position: { x: 0, y: 0 }, data: { label: name, kind } }, where);
      if (adding.current.has(name)) return;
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
        insert(node, where);
      } catch (error) {
        toast({ title: `${name} could not be added.`, body: message(error), kind: 'error' });
      } finally {
        adding.current.delete(name);
        setLoading([...adding.current]);
      }
    },
    [insert],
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
  // takes the place of the empty starting block. Gives the ids of its blocks.
  const bring = useCallback(
    (incoming: WorkflowFile, name?: string): string[] => {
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
      if (untouched && incoming.viewport) setViewport(incoming.viewport);
      return nodes.map((node) => node.id);
    },
    [centre, setViewport],
  );

  // An empty data block, to type or paste what goes in it. Gives its id.
  const addData = useCallback((): string => {
    const start = untouchedStart(latest.current.nodes);
    if (start) return start;
    const id = newId('input', ids());
    insert({ id, type: 'inputWorkflowNode', position: { x: 0, y: 0 }, data: { label: 'Input' } }, {});
    return id;
  }, [insert]);

  // Changes to one block, as the panel and a run make them.
  const update = useCallback((id: string, patch: Record<string, unknown>) => {
    setNodes((previous) => previous.map((node) => (node.id === id ? { ...node, data: { ...node.data, ...patch } } : node)));
  }, []);

  const remove = useCallback((id: string) => {
    setNodes((previous) => previous.filter((node) => node.id !== id));
    setEdges((previous) => previous.filter((edge) => edge.source !== id && edge.target !== id));
  }, []);

  const setInput = useCallback((step: string, input: string, source: { node: string; handle: string } | null) => {
    setEdges((previous) => asEdges(connectInput(previous as CanvasEdge[], step, input, source)));
  }, []);

  // Turns one result of a step on or off, or says why it cannot.
  const setResultOf = useCallback((step: string, output: string, on: boolean): string | null => {
    const result = setResult(asCanvas(latest.current.nodes, latest.current.edges), step, output, on, workflowRules);
    if ('error' in result) return result.error;
    setNodes(asNodes(result.canvas.nodes));
    return null;
  }, []);

  // Each file in a data block of its own, one beside the other, and the first one chosen when
  // `choose` says so. Gives their ids.
  const insertFiles = useCallback(
    (files: ReadFile[], choose = false): string[] => {
      const size = { width: BLOCK_WIDTH, height: BLOCK_HEIGHT };
      const canvas = asCanvas([...latest.current.nodes], latest.current.edges);
      const added = files.map((file, index): CanvasNode => {
        const node: CanvasNode = {
          id: newId('input', canvas.nodes.map((other) => other.id)),
          type: 'inputWorkflowNode',
          position: besideWorkflows(canvas, { ...centre(), ...size }, FRAME_ROOM),
          selected: choose && index === 0,
          data: { label: 'Input', fileName: file.name, outputs: { out: file.value }, ...(file.unzippedFrom && { unzippedFrom: file.unzippedFrom }) },
        };
        canvas.nodes.push({ ...node, measured: size });
        return node;
      });
      setChoice(null);
      setNodes((previous) => [...(choose ? previous.map((node) => ({ ...node, selected: false })) : previous), ...asNodes(added)]);
      return added.map((node) => node.id);
    },
    [centre],
  );

  // The first file goes into the data block, and each of the others into a new one.
  const addFiles = useCallback(
    (files: ReadFile[], into: string) => {
      const [first, ...others] = files;
      if (!first) return;
      const block = latest.current.nodes.find((node) => node.id === into) as unknown as CanvasNode | undefined;
      update(into, { outputs: { out: first.value }, fileName: first.name, readAs: undefined, unzippedFrom: first.unzippedFrom, ...(block && { label: ownName(block.data.label) }) });
      insertFiles(others);
    },
    [insertFiles, update],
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
      insert({ id, type: 'inputWorkflowNode', position: { x: 0, y: 0 }, data }, {});
      return id;
    },
    [insert, update],
  );

  // Files chosen at the start: each in a data block of its own, the first into an empty block that
  // is alone. Gives the ids of their blocks.
  const takeFiles = useCallback(
    (files: ReadFile[]): string[] => {
      const start = untouchedStart(latest.current.nodes);
      const [first, ...others] = files;
      if (!first) return [];
      if (!start) return insertFiles(files, true);
      update(start, { outputs: { out: first.value }, fileName: first.name, readAs: undefined, unzippedFrom: first.unzippedFrom });
      return [start, ...insertFiles(others)];
    },
    [insertFiles, update],
  );

  const clear = useCallback(() => {
    setNodes([]);
    setEdges([]);
    setNames({});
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
    setNodes((previous) => previous.filter((node) => !examples.has(node.id)).map((node) => (node.id === id ? { ...node, position: at, selected: true } : { ...node, selected: false })));
    setEdges((previous) => previous.filter((edge) => !examples.has(edge.source)));
    if (joining && 'edge' in joining) connect(joining.edge);
    else if (joining) setChoice({ source: source.id, sourceHandle: joining.choose.sourceHandle, target: id, tool: step.data.label, inputs: joining.choose.inputs });
  }, [connect]);

  return {
    placesOf,
    canJoin,
    joinTried,
    nodes,
    edges,
    names,
    setNames,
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
