import { addEdge, applyEdgeChanges, applyNodeChanges, useReactFlow, useStoreApi } from '@xyflow/react';
import type { Edge, EdgeChange, Node, NodeChange, Viewport, XYPosition } from '@xyflow/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { resolveCollisions } from '../../core/workflow/collisions';
import { besideWorkflows, placeUnder } from '../../core/workflow/graph';
import { connectInput, joinWhenAdded } from '../../core/workflow/connections';
import type { WorkflowFile } from '../../core/workflow/file';
import { newId } from '../../core/workflow/ids';
import { settleNames, type Names } from '../../core/workflow/names';
import type { Notice } from '../../core/workflow/notices';
import { startingValues } from '../../core/workflow/parameters';
import { setResult } from '../../core/workflow/results';
import type { Canvas, CanvasEdge, CanvasNode } from '../../core/workflow/types';
import { loadDraft, saveDraft } from '../../services/drafts';
import type { ReadFile } from '../../services/files';
import { openWorkflow } from '../../services/openWorkflow';
import { getTool, loadTool, toolReferenceOf } from '../../services/registry/catalog';
import type { Tool } from '../../services/registry/types';
import { workflowRules } from '../../services/workflowRules';
import { toast } from '../../ui/Toasts';

const BLOCK_WIDTH = 150;
// With a name of one line. A longer name takes two and makes it taller.
const BLOCK_HEIGHT = 62;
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

// The canvas, its names and its draft, and the ways to change them. `chosen` is the block the
// person chose last, kept apart from whether a panel shows it.
export function useWorkflow(chosen: string | null) {
  const [nodes, setNodes] = useState<Node[]>([]);
  const [edges, setEdges] = useState<Edge[]>([]);
  const [names, setNames] = useState<Names>({});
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
  const adding = useRef(new Set<string>());
  const before = useRef<Canvas | null>(null);

  const show = useCallback(
    (canvas: WorkflowFile, mounted: boolean) => {
      setNodes(asNodes(canvas.nodes));
      setEdges(asEdges(canvas.edges));
      setNames(settleNames(null, canvas, canvas.names ?? {}));
      before.current = canvas;
      if (mounted && canvas.viewport) setViewport(canvas.viewport);
      if (!mounted) setStartViewport(canvas.viewport);
    },
    [setViewport],
  );

  const openDraft = useCallback(
    async (without: string[] = []) => {
      setNotLoaded([]);
      const draft = await loadDraft();
      if (draft && 'error' in draft) {
        toast({ title: 'The workflow saved in this browser could not be opened.', body: draft.error, kind: 'error' });
      }
      let canvas: WorkflowFile = { nodes: [], edges: [] };
      if (draft && 'canvas' in draft) {
        const result = await openWorkflow(draft.canvas, without);
        // The canvas stays closed, because opening it would save the draft without those steps.
        if ('notLoaded' in result) {
          setNotLoaded([...without, ...result.notLoaded]);
          return;
        }
        canvas = result.canvas;
        showNotices(result.notices);
      }
      if (canvas.nodes.length === 0) {
        const first: CanvasNode = { id: newId('input', []), type: 'inputWorkflowNode', data: { label: 'Input' }, position: { x: 0, y: 200 }, selected: true };
        canvas = { nodes: [first], edges: [] };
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

  const saveFailureShown = useRef(false);
  useEffect(() => {
    if (!opened) return;
    try {
      saveDraft({ ...asCanvas(nodes, edges), viewport: getViewport(), names });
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
  }, [nodes, edges, names, opened, getViewport]);

  const onNodesChange = useCallback((changes: NodeChange[]) => setNodes((previous) => applyNodeChanges(changes, previous)), []);
  const onEdgesChange = useCallback((changes: EdgeChange[]) => setEdges((previous) => applyEdgeChanges(changes, previous)), []);
  const settle = useCallback(() => setNodes((previous) => resolveCollisions(previous, { maxIterations: 100, overlapThreshold: 0.5, margin: 5 })), []);

  const centre = useCallback((): XYPosition => {
    const rect = store.getState().domNode?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    const middle = screenToFlowPosition({ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 });
    return { x: middle.x - BLOCK_WIDTH / 2, y: middle.y - BLOCK_HEIGHT / 2 };
  }, [store, screenToFlowPosition]);

  const connect = useCallback((edge: CanvasEdge) => setEdges((previous) => addEdge({ ...edge, type: 'workflowEdge' } as Edge, previous)), []);

  // A new block goes where it was dropped, or under the one it joins, or in the middle.
  // A data block is never joined to anything by itself.
  const insert = useCallback(
    (node: CanvasNode, { position, from, choose = true }: { position?: XYPosition; from?: { node: string; handle: string }; choose?: boolean }) => {
      const { nodes: current, edges: currentEdges, chosen: chosenId } = latest.current;
      const sourceId = from?.node ?? (position ? undefined : chosenId ?? undefined);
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
    async (name: string, where: { position?: XYPosition; from?: { node: string; handle: string } } = {}) => {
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

  const addData = useCallback(() => insert({ id: newId('input', ids()), type: 'inputWorkflowNode', position: { x: 0, y: 0 }, data: { label: 'Input' } }, {}), [insert]);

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

  // Each file in a data block of its own, one beside the other.
  const insertFiles = useCallback(
    (files: ReadFile[]) => {
      const size = { width: BLOCK_WIDTH, height: BLOCK_HEIGHT };
      const canvas = asCanvas([...latest.current.nodes], latest.current.edges);
      const added = files.map((file): CanvasNode => {
        const node: CanvasNode = {
          id: newId('input', canvas.nodes.map((other) => other.id)),
          type: 'inputWorkflowNode',
          position: besideWorkflows(canvas, { ...centre(), ...size }, FRAME_ROOM),
          data: { label: 'Input', fileName: file.name, outputs: { out: file.value } },
        };
        canvas.nodes.push({ ...node, measured: size });
        return node;
      });
      setNodes((previous) => [...previous, ...asNodes(added)]);
    },
    [centre],
  );

  // The first file goes into the data block, and each of the others into a new one.
  const addFiles = useCallback(
    (files: ReadFile[], into: string) => {
      const [first, ...others] = files;
      if (!first) return;
      update(into, { outputs: { out: first.value }, fileName: first.name, readAs: undefined });
      insertFiles(others);
    },
    [insertFiles, update],
  );

  const clear = useCallback(() => {
    setNodes([]);
    setEdges([]);
    setNames({});
    setChoice(null);
  }, []);

  const choose = useCallback(
    (input: string | null) => {
      const there = (id: string) => latest.current.nodes.some((node) => node.id === id);
      if (choice && input !== null && there(choice.source) && there(choice.target)) connect({ source: choice.source, sourceHandle: choice.sourceHandle, target: choice.target, targetHandle: input });
      setChoice(null);
    },
    [choice, connect],
  );

  return {
    nodes,
    edges,
    names,
    setNames,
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
    addData,
    clear,
    update,
    remove,
    setInput,
    setResultOf,
    addFiles,
    choose,
  };
}
