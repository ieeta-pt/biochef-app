import { useKeyPress, useReactFlow, useStoreApi, ViewportPortal } from '@xyflow/react';
import { useRef, useState } from 'react';
import { linesSpan } from '../../core/workflow/apart';
import { BLOCK_HEIGHT, BLOCK_WIDTH, boundsOf, workflows } from '../../core/workflow/graph';
import { workflowLacks } from '../../core/workflow/lacks';
import { nameOf, rename, type Names } from '../../core/workflow/names';
import { triedStep } from '../../core/workflow/tryTool';
import type { Canvas } from '../../core/workflow/types';
import type { Box } from '../../core/workflow/viewport';
import { workflowRules } from '../../services/workflowRules';
import { focusRing } from '../../ui/focus';
import { useNarrow } from '../../ui/screen';

const PAD = 24;
const HEAD = 52;
// On a phone the play button is 56 px, 44 px on screen at the zoom of 0.8 the canvas opens with.
const PHONE_HEAD = 84;
// The play button and the words beside it, which are wider than the frame of a single block.
const LEAST = 204;
const PHONE_LEAST = 232;
const INSET = 10;
// Room at the foot of a try for the button that takes it into another workflow. On a phone the
// button is 56 px, 44 px on screen, as the play button is.
const FOOT = 40;
const PHONE_FOOT = 64;

// The box a frame draws around the blocks of its workflow, with room for its head.
export const frameAround = (bounds: Box, phone: boolean): Box => {
  const head = phone ? PHONE_HEAD : HEAD;
  const width = Math.max(bounds.width + PAD * 2, phone ? PHONE_LEAST : LEAST);
  return { x: bounds.x + (bounds.width - width) / 2, y: bounds.y - head, width, height: bounds.height + head + PAD };
};

// The box of a workflow: its frame, with room for its lines above and under the blocks, and for
// the button at the foot of a try that can join another workflow.
export function boxOf(canvas: Canvas, members: string[], phone: boolean, joins = false): Box {
  // Only the blocks and lines of this workflow, so that the lines of a large canvas are not looked through for each box.
  const inside = new Set(members);
  const own = { nodes: canvas.nodes.filter((node) => inside.has(node.id)), edges: canvas.edges.filter((edge) => inside.has(edge.target)) };
  const bounds = boundsOf(own.nodes);
  const lines = linesSpan(own, members, { width: BLOCK_WIDTH, height: BLOCK_HEIGHT });
  // The span is worked out from 21 points of the curve, which can miss its top by a fraction of a pixel.
  const top = Math.min(bounds.y, lines.top - 1);
  const bottom = Math.max(bounds.y + bounds.height, lines.bottom + 1);
  const frame = frameAround({ ...bounds, y: top, height: bottom - top }, phone);
  return joins ? { ...frame, height: frame.height + (phone ? PHONE_FOOT : FOOT) } : frame;
}

type At = { x: number; y: number };

interface FramesProps {
  canvas: Canvas;
  names: Names;
  setNames: (names: Names) => void;
  run: (members: string[]) => void;
  stop: () => void;
  running: string[] | null;
  // Whether a tried step has a place in another workflow, and what asks where it goes.
  canJoin: (step: string) => boolean;
  join: (step: string) => void;
  // Moves the blocks of a workflow by so much from where they were, and null when it is let go of.
  moveBy: (members: string[], start: Map<string, At> | null, dx: number, dy: number) => void;
}

// A frame around each workflow, with its name, which changes there, and a play button when it has
// steps. Under the name it says that it runs here, or the first thing it lacks.
export function Frames({ canvas, names, setNames, run, stop, running, canJoin, join, moveBy }: FramesProps) {
  const phone = useNarrow();
  const { getZoom } = useReactFlow();
  const store = useStoreApi();
  // The box takes the workflow with it. A finger takes it only by its head, so that the rest of the
  // box still moves the canvas, or a phone would have nowhere left to move it from.
  const held = useRef<{ pointer: number; x: number; y: number; start: Map<string, At>; moved: boolean } | null>(null);
  // With Shift down the box lets the pointer through to the canvas, which chooses the blocks it goes around.
  const choosing = useKeyPress('Shift');
  const letGo = (members: string[]) => {
    if (held.current?.moved) moveBy(members, null, 0, 0);
    held.current = null;
  };
  // Only the finger that took the box moves it.
  const drag = (members: string[], byHead: boolean) => ({
    onPointerDown: (event: React.PointerEvent) => {
      // React Flow's `nopan` also stops a finger from moving the canvas, so it is only there when the box takes it.
      event.currentTarget.classList.toggle('nopan', event.pointerType !== 'touch' || byHead);
      if (held.current && held.current.pointer !== event.pointerId) return;
      if (event.button !== 0 || event.shiftKey || (event.pointerType === 'touch' && !byHead) || (event.target as HTMLElement).closest('button, input')) return;
      held.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, moved: false, start: new Map(canvas.nodes.filter((node) => members.includes(node.id)).map((node) => [node.id, node.position])) };
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    onPointerMove: (event: React.PointerEvent) => {
      const at = held.current;
      if (at?.pointer !== event.pointerId) return;
      // The button came up where the page does not hear of it, as over the menu of a right click.
      if (event.buttons === 0) return letGo(members);
      const [dx, dy] = [event.clientX - at.x, event.clientY - at.y];
      if (!at.moved && Math.hypot(dx, dy) < 4) return;
      at.moved = true;
      moveBy(members, at.start, dx / getZoom(), dy / getZoom());
    },
    onPointerUp: (event: React.PointerEvent) => {
      if (held.current?.pointer !== event.pointerId) return;
      if (!held.current.moved) store.getState().unselectNodesAndEdges();
      letGo(members);
    },
    // The phone took the touch for itself, as when its notices come down.
    onPointerCancel: (event: React.PointerEvent) => {
      if (held.current?.pointer === event.pointerId) letGo(members);
    },
  });
  return (
    <ViewportPortal>
      {workflows(canvas).map((members) => {
        const nodes = canvas.nodes.filter((node) => members.includes(node.id));
        const runs = nodes.some((node) => node.type === 'workflowNode');
        const lack = runs ? workflowLacks(canvas, members, workflowRules)[0] : undefined;
        const name = nameOf(canvas, members, names);
        const tried = triedStep(canvas, members, names);
        const joins = tried !== null && canJoin(tried);
        const foot = phone ? PHONE_FOOT : FOOT;
        const frame = boxOf(canvas, members, phone, joins);
        const isRunning = running?.includes(members[0]) ?? false;
        return (
          <div key={members[0]}>
            {/* Under the lines and the blocks, so that a line can still be clicked. */}
            <div
              data-box={name}
              {...drag(members, false)}
              className={`${choosing ? 'pointer-events-none' : 'pointer-events-auto'} absolute box-border cursor-grab rounded-xl border border-solid border-ink/14 active:cursor-grabbing`}
              style={{ left: frame.x, top: frame.y, width: frame.width, height: frame.height, zIndex: -1 }}
            />
            {joins && (
              <button
                type="button"
                onClick={() => join(tried)}
                className={`pointer-events-auto absolute m-0 box-border min-h-8 cursor-pointer rounded-lg border border-solid border-line bg-white px-3 font-sans text-[13px] leading-[18px] font-medium text-ink hover:bg-hover narrow:min-h-14 narrow:rounded-xl narrow:text-base ${focusRing}`}
                style={{ left: frame.x + PAD, top: frame.y + frame.height - foot - 4, width: frame.width - PAD * 2 }}
              >
                Add to workflow
              </button>
            )}
            <div
              data-box-head={name}
              {...drag(members, true)}
              className="pointer-events-auto absolute flex cursor-grab touch-none items-center gap-2 whitespace-nowrap active:cursor-grabbing"
              style={{ left: frame.x + INSET, top: frame.y + INSET, width: frame.width - INSET * 2 }}
            >
              {runs && isRunning && (
                <button
                  type="button"
                  aria-label={`Stop ${name}`}
                  title={`Stop ${name}`}
                  onClick={stop}
                  className={`m-0 inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-[7px] narrow:size-14 narrow:rounded-xl border-0 bg-bad p-0 text-white hover:opacity-90 ${focusRing}`}
                >
                  <svg aria-hidden="true" width="10" height="10" viewBox="0 0 10 10">
                    <rect width="10" height="10" rx="1.5" fill="currentColor" />
                  </svg>
                </button>
              )}
              {runs && !isRunning && (
                <button
                  type="button"
                  aria-label={`Run ${name} here`}
                  title={`Run ${name} here`}
                  onClick={() => run(members)}
                  className={`m-0 inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-[7px] narrow:size-14 narrow:rounded-xl border-0 bg-action p-0 text-white hover:bg-action-dark ${focusRing}`}
                >
                  <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12">
                    <path d="M3 1.8v8.4L10 6z" fill="currentColor" />
                  </svg>
                </button>
              )}
              <span className="flex min-w-0 flex-col">
                <Name name={name} save={(next) => setNames(rename(canvas, members, names, next))} />
                {runs && (
                  <span className={`text-xs leading-4 ${lack && !isRunning ? 'font-semibold text-warn' : 'text-muted'}`}>
                    {isRunning ? 'Running. Stop ends it now.' : lack ? lack.kind : 'Runs here, in your browser'}
                  </span>
                )}
              </span>
            </div>
          </div>
        );
      })}
    </ViewportPortal>
  );
}

// The most letters a name takes when it is typed. A longer one that is already there stays.
export const NAME_LIMIT = 80;

export function Name({ name, save }: { name: string; save: (name: string) => void }) {
  const [editing, setEditing] = useState<string | null>(null);
  // Escape leaves the name as it was, even if the field then loses its focus.
  const kept = useRef(false);
  if (editing === null) {
    return (
      <button
        type="button"
        title={name}
        aria-label={`${name}. Rename it`}
        onClick={() => {
          kept.current = false;
          setEditing(name);
        }}
        className={`m-0 max-w-full cursor-text truncate rounded border-0 bg-transparent p-0 text-left font-sans text-[13px] leading-[18px] font-semibold text-ink hover:underline ${focusRing}`}
      >
        {name}
      </button>
    );
  }
  const done = () => {
    if (!kept.current) save(editing);
    setEditing(null);
  };
  return (
    <input
      aria-label="Name of the workflow"
      autoFocus
      value={editing}
      maxLength={NAME_LIMIT}
      onChange={(event) => setEditing(event.target.value)}
      onBlur={done}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Enter') done();
        if (event.key === 'Escape') {
          kept.current = true;
          setEditing(null);
        }
      }}
      className={`nodrag nopan box-border w-56 rounded border border-solid border-action bg-white px-1.5 py-0.5 font-sans text-[13px] leading-[18px] font-semibold text-ink ${focusRing}`}
    />
  );
}
