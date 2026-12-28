import { describe, expect, it } from 'vitest';
import { combine } from './combine';
import { fromWords, keptWords, missingWords, notLeft, outputsOf, resultRuns } from './results';
import type { Job, Task } from './runs';

const task = (node: string, state: string, more: Partial<Task> = {}): Task => ({ node, state, attempt: 1, ...more });
const job = (id: string, at: string, tasks: Task[], digest = 'sha256:w'): Job => ({
  job_id: id,
  request_id: `request-${id}`,
  state: 'complete',
  study_id: 's',
  study_version: 1,
  submitted_at: at,
  submitted_by: 'a',
  workflow_digest: digest,
  tasks,
});

export const workflow = {
  nodes: [
    { id: 'input-1', type: 'inputWorkflowNode', data: {} },
    { id: 'fastq-info-1', type: 'workflowNode', data: { repo: 'biochef-plugins-gto@sha256:1', paramValues: {} } },
    { id: 'output-1', type: 'outputWorkflowNode', data: {} },
  ],
  edges: [
    { source: 'input-1', sourceHandle: 'out', target: 'fastq-info-1', targetHandle: 'in' },
    { source: 'fastq-info-1', sourceHandle: 'out', target: 'output-1', targetHandle: 'in' },
  ],
};
export const drawing = {
  nodes: [{ id: 'fastq-info-1', type: 'workflowNode', data: { label: 'Fastq Info (GTO)' } }],
  edges: [],
  combine: [{ id: 'join-1', kind: 'sum', position: { x: 0, y: 0 }, from: { node: 'fastq-info-1', output: 'out' }, columns: { Name: 'name' } }],
};

describe('which run the result of each node is from', () => {
  it('takes two nodes from one run and a third from a later run in it alone', () => {
    const first = job('1', '2026-12-01T10:00:00Z', [task('Node A', 'partial_delivered'), task('Node B', 'partial_delivered'), task('Node C', 'failed', { step: { number: 1, of: 2, since: '' } })]);
    const again = job('2', '2026-12-03T10:00:00Z', [task('Node C', 'partial_delivered')]);
    const other = job('3', '2026-12-04T10:00:00Z', [task('Node A', 'partial_delivered')], 'sha256:other');
    const { sent: by, held } = resultRuns([again, other, first], 'sha256:w');
    expect(held.size).toBe(0);
    expect([...by.entries()].map(([node, f]) => [node, f.job.request_id])).toEqual([
      ['Node A', 'request-1'],
      ['Node B', 'request-1'],
      ['Node C', 'request-2'],
    ]);
    expect(fromWords([...by.values()])).toBe('Node A on 1 Dec, Node B on 1 Dec, Node C on 3 Dec.');
    expect(fromWords([by.get('Node A')!, by.get('Node B')!])).toBe('Run on 1 Dec in Node A and Node B.');
  });

  it('counts a result held back as an answer, and a refusal or a failure as none', () => {
    const one = job('1', '2026-12-01T10:00:00Z', [task('Node A', 'withheld'), task('Node B', 'refused'), task('Node C', 'failed')]);
    const { sent, held } = resultRuns([one], 'sha256:w');
    expect([...sent.keys()]).toEqual([]);
    expect([...held.keys()]).toEqual(['Node A']);
  });

  it('keeps what a node sent when it holds a newer one back, and forgets what it held back once it sends', () => {
    const sentFirst = job('1', '2026-12-01T10:00:00Z', [task('Node A', 'partial_delivered'), task('Node B', 'withheld')]);
    const after = job('2', '2026-12-02T10:00:00Z', [task('Node A', 'withheld'), task('Node B', 'partial_delivered')]);
    const { sent, held } = resultRuns([after, sentFirst], 'sha256:w');
    expect([...sent].map(([node, f]) => [node, f.job.job_id])).toEqual([['Node A', '1'], ['Node B', '2']]);
    expect([...held].map(([node, f]) => [node, f.job.job_id])).toEqual([['Node A', '2']]);
  });
});

describe('the words of the results', () => {
  it('says why a node has no result', () => {
    expect(missingWords('Node B', task('Node B', 'running'))).toBe('Node B has not answered.');
    expect(missingWords('Node B', task('Node B', 'queued'))).toBe('Node B has not answered.');
    expect(missingWords('Node C', task('Node C', 'failed', { step: { number: 1, of: 2, since: '' } }))).toBe('Node C failed at step 1.');
    expect(missingWords('Node C', task('Node C', 'failed'))).toBe('Node C failed.');
    expect(missingWords('Node C', task('Node C', 'refused'))).toBe('Node C refused it.');
    expect(missingWords('Node C', task('Node C', 'canceled'))).toBe("Node C's run was canceled.");
    expect(missingWords('Node D', undefined)).toBe('Node D was not asked.');
  });

  it('gives the day the results go, 30 days after the first run was sent', () => {
    const a = { node: 'Node A', job: job('1', '2027-01-13T10:00:00Z', []), task: task('Node A', 'partial_delivered') };
    const b = { node: 'Node B', job: job('2', '2027-01-14T10:00:00Z', []), task: task('Node B', 'partial_delivered') };
    expect(keptWords([a, b], new Date('2027-01-20T00:00:00Z'))).toBe("Node A and Node B's results stay here until 12 February. Save them to keep them.");
    expect(keptWords([a], new Date('2026-12-20T00:00:00Z'))).toBe("Node A's result stays here until 12 February 2027. Save it to keep it.");
    expect(keptWords([])).toBeNull();
  });

  it('says how many results did not leave a node', () => {
    expect(notLeft(1, 2, 'Node B')).toBe('1 of 2 results did not leave Node B.');
  });
});

describe('the results a workflow gives back', () => {
  it('names each by its step in the drawing, with the block that joins it', () => {
    expect(outputsOf(workflow, drawing)).toEqual([{ step: 'fastq-info-1', output: 'out', file: 'fastq-info-1-out', name: 'Fastq Info (GTO)', join: { kind: 'sum', columns: { Name: 'name' } } }]);
  });

  it('keeps the id of the step, and joins nothing, without a drawing', () => {
    expect(outputsOf(workflow, null)).toEqual([{ step: 'fastq-info-1', output: 'out', file: 'fastq-info-1-out', name: 'fastq-info-1', join: null }]);
  });

  it('adds the output to the name when a step gives back more than one', () => {
    const two = { ...workflow, nodes: [...workflow.nodes, { id: 'output-2', type: 'outputWorkflowNode', data: {} }], edges: [...workflow.edges, { source: 'fastq-info-1', sourceHandle: 'stats', target: 'output-2', targetHandle: 'in' }] };
    expect(outputsOf(two, drawing).map((o) => [o.file, o.name, o.join?.kind ?? null])).toEqual([
      ['fastq-info-1-out', 'Fastq Info (GTO), out', 'sum'],
      ['fastq-info-1-stats', 'Fastq Info (GTO), stats', null],
    ]);
  });
});

describe('where the columns are chosen', () => {
  it('is named in the words of joining, under Parameters in the builder and How it joins with the results', () => {
    const sent = [{ name: 'Node A', text: 'chr1\t10\nchr1\t20\n' }, { name: 'Node B', text: 'chr1\t5\n' }];
    expect(combine('sum', sent)).toMatchObject({ refused: expect.stringContaining('Choose under Parameters what names the rows.') });
    expect(combine('sum', sent, {}, [], 'How it joins')).toMatchObject({ refused: expect.stringContaining('Choose under How it joins what names the rows.') });
    const guessed = combine('sum', [{ name: 'Node A', text: '100\t2\n200\t1\n' }, { name: 'Node B', text: '100\t5\n300\t1\n' }], {}, [], 'How it joins');
    expect('notes' in guessed && guessed.notes[0]).toBe('Rows go together by Column 1. Change it under How it joins if that is not what names them.');
  });
});
