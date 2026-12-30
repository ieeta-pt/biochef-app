import { describe, expect, it } from 'vitest';
import type { ToolInvocation } from './invocations';
import { holding } from './nodeFiles';
import { failedNotice, overall, runEachNode, type Ran, type RunOne } from './nodeRuns';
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

  it('runs nothing when a file cannot stand for its node, and says which and why', async () => {
    const calls: string[][] = [];
    const picky: Rules = { ...rules, detectTypes: (value) => ((value as { data: string }).data === 'reads_B' ? ['PNG'] : ['TEXT']), isBinaryType: (type) => type === 'PNG' };
    const result = await runEachNode({ ...base, rules: picky, canvas: chain(3), runOne: runner(undefined, calls) });
    expect(result).toEqual({ reason: 'reads_B.fastq cannot run as Node B.', why: 'Count takes TEXT, and this gives PNG.' });
    expect(calls).toHaveLength(0);
  });

  it('runs the data in each block once when it is not one file for each node', async () => {
    const calls: string[][] = [];
    const result = await runEachNode({ ...base, perNode: false, canvas: chain(3), runOne: runner(undefined, calls) });
    expect(calls).toHaveLength(1);
    expect(gaveOn(result, 'sum')).toEqual(['reads_A>Count>Sum']);
  });
});

describe('what is said of the nodes that failed', () => {
  const failed = (log: string, message = log) => ({ failed: true, message, log });
  const ran = async (fails: (tool: string, input: string) => boolean) => (await runEachNode({ ...base, canvas: chain(3), runOne: runner(fails) })) as Ran;

  it('names every file a step failed on, and the nodes that ran', async () => {
    expect(failedNotice(await ran((tool, input) => tool === 'Count' && input === 'reads_B'), true)).toEqual({
      title: 'Step 1, Count, failed on reads_B.fastq',
      body: 'Count could not read reads_B. The other nodes ran, on reads_A.fastq and reads_C.fastq.',
    });
    expect(failedNotice(await ran((tool, input) => tool === 'Count' && input !== 'reads_A'), true)).toEqual({
      title: 'Step 1, Count, failed on reads_B.fastq and reads_C.fastq',
      body: 'Count could not read reads_B. The other node ran, on reads_A.fastq.',
    });
  });

  it('does not say that a node ran when it failed at another step, or when none did', async () => {
    expect(failedNotice(await ran((tool, input) => (tool === 'Count' && input === 'reads_A') || (tool === 'Sum' && input.startsWith('reads_C'))), true)).toEqual({
      title: 'Step 1, Count, failed on reads_A.fastq',
      body: 'Count could not read reads_A. Step 2, Sum, failed on reads_C.fastq. The other node ran, on reads_B.fastq.',
    });
    expect(failedNotice(await ran((tool) => tool === 'Count'), true).body).toBe('Count could not read reads_A.');
  });

  it('takes the last line the tool wrote, or what the runner said when the tool wrote nothing', () => {
    const notice = (run: ReturnType<typeof failed>) =>
      failedNotice({ count: 1, ran: [], failures: [{ step: 1, id: 'a', name: 'A', files: 'a.vcf' }], results: { a: [{ name: 'Node A', files: 'a.vcf', outputs: {}, run }] } }, false);
    expect(notice(failed('reading\n[E::hts] no such tag\n\n', 'reading\n[E::hts] no such tag\nOutput "out" did not come'))).toEqual({ title: 'Step 1, A, failed', body: '[E::hts] no such tag.' });
    expect(notice(failed('', 'The tool could not be loaded')).body).toBe('The tool could not be loaded.');
    expect(notice(failed('Is it a VCF?')).body).toBe('Is it a VCF?');
  });

  // The last lines are what the tools wrote. The lines before them are made up here, in the way
  // each tool writes.
  it.each([
    ['ksw2.align without an input', 'Usage: ksw2 [options] <target.fa> <query.fa>\nOptions:\n  -t STR  algorithm\n  -a all vs all', 'Usage: ksw2 [options] <target.fa> <query.fa>.'],
    ['fasttree.build.with.transition.matrix', 'Cannot read the transition matrix in matrix.txt\nThe matrix must have these columns:\nA R N D C Q E G H I L K M F P S T W Y V *', 'The matrix must have these columns.'],
    ['mummer4.show.coords', 'ERROR: Could not parse the delta file, delta.txt\nerror no: 402', 'ERROR: Could not parse the delta file, delta.txt.'],
    ['jq.from.file', 'jq: error: syntax error, unexpected INVALID_CHARACTER at <top-level>, line 1:\n.foo bar\njq: 2 compile errors', 'jq: error: syntax error, unexpected INVALID_CHARACTER at <top-level>, line 1.'],
    ['coreutils.cut', "cut: you must specify a list of bytes, characters, or fields\nTry 'Cut (coreutils) --help' for more information.", 'cut: you must specify a list of bytes, characters, or fields.'],
  ])('says what went wrong for %s, and not the last line', (_, log, said) => {
    const run = failed(log);
    expect(failedNotice({ count: 1, ran: [], failures: [{ step: 1, id: 'a', name: 'A', files: 'a' }], results: { a: [{ name: 'Node A', files: 'a', outputs: {}, run }] } }, false).body).toBe(said);
  });

  it('takes a step that ended with 0 and only wrote something as done, and one without a code as failed', async () => {
    const said = (exitCode?: number): RunOne => async (invocations, done) => {
      for (const invocation of invocations) done(invocation.uniqueId, { out: text('') }, ['0 98\n'], exitCode);
    };
    const one = { ...base, perNode: false, members: ['reads', 'count'], canvas: { ...chain(1), nodes: chain(1).nodes.slice(0, 2), edges: chain(1).edges.slice(0, 1) } };
    const failures = async (runOne: RunOne) => { const result = await runEachNode({ ...one, runOne }); return 'failures' in result ? result.failures.length : -1; };
    expect(await failures(said(0))).toBe(0);
    expect(await failures(said())).toBe(1);
  });
});
