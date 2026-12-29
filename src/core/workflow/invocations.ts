import { workflowLacks } from './lacks';
import type { Canvas, Rules } from './types';

export interface ToolInvocationInput {
  mode: 'text' | 'output';
  value: unknown;
}

export interface ToolInvocation {
  toolName: string;
  uniqueId: string;
  toolArguments: string[];
  inputs: Record<string, ToolInvocationInput>;
}

// Why it cannot run says the step it is about, when it is about one.
export type Invocations = { invocations: ToolInvocation[] } | { reason: string; step?: string };

// A flag that ends in "=" takes its value in the same word, as --format= in lastz.
export function parameterArguments(flag: string | undefined, value: string): string[] {
  if (!flag) return [value];
  return flag.endsWith('=') ? [flag + value] : [flag, value];
}

// What runTools runs for one workflow, in its order, or why it cannot run: the first thing the
// panel says it lacks.
export function invocationsOf(canvas: Canvas, members: string[], rules: Rules): Invocations {
  const lack = workflowLacks(canvas, members, rules)[0];
  if (lack) return { reason: lack.text, step: lack.node };

  const nodeOf = (id: string) => canvas.nodes.find((node) => node.id === id);
  const invocations: ToolInvocation[] = [];
  for (const id of members) {
    const node = nodeOf(id);
    if (!node) throw new Error('invalid node when trying to run workflow');
    if (node.type !== 'workflowNode') continue;
    const tool = rules.toolOf(node.data.label)!;

    const inputs: Record<string, ToolInvocationInput> = {};
    for (const edge of canvas.edges) {
      if (edge.target !== id) continue;
      const source = nodeOf(edge.source)!;
      inputs[String(edge.targetHandle)] = source.type === 'inputWorkflowNode'
        ? { mode: 'text', value: source.data.outputs?.out }
        : { mode: 'output', value: [edge.source, edge.sourceHandle] };
    }

    const toolArguments: string[] = [];
    for (const parameter of tool.parameters ?? []) {
      const chosen = node.data.paramValues?.[parameter.name];
      if (!chosen?.enabled) continue;
      if (parameter.type === 'flag') toolArguments.push(parameter.flag as string);
      else if (chosen.value !== undefined && chosen.value !== null && chosen.value !== '') {
        toolArguments.push(...parameterArguments(parameter.flag, chosen.value as string));
      }
    }

    invocations.push({ toolName: node.data.label, uniqueId: node.id, toolArguments, inputs });
  }

  if (invocations.length === 0) return { reason: 'Cannot run workflow with no tools' };
  return { invocations };
}
