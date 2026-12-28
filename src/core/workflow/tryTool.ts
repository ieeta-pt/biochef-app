import { workflows } from './graph';
import { nameOf, type Names } from './names';
import type { Canvas, ToolPort } from './types';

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
