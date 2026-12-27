import { invocationsOf, type ToolInvocation } from './invocations';
import { asNode, nodeName, nodesOf } from './nodeFiles';
import { stepRun, thrownRun, type StepRun } from './run';
import type { Canvas, Rules } from './types';

// What one step gave on one node of a test.
export interface NodeResult {
  name: string;
  // The files the node ran on, as the person reads them.
  files: string;
  outputs: Record<string, unknown>;
  run: StepRun;
}

export type RunOne = (invocations: ToolInvocation[], done: (id: string, outputs: Record<string, unknown> | undefined, messages: string[] | undefined) => void) => Promise<unknown>;

export interface EachNode {
  canvas: Canvas;
  members: string[];
  rules: Rules;
  // False runs the data in each block once, as one node.
  perNode: boolean;
  runOne: RunOne;
  // True for an error that ends the whole test, as when the person stops it.
  ends: (error: unknown) => boolean;
  // Before each node, and after each step of it.
  starting?: (index: number, count: number, steps: string[]) => void;
  finished?: (step: string, index: number, result: NodeResult) => void;
}

export interface Failure {
  step: number;
  id: string;
  name: string;
  files: string;
}

export type Tested = { reason: string } | { count: number; results: Record<string, NodeResult[]>; failures: Failure[]; ran: string[] };

// Runs a workflow once for each node, one node after the other, each on its own files. A node that
// fails does not stop the others. What can stop them all is an error that `ends` says ends it.
export async function runEachNode({ canvas, members, rules, perNode, runOne, ends, starting, finished }: EachNode): Promise<Tested> {
  const nodes = perNode ? nodesOf(canvas, members) : { count: 1, pairs: [] };
  if ('problem' in nodes) return { reason: nodes.problem };
  const count = Math.max(1, nodes.count);
  const plans: ToolInvocation[][] = [];
  for (let index = 0; index < count; index += 1) {
    const plan = invocationsOf(perNode ? asNode(canvas, members, index) : canvas, members, rules);
    if ('reason' in plan) return { reason: plan.reason };
    plans.push(plan.invocations);
  }

  const results: Record<string, NodeResult[]> = {};
  const failures: Failure[] = [];
  const ran: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const invocations = plans[index];
    const name = nodeName(index);
    const files = nodes.pairs[index]?.join(' and ') ?? name;
    const done = new Set<string>();
    let failed = false;
    const keep = (id: string, outputs: Record<string, unknown> | undefined, run: StepRun) => {
      done.add(id);
      const result = { name, files, outputs: outputs ?? {}, run };
      (results[id] ??= [])[index] = result;
      const step = invocations.findIndex((invocation) => invocation.uniqueId === id);
      if (run.failed && !failed) {
        failed = true;
        failures.push({ step: step + 1, id, name: invocations[step]?.toolName ?? id, files });
      }
      finished?.(id, index, result);
    };
    starting?.(index, count, invocations.map((invocation) => invocation.uniqueId));
    try {
      await runOne(invocations, (id, outputs, messages) => keep(id, outputs, stepRun(outputs, messages)));
    } catch (error) {
      if (ends(error)) throw error;
      const unfinished = invocations.find((invocation) => !done.has(invocation.uniqueId));
      if (unfinished) keep(unfinished.uniqueId, {}, thrownRun(error));
    }
    if (!failed) ran.push(files);
  }
  return { count, results, failures, ran };
}

// What a step says of all the nodes together: failed when one failed, with the first message.
export function overall(results: NodeResult[]): StepRun {
  const failed = results.find((result) => result?.run.failed);
  if (!failed) return results.find(Boolean)?.run ?? { failed: false, message: '', log: '' };
  return { failed: true, message: failed.run.message, log: failed.run.log };
}
