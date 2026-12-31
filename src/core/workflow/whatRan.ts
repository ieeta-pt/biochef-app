import type { Partial } from '../partial';
import { sha256 } from '../signed';
import type { NodeResult } from './nodeRuns';
import { filesOf } from './nodeFiles';
import type { RanOn } from './stale';
import type { StepRun } from './run';
import type { StudyWorkflow } from './studyForm';
import type { Canvas, CanvasNode, InputNode, ToolNode } from './types';

// What went in or came out of a run, in a file that says what ran: its size and its digest, to tell
// whether someone else got the same, and what it says when it is a text that is not long.
export interface Piece {
  bytes: number;
  sha256: string;
  text?: string;
}
export const LONGEST_PIECE = 1_000_000;

// A test in the browser. With a file for each node, there is one for each file.
export interface TestRan {
  where: 'browser';
  started_at?: string;
  file?: number;
  inputs: Record<string, Piece>;
  steps: { step: string; tool: string; version?: string; failed: boolean; log?: string; outputs: Record<string, Piece> }[];
}

// What the nodes of a study let out of the newest run of a workflow in each, with what each signed.
export interface StudyRan {
  where: 'study';
  study: { id: string; name: string };
  workflow: StudyWorkflow;
  workflow_digest: string;
  version: number;
  nodes: { node: string; sent_at: string; statement: Partial['statement']; signature: string; files: Record<string, Piece> }[];
}

const textOf = (bytes: Uint8Array): string | undefined => {
  if (bytes.length > LONGEST_PIECE || bytes.includes(0)) return undefined;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return undefined;
  }
};

export async function pieceOf(value: unknown, withText = true): Promise<Piece | null> {
  const data = value instanceof Uint8Array ? value : (value as { data?: unknown } | undefined)?.data;
  if (typeof data !== 'string' && !(data instanceof Uint8Array)) return null;
  const bytes = (typeof data === 'string' ? new TextEncoder().encode(data) : data) as Uint8Array<ArrayBuffer>;
  const text = withText ? textOf(bytes) : undefined;
  return { bytes: bytes.length, sha256: (await sha256(bytes)).slice('sha256:'.length), ...(text !== undefined && { text }) };
}

async function piecesOf(values: Record<string, unknown>): Promise<Record<string, Piece>> {
  const pieces = await Promise.all(Object.entries(values).map(async ([name, value]) => [name, await pieceOf(value)] as const));
  return Object.fromEntries(pieces.flatMap(([name, piece]) => (piece ? [[name, piece]] : [])));
}

type Tested = ToolNode['data'] & { outputs?: Record<string, unknown>; run?: StepRun; nodeRuns?: NodeResult[]; ran?: RanOn | null };

// The last test of these blocks, without a step whose result is from before a change (`old`). `idOf`
// is the id each block has in the file. Of what went in there is only the size and the digest.
export async function testRan(blocks: Canvas, old: Set<string>, idOf: (id: string) => string): Promise<TestRan[]> {
  const steps = blocks.nodes.filter((node): node is ToolNode => node.type === 'workflowNode' && Boolean((node.data as Tested).run) && !old.has(node.id));
  if (steps.length === 0) return [];
  const data = (node: ToolNode) => node.data as Tested;
  const files = Math.max(0, ...steps.map((node) => data(node).nodeRuns?.length ?? 0));
  const started = steps.map((node) => data(node).ran?.at).filter((at) => at !== undefined).sort()[0];
  const inputs = blocks.nodes.filter((node): node is InputNode => node.type === 'inputWorkflowNode');
  return Promise.all(
    Array.from({ length: Math.max(1, files) }, async (_, index): Promise<TestRan> => {
      const fed = await Promise.all(inputs.map(async (node: CanvasNode) => [idOf(node.id), await pieceOf(files > 0 ? filesOf(node as InputNode)[index]?.out : (node as InputNode).data.outputs?.out, false)] as const));
      const ran = await Promise.all(
        steps.map(async (node) => {
          const gave = files > 0 ? data(node).nodeRuns?.[index] : { outputs: data(node).outputs ?? {}, run: data(node).run! };
          if (!gave) return null;
          return { step: idOf(node.id), tool: node.data.repo ?? '', ...(node.data.version && { version: node.data.version }), failed: gave.run.failed, ...(gave.run.log && { log: gave.run.log }), outputs: await piecesOf(gave.outputs) };
        }),
      );
      return {
        where: 'browser',
        ...(started && { started_at: started }),
        ...(files > 0 && { file: index + 1 }),
        inputs: Object.fromEntries(fed.flatMap(([id, piece]) => (piece ? [[id, piece]] : []))),
        steps: ran.filter((step) => step !== null),
      };
    }),
  );
}
