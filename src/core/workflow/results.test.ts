import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fromFile, toFile } from './file';
import { heldText, ONE_RESULT, resultsOf, setResult, settleResults } from './results';
import type { Canvas, CanvasEdge, Rules, ToolNode } from './types';

const tools: Record<string, string[]> = { view: ['out'], split: ['first', 'second'], count: ['out'] };
const rules: Pick<Rules, 'toolOf'> = { toolOf: (name) => (tools[name] ? { io: { outputs: tools[name].map((output) => ({ name: output, types: ['TEXT'] })) } } : undefined) };

const at = { x: 0, y: 0 };
const step = (id: string, label: string, results?: string[]): ToolNode => ({ id, type: 'workflowNode', position: at, data: { label, ...(results ? { results } : {}) } });
const edge = (source: string, sourceHandle: string, target: string): CanvasEdge => ({ source, sourceHandle, target, targetHandle: 'in' });

describe('the results of a canvas', () => {
  it('come from the one step there is', () => {
    expect(resultsOf({ nodes: [step('a', 'view')], edges: [] }, rules)).toEqual({ a: ['out'] });
  });

  it('come from the last of two steps in line', () => {
    expect(resultsOf({ nodes: [step('a', 'view'), step('b', 'count')], edges: [edge('a', 'out', 'b')] }, rules)).toEqual({ a: [], b: ['out'] });
  });

  it('come from both steps one step feeds', () => {
    const canvas = { nodes: [step('a', 'view'), step('b', 'count'), step('c', 'count')], edges: [edge('a', 'out', 'b'), edge('a', 'out', 'c')] };
    expect(resultsOf(canvas, rules)).toEqual({ a: [], b: ['out'], c: ['out'] });
  });

  it('leave out the unused output of a tool with two when the other one feeds a step', () => {
    const canvas = { nodes: [step('a', 'split'), step('b', 'count')], edges: [edge('a', 'first', 'b')] };
    expect(resultsOf(canvas, rules)).toEqual({ a: [], b: ['out'] });
  });

  it('follow a step marked by hand, and only with outputs its tool has', () => {
    const canvas = { nodes: [step('a', 'split', ['second', 'gone']), step('b', 'count')], edges: [edge('a', 'first', 'b')] };
    expect(resultsOf(canvas, rules)).toEqual({ a: ['second'], b: ['out'] });
  });

  it('turn on and off, but the last one of a workflow stays', () => {
    const canvas: Canvas = { nodes: [step('a', 'view'), step('b', 'count')], edges: [edge('a', 'out', 'b')] };
    const on = setResult(canvas, 'a', 'out', true, rules);
    if ('error' in on) throw new Error(on.error);
    expect(resultsOf(on.canvas, rules)).toEqual({ a: ['out'], b: ['out'] });
    const off = setResult(on.canvas, 'b', 'out', false, rules);
    if ('error' in off) throw new Error(off.error);
    expect(resultsOf(off.canvas, rules)).toEqual({ a: ['out'], b: [] });
    expect(setResult(off.canvas, 'a', 'out', false, rules)).toEqual({ error: ONE_RESULT });
  });

  it('come from the usual steps again when the one that gave them is gone', () => {
    const canvas: Canvas = { nodes: [step('a', 'view'), step('b', 'count', []), step('c', 'count')], edges: [edge('a', 'out', 'b'), edge('a', 'out', 'c')] };
    expect(resultsOf(canvas, rules)).toEqual({ a: [], b: [], c: ['out'] });
    const without: Canvas = { nodes: canvas.nodes.slice(0, 2), edges: canvas.edges.slice(0, 1) };
    expect(resultsOf(without, rules)).toEqual({ a: [], b: ['out'] });
  });

  it('are looked at one workflow at a time', () => {
    const canvas: Canvas = { nodes: [step('a', 'view', []), step('b', 'count')], edges: [] };
    expect(resultsOf(canvas, rules)).toEqual({ a: ['out'], b: ['out'] });
  });

  it('keep a list of their own only when it is not the default', () => {
    const canvas = { nodes: [step('a', 'view', []), step('b', 'count', ['out'])], edges: [edge('a', 'out', 'b')] };
    expect(settleResults(canvas, rules).nodes.map((node) => (node as ToolNode).data.results)).toEqual([undefined, undefined]);
  });
});

const EXAMPLES = ['annotation-analysis', 'fasta-roundtrip', 'mas-tree', 'phylogenetics', 'secondary-analysis'];
const example = (name: string) => readFileSync(new URL(`../../../examples/workflows/${name}.json`, import.meta.url), 'utf8');

type Raw = { nodes: { id: string; type: string; data: { label?: string } }[]; edges: { source: string; sourceHandle?: string; target: string }[] };

// What a file says comes back: the step and the output of each Output block.
const returned = (file: Raw) => {
  const outputs = new Set(file.nodes.filter((node) => node.type === 'outputWorkflowNode').map((node) => node.id));
  return file.edges.filter((item) => outputs.has(item.target)).map((item) => `${item.source} ${item.sourceHandle}`).sort();
};

describe('what the nodes of a study would keep', () => {
  const types: Record<string, string[][]> = { align: [['SAM', 'TEXT']], count: [['TEXT']], report: [['TEXT'], ['HTML']], silent: [[]] };
  const named: Pick<Rules, 'toolOf'> = { toolOf: (name) => ({ io: { outputs: types[name].map((list, index) => ({ name: `o${index}`, types: list })) } }) };
  const lets = ['TEXT', 'NUM'];

  it('is nothing when every type of every result may leave, whatever the case', () => {
    expect(heldText({ nodes: [step('a', 'count')], edges: [] }, lets, named)).toBeNull();
    expect(heldText({ nodes: [step('a', 'count')], edges: [] }, ['text'], named)).toBeNull();
    // Only what comes back counts, and not what one step gives to the next.
    expect(heldText({ nodes: [step('a', 'align'), step('b', 'count')], edges: [edge('a', 'o0', 'b')] }, lets, named)).toBeNull();
  });

  it('is a result that can be one type that may not leave, even when it can be another that may', () => {
    expect(heldText({ nodes: [step('a', 'align')], edges: [] }, lets, named)).toBe('align can give SAM, and this study only lets TEXT and NUM leave. Its nodes would send nothing back.');
  });

  it('is only a part when the rest may leave', () => {
    expect(heldText({ nodes: [step('a', 'report')], edges: [] }, lets, named)).toBe('report can give HTML, and this study only lets TEXT and NUM leave. Its nodes would keep that part.');
  });

  it('is a result whose recipe says no type', () => {
    expect(heldText({ nodes: [step('a', 'silent')], edges: [] }, lets, named)).toBe('silent does not say what it gives, and this study only lets TEXT and NUM leave. Its nodes would send nothing back.');
  });
});

describe('the examples', () => {
  it.each(EXAMPLES)('%s comes back with the same Output blocks', (name) => {
    const file = JSON.parse(example(name)) as Raw;
    // Each tool has the outputs the file uses.
    const outputs: Record<string, string[]> = {};
    for (const node of file.nodes) if (node.type === 'workflowNode') outputs[node.data.label!] ??= ['out'];
    for (const item of file.edges) {
      const source = file.nodes.find((node) => node.id === item.source)!;
      if (source.type === 'workflowNode' && item.sourceHandle) outputs[source.data.label!] = [...new Set([...outputs[source.data.label!], item.sourceHandle])];
    }
    const exampleRules = { toolOf: (label: string) => (outputs[label] ? { io: { outputs: outputs[label].map((output) => ({ name: output, types: ['TEXT'] })) } } : undefined) };
    const read = fromFile(example(name));
    if ('error' in read) throw new Error(read.error);
    const again = JSON.parse(toFile(settleResults(read.canvas, exampleRules), { withData: false, rules: exampleRules })) as Raw;
    expect(returned(again)).toEqual(returned(file));
    expect(again.nodes.filter((node) => node.type === 'outputWorkflowNode').every((node) => node.id.startsWith('output-'))).toBe(true);
  });

  it('keeps the results in the middle that fasta-roundtrip and phylogenetics name by hand', () => {
    const middle = (name: string) => {
      const read = fromFile(example(name));
      if ('error' in read) throw new Error(read.error);
      return read.canvas.nodes.filter((node): node is ToolNode => node.type === 'workflowNode' && read.canvas.edges.some((item) => item.source === node.id) && (node.data.results ?? []).length > 0).length;
    };
    expect(middle('fasta-roundtrip')).toBe(2);
    expect(middle('phylogenetics')).toBe(1);
  });

  it('gives a file with no Output blocks the default results', () => {
    const read = fromFile(JSON.stringify({ nodes: [{ id: 'a', type: 'workflowNode', data: { label: 'view' } }], edges: [] }));
    if ('error' in read) throw new Error(read.error);
    expect((read.canvas.nodes[0] as ToolNode).data.results).toBeUndefined();
    expect(resultsOf(read.canvas, rules)).toEqual({ a: ['out'] });
  });
});
