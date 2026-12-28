import { workflows } from './graph';
import { nameOf, type Names } from './names';
import { needsFile } from './parameters';
import type { Canvas, Rules, ToolPort } from './types';

// A data block with an example is called after it, as "Example VCF", until a file or the words of
// the person take its place.
export const exampleName = (type: string) => `Example ${type}`;
export const isExample = (label: string) => label.startsWith('Example ');
export const ownName = (label: string) => (isExample(label) ? 'Input' : label);

// The data that a template comes with is an example too.
export function withExampleNames<T extends Canvas>(canvas: T, { detectTypes }: Pick<Rules, 'detectTypes'>): T {
  const nodes = canvas.nodes.map((node) => {
    if (node.type !== 'inputWorkflowNode' || node.data.label !== 'Input' || needsFile(node)) return node;
    const [type] = detectTypes(node.data.outputs?.out);
    return type ? { ...node, data: { ...node.data, label: exampleName(type) } } : node;
  });
  return { ...canvas, nodes };
}

export interface Example {
  input: string;
  type: string;
  text: string;
}

// What each input of a tool is tried with: the example of the first of its types that has one.
// Nothing when an input has no example, because the tool could not run.
export function examplesFor(inputs: ToolPort[], exampleOf: (type: string) => string): Example[] | null {
  const examples: Example[] = [];
  for (const input of inputs) {
    const type = input.types.find((candidate) => exampleOf(candidate) !== '');
    if (!type) return null;
    examples.push({ input: input.name, type, text: exampleOf(type) });
  }
  return examples;
}

export const tryName = (tool: string) => `Try ${tool}`;

// The step of an earlier try of this tool, so that trying it again opens that one.
export function earlierTry(canvas: Canvas, names: Names, tool: string): { step: string; members: string[] } | null {
  for (const members of workflows(canvas)) {
    if (nameOf(canvas, members, names) !== tryName(tool)) continue;
    const step = canvas.nodes.find((node) => members.includes(node.id) && node.type === 'workflowNode' && node.data.label === tool);
    if (step) return { step: step.id, members };
  }
  return null;
}
