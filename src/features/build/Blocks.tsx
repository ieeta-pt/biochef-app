import { Handle, Position, useEdges, useNodes } from '@xyflow/react';
import type { EdgeTypes, NodeProps, NodeTypes } from '@xyflow/react';
import { AlertTriangle, Check, CircleAlert, Ellipsis, FileQuestion, Loader } from 'lucide-react';
import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { blockWidth } from '../../core/workflow/blockWidth';
import { workflowLacks } from '../../core/workflow/lacks';
import { needsFile } from '../../core/workflow/parameters';
import type { StepRun } from '../../core/workflow/run';
import { isExample } from '../../core/workflow/tryTool';
import type { Canvas, CanvasNode, CombineNode, InputNode, ToolNode } from '../../core/workflow/types';
import { workflowRules } from '../../services/workflowRules';
import { WorkflowEdge } from './Edge';
import { joiningOf } from './join';
import { asCanvas } from './useWorkflow';

export type BlockState = 'Out of date' | 'Needs a file' | 'Needs data' | 'Needs a value' | 'Running' | 'Done' | 'Failed' | 'Waiting' | 'Not joined';

// The steps whose result is from before something changed. The page works it out once for each
// change of the canvas, and the blocks and the panel read it here.
export const OldResults = createContext<ReadonlySet<string>>(new Set());

type Shown = { isRunning?: boolean; run?: StepRun; progress?: string };

// What a block says of itself, in words, so that it reads without its colour. What a step lacks
// is the first thing the panel says of it, with the lines on the canvas.
// In this order: running, what it lacks, a result from before a change, and only then failed or done.
export function stateOf(node: CanvasNode, canvas: Canvas = { nodes: [node], edges: [] }, old: ReadonlySet<string> = new Set()): BlockState | null {
  if (needsFile(node)) return 'Needs a file';
  if (node.type !== 'workflowNode') return null;
  const shown = node.data as ToolNode['data'] & Shown;
  if (shown.isRunning) return 'Running';
  const lack = workflowLacks(canvas, [node.id], workflowRules)[0];
  if (lack) return lack.kind;
  if (!shown.run) return null;
  if (old.has(node.id)) return 'Out of date';
  return shown.run.failed ? 'Failed' : 'Done';
}

const STATE_LOOK: Record<BlockState, { className: string; icon: ReactNode }> = {
  'Out of date': { className: 'bg-warn-bg text-warn', icon: <AlertTriangle aria-hidden="true" size={11} /> },
  'Needs a file': { className: 'bg-warn-bg text-warn', icon: <FileQuestion aria-hidden="true" size={11} /> },
  'Needs data': { className: 'bg-warn-bg text-warn', icon: <AlertTriangle aria-hidden="true" size={11} /> },
  'Needs a value': { className: 'bg-warn-bg text-warn', icon: <AlertTriangle aria-hidden="true" size={11} /> },
  Running: { className: 'bg-tint text-deep', icon: <Loader aria-hidden="true" size={11} className="animate-spin" /> },
  Done: { className: 'bg-ok-bg text-ok', icon: <Check aria-hidden="true" size={11} strokeWidth={3} /> },
  Failed: { className: 'bg-bad-bg text-bad', icon: <CircleAlert aria-hidden="true" size={11} /> },
  Waiting: { className: 'bg-warn-bg text-warn', icon: <Ellipsis aria-hidden="true" size={11} /> },
  'Not joined': { className: 'bg-bad-bg text-bad', icon: <CircleAlert aria-hidden="true" size={11} /> },
};

// While a test runs once for each node, `progress` says which node the block is on.
function State({ state, progress }: { state: BlockState; progress?: string }) {
  const { className, icon } = STATE_LOOK[state];
  return (
    <span className={`mt-0.5 inline-flex h-[18px] items-center gap-1 rounded-[9px] px-1.5 text-[10px] leading-[18px] font-semibold whitespace-nowrap ${className}`}>
      {icon}
      {progress ? (
        <span>
          <span className="sr-only">{state}, </span>
          {progress}
        </span>
      ) : (
        state
      )}
    </span>
  );
}

const handleStyle = '!size-3 !border !border-solid !border-field !bg-white';

// Ports sit at even intervals along an edge.
function Ports({ type, names }: { type: 'source' | 'target'; names: string[] }) {
  const position = type === 'source' ? Position.Bottom : Position.Top;
  return names.map((name, index) => <Handle key={name} id={name} type={type} position={position} className={handleStyle} style={{ left: at(index, names.length) }} />);
}

const at = (index: number, count: number) => `${((index + 1) / (count + 1)) * 100}%`;

// The names of the ports, when there is more than one, in a row of their own inside the block, each
// under or over its port and 4 px from the title. The block grows by the row only then.
function PortNames({ names, side }: { names: string[]; side: 'top' | 'bottom' }) {
  if (names.length < 2) return null;
  return (
    <div aria-hidden="true" data-port-names={side} className={`pointer-events-none relative -mx-3 h-3 ${side === 'top' ? '-mt-1 mb-1' : 'mt-1 -mb-1'}`}>
      {names.map((name, index) => (
        <span key={name} className="absolute top-0 -translate-x-1/2 whitespace-nowrap text-[10px] leading-3 text-muted" style={{ left: at(index, names.length) }}>
          {name}
        </span>
      ))}
    </div>
  );
}

function Box({ width, selected, state, progress, name, sub, double = false, inputs = [], outputs = [], children }: { width: number; selected: boolean; state: BlockState | null; progress?: string; name: string; sub: string; double?: boolean; inputs?: string[]; outputs?: string[]; children: ReactNode }) {
  return (
    <div
      className={`relative box-border rounded-[10px] bg-white px-3 py-3 text-center font-sans ${double ? 'border-[3px] border-double' : 'border border-solid'} ${selected ? 'border-action shadow-[0_0_0_3px_rgba(0,150,136,.18)]' : double ? 'border-faint' : 'border-line'}`}
      style={{ width }}
    >
      <PortNames names={inputs} side="top" />
      <div className="line-clamp-2 text-[13px] leading-[18px] font-semibold break-words text-ink">{name}</div>
      {/* What it is doing or what it lacks takes the place of the version, where no port is. */}
      {state ? <State state={state} progress={progress} /> : sub && <div className="truncate text-[11px] leading-4 text-muted">{sub}</div>}
      <PortNames names={outputs} side="bottom" />
      {children}
    </div>
  );
}

export function DataBlock({ data, selected }: NodeProps) {
  const node = { type: 'inputWorkflowNode', data } as unknown as InputNode;
  const more = node.data.moreFiles?.length ?? 0;
  const own = needsFile(node) ? '' : isExample(node.data.label) ? 'From BioChef' : 'Typed here';
  const sub = more > 0 ? `${more + 1} files, one per node` : node.data.fileName ?? own;
  return (
    <Box width={blockWidth([], [])} selected={selected} state={stateOf(node)} name={node.data.label} sub={sub}>
      <Ports type="source" names={['out']} />
    </Box>
  );
}

export function StepBlock({ id, data, selected }: NodeProps) {
  const node = { id, type: 'workflowNode', data } as unknown as ToolNode;
  const nodes = useNodes();
  const edges = useEdges();
  const tool = workflowRules.toolOf(node.data.label);
  const inputs = tool?.io?.inputs ?? [];
  const outputs = tool?.io?.outputs ?? [];
  const state = stateOf(node, asCanvas(nodes, edges), useContext(OldResults));
  const progress = state === 'Running' ? (node.data as Shown).progress : undefined;
  return (
    <Box width={blockWidth(inputs, outputs)} selected={selected} state={state} progress={progress} name={node.data.label} sub={node.data.version ?? ''} inputs={inputs.map((port) => port.name)} outputs={outputs.map((port) => port.name)}>
      <Ports type="target" names={inputs.map((port) => port.name)} />
      <Ports type="source" names={outputs.map((port) => port.name)} />
    </Box>
  );
}

// Joins what the nodes sent, here in the editor. It takes from one step and gives to none.
export function JoinBlock({ id, data, selected }: NodeProps) {
  const nodes = useNodes();
  const edges = useEdges();
  const old = useContext(OldResults);
  const { combined, running, step } = useMemo(() => joiningOf(asCanvas(nodes, edges), { id, data } as unknown as CombineNode), [nodes, edges, id, data]);
  // A block that joins says what the step it takes from says of its result.
  const state: BlockState | null = running ? 'Running' : !combined ? null : 'missing' in combined ? 'Waiting' : 'refused' in combined ? 'Not joined' : step && old.has(step.id) ? 'Out of date' : 'Done';
  return (
    <Box width={blockWidth([], [])} selected={selected} state={state} name={(data as CombineNode['data']).label} sub="Runs in your editor" double>
      <Ports type="target" names={['in']} />
    </Box>
  );
}

export const nodeTypes: NodeTypes = { inputWorkflowNode: DataBlock, workflowNode: StepBlock, combineNode: JoinBlock };
export const edgeTypes: EdgeTypes = { workflowEdge: WorkflowEdge };
