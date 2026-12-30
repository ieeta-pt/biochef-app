import { describe, expect, it } from 'vitest';
import { after, loopProblem } from './connections';
import { workflows } from './graph';
import { untangle } from './untangle';
import type { Canvas, CanvasEdge, CanvasNode } from './types';

const step = (id: string, label = id): CanvasNode => ({ id, type: 'workflowNode', position: { x: 0, y: 0 }, data: { label } });
const file = (id: string, fileName: string): CanvasNode => ({ id, type: 'inputWorkflowNode', position: { x: 0, y: 0 }, data: { label: 'Input', fileName } });
const line = (source: string, target: string, targetHandle = 'in'): CanvasEdge => ({ source, sourceHandle: 'out', target, targetHandle });

// A small generator that gives the same graphs every run.
function random(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
}

describe('workflows', () => {
  it('gives each block once, in random graphs with and without loops', () => {
    const next = random(7);
    for (let round = 0; round < 300; round += 1) {
      const count = 1 + Math.floor(next() * 9);
      const nodes = Array.from({ length: count }, (_, index) => step(`n${index}`));
      const edges = Array.from({ length: Math.floor(next() * count * 2) }, () =>
        line(`n${Math.floor(next() * count)}`, `n${Math.floor(next() * count)}`, `in${Math.floor(next() * 3)}`),
      );
      const all = workflows({ nodes, edges }).flat();
      expect(all.sort()).toEqual(nodes.map((node) => node.id).sort());
    }
  });

  it('keeps the order of a workflow without a loop: a block after every block that feeds it', () => {
    const next = random(11);
    for (let round = 0; round < 200; round += 1) {
      const count = 2 + Math.floor(next() * 8);
      const nodes = Array.from({ length: count }, (_, index) => step(`n${index}`));
      // Lines only go forward, so there is no loop.
      const edges = Array.from({ length: count * 2 }, () => {
        const a = Math.floor(next() * (count - 1));
        return line(`n${a}`, `n${a + 1 + Math.floor(next() * (count - a - 1))}`);
      });
      for (const members of workflows({ nodes, edges })) {
        for (const edge of edges.filter((each) => members.includes(each.target))) expect(members.indexOf(edge.source)).toBeLessThan(members.indexOf(edge.target));
      }
    }
  });

  it('gives a loop of two a workflow, with both in it', () => {
    expect(workflows({ nodes: [step('a'), step('b')], edges: [line('a', 'b'), line('b', 'a')] })).toEqual([['b', 'a']]);
  });
});

describe('loopProblem', () => {
  const canvas: Canvas = { nodes: [step('mutate', 'Fasta Mutate (GTO)'), step('randbase', 'Randbase (SEQTK)')], edges: [line('mutate', 'randbase')] };

  it('says why a step cannot feed one that comes before it', () => {
    expect(loopProblem(canvas, 'randbase', 'mutate')).toBe('Randbase (SEQTK) comes after Fasta Mutate (GTO), so it cannot feed it.');
  });

  it('says why a block cannot feed itself', () => {
    expect(loopProblem(canvas, 'mutate', 'mutate')).toBe('Fasta Mutate (GTO) cannot feed itself.');
  });

  it('lets a line go forward', () => {
    expect(loopProblem({ ...canvas, edges: [] }, 'randbase', 'mutate')).toBeNull();
    expect(after(canvas, 'mutate')).toEqual(new Set(['mutate', 'randbase']));
  });
});

describe('untangle', () => {
  it('leaves out the line that closes a loop, in the order of the file', () => {
    const canvas: Canvas = { nodes: [step('mutate', 'Fasta Mutate (GTO)'), step('randbase', 'Randbase (SEQTK)')], edges: [line('mutate', 'randbase'), line('randbase', 'mutate')] };
    expect(untangle(canvas)).toEqual({
      edges: [line('mutate', 'randbase')],
      notices: [{ severity: 'warning', text: 'A line from Randbase (SEQTK) back to Fasta Mutate (GTO) was left out, because it made a loop.' }],
    });
  });

  it('leaves out a line from a block to itself', () => {
    expect(untangle({ nodes: [step('a', 'Sort')], edges: [line('a', 'a')] }).edges).toEqual([]);
  });

  it('keeps the last of two lines in the same input, and names the other', () => {
    const canvas: Canvas = { nodes: [file('um', 'um.fa'), file('dois', 'dois.fa'), step('randbase', 'Randbase (SEQTK)')], edges: [line('um', 'randbase'), line('dois', 'randbase')] };
    expect(untangle(canvas)).toEqual({
      edges: [line('dois', 'randbase')],
      notices: [{ severity: 'warning', text: 'Randbase (SEQTK) took two things in the same input. The line from um.fa was left out.' }],
    });
  });

  it('keeps lines to two inputs of the same step', () => {
    const canvas: Canvas = { nodes: [file('um', 'um.fa'), file('dois', 'dois.fa'), step('align', 'Align')], edges: [line('um', 'align', 'ref'), line('dois', 'align', 'reads')] };
    expect(untangle(canvas)).toEqual({ edges: canvas.edges, notices: [] });
  });
});
