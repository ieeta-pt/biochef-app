import { connectionProblem } from './connections';
import { listed } from './notices';
import { needsFile } from './parameters';
import type { Canvas, CanvasNode, InputNode, NodeFile, Rules } from './types';

// What a test runs on: the data in each block, once, or each of the person's files as if it were
// one node of a study.
export type TestWith = 'example' | 'files';

// "Node A", "Node B", and after "Node Z", "Node 27".
export const nodeName = (index: number) => `Node ${index < 26 ? String.fromCharCode(65 + index) : index + 1}`;

const isInput = (node: CanvasNode): node is InputNode => node.type === 'inputWorkflowNode';

// The files of a data block, one for each node: the first is the one it always held. Data that did
// not come from a file, as an example or typed text, stands for no node, and the first file takes
// its place.
export function filesOf(node: InputNode): NodeFile[] {
  const { fileName, unzippedFrom, outputs, moreFiles = [] } = node.data;
  return [...(fileName && outputs?.out !== undefined ? [{ fileName, unzippedFrom, out: outputs.out }] : []), ...moreFiles];
}

// The data of a block that holds these files: the first where a data block keeps its file, so that
// a builder that knows only one still opens it, and the others apart.
export function holding(files: NodeFile[]): Pick<InputNode['data'], 'outputs' | 'fileName' | 'unzippedFrom' | 'moreFiles'> {
  const [first, ...more] = files;
  return { outputs: first ? { out: first.out } : {}, fileName: first?.fileName, unzippedFrom: first?.unzippedFrom, moreFiles: more.length > 0 ? more : undefined };
}

// What a test with the data in each block runs on: the file of each block, or the first of them
// when files were added for the nodes, or the block itself when it holds no file.
export function runsOn(blocks: InputNode[]): string {
  const each = blocks.map((block) => {
    const files = filesOf(block);
    if (files.length > 1) return `${files[0].fileName}, the first of its ${files.length} files`;
    return block.data.fileName ?? block.data.label;
  });
  return each.length === 0 ? 'Runs once, on the data in each block.' : `Runs once, on ${listed(each)}.`;
}

const dataBlocks = (canvas: Canvas, members: string[]) => canvas.nodes.filter((node): node is InputNode => isInput(node) && members.includes(node.id));

// What to call each data block of a workflow: its label, and when two have the same, also the input
// each goes into, which the canvas shows on the step.
export function calledIn(canvas: Canvas, members: string[]): Map<string, string> {
  const blocks = dataBlocks(canvas, members);
  return new Map(
    blocks.map((block) => {
      const { label } = block.data;
      const into = canvas.edges.find((edge) => edge.source === block.id)?.targetHandle;
      const shared = blocks.some((other) => other.id !== block.id && other.data.label === label);
      return [block.id, shared && into ? `${label}, for ${into}` : label];
    }),
  );
}

// Whether any data block of a workflow has a file. With none, a test runs once on what they hold.
export const hasFiles = (canvas: Canvas, members: string[]) => dataBlocks(canvas, members).some((block) => filesOf(block).length > 0);

export type Nodes = { count: number; pairs: string[][] } | { problem: string };

// How many nodes a workflow runs as, and the files of each, in the order of its data blocks. Every
// block needs as many files as the others, and when one has fewer it is named.
export function nodesOf(canvas: Canvas, members: string[]): Nodes {
  const blocks = dataBlocks(canvas, members);
  const files = blocks.map(filesOf);
  const count = Math.max(0, ...files.map((list) => list.length));
  const called = calledIn(canvas, members);
  const lacks = blocks.flatMap((block, index) => {
    const missing = count - files[index].length;
    return missing > 0 ? [`${called.get(block.id)} needs ${missing} ${files[index].length > 0 ? 'more ' : ''}${missing === 1 ? 'file' : 'files'}`] : [];
  });
  if (lacks.length > 0) {
    return { problem: `Each data block needs one file for each node, and there ${count === 1 ? 'is 1 node' : `are ${count} nodes`}. ${listed(lacks)}.` };
  }
  const pairs = Array.from({ length: count }, (_, node) => files.map((list, block) => list[node].fileName ?? blocks[block].data.label));
  return { count, pairs };
}

// Why a file of a data block cannot run, said of the first step that does not take it, or null.
export function fileProblem(canvas: Canvas, block: InputNode, file: NodeFile, rules: Rules): string | null {
  const holder: InputNode = { ...block, data: { ...block.data, outputs: { out: file.out } } };
  if (needsFile(holder)) return 'It is empty.';
  for (const edge of canvas.edges) {
    if (edge.source !== block.id) continue;
    const step = canvas.nodes.find((node) => node.id === edge.target);
    const problem = connectionProblem(holder, edge.sourceHandle, step, edge.targetHandle, rules);
    if (problem) return problem;
  }
  return null;
}

// The first file that cannot run, with the node it stands for.
export function badFile(canvas: Canvas, members: string[], rules: Rules): { name: string; node: string; problem: string } | null {
  for (const block of dataBlocks(canvas, members)) {
    for (const [index, file] of filesOf(block).entries()) {
      const problem = fileProblem(canvas, block, file, rules);
      if (problem) return { name: file.fileName ?? block.data.label, node: nodeName(index), problem };
    }
  }
  return null;
}

// The canvas as one node sees it: each data block holds the file of that node.
export function asNode(canvas: Canvas, members: string[], index: number): Canvas {
  return {
    ...canvas,
    nodes: canvas.nodes.map((node) => {
      if (!isInput(node) || !members.includes(node.id)) return node;
      const file = filesOf(node)[index];
      return file ? { ...node, data: { ...node.data, ...holding([file]) } } : node;
    }),
  };
}
