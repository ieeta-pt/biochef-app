import { listed } from './notices';
import { needsFile } from './parameters';
import type { Canvas, CanvasNode, InputNode, NodeFile } from './types';

// What a test runs on: the data in each block, once, or each of the person's files as if it were
// one node of a study.
export type TestWith = 'example' | 'files';

// "Node A", "Node B", and after "Node Z", "Node 27".
export const nodeName = (index: number) => `Node ${index < 26 ? String.fromCharCode(65 + index) : index + 1}`;

const isInput = (node: CanvasNode): node is InputNode => node.type === 'inputWorkflowNode';

// The files of a data block, one for each node: the first is the one it always held.
export function filesOf(node: InputNode): NodeFile[] {
  const first = node.data.outputs?.out;
  return [...(needsFile(node) ? [] : [{ ...(node.data.fileName ? { fileName: node.data.fileName } : {}), out: first }]), ...(node.data.moreFiles ?? [])];
}

// The data of a block that holds these files: the first where a data block keeps its file, so that
// a builder that knows only one still opens it, and the others apart.
export function holding(files: NodeFile[]): Pick<InputNode['data'], 'outputs' | 'fileName' | 'moreFiles'> {
  const [first, ...more] = files;
  return { outputs: first ? { out: first.out } : {}, fileName: first?.fileName, moreFiles: more.length > 0 ? more : undefined };
}

const dataBlocks = (canvas: Canvas, members: string[]) => canvas.nodes.filter((node): node is InputNode => isInput(node) && members.includes(node.id));

export type Nodes = { count: number; pairs: string[][] } | { problem: string };

const fileWord = (count: number) => (count === 1 ? 'file' : 'files');

// How many nodes a workflow runs as, and the files of each, in the order of its data blocks. Every
// block needs as many files as the others, and when one has fewer it is named.
export function nodesOf(canvas: Canvas, members: string[]): Nodes {
  const blocks = dataBlocks(canvas, members);
  const files = blocks.map(filesOf);
  const count = Math.max(0, ...files.map((list) => list.length));
  const short = blocks.filter((_, index) => files[index].length < count);
  if (short.length > 0) {
    const lacks = short.map((block) => {
      const missing = count - filesOf(block).length;
      return `${block.data.label} needs ${missing} more ${fileWord(missing)}`;
    });
    return { problem: `Each data block needs one file for each node, and there are ${count} nodes. ${listed(lacks)}.` };
  }
  const pairs = Array.from({ length: count }, (_, node) => files.map((list, block) => list[node].fileName ?? `${blocks[block].data.label}, typed here`));
  return { count, pairs };
}

// The canvas as one node sees it: each data block holds the file of that node.
export function asNode(canvas: Canvas, members: string[], index: number): Canvas {
  return {
    ...canvas,
    nodes: canvas.nodes.map((node) => {
      if (!isInput(node) || !members.includes(node.id)) return node;
      const file = filesOf(node)[index];
      return file ? { ...node, data: { ...node.data, outputs: { out: file.out }, fileName: file.fileName, moreFiles: undefined } } : node;
    }),
  };
}
