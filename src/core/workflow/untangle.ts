import { after } from './connections';
import type { Notice } from './notices';
import type { Canvas, CanvasEdge, CanvasNode } from './types';

const nameOf = (node: CanvasNode | undefined) => (node?.type === 'inputWorkflowNode' && node.data.fileName) || node?.data.label || 'a block';

// What a file, a draft or a template brings that the canvas would not let anyone make. Two lines
// in the same input keep the last, which is the one that ran. A line that closes a loop stays out,
// taken in the order the lines are in the file.
export function untangle(canvas: Canvas): { edges: CanvasEdge[]; notices: Notice[] } {
  const nodeOf = (id: string) => canvas.nodes.find((node) => node.id === id);
  const notices: Notice[] = [];
  const input = (edge: CanvasEdge) => `${edge.target}\n${edge.targetHandle ?? ''}`;
  const last = new Map(canvas.edges.map((edge, index) => [input(edge), index]));
  const kept: CanvasEdge[] = [];
  canvas.edges.forEach((edge, index) => {
    const target = nodeOf(edge.target);
    if (last.get(input(edge)) !== index) {
      notices.push({ severity: 'warning', text: `${nameOf(target)} took two things in the same input. The line from ${nameOf(nodeOf(edge.source))} was left out.` });
      return;
    }
    if (after({ edges: kept }, edge.target).has(edge.source)) {
      notices.push({ severity: 'warning', text: `A line from ${nameOf(nodeOf(edge.source))} back to ${nameOf(target)} was left out, because it made a loop.` });
      return;
    }
    kept.push(edge);
  });
  return { edges: kept, notices };
}
