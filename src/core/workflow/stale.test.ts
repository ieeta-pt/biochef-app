import { describe, expect, it } from 'vitest';
import { outOfDate, ranOn } from './stale';
import type { Canvas, CanvasNode, Rules } from './types';

const rules = { toolOf: () => ({ name: 'Tool', parameters: [{ name: 'seed' }, { name: 'quiet' }], io: { inputs: [{ name: 'in' }], outputs: [{ name: 'out' }] } }), detectTypes: () => [], isBinaryType: () => false } as unknown as Rules;
const data = (id: string, text: string) => ({ id, type: 'inputWorkflowNode', position: { x: 0, y: 0 }, data: { label: 'Input', outputs: { out: { kind: 'text', data: text } } } }) as unknown as CanvasNode;
const step = (id: string, values = {}) => ({ id, type: 'workflowNode', position: { x: 0, y: 0 }, data: { label: 'Tool', version: '1', paramValues: { seed: { enabled: true, value: '1' }, ...values } } }) as unknown as CanvasNode;
const line = (source: string, target: string) => ({ id: `${source}${target}`, source, sourceHandle: 'out', target, targetHandle: 'in' });

// The canvas after a run of every step.
const ran = (canvas: Canvas): Canvas => ({
  ...canvas,
  nodes: canvas.nodes.map((node) => (node.type === 'workflowNode' ? ({ ...node, data: { ...node.data, run: { failed: false }, ran: ranOn(canvas, node.id, rules, 'example') } } as CanvasNode) : node)),
});
const change = (canvas: Canvas, id: string, by: Record<string, unknown>): Canvas => ({ ...canvas, nodes: canvas.nodes.map((node) => (node.id === id ? ({ ...node, data: { ...node.data, ...by } } as CanvasNode) : node)) });
const old = (canvas: Canvas, testWith: 'example' | 'files' = 'example') => [...outOfDate(canvas, rules, testWith)].sort();

describe('a result from before a change', () => {
  const canvas = ran({ nodes: [data('d', '>A'), step('a'), step('b'), step('c')], edges: [line('d', 'a'), line('a', 'b')] });

  it('is none right after a run', () => expect(old(canvas)).toEqual([]));

  it('is that of the step whose data changed and of those after it, and of no other', () => {
    const typed = change(canvas, 'd', { outputs: { out: { kind: 'text', data: '>B' } } });
    expect(old(typed)).toEqual(['a', 'b']);
    expect(old(change(typed, 'd', { outputs: { out: { kind: 'text', data: '>A' } } }))).toEqual([]);
  });

  it('counts a value that goes to the command, and not one that is off', () => {
    expect(old(change(canvas, 'a', { paramValues: { seed: { enabled: true, value: '2' } } }))).toEqual(['a', 'b']);
    expect(old(change(canvas, 'a', { paramValues: { seed: { enabled: true, value: '1' }, quiet: { enabled: false, value: 'x' } } }))).toEqual([]);
  });

  it('counts another line, another type and another build', () => {
    expect(old({ ...canvas, edges: [line('d', 'a')] })).toEqual(['b']);
    expect(old(change(canvas, 'd', { readAs: 'DNA' }))).toEqual(['a', 'b']);
    expect(old(change(canvas, 'b', { version: '2' }))).toEqual(['b']);
  });

  it('does not count a move, a name or the results to send back', () => {
    expect(old({ ...canvas, nodes: canvas.nodes.map((node) => ({ ...node, position: { x: 9, y: 9 } })) })).toEqual([]);
    expect(old(change(canvas, 'a', { results: [] }))).toEqual([]);
    expect(old(change(canvas, 'd', { label: 'Mine' }))).toEqual([]);
  });

  it('counts the files of the nodes only when the test uses them', () => {
    const more = change(canvas, 'd', { moreFiles: [{ fileName: 'b.fa', out: { kind: 'text', data: '>C' } }] });
    expect(old(more)).toEqual([]);
    expect(old(more, 'files')).toEqual(['a', 'b']);
  });

  it('says nothing of a step that did not run', () => expect(old({ nodes: [data('d', '>A'), step('a')], edges: [line('d', 'a')] })).toEqual([]));
});
