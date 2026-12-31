import { describe, expect, it } from 'vitest';
import { fromFile, toFile } from './file';
import { FIRST_NAME, apart, fileNameOf, freeName, rename, settleLinks, settleNames, titleOf, type Names, isFreshName } from './names';
import type { Canvas, CanvasEdge, CanvasNode } from './types';

const NO_TOOLS = { toolOf: () => undefined };

const block = (id: string, y: number, x = 0): CanvasNode => ({ id, type: 'workflowNode', position: { x, y }, data: { label: id } });
const edge = (source: string, target: string): CanvasEdge => ({ id: `${source}-${target}`, source, sourceHandle: 'out', target, targetHandle: 'in' });

// What the page reads after a reload: the canvas and its names through a file.
function reloaded(canvas: Canvas, names: Names): Names {
  const read = fromFile(toFile({ ...canvas, names }, { withData: false, rules: NO_TOOLS }));
  if ('error' in read) throw new Error(read.error);
  return read.canvas.names ?? {};
}

describe('the names of the workflows', () => {
  it('start as New workflow, and the next one is Workflow 2', () => {
    const one: Canvas = { nodes: [block('a', 0)], edges: [] };
    const first = settleNames(null, one, {});
    expect(first).toEqual({ a: FIRST_NAME });
    const two: Canvas = { nodes: [block('a', 0), block('b', 0, 300)], edges: [] };
    expect(settleNames(one, two, first)).toEqual({ a: FIRST_NAME, b: 'Workflow 2' });
    expect(titleOf(two, settleNames(one, two, first))).toBe('2 workflows');
    expect(titleOf({ nodes: [], edges: [] }, {})).toBe(FIRST_NAME);
  });

  it('keep the name of the topmost one when two join, also after a reload', () => {
    const apart: Canvas = { nodes: [block('a', 0), block('b', 100), block('c', 300, 400), block('d', 400, 400)], edges: [edge('a', 'b'), edge('c', 'd')] };
    const names = { b: 'Allele frequency', d: 'Counts' };
    const joined: Canvas = { ...apart, edges: [...apart.edges, edge('b', 'c')] };
    const settled = settleNames(apart, joined, names);
    expect(settled).toEqual({ b: 'Allele frequency' });
    expect(titleOf(joined, reloaded(joined, settled))).toBe('Allele frequency');
  });

  it('give a new name to the part without the named block when one splits', () => {
    const whole: Canvas = { nodes: [block('a', 0), block('b', 100), block('c', 200)], edges: [edge('a', 'b'), edge('b', 'c')] };
    const names = { a: 'Allele frequency' };
    const split: Canvas = { ...whole, edges: [edge('a', 'b')] };
    const settled = settleNames(whole, split, names);
    expect(settled).toEqual({ a: 'Allele frequency', c: 'Workflow 2' });
    expect(reloaded(split, settled)).toEqual(settled);
  });

  it('pass the name to the topmost block left when its block is deleted', () => {
    const whole: Canvas = { nodes: [block('a', 0), block('b', 100), block('c', 200)], edges: [edge('a', 'b'), edge('b', 'c')] };
    const names = { a: 'Allele frequency' };
    const without: Canvas = { nodes: whole.nodes.slice(1), edges: [edge('b', 'c')] };
    const settled = settleNames(whole, without, names);
    expect(settled).toEqual({ b: 'Allele frequency' });
    expect(titleOf(without, reloaded(without, settled))).toBe('Allele frequency');
  });

  it('keep the name with the topmost part when the deleted block was in the middle', () => {
    const whole: Canvas = { nodes: [block('a', 0), block('b', 100), block('c', 200)], edges: [edge('a', 'b'), edge('b', 'c')] };
    const without: Canvas = { nodes: [block('a', 0), block('c', 200)], edges: [] };
    expect(settleNames(whole, without, { b: 'Counts' })).toEqual({ a: 'Counts', c: 'Workflow 2' });
  });

  it('change on the frame, on the block that carries it', () => {
    const canvas: Canvas = { nodes: [block('a', 0), block('b', 100)], edges: [edge('a', 'b')] };
    expect(rename(canvas, ['a', 'b'], { a: FIRST_NAME }, '  Variant statistics ')).toEqual({ a: 'Variant statistics' });
    expect(rename(canvas, ['a', 'b'], { a: FIRST_NAME }, '   ')).toEqual({ a: FIRST_NAME });
  });

  it('are read from a file only for blocks it has, and only as text', () => {
    const read = fromFile(JSON.stringify({ nodes: [block('a', 0)], edges: [], names: { a: 'Mine', ghost: 'Gone', __proto__: 'x' } }));
    expect('canvas' in read && read.canvas.names).toEqual({ a: 'Mine' });
    const odd = fromFile(JSON.stringify({ nodes: [block('a', 0)], edges: [], names: { a: 3 } }));
    expect('canvas' in odd && odd.canvas.names).toEqual({});
  });
});

describe('which one of the library each workflow is', () => {
  const whole: Canvas = { nodes: [block('a', 0), block('b', 100), block('c', 200)], edges: [edge('a', 'b'), edge('b', 'c')] };
  const names = { a: 'Allele frequency' };

  it('goes where its name goes: with the part that keeps it, and to the block that takes it', () => {
    expect(settleLinks(whole, { ...whole, edges: [edge('a', 'b')] }, names, { a: 'one' })).toEqual({ a: 'one' });
    expect(settleLinks(whole, { nodes: whole.nodes.slice(1), edges: [edge('b', 'c')] }, names, { a: 'one' })).toEqual({ b: 'one' });
  });

  it('stays on the topmost block of one that came in without a name', () => {
    expect(settleLinks({ nodes: [], edges: [] }, whole, {}, { a: 'one' })).toEqual({ a: 'one' });
    expect(settleNames({ nodes: [], edges: [] }, whole, {})).toEqual({ a: FIRST_NAME });
  });

  it('stays with the topmost name when two join, and leaves with the workflow', () => {
    const apart: Canvas = { ...whole, edges: [edge('a', 'b')] };
    const both = { a: 'Allele frequency', c: 'Counts' };
    expect(settleLinks(apart, whole, both, { a: 'one', c: 'two' })).toEqual({ a: 'one' });
    expect(settleLinks(apart, { nodes: [block('c', 200)], edges: [] }, both, { a: 'one', c: 'two' })).toEqual({ c: 'two' });
  });
});

describe('fileNameOf', () => {
  it('names the file after the workflow', () => {
    expect(fileNameOf('Allele frequency')).toBe('allele-frequency.json');
    expect(fileNameOf('  Try Stats (BCFtools)! ')).toBe('try-stats-bcftools.json');
    expect(fileNameOf('***')).toBe('workflow.json');
  });
});

describe('isFreshName', () => {
  it('is one the builder gave', () => {
    expect(['New workflow', 'Workflow 2', 'Workflow 13'].map(isFreshName)).toEqual([true, true, true]);
    expect(['Workflow two', 'My workflow 2', 'Allele frequency'].map(isFreshName)).toEqual([false, false, false]);
  });
});

describe('freeName', () => {
  it('keeps the name asked for, and counts on from two when it is taken', () => {
    expect(freeName('Phylogenetics', ['Read mapping'])).toBe('Phylogenetics');
    expect(freeName('Phylogenetics', ['Phylogenetics'])).toBe('Phylogenetics 2');
    expect(freeName('Phylogenetics', ['Phylogenetics', 'Phylogenetics 2'])).toBe('Phylogenetics 3');
  });
});

describe('two blocks with the same name', () => {
  const view = (id: string, y: number): CanvasNode => ({ id, type: 'workflowNode', position: { x: 0, y }, data: { label: 'View (BCFtools)' } });
  const item = (node: string) => ({ node, handle: 'out', label: 'View (BCFtools)' });

  it('say the workflow each is in, when each is in another', () => {
    const canvas: Canvas = { nodes: [view('a', 0), view('b', 0), block('sort', 100)], edges: [edge('a', 'sort')] };
    const names: Names = { a: 'New workflow', b: 'Workflow 2' };
    expect(apart(canvas, [item('a'), item('b'), { node: 'sort', handle: 'out', label: 'sort' }], names).map((each) => each.label)).toEqual([
      'View (BCFtools), in New workflow',
      'View (BCFtools), in Workflow 2',
      'sort',
    ]);
  });

  it('say the order in which each runs, when they are in the same workflow', () => {
    const canvas: Canvas = { nodes: [view('second', 100), view('first', 0)], edges: [edge('first', 'second')] };
    expect(apart(canvas, [item('second'), item('first')], {}).map((each) => each.label)).toEqual(['View (BCFtools), the second', 'View (BCFtools), the first']);
  });
});

describe('a name another workflow has', () => {
  const canvas: Canvas = { nodes: [block('a', 0), block('b', 0, 300), block('c', 0, 600)], edges: [] };
  const names: Names = { a: 'Variants', b: 'Workflow 2', c: 'Workflow 3' };

  it('gets a number, as an import gives', () => {
    expect(rename(canvas, ['b'], names, 'Variants').b).toBe('Variants 2');
    expect(rename(canvas, ['a'], names, 'Variants').a).toBe('Variants');
  });

  it('goes to the next free number when the builder gave it', () => {
    expect(rename(canvas, ['a'], names, 'Workflow 2').a).toBe('Workflow 4');
  });
});
