import { ViewportPortal } from '@xyflow/react';
import { useRef, useState } from 'react';
import { boundsOf, workflows } from '../../core/workflow/graph';
import { nameOf, rename, type Names } from '../../core/workflow/names';
import type { Canvas } from '../../core/workflow/types';
import type { Box } from '../../core/workflow/viewport';
import { toolHasNoInputs } from '../../services/registry/catalog';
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

// The box a frame draws around the blocks of its workflow, with room for its head.
export const frameAround = (bounds: Box, phone: boolean): Box => {
  const head = phone ? PHONE_HEAD : HEAD;
  const width = Math.max(bounds.width + PAD * 2, phone ? PHONE_LEAST : LEAST);
  return { x: bounds.x + (bounds.width - width) / 2, y: bounds.y - head, width, height: bounds.height + head + PAD };
};

interface FramesProps {
  canvas: Canvas;
  names: Names;
  setNames: (names: Names) => void;
  run: (members: string[]) => void;
}

// A frame around each workflow, with its name, which changes there, and a play button when it can run here.
export function Frames({ canvas, names, setNames, run }: FramesProps) {
  const phone = useNarrow();
  return (
    <ViewportPortal>
      {workflows(canvas).map((members) => {
        const nodes = canvas.nodes.filter((node) => members.includes(node.id));
        const bounds = boundsOf(nodes);
        const runs =
          nodes.some((node) => node.type === 'workflowNode') &&
          nodes.some((node) => node.type === 'inputWorkflowNode' || (node.type === 'workflowNode' && toolHasNoInputs(node.data.label)));
        const name = nameOf(canvas, members, names);
        const frame = frameAround(bounds, phone);
        return (
          <div key={members[0]}>
            <div
              className="pointer-events-none absolute box-border rounded-xl border border-solid border-ink/14"
              style={{ left: frame.x, top: frame.y, width: frame.width, height: frame.height }}
            />
            <div className="pointer-events-auto absolute flex items-center gap-2 whitespace-nowrap" style={{ left: frame.x + INSET, top: frame.y + INSET, maxWidth: frame.width - INSET * 2 }}>
              {runs && (
                <button
                  type="button"
                  aria-label={`Run ${name} here`}
                  title={`Run ${name} here`}
                  onClick={() => run(members)}
                  className={`m-0 inline-flex size-7 cursor-pointer items-center justify-center rounded-[7px] narrow:size-14 narrow:rounded-xl border-0 bg-action p-0 text-white hover:bg-action-dark ${focusRing}`}
                >
                  <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12">
                    <path d="M3 1.8v8.4L10 6z" fill="currentColor" />
                  </svg>
                </button>
              )}
              <span className="flex min-w-0 flex-col">
                <Name name={name} save={(next) => setNames(rename(canvas, members, names, next))} />
                {runs && <span className="text-xs leading-4 text-muted">Runs here, in your browser</span>}
              </span>
            </div>
          </div>
        );
      })}
    </ViewportPortal>
  );
}

function Name({ name, save }: { name: string; save: (name: string) => void }) {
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
      maxLength={200}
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
