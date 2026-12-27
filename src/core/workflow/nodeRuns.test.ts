import { describe, expect, it } from 'vitest';
import type { ToolInvocation } from './invocations';
import { holding } from './nodeFiles';
import { overall, runEachNode, type RunOne } from './nodeRuns';
import type { Canvas, CanvasNode, Rules } from './types';

const rules: Rules = {
  toolOf: (name) => (name === 'Join' ? { io: { inputs: [{ name: 'left', types: ['TEXT'] }, { name: 'right', types: ['TEXT'] }], outputs: [{ name: 'out', types: ['TEXT'] }] } } : { io: { inputs: [{ name: 'in', types: ['TEXT'] }], outputs: [{ name: 'out', types: ['TEXT'] }] } }),
  detectTypes: () => ['TEXT'],
  isBinaryType: () => false,
};
const at = { x: 0, y: 0 };
const text = (data: string) => ({ kind: 'text', data });
const files = (prefix: string, count: number) => ['A', 'B', 'C'].slice(0, count).map((letter) => ({ fileName: `${prefix}_${letter}.fastq`, out: text(`${prefix}_${letter}`) }));
const reads = (count: number): CanvasNode => ({ id: 'reads', type: 'inputWorkflowNode', position: at, data: { label: 'Reads', ...holding(files('reads', count)) } });

// Reads, then Count on them, then Sum on what Count gave.
const chain = (count: number): Canvas => ({
  nodes: [reads(count), { id: 'count', type: 'workflowNode', position: at, data: { label: 'Count' } }, { id: 'sum', type: 'workflowNode', position: at, data: { label: 'Sum' } }],
  edges: [
    { source: 'reads', sourceHandle: 'out', target: 'count', targetHandle: 'in' },
    { source: 'count', sourceHandle: 'out', target: 'sum', targetHandle: 'in' },
  ],
});
const members = ['reads', 'count', 'sum'];

class Stop extends Error {}

// Like the runner: each step writes what it read and its name, in order, and a step after a
// failed one is skipped. `fails` says which step fails on which input.
const runner = (fails: (tool: string, input: string) => boolean = () => false, calls: string[][] = []): RunOne => async (invocations: ToolInvocation[], done) => {
  const gave: Record<string, string> = {};
  calls.push(invocations.map((invocation) => invocation.uniqueId));
  for (const invocation of invocations) {
    const input = Object.values(invocation.inputs)
      .map(({ mode, value }) => (mode === 'text' ? (value as { data: string }).data : gave[(value as string[])[0]]))
      .join('+');
    if (input.includes('FAILED')) {
      gave[invocation.uniqueId] = 'FAILED';
      done(invocation.uniqueId, {}, ['', 'Skipped']);
    } else if (fails(invocation.toolName, input)) {
      gave[invocation.uniqueId] = 'FAILED';
      done(invocation.uniqueId, { out: text('') }, [`${invocation.toolName} could not read ${input}`]);
    } else {
      gave[invocation.uniqueId] = `${input}>${invocation.toolName}`;
      done(invocation.uniqueId, { out: text(gave[invocation.uniqueId]) }, ['']);
    }
  }
};
const base = { members, rules, perNode: true, ends: (error: unknown) => error instanceof Stop };
const gaveOn = (result: Awaited<ReturnType<typeof runEachNode>>, step: string) => ('results' in result ? result.results[step].map((each) => (each.outputs.out as { data: string } | undefined)?.data) : []);

describe('a test with one file for each node', () => {
  it('runs three files three times, and their results do not mix', async () => {
    const calls: string[][] = [];
    const result = await runEachNode({ ...base, canvas: chain(3), runOne: runner(undefined, calls) });
    expect(calls).toHaveLength(3);
    expect(gaveOn(result, 'sum')).toEqual(['reads_A>Count>Sum', 'reads_B>Count>Sum', 'reads_C>Count>Sum']);
    expect('results' in result && result.results.sum.map((each) => [each.name, each.files])).toEqual([
      ['Node A', 'reads_A.fastq'],
      ['Node B', 'reads_B.fastq'],
      ['Node C', 'reads_C.fastq'],
    ]);
  });

  it('runs two inputs with as many files, pair by pair, and refuses three and two', async () => {
    const canvas = (variants: number): Canvas => ({
      nodes: [reads(3), { id: 'calls', type: 'inputWorkflowNode', position: at, data: { label: 'Calls', ...holding(files('calls', variants)) } }, { id: 'join', type: 'workflowNode', position: at, data: { label: 'Join' } }],
      edges: [
        { source: 'reads', sourceHandle: 'out', target: 'join', targetHandle: 'left' },
        { source: 'calls', sourceHandle: 'out', target: 'join', targetHandle: 'right' },
      ],
    });
    const pairs = ['reads', 'calls', 'join'];
    const calls: string[][] = [];
    expect(await runEachNode({ ...base, members: pairs, canvas: canvas(2), runOne: runner(undefined, calls) })).toEqual({
      reason: 'Each data block needs one file for each node, and there are 3 nodes. Calls needs 1 more file.',
    });
    expect(calls).toHaveLength(0);
    const result = await runEachNode({ ...base, members: pairs, canvas: canvas(3), runOne: runner() });
    expect(gaveOn(result, 'join')).toEqual(['reads_A+calls_A>Join', 'reads_B+calls_B>Join', 'reads_C+calls_C>Join']);
  });

  it('keeps going when the second of three fails, and says on which file', async () => {
    const result = await runEachNode({ ...base, canvas: chain(3), runOne: runner((tool, input) => tool === 'Count' && input === 'reads_B') });
    if (!('results' in result)) throw new Error(result.reason);
    expect(gaveOn(result, 'sum')).toEqual(['reads_A>Count>Sum', undefined, 'reads_C>Count>Sum']);
    expect(result.failures).toEqual([{ step: 1, id: 'count', name: 'Count', files: 'reads_B.fastq' }]);
    expect(result.ran).toEqual(['reads_A.fastq', 'reads_C.fastq']);
    expect(result.results.count[1].run).toMatchObject({ failed: true, message: 'Count could not read reads_B' });
    expect(overall(result.results.count)).toMatchObject({ failed: true, message: 'Count could not read reads_B' });
    expect(overall(result.results.count.filter((_, index) => index !== 1)).failed).toBe(false);
  });

  it('ends everything when it is stopped on the second of three, keeps the first, and runs again after', async () => {
    const finished: string[] = [];
    let node = 0;
    const stopping: RunOne = async (invocations, done) => {
      node += 1;
      if (node === 2) throw new Stop();
      return runner()(invocations, done);
    };
    await expect(runEachNode({ ...base, canvas: chain(3), runOne: stopping, finished: (step, index) => finished.push(`${step}${index}`) })).rejects.toBeInstanceOf(Stop);
    expect(finished).toEqual(['count0', 'sum0']);
    const again = await runEachNode({ ...base, canvas: chain(3), runOne: runner() });
    expect(gaveOn(again, 'sum')).toHaveLength(3);
  });

  it('goes on to the next node when the runner throws for another reason', async () => {
    let node = 0;
    const throwing: RunOne = async (invocations, done) => {
      node += 1;
      if (node === 1) throw new Error('The tool could not be loaded');
      return runner()(invocations, done);
    };
    const result = await runEachNode({ ...base, canvas: chain(2), runOne: throwing });
    if (!('results' in result)) throw new Error(result.reason);
    expect(result.results.count[0].run).toMatchObject({ failed: true, message: 'The tool could not be loaded' });
    expect(gaveOn(result, 'sum')[1]).toBe('reads_B>Count>Sum');
  });

  it('runs the data in each block once when it is not one file for each node', async () => {
    const calls: string[][] = [];
    const result = await runEachNode({ ...base, perNode: false, canvas: chain(3), runOne: runner(undefined, calls) });
    expect(calls).toHaveLength(1);
    expect(gaveOn(result, 'sum')).toEqual(['reads_A>Count>Sum']);
  });
});
