import type { Known } from './approvals';
import { names, shortDay } from './studyNews';
import { eitherOf } from './workflow/connections';
import type { Canvas, Rules } from './workflow/types';

// What the editor checks before a run goes to the nodes, and what only each node can check.
// `no` stops the run, `warn` lets it go, `wait` is checked later, by the nodes.
export type Mark = 'ok' | 'warn' | 'wait' | 'no';
export type Fix = { kind: 'retry' } | { kind: 'account' } | { kind: 'leave out'; node: string };
export type Check = { mark: Mark; text: string; fix?: Fix };

// One dataset chosen for one input in one node.
export type Chosen = { node: string; input: string; inputName: string; dataset: string; title: string; type?: string; references?: string[]; accepts: string[] };
export type Keys = 'same' | 'other' | 'none' | 'not a member' | 'reading';

export type RunFacts = {
  // The steps, and whether the signed catalogue has each with that build. Null when it did not answer.
  tools: { name: string; listed: boolean }[] | null;
  held: { text: string | null; all: boolean };
  // For each chosen node, each input, and the dataset chosen for it, or null while none is.
  datasets: (Chosen | { node: string; input: string; inputName: string; missing: true })[];
  endsAt: string;
  version: number;
  keys: Keys;
  joins: boolean;
  minCount: number;
  now: Date;
};

// A request takes a moment to reach a node. A study that ends sooner takes nothing new.
const REACH_MS = 10 * 60_000;

export const notChecked = (minCount: number) =>
  `Not checked yet. Each count must come from at least ${minCount} people. Each node checks this when it runs, because it needs the data.`;

function tools(found: RunFacts['tools']): Check {
  if (found === null) return { mark: 'no', text: 'The tools could not be checked, because the catalogue did not answer.', fix: { kind: 'retry' } };
  const missing = found.filter((t) => !t.listed).map((t) => t.name);
  if (missing.length) {
    const are = missing.length === 1 ? 'is' : 'are';
    return { mark: 'no', text: `${names(missing)} ${are} not in the signed catalogue with this build, so no node would run ${missing.length === 1 ? 'it' : 'them'}.` };
  }
  const all = found.map((t) => t.name);
  return { mark: 'ok', text: `${names(all)} ${all.length === 1 ? 'is' : 'are'} in the signed catalogue.` };
}

function held({ text, all }: RunFacts['held']): Check {
  if (text === null) return { mark: 'ok', text: 'What it gives may leave each node, as the study’s rules allow.' };
  return all ? { mark: 'no', text } : { mark: 'warn', text };
}

function types(datasets: RunFacts['datasets']): Check[] {
  const missing = datasets.filter((d) => 'missing' in d);
  if (missing.length) return missing.map((d) => ({ mark: 'no', text: `Choose which data of ${d.node} goes to ${d.inputName}.` }));
  const chosen = datasets as Chosen[];
  // With no node chosen there is nothing to compare.
  if (chosen.length === 0) return [];
  const told = chosen.filter((d) => d.type && d.accepts.length);
  const wrong = told.filter((d) => !d.accepts.some((type) => type.toLowerCase() === d.type!.toLowerCase()));
  if (wrong.length) return wrong.map((d) => ({ mark: 'warn', text: `${d.title} in ${d.node} is ${d.type}, and ${d.inputName} takes ${eitherOf(d.accepts)}.` }));
  if (told.length === 0) return [{ mark: 'wait', text: 'The nodes do not say the type of their data, so each node finds out when it runs.' }];
  return [{ mark: 'ok', text: 'The data of each node is of a type its input takes.' }];
}

function end(endsAt: string, now: Date): Check {
  const left = Date.parse(endsAt) - now.getTime();
  if (left <= 0) return { mark: 'no', text: `The study ended on ${shortDay(endsAt)}, so no node takes a new run.` };
  if (left <= REACH_MS) return { mark: 'no', text: 'The study ends in a few minutes, before the request could reach the nodes.' };
  return { mark: 'ok', text: `The study is open until ${shortDay(endsAt)}.` };
}

function keys(state: Keys, version: number): Check {
  switch (state) {
    case 'same': return { mark: 'ok', text: 'The keys in this browser are the ones the study has for you.' };
    case 'reading': return { mark: 'wait', text: 'Reading the keys in this browser.' };
    case 'not a member': return { mark: 'no', text: `You are not a member of version ${version} of the study, so the nodes would refuse it.` };
    case 'none': return { mark: 'no', text: 'There are no keys in this browser. Bring the copy of your keys, so the nodes know the request is yours.', fix: { kind: 'account' } };
    default: return { mark: 'no', text: `The keys in this browser are not the ones version ${version} has for you, so the nodes would refuse it. Bring the copy of your keys.`, fix: { kind: 'account' } };
  }
}

const refsOf = (datasets: Chosen[], node: string) => [...new Set(datasets.filter((d) => d.node === node).flatMap((d) => d.references ?? []))].sort();

// Rows that join what comes from each node line up only when the nodes use the same references.
// The ones most nodes use are taken as right, and each node that differs can be left out.
function references(datasets: RunFacts['datasets']): Check[] {
  const chosen = datasets.filter((d): d is Chosen => !('missing' in d));
  const nodes = [...new Set(chosen.map((d) => d.node))];
  if (nodes.length < 2) return [];
  const told = nodes.map((node) => ({ node, refs: refsOf(chosen, node) })).filter((n) => n.refs.length);
  const silent = nodes.filter((node) => !told.some((n) => n.node === node));
  const unsaid: Check[] = silent.length
    ? [{ mark: 'wait', text: `${names(silent)} ${silent.length === 1 ? 'does' : 'do'} not say which references ${silent.length === 1 ? 'its' : 'their'} data uses, so what joins may not line up.` }]
    : [];
  const groups = new Map<string, string[]>();
  for (const { node, refs } of told) groups.set(refs.join(', '), [...(groups.get(refs.join(', ')) ?? []), node]);
  if (groups.size < 2) return silent.length ? unsaid : [{ mark: 'ok', text: `The data of every node uses ${[...groups.keys()][0]}.` }];
  // One that does not say hides nothing about the others.
  const [most] = [...groups.entries()].sort((a, b) => b[1].length - a[1].length);
  return [...groups.entries()]
    .filter(([refs]) => refs !== most[0])
    .flatMap(([refs, odd]) =>
      odd.map((node): Check => ({
        mark: 'warn',
        text: `${node} uses ${refs} and ${most[1].length === 1 ? most[1][0] : 'the others'} ${most[0]}, so the same rows sit at different places and what joins would mix them.`,
        fix: { kind: 'leave out', node },
      })),
    )
    .concat(unsaid);
}

// The list, in the order the page shows it.
export function beforeRun(facts: RunFacts): Check[] {
  return [
    tools(facts.tools),
    held(facts.held),
    ...types(facts.datasets),
    end(facts.endsAt, facts.now),
    keys(facts.keys, facts.version),
    ...(facts.joins ? references(facts.datasets) : []),
    { mark: 'wait', text: notChecked(facts.minCount) },
  ];
}

export const stops = (checks: Check[]) => checks.some((c) => c.mark === 'no');

// A node can be chosen only when it approved both the version and the workflow, with decisions
// that check. The others say why not.
export function nodeReason(version: Known, workflow: Known | undefined): string | null {
  if (version === 'approved' && workflow === 'approved') return null;
  const either = [version, workflow ?? 'not sent'];
  if (either.includes('refused')) return 'Refused';
  if (either.includes('withdrawn')) return 'Approval taken back';
  if (either.some((s) => s === 'not verified' || s === 'not checked' || s === 'gone')) return 'Not verified';
  return 'Needs approval';
}

// What each input of the workflow takes, from the steps it goes to.
export function inputsOf(canvas: Canvas, rules: Pick<Rules, 'toolOf'>): { id: string; accepts: string[] }[] {
  return canvas.nodes
    .filter((node) => node.type === 'inputWorkflowNode')
    .map((input) => {
      const accepts = canvas.edges.flatMap((edge) => {
        const step = canvas.nodes.find((node) => node.id === edge.target);
        if (edge.source !== input.id || step?.type !== 'workflowNode') return [];
        return rules.toolOf(step.data.label)?.io?.inputs?.find((i) => i.name === edge.targetHandle)?.types ?? [];
      });
      return { id: input.id, accepts: [...new Set(accepts)] };
    });
}

// The datasets of a node for one input: those of a type it takes first. With one, it comes chosen.
export function datasetsFor<T extends { id: string; data_type?: string }>(datasets: T[], accepts: string[]): T[] {
  const fits = (d: T) => d.data_type !== undefined && accepts.some((type) => type.toLowerCase() === d.data_type!.toLowerCase());
  return [...datasets].sort((a, b) => Number(fits(b)) - Number(fits(a)));
}

// "Send to Node A", "Send to 3 nodes".
export const sendText = (nodes: string[]) => (nodes.length === 1 ? `Send to ${nodes[0]}` : `Send to ${nodes.length} nodes`);

// "Version 4, approved by Node A and Node C in Rare variants. Node B hasn't approved it yet."
export function approvedText(version: number, study: string, approved: string[], waiting: string[]): string {
  const first = approved.length ? `Version ${version}, approved by ${names(approved)} in ${study}.` : `Version ${version}, in ${study}.`;
  if (!waiting.length) return first;
  return `${first} ${names(waiting)} ${waiting.length === 1 ? 'hasn’t' : 'haven’t'} approved it yet.`;
}
