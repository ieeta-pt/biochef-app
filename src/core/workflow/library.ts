import canonicalize from 'canonicalize';
import type { DataValue } from '../types/dataValue';
import { written, type WorkflowFile } from './file';
import { workflows } from './graph';
import type { InStudy } from './inStudy';
import { isFreshName, nameOf, type Names } from './names';
import { listed } from './notices';
import { onlyTried } from './tryTool';
import type { Canvas, CanvasNode, Rules } from './types';

// A workflow kept in this browser to open again.
export interface KeptWorkflow {
  id: string;
  // What the person called it, or null while it only has the name the builder gave.
  name: string | null;
  // The names of its steps in the order they run, which tell it apart when it has no name.
  steps: string[];
  savedAt: string;
  // The workflow as a file has it, with what was typed and the examples.
  file: string;
  // The names of the files it had. The files are not kept with it.
  files: string[];
  // The study it came from, or was shared with last.
  study?: InStudy;
  // It got its name where it was shared, and the canvas does not have it yet.
  named?: true;
}

// Longer text stays out, as a file does.
const LONGEST_TEXT = 100000;

export const hasStep = (canvas: Canvas, members: string[]): boolean => canvas.nodes.some((node) => node.type === 'workflowNode' && members.includes(node.id));

// Whether a workflow is one to keep: it has a step, and is more than a tool being tried.
export const isKept = (canvas: Canvas, members: string[], names: Names): boolean => hasStep(canvas, members) && !onlyTried(canvas, members, names);

// What is kept of one workflow. `waited` has the names of the files it had when it was kept before:
// they stay while a block of data is empty, so that opening it again still says which to choose.
export function toKeep(one: WorkflowFile, rules: Pick<Rules, 'toolOf'>, waited: string[] = []): Pick<KeptWorkflow, 'name' | 'steps' | 'file' | 'files'> {
  const [members = []] = workflows(one);
  const names = one.names ?? {};
  const inOrder = members.map((id) => one.nodes.find((node) => node.id === id)!);
  const steps = inOrder.flatMap((node) => (node.type === 'workflowNode' ? [node.data.label] : []));
  const name = nameOf(one, members, names);
  const empty = inOrder.some((node) => node.type === 'inputWorkflowNode' && !(node.data.outputs?.out as DataValue | undefined)?.data.length);
  const files = inOrder.flatMap((node) => (node.type === 'inputWorkflowNode' ? [node.data.fileName, ...(node.data.moreFiles ?? []).map((file) => file.fileName)] : [])).filter((file) => file !== undefined);
  const holds = new Map(inOrder.map((node) => [node.id, node.type === 'inputWorkflowNode' && !node.data.fileName]));
  const keepValue = (value: unknown, node: string) => {
    const data = value as DataValue | undefined;
    return holds.get(node) && data?.kind === 'text' && data.data.length <= LONGEST_TEXT ? value : undefined;
  };
  // Only what a file reads back, and each place from the corner of the workflow, so that choosing a
  // block, its size on the screen, or where the workflow is on the canvas changes nothing.
  const [left, top] = [Math.min(...one.nodes.map((node) => node.position.x)), Math.min(...one.nodes.map((node) => node.position.y))];
  const nodes = one.nodes.map(({ id, type, position, data }) => ({ id, type, position: { x: position.x - left, y: position.y - top }, data }) as CanvasNode);
  const file = JSON.stringify(written({ ...one, nodes, names: isFreshName(name) ? {} : names, viewport: undefined }, rules, keepValue));
  return { name: isFreshName(name) ? null : name, steps, file, files: [...new Set([...(empty ? waited : []), ...files])] };
}

// Whether two are the same workflow with the same words and values. A block that was read from a file
// has its keys in another order than one made here.
export function sameKept(a: Pick<KeptWorkflow, 'name' | 'steps' | 'file' | 'files'>, b: Pick<KeptWorkflow, 'name' | 'steps' | 'file' | 'files'>): boolean {
  const [one, other] = [a, b].map(({ name, steps, file, files }) => canonicalize([name, steps, JSON.parse(file), files]));
  return one === other;
}

// What the list calls it: its name, or its first steps.
export function calledInList({ name, steps }: Pick<KeptWorkflow, 'name' | 'steps'>): string {
  return name ?? listed(steps);
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// "Today, 09:12", "Yesterday, 18:20", "12 Dec" or "12 Dec 2025", in the time of the person.
export function savedWords(savedAt: string, now = new Date()): string {
  const at = new Date(savedAt);
  const day = (date: Date, back = 0) => new Date(date.getFullYear(), date.getMonth(), date.getDate() - back).getTime();
  const time = `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
  if (day(at) === day(now)) return `Today, ${time}`;
  if (day(at) === day(now, 1)) return `Yesterday, ${time}`;
  return `${at.getDate()} ${MONTHS[at.getMonth()]}${at.getFullYear() === now.getFullYear() ? '' : ` ${at.getFullYear()}`}`;
}

// "version 4, in the study Rare variants", or "only yours".
export const whoseWords = ({ study }: Pick<KeptWorkflow, 'study'>): string =>
  study ? `${study.same ? '' : 'changed since '}version ${study.version}, in the study ${study.name}` : 'only yours';
