import { workflows, type Bounds } from './graph';
import type { Canvas, Position } from './types';

export const GAP = 16;
type Way = 'right' | 'left' | 'down' | 'up';

const meet = (a: Bounds, b: Bounds) => a.x < b.x + b.width + GAP - 0.5 && b.x < a.x + a.width + GAP - 0.5 && a.y < b.y + b.height + GAP - 0.5 && b.y < a.y + a.height + GAP - 0.5;
const clearOf = (still: Bounds, box: Bounds, way: Way): Bounds =>
  way === 'right' ? { ...box, x: still.x + still.width + GAP } : way === 'left' ? { ...box, x: still.x - box.width - GAP } : way === 'down' ? { ...box, y: still.y + still.height + GAP } : { ...box, y: still.y - box.height - GAP };
const far = (a: Bounds, b: Bounds) => Math.hypot(a.x - b.x, a.y - b.y);

// The nearest place where a box meets none of the others.
function nearestFree(box: Bounds, others: Bounds[]): Bounds {
  const xs = [box.x, ...others.flatMap((other) => [other.x + other.width + GAP, other.x - box.width - GAP])];
  const ys = [box.y, ...others.flatMap((other) => [other.y + other.height + GAP, other.y - box.height - GAP])];
  let best: Bounds | null = null;
  for (const x of xs) for (const y of ys) {
    const place = { ...box, x, y };
    if ((!best || far(place, box) < far(best, box)) && !others.some((other) => meet(place, other))) best = place;
  }
  return best!;
}

// How far each workflow moves, as a whole, so that no two boxes meet. The one with the block
// `held` stays, and what it runs into goes away from it by the least it takes, and so on.
export function keepApart(canvas: Canvas, boxOf: (members: string[]) => Bounds, held: string | null): Map<string, Position> {
  const all = workflows(canvas).map((members) => ({ members, from: boxOf(members), box: boxOf(members), way: null as Way | null, set: false }));
  const first = all.find((each) => held !== null && each.members.includes(held));
  for (const start of first ? [first, ...all.filter((each) => each !== first)] : all) {
    if (start.set) continue;
    start.set = true;
    const queue = [start];
    while (queue.length > 0) {
      const still = queue.shift()!;
      for (const next of all) {
        if (next.set || !meet(still.box, next.box)) continue;
        const ways: Way[] = ['right', 'left', 'down', 'up'];
        const way = still.way ?? ways.sort((a, b) => far(clearOf(still.box, next.box, a), next.box) - far(clearOf(still.box, next.box, b), next.box))[0];
        const others = all.filter((each) => each.set).map((each) => each.box);
        const place = clearOf(still.box, next.box, way);
        Object.assign(next, { way, set: true, box: others.some((other) => meet(place, other)) ? nearestFree(next.box, others) : place });
        queue.push(next);
      }
    }
  }
  const moved = new Map<string, Position>();
  for (const { members, from, box } of all) if (from.x !== box.x || from.y !== box.y) for (const id of members) moved.set(id, { x: box.x - from.x, y: box.y - from.y });
  return moved;
}

// How high and how low the lines of a workflow go. A line that leaves a block level with the step
// it feeds, or under it, goes down and comes back over the top of the step.
const DOT = 6;
export function linesSpan(canvas: Canvas, members: string[], size: { width: number; height: number }): { top: number; bottom: number } {
  let top = Infinity;
  let bottom = -Infinity;
  for (const edge of canvas.edges) {
    if (!members.includes(edge.target)) continue;
    const source = canvas.nodes.find((node) => node.id === edge.source);
    const target = canvas.nodes.find((node) => node.id === edge.target);
    if (!source || !target) continue;
    const from = source.position.y + (source.measured?.height || size.height) + DOT;
    const to = target.position.y - DOT;
    if (to >= from) continue;
    const bend = 6.25 * Math.sqrt(from - to);
    for (let step = 0; step <= 20; step += 1) {
      const t = step / 20;
      const y = (1 - t) ** 3 * from + 3 * (1 - t) ** 2 * t * (from + bend) + 3 * (1 - t) * t ** 2 * (to - bend) + t ** 3 * to;
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
  }
  return { top, bottom };
}
