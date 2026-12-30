import { connectionFits, eitherOf, typesGiven } from './connections';
import { lacksOf, needsFile } from './parameters';
import type { Canvas, CanvasNode, Rules } from './types';

// The three things a block can lack, as the block and the box of its workflow say them.
export type LackKind = 'Needs data' | 'Needs a value' | 'Needs a file';

export interface WorkflowLack {
  node: string;
  kind: LackKind;
  text: string;
}

const nameOf = (node: CanvasNode) => (node.type === 'inputWorkflowNode' && node.data.fileName) || node.data.label;

// Why a workflow cannot run yet, one line for each thing a block lacks, in the order the blocks run.
// The panel lists them, and the play says the first.
export function workflowLacks(canvas: Canvas, members: string[], rules: Rules): WorkflowLack[] {
  const nodeOf = (id: string) => canvas.nodes.find((node) => node.id === id);
  const lacks: WorkflowLack[] = [];
  for (const id of members) {
    const node = nodeOf(id);
    if (!node) continue;
    if (needsFile(node)) lacks.push({ node: id, kind: 'Needs a file', text: `${node.data.label} needs a file.` });
    if (node.type !== 'workflowNode') continue;
    const tool = rules.toolOf(node.data.label);
    if (!tool) {
      lacks.push({ node: id, kind: 'Needs data', text: `${node.data.label} is not loaded.` });
      continue;
    }
    const inputs = tool.io?.inputs ?? [];
    for (const input of inputs) {
      const edge = canvas.edges.find((candidate) => candidate.target === id && candidate.targetHandle === input.name);
      const source = edge && nodeOf(edge.source);
      if (!edge || !source) {
        lacks.push({ node: id, kind: 'Needs data', text: inputs.length > 1 ? `${node.data.label} has nothing in ${input.name}.` : `${node.data.label} has nothing to read.` });
        continue;
      }
      // A block still waiting for its file says so itself.
      if (needsFile(source) || connectionFits(source, edge.sourceHandle, node, input.name, rules)) continue;
      const gives = typesGiven(source, rules, edge.sourceHandle);
      const what = gives.length > 0 ? `${nameOf(source)} gives ${gives[0]}` : `${nameOf(source)} gives nothing it can read`;
      lacks.push({ node: id, kind: 'Needs data', text: `${node.data.label} takes ${eitherOf(input.types)}, and ${what}.` });
    }
    for (const lack of lacksOf(tool, node.data.paramValues)) lacks.push({ node: id, kind: 'Needs a value', text: `${node.data.label} needs a value for ${lack.parameter}.` });
  }
  return lacks;
}
