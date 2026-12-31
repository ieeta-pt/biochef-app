import { filesOf, type TestWith } from './nodeFiles';
import type { Canvas, InputNode } from './types';

// What the data of a test can add up to before the page may run out of room. Measured in Chrome,
// on a computer with 8 GB, with a step that gives back as much as it reads: 200 MB ran, and at 250 MB
// the page closed. A step that gives back little ran with 500 MB.
export const ROOM = 200 * 1000 * 1000;
// A text longer than 536 870 888 letters does not fit in one value in Chrome, and comes out empty.
export const FILE_LIMIT = 500 * 1000 * 1000;

const lengthOf = (value: unknown): number => {
  const { data } = (value ?? {}) as { data?: unknown };
  return typeof data === 'string' || data instanceof Uint8Array ? data.length : 0;
};

// About how much a test of these blocks reads at a time. With a file for each node, one node runs
// after the other, so what counts is the node with the most.
export function goingIn(canvas: Canvas, members: string[], testWith: TestWith | undefined): number {
  const blocks = canvas.nodes.filter((node): node is InputNode => node.type === 'inputWorkflowNode' && members.includes(node.id));
  const files = testWith === 'files' ? blocks.map(filesOf) : [];
  const count = Math.max(0, ...files.map((list) => list.length));
  const sum = (sizes: number[]) => sizes.reduce((total, size) => total + size, 0);
  if (count === 0) return sum(blocks.map((block) => lengthOf(block.data.outputs?.out)));
  return Math.max(...Array.from({ length: count }, (_, index) => sum(files.map((list) => lengthOf(list[index]?.out)))));
}
