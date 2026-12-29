import { Background, BackgroundVariant, ReactFlow, useConnection, useEdges, useNodes, useNodesInitialized, useReactFlow, useStore, useUpdateNodeInternals, ViewportPortal } from '@xyflow/react';
import type { Edge, EdgeTypes, FinalConnectionState, IsValidConnection, Node, NodeTypes, OnSelectionChangeFunc, Viewport, XYPosition } from '@xyflow/react';
import { LocateFixed, Minus, Plus } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { DragEvent, ReactNode } from 'react';
import type { ToolSummary } from '../../core/tools';
import { after, connectionFits, connectionProblem, landOn, lineOf, loopProblem, typesGiven, type Landing } from '../../core/workflow/connections';
import { boundsOf } from '../../core/workflow/graph';
import type { Names } from '../../core/workflow/names';
import type { CanvasNode } from '../../core/workflow/types';
import { phoneViewport } from '../../core/workflow/viewport';
import type { Tool } from '../../services/registry/types';
import { workflowRules } from '../../services/workflowRules';
import { focusRing } from '../../ui/focus';
import { useNarrow } from '../../ui/screen';
import { typeColours } from '../../ui/typeColours';
import { frameAround, Frames } from './Frames';
import { StepPicker } from './StepPicker';
import { TOOL_DRAG_TYPE } from './Steps';
import { asCanvas, type Choice } from './useWorkflow';

const barButton = `m-0 inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-solid border-line bg-white px-3 font-sans text-[13px] leading-[18px] font-medium text-ink hover:bg-hover disabled:cursor-default disabled:text-faint disabled:hover:bg-white ${focusRing}`;
const iconButton = `m-0 inline-flex size-9 cursor-pointer items-center justify-center rounded-lg border border-solid border-line bg-white p-0 text-soft hover:bg-hover ${focusRing}`;

interface Picking {
  node: string;
  handle: string;
  types: string[];
  left: number;
  top: number;
  position: XYPosition;
}

interface CanvasProps {
  nodes: Node[];
  edges: Edge[];
  names: Names;
  setNames: (names: Names) => void;
  nodeTypes: NodeTypes;
  edgeTypes: EdgeTypes;
  startViewport?: Viewport;
  // The steps that can come after a block that gives these types.
  stepsAfter: (id: string, types: string[]) => ToolSummary[];
  // The types of the catalogue, the most used first.
  order: string[];
  loading: string[];
  choice: Choice | null;
  workflow: {
    onNodesChange: Parameters<typeof ReactFlow>[0]['onNodesChange'];
    onEdgesChange: Parameters<typeof ReactFlow>[0]['onEdgesChange'];
    settle: () => void;
    connect: (edge: { source: string; sourceHandle: string | null; target: string; targetHandle: string | null }) => void;
    addTool: (name: string, where?: { position?: XYPosition; from?: { node: string; handle: string }; onto?: string; into?: string }) => Promise<string | null> | void;
    addData: () => void;
    clear: () => void;
    choose: (input: string | null) => void;
    askWhich: (choice: Choice) => void;
    canJoin: (step: string) => boolean;
    moveBy: (members: string[], start: Map<string, XYPosition> | null, dx: number, dy: number) => void;
  };
  onSelectionChange: OnSelectionChangeFunc;
  // A block tapped, clicked, or chosen with Enter, which opens its panel where it is not in view.
  onNodeOpen?: (id: string) => void;
  run: (members: string[]) => void;
  stop: () => void;
  // The workflow that runs now.
  running: string[] | null;
  // Files let go of over the canvas, and the block they fell on. Gives why they did not join it.
  onDropFiles?: (files: File[], block?: string) => Promise<string | null | void> | void;
  // A tried step that asks where in another workflow it goes.
  onJoin: (step: string) => void;
  // A block drawn with an outline, as the place a tool would go after.
  looked?: string | null;
  // What opens over the canvas, such as the start or the templates.
  overlay?: ReactNode;
}

const nodeOf = (node: Node | undefined) => node as unknown as CanvasNode | undefined;

// The block under a point of the canvas, other than the one the line comes from.
function blockAt(nodes: Node[], point: XYPosition, except: string): Node | undefined {
  return nodes.find(
    (node) =>
      node.id !== except &&
      point.x >= node.position.x &&
      point.x <= node.position.x + (node.measured?.width ?? 0) &&
      point.y >= node.position.y &&
      point.y <= node.position.y + (node.measured?.height ?? 0),
  );
}

// Where a line pulled from an output and let go of at a point lands, if the point is on a block.
function landingAt(nodes: Node[], edges: Edge[], from: { node: string; handle: string }, point: XYPosition): { target: CanvasNode; landing: Landing } | null {
  const giver = nodeOf(nodes.find((node) => node.id === from.node));
  const target = nodeOf(blockAt(nodes, point, from.node));
  if (!giver || !target) return null;
  return { target, landing: landOn(asCanvas(nodes, edges), giver, from.handle, target, workflowRules) };
}

// A block that changes while the browser measures it keeps its size and loses the places of its
// inputs and outputs, and React Flow then draws none of its lines. Those blocks are measured again.
function useLinesDrawn() {
  const lost = useStore(({ nodeLookup }) => [...nodeLookup.values()].flatMap((node) => (node.measured.width && !node.internals.handleBounds ? [node.id] : [])).join('\n'));
  const measure = useUpdateNodeInternals();
  useEffect(() => {
    if (lost) measure(lost.split('\n'));
  }, [lost, measure]);
}

const REASON_WIDTH = 288;
// Three or four templates side by side still fit.
const LEAST_ZOOM = 0.2;

export function Canvas({ nodes, edges, names, setNames, nodeTypes, edgeTypes, startViewport, stepsAfter, order, loading, choice, workflow, onSelectionChange, onNodeOpen, run, stop, running, onDropFiles, onJoin, looked = null, overlay }: CanvasProps) {
  const { getNode, screenToFlowPosition, zoomIn, zoomOut, fitView, setViewport } = useReactFlow();
  const box = useRef<HTMLDivElement>(null);
  const phone = useNarrow();
  useLinesDrawn();

  // On a phone the canvas opens where it can be read, at its beginning, once the blocks have a size.
  const measured = useNodesInitialized();
  const placed = useRef(false);
  useEffect(() => {
    if (!phone || placed.current || !box.current || (nodes.length > 0 && !measured)) return;
    placed.current = true;
    const canvasNodes = asCanvas(nodes, edges).nodes;
    const content = canvasNodes.length ? frameAround(boundsOf(canvasNodes), true) : { x: 0, y: 0, width: 0, height: 0 };
    const { width, height } = box.current.getBoundingClientRect();
    setViewport(phoneViewport(content, { width, height }));
  }, [phone, measured, nodes, edges, setViewport]);
  const [asking, setAsking] = useState(false);
  const [picking, setPicking] = useState<Picking | null>(null);
  // The reason a connection was refused, left where it was tried for a moment.
  const [refused, setRefused] = useState<{ text: string; at: XYPosition } | null>(null);
  useEffect(() => {
    if (!refused) return;
    const timer = setTimeout(() => setRefused(null), 4000);
    return () => clearTimeout(timer);
  }, [refused]);

  // Escape answers the question of which input takes a line by leaving it unconnected.
  const { choose } = workflow;
  useEffect(() => {
    if (!choice) return;
    const away = (event: KeyboardEvent) => event.key === 'Escape' && choose(null);
    document.addEventListener('keydown', away);
    return () => document.removeEventListener('keydown', away);
  }, [choice, choose]);

  const canvas = asCanvas(nodes, edges);
  const empty = nodes.length === 0;

  // No line makes a loop, which would leave the workflow with no order to run in.
  const isValidConnection: IsValidConnection = (connection) =>
    !after(canvas, connection.target).has(connection.source) &&
    connectionFits(nodeOf(getNode(connection.source)), connection.sourceHandle, nodeOf(getNode(connection.target)), connection.targetHandle, workflowRules);

  const onConnectEnd = (event: MouseEvent | TouchEvent, state: FinalConnectionState) => {
    const point = 'changedTouches' in event ? event.changedTouches[0] : event;
    if (state.isValid === false && state.toHandle && state.fromHandle && state.toNode && state.fromNode) {
      if (state.toHandle.type === state.fromHandle.type) return;
      const forward = state.fromHandle.type === 'source';
      const [source, sourceHandle, target, targetHandle] = forward
        ? [state.fromNode, state.fromHandle.id, state.toNode, state.toHandle.id]
        : [state.toNode, state.toHandle.id, state.fromNode, state.fromHandle.id];
      const text = loopProblem(canvas, source.id, target.id) ?? connectionProblem(nodeOf(getNode(source.id)), sourceHandle, nodeOf(getNode(target.id)), targetHandle, workflowRules);
      if (text) setRefused({ text, at: screenToFlowPosition({ x: point.clientX, y: point.clientY }) });
      return;
    }
    if (state.toNode || !state.fromNode || state.fromHandle?.type !== 'source' || !box.current) return;
    const handle = state.fromHandle.id ?? 'out';
    const at = screenToFlowPosition({ x: point.clientX, y: point.clientY });
    // Let go of over a block, away from its dots: the input that takes it.
    const landed = landingAt(nodes, edges, { node: state.fromNode.id, handle }, at);
    if (landed) {
      const { landing, target } = landed;
      if ('problem' in landing) setRefused({ text: landing.problem, at });
      else if ('edge' in landing) workflow.connect({ ...landing.edge, sourceHandle: landing.edge.sourceHandle ?? null, targetHandle: landing.edge.targetHandle ?? null });
      else workflow.askWhich({ source: state.fromNode.id, sourceHandle: handle, target: target.id, tool: target.data.label, inputs: landing.choose.inputs });
      return;
    }
    // Let go of an output dot away from any block: the steps that take what it gives.
    const from = nodeOf(getNode(state.fromNode.id));
    if (!from) return;
    const rect = box.current.getBoundingClientRect();
    setPicking({
      node: from.id,
      handle,
      types: typesGiven(from, workflowRules, handle),
      left: point.clientX - rect.left,
      top: point.clientY - rect.top,
      position: at,
    });
  };

  // The block under what is being dragged, which takes it when it is let go of there. The browser
  // does not say what is dragged before it is let go of, so the outline says where, not whether it fits.
  const [dragged, setDragged] = useState<string | null>(null);
  const onDrop = (event: DragEvent) => {
    setDragged(null);
    const at = screenToFlowPosition({ x: event.clientX, y: event.clientY });
    const onto = blockAt(nodes, at, '')?.id;
    const said = (problem: string | null | void) => problem && setRefused({ text: problem, at });
    if (event.dataTransfer.files.length > 0 && onDropFiles) {
      event.preventDefault();
      void Promise.resolve(onDropFiles([...event.dataTransfer.files], onto)).then(said);
      return;
    }
    const name = event.dataTransfer.getData(TOOL_DRAG_TYPE);
    if (!name) return;
    event.preventDefault();
    const line = onto ? undefined : document.elementsFromPoint(event.clientX, event.clientY).map((each) => each.closest<HTMLElement>('.react-flow__edge')).find(Boolean)?.dataset.id;
    void Promise.resolve(workflow.addTool(name, onto ? { onto } : line ? { into: line } : { position: at })).then(said);
  };

  // Every workflow in view, however many there are.
  const centre = () => void fitView({ maxZoom: 1, padding: 0.1, duration: 300 });

  // Each type that the blocks give or the edges carry, in the colours of the edges.
  const types = [
    ...new Set([
      ...canvas.edges.flatMap((edge) => {
        const source = canvas.nodes.find((node) => node.id === edge.source);
        const target = canvas.nodes.find((node) => node.id === edge.target);
        const type = source && target && lineOf(source, edge.sourceHandle, target, edge.targetHandle, workflowRules).type;
        return type ? [type] : [];
      }),
      ...canvas.nodes.flatMap((node) => typesGiven(node, workflowRules).slice(0, 1)),
    ]),
  ];

  const rect = box.current?.getBoundingClientRect();

  return (
    <div
      ref={box}
      className="relative min-w-0 flex-1 overflow-hidden bg-[#f7f9fb]"
      onKeyDown={(event) => {
        const target = event.target as HTMLElement;
        if ((event.key === 'Enter' || event.key === ' ') && target.classList.contains('react-flow__node') && target.dataset.id) onNodeOpen?.(target.dataset.id);
      }}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes(TOOL_DRAG_TYPE) && !(onDropFiles && event.dataTransfer.types.includes('Files'))) return;
        event.preventDefault();
        setDragged(blockAt(nodes, screenToFlowPosition({ x: event.clientX, y: event.clientY }), '')?.id ?? null);
      }}
      onDragLeave={(event) => !event.currentTarget.contains(event.relatedTarget as Element | null) && setDragged(null)}
      onDrop={onDrop}
    >
      <div className="pointer-events-none absolute top-3 right-3 left-3 z-10 flex flex-wrap items-center gap-1.5">
        {/* The question stays above the buttons of the canvas, which go on working under it. */}
        {choice && (
          <div className="basis-full">
            <Asking label={`Which input of ${choice.tool} takes it?`}>
              {choice.inputs.map((input, index) => (
                <button key={input} type="button" autoFocus={index === 0} className={barButton} onClick={() => workflow.choose(input)}>
                  {input}
                </button>
              ))}
              <button type="button" className={barButton} onClick={() => workflow.choose(null)}>
                Leave it unconnected
              </button>
            </Asking>
          </div>
        )}
        {asking ? (
          <Asking label="Take every block off the canvas? You can’t undo it." danger>
            <button
              type="button"
              autoFocus
              className={`${barButton} border-bad-line text-bad`}
              onClick={() => {
                workflow.clear();
                setAsking(false);
              }}
            >
              Clear the canvas
            </button>
            <button type="button" className={barButton} onClick={() => setAsking(false)}>
              Keep it
            </button>
          </Asking>
        ) : (
          <>
            <button type="button" className={`${barButton} pointer-events-auto narrow:hidden`} onClick={workflow.addData}>
              Add data
            </button>
            <button type="button" className={`${barButton} pointer-events-auto narrow:hidden`} disabled={empty} onClick={() => setAsking(true)}>
              Clear
            </button>
          </>
        )}
      </div>

      <ReactFlow
        nodes={nodes}
        edges={edges}
        onNodesChange={workflow.onNodesChange}
        onEdgesChange={workflow.onEdgesChange}
        onConnect={(connection) => workflow.connect(connection)}
        onConnectStart={() => {
          setPicking(null);
          setRefused(null);
        }}
        onConnectEnd={onConnectEnd}
        onNodeDragStop={workflow.settle}
        onSelectionChange={onSelectionChange}
        onNodeClick={(_, node) => onNodeOpen?.(node.id)}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        isValidConnection={isValidConnection}
        // With the keyboard, what an input comes from changes in the panel of its step.
        edgesFocusable={false}
        defaultViewport={startViewport}
        fitView={!startViewport && !phone}
        fitViewOptions={{ maxZoom: 1 }}
        minZoom={LEAST_ZOOM}
        // React Flow asks that its name stays in view. On a computer it goes to the top right,
        // out of the way of the buttons at the bottom.
        attributionPosition={phone ? 'bottom-right' : 'top-right'}
        // Delete takes away the chosen block or line, as Backspace does. In a field neither does.
        deleteKeyCode={['Backspace', 'Delete']}
      >
        <Background bgColor="#f7f9fb" color="rgba(0,150,136,.35)" gap={20} variant={BackgroundVariant.Dots} />
        <Frames canvas={canvas} names={names} setNames={setNames} run={run} stop={stop} running={running} canJoin={workflow.canJoin} join={onJoin} moveBy={workflow.moveBy} />
        {(looked ?? dragged) && <Outline node={nodes.find((node) => node.id === (looked ?? dragged))} />}
        <ConnectionReason />
        <DropTarget />
        {refused && <Reason text={refused.text} at={refused.at} />}
      </ReactFlow>

      {/* On a phone each edge says its type, and two fingers zoom. */}
      <div className="pointer-events-none absolute right-3 bottom-2.5 left-3 z-[5] flex items-end gap-4 text-xs leading-4 text-muted narrow:hidden">
        <ul aria-label="Types on the canvas" className="m-0 flex list-none flex-wrap items-center gap-x-4 gap-y-1 p-0">
          {types.map((type) => (
            <li key={type} className="inline-flex items-center gap-1.5 whitespace-nowrap">
              <i aria-hidden="true" className="inline-block w-4 border-0 border-t-2 border-dashed" style={{ borderColor: `var(--color-${typeColours(type).line})` }} />
              {type}
            </li>
          ))}
        </ul>
        <span className="min-w-0 flex-1 truncate text-right max-[900px]:invisible">Pull the dot under a block to add the next step.</span>
        <div className="pointer-events-auto flex flex-col gap-1">
          <button type="button" aria-label="Zoom in" className={iconButton} onClick={() => zoomIn({ duration: 200 })}>
            <Plus aria-hidden="true" size={16} />
          </button>
          <button type="button" aria-label="Zoom out" className={iconButton} onClick={() => zoomOut({ duration: 200 })}>
            <Minus aria-hidden="true" size={16} />
          </button>
          <button type="button" aria-label="Centre the canvas" className={iconButton} disabled={empty} onClick={centre}>
            <LocateFixed aria-hidden="true" size={16} />
          </button>
        </div>
      </div>

      {picking && rect && (
        <StepPicker
          left={picking.left}
          top={picking.top}
          canvasWidth={rect.width}
          canvasHeight={rect.height}
          types={picking.types}
          tools={stepsAfter(picking.node, picking.types)}
          loading={loading}
          order={order}
          close={() => setPicking(null)}
          add={(tool) => {
            workflow.addTool(tool.name, { position: picking.position, from: { node: picking.node, handle: picking.handle } });
            setPicking(null);
          }}
        />
      )}
      {overlay}
    </div>
  );
}

function Outline({ node }: { node: Node | undefined }) {
  if (!node) return null;
  return (
    <ViewportPortal>
      <div
        aria-hidden="true"
        data-outline={node.id}
        className="pointer-events-none absolute box-border rounded-[12px] border-2 border-solid border-ok"
        style={{ left: node.position.x - 3, top: node.position.y - 3, width: (node.measured?.width ?? 0) + 6, height: (node.measured?.height ?? 0) + 6 }}
      />
    </ViewportPortal>
  );
}

function Asking({ label, danger = false, children }: { label: string; danger?: boolean; children: ReactNode }) {
  return (
    <div
      role="group"
      aria-label={label}
      className={`pointer-events-auto flex flex-wrap items-center gap-2 rounded-[10px] border border-solid py-1.5 pr-1.5 pl-3 text-[13px] leading-[18px] text-ink ${danger ? 'border-bad-line bg-bad-bg' : 'border-line bg-white'}`}
    >
      <span>{label}</span>
      {children}
    </div>
  );
}

// Above the blocks, and on the side of the point where the canvas has room for it.
function Reason({ text, at }: { text: string; at: XYPosition }) {
  const { flowToScreenPosition } = useReactFlow();
  const canvas = useStore((state) => state.domNode)?.getBoundingClientRect();
  if (!canvas) return null;
  const point = flowToScreenPosition(at);
  const x = point.x - canvas.left;
  const y = point.y - canvas.top;
  const toTheLeft = x > canvas.width - REASON_WIDTH - 28;
  return (
    <div
      role="status"
      className="pointer-events-none absolute z-10 rounded-lg bg-toast px-2.5 py-1.5 font-sans text-xs leading-4 text-white shadow-md"
      style={{ left: toTheLeft ? undefined : x + 14, right: toTheLeft ? canvas.width - x + 14 : undefined, top: y + 14, maxWidth: REASON_WIDTH }}
    >
      {text}
    </div>
  );
}

// While a connection is pulled over a dot that does not take it, why not, beside it.
function ConnectionReason() {
  const connection = useConnection();
  const { getNode, getNodes, getEdges } = useReactFlow();
  if (!connection.inProgress || connection.isValid !== false || !connection.toHandle || !connection.toNode) return null;
  if (connection.toHandle.type === connection.fromHandle.type) return null;
  const forward = connection.fromHandle.type === 'source';
  const [source, sourceHandle, target, targetHandle] = forward
    ? [connection.fromNode, connection.fromHandle.id, connection.toNode, connection.toHandle.id]
    : [connection.toNode, connection.toHandle.id, connection.fromNode, connection.fromHandle.id];
  const text =
    loopProblem(asCanvas(getNodes(), getEdges()), source.id, target.id) ??
    connectionProblem(nodeOf(getNode(source.id)), sourceHandle, nodeOf(getNode(target.id)), targetHandle, workflowRules);
  if (!text) return null;
  return <Reason text={text} at={connection.to} />;
}

// While a line is pulled over a block that takes it, away from the dots, a green outline round the block.
function DropTarget() {
  const connection = useConnection();
  const nodes = useNodes();
  const edges = useEdges();
  if (!connection.inProgress || connection.toHandle || connection.fromHandle.type !== 'source') return null;
  const landed = landingAt(nodes, edges, { node: connection.fromNode.id, handle: connection.fromHandle.id ?? 'out' }, connection.to);
  if (!landed || 'problem' in landed.landing) return null;
  const node = nodes.find((each) => each.id === landed.target.id)!;
  return (
    <ViewportPortal>
      <div
        aria-hidden="true"
        className="pointer-events-none absolute box-border rounded-[12px] border-2 border-solid border-ok"
        style={{ left: node.position.x - 3, top: node.position.y - 3, width: (node.measured?.width ?? 0) + 6, height: (node.measured?.height ?? 0) + 6 }}
      />
    </ViewportPortal>
  );
}
