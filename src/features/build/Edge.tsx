import { BaseEdge, EdgeLabelRenderer, getBezierPath, useReactFlow } from '@xyflow/react';
import type { EdgeProps } from '@xyflow/react';
import { connectionFits, typeOnEdge } from '../../core/workflow/connections';
import type { CanvasNode } from '../../core/workflow/types';
import { workflowRules } from '../../services/workflowRules';
import { typeColours } from '../../ui/typeColours';

// A dashed line in the colour of the type it carries, with the type on it. A connection that no
// longer fits is a red line that says so. Once clicked it is thicker, and Backspace takes it away.
export function WorkflowEdge({ id, selected, source, sourceHandleId, target, targetHandleId, sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition }: EdgeProps) {
  const { getNode } = useReactFlow();
  const from = getNode(source) as unknown as CanvasNode | undefined;
  const to = getNode(target) as unknown as CanvasNode | undefined;
  const [path, labelX, labelY] = getBezierPath({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition });
  const fits = connectionFits(from, sourceHandleId, to, targetHandleId, workflowRules);
  const type = fits && from && to ? typeOnEdge(from, sourceHandleId, to, targetHandleId, workflowRules) : undefined;
  const colour = fits ? `var(--color-${typeColours(type ?? '').line})` : 'var(--color-bad)';
  const running = Boolean((from as { data?: { isRunning?: boolean } } | undefined)?.data?.isRunning);
  const label = fits ? type : 'Does not fit';
  return (
    <>
      <BaseEdge id={id} path={path} markerEnd={`url(#arrow-${id})`} style={{ stroke: colour, strokeDasharray: fits && !selected ? '4 2' : undefined, strokeWidth: selected ? 3 : fits ? 1.2 : 2 }} />
      <svg aria-hidden="true" className="absolute">
        <defs>
          <marker id={`arrow-${id}`} markerWidth="20" markerHeight="20" viewBox="-10 -10 20 20" markerUnits="userSpaceOnUse" orient="auto-start-reverse">
            <polyline points="-5,-4 0,0 -5,4 -5,-4" style={{ stroke: colour, fill: colour, strokeWidth: 1 }} />
          </marker>
        </defs>
      </svg>
      {running && (
        <circle r="2.5" fill={colour}>
          <animateMotion dur="1s" repeatCount="indefinite" path={path} />
        </circle>
      )}
      {label && (
        <EdgeLabelRenderer>
          <span
            className="nodrag nopan pointer-events-none absolute rounded-full border border-solid bg-white px-1.5 font-sans text-[10px] leading-4 font-semibold"
            style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`, color: colour, borderColor: colour }}
          >
            {label}
          </span>
        </EdgeLabelRenderer>
      )}
    </>
  );
}
