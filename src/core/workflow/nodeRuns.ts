import { invocationsOf, type ToolInvocation } from './invocations';
import { asNode, badFile, nodeName, nodesOf } from './nodeFiles';
import { listed } from './notices';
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

export interface Ran {
  count: number;
  results: Record<string, NodeResult[]>;
  failures: Failure[];
  // The files of each node where every step ran.
  ran: string[];
}

// Why nothing ran, with what is behind it when there is more to say, or how it went.
export type Tested = { reason: string; why?: string } | Ran;

// Runs a workflow once for each node, one node after the other, each on its own files. A node that
// fails does not stop the others. What can stop them all is an error that `ends` says ends it.
export async function runEachNode({ canvas, members, rules, perNode, runOne, ends, starting, finished }: EachNode): Promise<Tested> {
  const nodes = perNode ? nodesOf(canvas, members) : { count: 1, pairs: [] };
  if ('problem' in nodes) return { reason: nodes.problem };
  const bad = perNode ? badFile(canvas, members, rules) : null;
  if (bad) return { reason: `${bad.name} cannot run as ${bad.node}.`, why: bad.problem };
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

// The last line the tool wrote, which is where most say what went wrong, as a sentence.
function lastWords(run: StepRun | undefined): string {
  const said = (run?.log.trim() || run?.message.trim() || '').split('\n').pop()!.trim();
  return said && !/[.!?]$/.test(said) ? `${said}.` : said;
}

// What the person is told when a step failed: which, every file it failed on when there is one for
// each node, what the tool said, what failed at another step, and which nodes ran to the end.
export function failedNotice({ failures, results, ran }: Ran, perNode: boolean): { title: string; body: string } {
  const [first] = failures;
  const failedOn = ({ step, id, name }: Failure) => `Step ${step}, ${name}, failed on ${listed(failures.filter((failure) => failure.id === id).map((failure) => failure.files))}`;
  const said = lastWords(results[first.id].find((result) => result?.run.failed)?.run);
  if (!perNode) return { title: `Step ${first.step}, ${first.name}, failed`, body: said };
  const others = failures.filter((failure, index) => failure.id !== first.id && failures.findIndex(({ id }) => id === failure.id) === index);
  const rest = ran.length > 0 ? `The other ${ran.length === 1 ? 'node' : 'nodes'} ran, on ${listed(ran)}.` : '';
  return { title: failedOn(first), body: [said, ...others.map((failure) => `${failedOn(failure)}.`), rest].filter(Boolean).join(' ') };
}
