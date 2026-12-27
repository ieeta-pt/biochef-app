import { describe, expect, it } from 'vitest';
import { connectionFits, handlesOf } from './connections';
import { fromFile, splitCombine, toFile, type WorkflowFile } from './file';
import { freshIds } from './ids';
import { invocationsOf } from './invocations';
import { resultsOf } from './results';
import type { Rules } from './types';

const rules: Rules = {
  toolOf: (name) =>
    name === 'fastq info'
      ? { io: { inputs: [{ name: 'in', types: ['FASTQ'] }], outputs: [{ name: 'out', types: ['TEXT'] }] } }
      : name === 'compress'
        ? { io: { inputs: [{ name: 'in', types: ['FASTQ'] }], outputs: [{ name: 'out', types: ['GZ'] }] } }
        : undefined,
  detectTypes: () => ['FASTQ'],
  isBinaryType: (type) => type === 'GZ',
};

const canvas: WorkflowFile = {
  nodes: [
    { id: 'input-1', type: 'inputWorkflowNode', position: { x: 0, y: 0 }, data: { label: 'Input', outputs: { out: { kind: 'text', data: '@r\nACGT\n+\nIIII\n' } } } },
    { id: 'fastq-info-1', type: 'workflowNode', position: { x: 0, y: 100 }, data: { label: 'fastq info', paramValues: {} } },
    { id: 'join-1', type: 'combineNode', position: { x: 0, y: 200 }, data: { label: 'Sum across nodes', kind: 'sum', columns: { Value: 'add', Name: 'name' } } },
  ],
  edges: [
    { id: 'e1', type: 'workflowEdge', source: 'input-1', sourceHandle: 'out', target: 'fastq-info-1', targetHandle: 'in' },
    { id: 'e2', type: 'workflowEdge', source: 'fastq-info-1', sourceHandle: 'out', target: 'join-1', targetHandle: 'in' },
  ],
};

describe('a block that joins what the nodes sent', () => {
  it('takes text from a step, and nothing from a data block or bytes', () => {
    const [input, step, join] = canvas.nodes;
    expect(handlesOf(join, rules)).toEqual([['in'], []]);
    expect(connectionFits(step, 'out', join, 'in', rules)).toBe(true);
    expect(connectionFits(input, 'out', join, 'in', rules)).toBe(false);
    const compress = { ...step, data: { ...step.data, label: 'compress' } } as typeof step;
    expect(connectionFits(compress, 'out', join, 'in', rules)).toBe(false);
  });

  it('counts as nothing for the results, so what it joins comes back from the nodes', () => {
    expect(resultsOf(canvas, rules)['fastq-info-1']).toEqual(['out']);
  });

  it('is left out of what runs', () => {
    const plan = invocationsOf(canvas, ['input-1', 'fastq-info-1', 'join-1'], rules);
    expect('invocations' in plan && plan.invocations.map((invocation) => invocation.uniqueId)).toEqual(['fastq-info-1']);
  });

  it('goes apart in the file, and comes back with its columns', () => {
    const file = JSON.parse(toFile(canvas, { withData: false, rules }));
    expect(file.combine).toEqual([{ id: 'join-1', kind: 'sum', position: { x: 0, y: 200 }, from: { node: 'fastq-info-1', output: 'out' }, columns: { Value: 'add', Name: 'name' } }]);
    const read = fromFile(JSON.stringify(file));
    if ('error' in read) throw new Error(read.error);
    expect(read.canvas.nodes.find((node) => node.id === 'join-1')).toEqual(canvas.nodes[2]);
    expect(read.canvas.edges.find((edge) => edge.target === 'join-1')).toMatchObject({ source: 'fastq-info-1', sourceHandle: 'out', targetHandle: 'in' });
  });

  it('leaves a file that a builder without it reads and runs, with the result as an Output block', () => {
    const file = JSON.parse(toFile(canvas, { withData: true, rules }));
    const known = ['inputWorkflowNode', 'workflowNode', 'outputWorkflowNode'];
    expect(file.nodes.every((node: { type: string }) => known.includes(node.type))).toBe(true);
    const ids = new Set(file.nodes.map((node: { id: string }) => node.id));
    expect(file.edges.every((edge: { source: string; target: string }) => ids.has(edge.source) && ids.has(edge.target))).toBe(true);
    expect(file.edges.find((edge: { target: string }) => edge.target === 'output-fastq-info-1-out')).toBeTruthy();
    // Read as if the field were not there.
    const { combine: _combine, ...older } = file;
    const read = fromFile(JSON.stringify(older));
    if ('error' in read) throw new Error(read.error);
    const plan = invocationsOf(read.canvas, read.canvas.nodes.map((node) => node.id), rules);
    expect('invocations' in plan && plan.invocations.length).toBe(1);
  });

  it('keeps only what it knows of a file', () => {
    const file = JSON.parse(toFile(canvas, { withData: false, rules }));
    file.combine.push(
      { id: 'fastq-info-1', kind: 'sum' },
      { id: 'join-2', kind: 'merge' },
      { id: 'join-3', kind: 'mean', from: { node: 'input-1', output: 'out' }, columns: { a: 'multiply', b: 'out', ['__proto__']: 'add' } },
    );
    const read = fromFile(JSON.stringify(file));
    if ('error' in read) throw new Error(read.error);
    const joins = read.canvas.nodes.filter((node) => node.type === 'combineNode');
    expect(joins.map((node) => node.id)).toEqual(['join-1', 'join-3']);
    expect(joins[1].data).toEqual({ label: 'Mean across nodes', kind: 'mean', columns: { b: 'out' } });
    expect(read.canvas.edges.some((edge) => edge.target === 'join-3')).toBe(false);
  });

  it('takes a new id, with its edge, when it joins the canvas', () => {
    const fresh = freshIds(canvas, ['join-1']);
    const join = fresh.nodes.find((node) => node.type === 'combineNode')!;
    expect(join.id).toBe('join-2');
    expect(fresh.edges.some((edge) => edge.target === 'join-2')).toBe(true);
    expect(splitCombine(fresh).canvas.nodes.some((node) => node.type === 'combineNode')).toBe(false);
  });
});
