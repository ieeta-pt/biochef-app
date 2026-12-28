import { Handle, Position } from '@xyflow/react';
import type { EdgeTypes, NodeProps, NodeTypes } from '@xyflow/react';
import { AlertTriangle, Check, CircleAlert, FileQuestion, Loader } from 'lucide-react';
import type { ReactNode } from 'react';
import { blockWidth } from '../../core/workflow/blockWidth';
import { lacksOf, needsFile } from '../../core/workflow/parameters';
import type { StepRun } from '../../core/workflow/run';
import { isExample } from '../../core/workflow/tryTool';
import type { CanvasNode, InputNode, ToolNode } from '../../core/workflow/types';
import { workflowRules } from '../../services/workflowRules';
import { WorkflowEdge } from './Edge';

export type BlockState = 'Needs a file' | 'Needs a value' | 'Running' | 'Done' | 'Failed';

type Shown = { isRunning?: boolean; run?: StepRun; progress?: string };

// What a block says of itself, in words, so that it reads without its colour.
export function stateOf(node: CanvasNode): BlockState | null {
  if (needsFile(node)) return 'Needs a file';
  if (node.type !== 'workflowNode') return null;
  const shown = node.data as ToolNode['data'] & Shown;
  if (shown.isRunning) return 'Running';
  if (shown.run) return shown.run.failed ? 'Failed' : 'Done';
  if (lacksOf(workflowRules.toolOf(node.data.label), node.data.paramValues).length > 0) return 'Needs a value';
  return null;
}

const STATE_LOOK: Record<BlockState, { className: string; icon: ReactNode }> = {
  'Needs a file': { className: 'bg-warn-bg text-warn', icon: <FileQuestion aria-hidden="true" size={11} /> },
  'Needs a value': { className: 'bg-warn-bg text-warn', icon: <AlertTriangle aria-hidden="true" size={11} /> },
  Running: { className: 'bg-tint text-deep', icon: <Loader aria-hidden="true" size={11} className="animate-spin" /> },
  Done: { className: 'bg-ok-bg text-ok', icon: <Check aria-hidden="true" size={11} strokeWidth={3} /> },
  Failed: { className: 'bg-bad-bg text-bad', icon: <CircleAlert aria-hidden="true" size={11} /> },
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

// Ports sit at even intervals along an edge, with their names when there is more than one.
function Ports({ type, names }: { type: 'source' | 'target'; names: string[] }) {
  const position = type === 'source' ? Position.Bottom : Position.Top;
  return names.map((name, index) => {
    const left = `${((index + 1) / (names.length + 1)) * 100}%`;
    return (
      <span key={name}>
        <Handle id={name} type={type} position={position} className={handleStyle} style={{ left }} />
        {names.length > 1 && (
          <span aria-hidden="true" className={`pointer-events-none absolute -translate-x-1/2 text-[8px] leading-[10px] text-muted ${type === 'source' ? 'bottom-1' : 'top-1'}`} style={{ left }}>
            {name}
          </span>
        )}
      </span>
    );
  });
}

function Box({ width, selected, state, progress, name, sub, children }: { width: number; selected: boolean; state: BlockState | null; progress?: string; name: string; sub: string; children: ReactNode }) {
  return (
    <div
      className={`relative box-border rounded-[10px] border border-solid bg-white px-3 py-3 text-center font-sans ${selected ? 'border-action shadow-[0_0_0_3px_rgba(0,150,136,.18)]' : 'border-line'}`}
      style={{ width }}
    >
      <div className="line-clamp-2 text-[13px] leading-[18px] font-semibold break-words text-ink">{name}</div>
      {/* What it is doing or what it lacks takes the place of the version, where no port is. */}
      {state ? <State state={state} progress={progress} /> : sub && <div className="truncate text-[11px] leading-4 text-muted">{sub}</div>}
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

export function StepBlock({ data, selected }: NodeProps) {
  const node = { type: 'workflowNode', data } as unknown as ToolNode;
  const tool = workflowRules.toolOf(node.data.label);
  const inputs = tool?.io?.inputs ?? [];
  const outputs = tool?.io?.outputs ?? [];
  const state = stateOf(node);
  const progress = state === 'Running' ? (node.data as Shown).progress : undefined;
  return (
    <Box width={blockWidth(inputs, outputs)} selected={selected} state={state} progress={progress} name={node.data.label} sub={node.data.version ?? ''}>
      <Ports type="target" names={inputs.map((port) => port.name)} />
      <Ports type="source" names={outputs.map((port) => port.name)} />
    </Box>
  );
}

export const nodeTypes: NodeTypes = { inputWorkflowNode: DataBlock, workflowNode: StepBlock };
export const edgeTypes: EdgeTypes = { workflowEdge: WorkflowEdge };
