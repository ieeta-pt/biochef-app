import { workflowFits } from './connections';
import { lacksOf, needsFile } from './parameters';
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

export type Invocations = { invocations: ToolInvocation[] } | { reason: string };

// A flag that ends in "=" takes its value in the same word, as --format= in lastz.
export function parameterArguments(flag: string | undefined, value: string): string[] {
  if (!flag) return [value];
  return flag.endsWith('=') ? [flag + value] : [flag, value];
}

// What runTools runs for one workflow, in its order, or why it cannot run.
export function invocationsOf(canvas: Canvas, members: string[], rules: Rules): Invocations {
  if (!workflowFits(canvas, members, rules)) return { reason: 'Please fix the workflow connections before running' };

  const nodeOf = (id: string) => canvas.nodes.find((node) => node.id === id);
  const invocations: ToolInvocation[] = [];
  for (const id of members) {
    const node = nodeOf(id);
    if (!node) throw new Error('invalid node when trying to run workflow');
    if (node.type !== 'workflowNode') continue;
    const tool = rules.toolOf(node.data.label);
    if (!tool) return { reason: `Cannot run workflow because tool "${node.data.label}" is not loaded` };
    const lack = lacksOf(tool, node.data.paramValues)[0];
    if (lack) return { reason: `${node.data.label} needs a value for ${lack.parameter}.` };

    const inputs: Record<string, ToolInvocationInput> = {};
    for (const edge of canvas.edges) {
      if (edge.target !== id) continue;
      const source = nodeOf(edge.source)!;
      if (needsFile(source)) return { reason: `${source.data.label} needs a file.` };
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
