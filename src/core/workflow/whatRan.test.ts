import { describe, expect, it } from 'vitest';
import { sha256 } from '../signed';
import { fromFile, toFile, type WorkflowFile } from './file';
import { LONGEST_PIECE, pieceOf, testRan } from './whatRan';
import type { CanvasNode, InputNode } from './types';

const text = (data: string) => ({ kind: 'text', data });
const digestOf = async (data: string) => (await sha256(new TextEncoder().encode(data))).slice(7);
const ran = (at: string) => ({ at, tool: 'view', values: '[]', inputs: [] });
const input = (data: Partial<InputNode['data']>): InputNode => ({ id: 'input-3', type: 'inputWorkflowNode', position: { x: 0, y: 0 }, data: { label: 'Input', ...data } });
const step = (id: string, data: Record<string, unknown> = {}) => ({ id, type: 'workflowNode', position: { x: 0, y: 100 }, data: { label: 'View (BCFtools)', repo: 'view@sha256:a', version: '1.24-bc.1', ...data } }) as CanvasNode;
const canvas = (...nodes: CanvasNode[]): WorkflowFile => ({ nodes, edges: [{ id: 'e', source: 'input-3', sourceHandle: 'out', target: nodes[1].id, targetHandle: 'in' }] });
const idOf = (id: string) => id.replace(/\d+$/, '1');

describe('a piece of what ran', () => {
  it('has its size, its digest, and what it says only when it is a text that is not long', async () => {
    expect(await pieceOf(text('é\n'))).toEqual({ bytes: 3, sha256: await digestOf('é\n'), text: 'é\n' });
    expect(await pieceOf(text('é\n'), false)).toEqual({ bytes: 3, sha256: await digestOf('é\n') });
    expect(await pieceOf(new Uint8Array([0, 1]))).not.toHaveProperty('text');
    expect(await pieceOf(text('A'.repeat(LONGEST_PIECE + 1)))).not.toHaveProperty('text');
    expect(await pieceOf(undefined)).toBeNull();
  });
});

describe('the last test of a workflow', () => {
  const tested = step('view-7', { ran: ran('2026-12-30T09:12:00.000Z'), run: { failed: false, message: '', log: 'read 2 lines' }, outputs: { out: text('chr1\t101\n') } });

  it('says when it ran, on what by its digest, and what each step gave, with the ids of the file', async () => {
    const found = await testRan(canvas(input({ fileName: 'person_01.vcf', outputs: { out: text('chr1\tline_of_a\n') } }), tested), new Set(), idOf);
    expect(found).toEqual([
      {
        where: 'browser',
        started_at: '2026-12-30T09:12:00.000Z',
        inputs: { 'input-1': { bytes: 15, sha256: await digestOf('chr1\tline_of_a\n') } },
        steps: [{ step: 'view-1', tool: 'view@sha256:a', version: '1.24-bc.1', failed: false, log: 'read 2 lines', outputs: { out: { bytes: 9, sha256: await digestOf('chr1\t101\n'), text: 'chr1\t101\n' } } }],
      },
    ]);
    expect(JSON.stringify(found)).not.toMatch(/person_01|line_of/);
  });

  it('leaves out a step from before a change, and is nothing when no step ran', async () => {
    const two = canvas(input({}), tested, step('query-2', { run: { failed: true, message: 'no', log: '' } }));
    expect((await testRan(two, new Set(['view-7']), idOf))[0].steps.map((each) => [each.step, each.failed])).toEqual([['query-1', true]]);
    expect(await testRan(canvas(input({}), step('view-7')), new Set(), idOf)).toEqual([]);
  });

  it('has one run for each file when each stands for a node', async () => {
    const files = input({ fileName: 'a.vcf', outputs: { out: text('a\n') }, moreFiles: [{ fileName: 'b.vcf', out: text('b\n') }] });
    const gave = (data: string) => ({ name: 'Node A', files: 'person_01.vcf', outputs: { out: text(data) }, run: { failed: false, message: '', log: '' } });
    const found = await testRan(canvas(files, step('view-7', { run: { failed: false, message: '', log: '' }, nodeRuns: [gave('1\n'), gave('2\n')] })), new Set(), idOf);
    expect(found.map((run) => [run.file, run.inputs['input-1'].sha256, run.steps[0].outputs.out.text])).toEqual([[1, await digestOf('a\n'), '1\n'], [2, await digestOf('b\n'), '2\n']]);
    expect(JSON.stringify(found)).not.toContain('person_01');
  });

  it('goes in a file that opens as the workflow alone', async () => {
    const whole = canvas(input({}), tested);
    const file = toFile(whole, { withData: false, rules: { toolOf: () => undefined }, runs: await testRan(whole, new Set(), idOf) });
    expect(JSON.parse(file).runs).toHaveLength(1);
    const { runs: _runs, ...without } = JSON.parse(file);
    expect(fromFile(file)).toEqual(fromFile(JSON.stringify(without)));
  });
});
