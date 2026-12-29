import { describe, expect, it } from 'vitest';
import { invocationsOf } from './invocations';
import { hasValue, lacksOf, leftOut, NEEDED, NUMBER, reconcileParameters, setParameter, shownParameters, startingValues, WHOLE_NUMBER } from './parameters';
import { workflowLacks } from './lacks';
import type { Canvas, Rules, ToolNode, ToolParameter, ToolShape } from './types';

const parameters: ToolParameter[] = [
  { name: 'threads', type: 'integer', flag: '-t' },
  { name: 'pattern', type: 'string', required: true },
  { name: 'rate', type: 'float', flag: '-r' },
  { name: 'quiet', type: 'flag', flag: '-q' },
];
const grep: ToolShape = { io: { inputs: [{ name: 'in', types: ['TEXT'] }], outputs: [{ name: 'out', types: ['TEXT'] }] }, parameters };
// As dwgsim.simulate.single: a hidden required parameter whose default is 0.
const dwgsim: ToolShape = {
  io: { inputs: [{ name: 'in', types: ['FASTA'] }], outputs: [{ name: 'out', types: ['FASTQ'] }] },
  parameters: [{ name: 'seed', type: 'integer', flag: '-z', required: true, hidden: true, default: 0 }, { name: 'reads', type: 'integer', flag: '-N' }],
};
const filter: ToolShape = { parameters: [{ name: 'expression', type: 'string', required: true, default: 'QUAL>20' }, { name: 'soft', type: 'flag', flag: '-s' }] };
const tools: Record<string, ToolShape> = { grep, dwgsim, 'Filter (BCFtools)': filter };
const rules: Rules = { toolOf: (name) => tools[name], detectTypes: () => ['TEXT', 'FASTA'], isBinaryType: () => false };

const set = (value: unknown) => ({ enabled: true, value });

describe('what a step lacks', () => {
  it('sees a changed value, and a turned off one', () => {
    expect(lacksOf(grep, { pattern: set('ACGT') })).toEqual([]);
    let values = setParameter({ pattern: set('ACGT') }, parameters[1], '');
    expect(values.pattern).toEqual({ enabled: false, value: '' });
    expect(lacksOf(grep, values)).toEqual([{ parameter: 'pattern', text: NEEDED }]);
    values = setParameter(values, parameters[3], true);
    expect(values.quiet).toEqual({ enabled: true, value: true });
  });

  it('says Needed for an empty required parameter, and for one with only spaces', () => {
    expect(lacksOf(grep, {})).toEqual([{ parameter: 'pattern', text: NEEDED }]);
    expect(lacksOf(grep, { pattern: set('  ') })).toEqual([{ parameter: 'pattern', text: NEEDED }]);
  });

  it('takes 0 as a value of a required parameter', () => {
    expect(hasValue(0)).toBe(true);
    expect(lacksOf(dwgsim, { seed: set(0) })).toEqual([]);
  });

  it('refuses an integer with letters, and takes 1e-5 as a number', () => {
    expect(lacksOf(grep, { pattern: set('a'), threads: set('4x') })).toEqual([{ parameter: 'threads', text: WHOLE_NUMBER }]);
    expect(lacksOf(grep, { pattern: set('a'), rate: set('1e-5') })).toEqual([]);
    expect(lacksOf(grep, { pattern: set('a'), rate: set('.5') })).toEqual([]);
    expect(lacksOf(grep, { pattern: set('a'), rate: set('1e') })).toEqual([{ parameter: 'rate', text: NUMBER }]);
  });

  it('shows the parameters with values first, then the required ones, and never the hidden ones', () => {
    expect(shownParameters(grep, { rate: set('2') }).map((parameter) => parameter.name)).toEqual(['rate', 'pattern', 'threads', 'quiet']);
    expect(shownParameters(dwgsim, {}).map((parameter) => parameter.name)).toEqual(['reads']);
  });

  it('lets dwgsim run as soon as it is added', () => {
    const step: ToolNode = { id: 'd', type: 'workflowNode', position: { x: 0, y: 0 }, data: { label: 'dwgsim', paramValues: startingValues(dwgsim) } };
    const canvas: Canvas = { nodes: [{ id: 'i', type: 'inputWorkflowNode', position: { x: 0, y: 0 }, data: { label: 'Input', outputs: { out: { kind: 'text', data: '>a\nACGT' } } } }, step], edges: [{ source: 'i', sourceHandle: 'out', target: 'd', targetHandle: 'in' }] };
    expect(workflowLacks(canvas, ['i', 'd'], rules)).toEqual([]);
    const result = invocationsOf(canvas, ['i', 'd'], rules);
    expect('invocations' in result && result.invocations[0].toolArguments).toEqual(['-z', 0]);
  });

  it('says why a workflow cannot run: a data block with no file, and a value missing', () => {
    const canvas: Canvas = {
      nodes: [
        { id: 'i', type: 'inputWorkflowNode', position: { x: 0, y: 0 }, data: { label: 'Input' } },
        { id: 'g', type: 'workflowNode', position: { x: 0, y: 0 }, data: { label: 'grep', paramValues: {} } },
      ],
      edges: [{ source: 'i', sourceHandle: 'out', target: 'g', targetHandle: 'in' }],
    };
    expect(workflowLacks(canvas, ['i', 'g'], rules)).toEqual([
      { node: 'i', kind: 'Needs a file', text: 'Input needs a file.' },
      { node: 'g', kind: 'Needs a value', text: 'grep needs a value for pattern.' },
    ]);
    // The play says the first, in the order the blocks run, with the step it is about.
    expect(invocationsOf(canvas, ['i', 'g'], rules)).toEqual({ reason: 'Input needs a file.', step: 'i' });
    const filled = { ...canvas, nodes: [{ ...canvas.nodes[0], data: { label: 'Input', outputs: { out: { kind: 'text', data: 'a' } } } }, canvas.nodes[1]] as Canvas['nodes'] };
    expect(invocationsOf(filled, ['i', 'g'], rules)).toEqual({ reason: 'grep needs a value for pattern.', step: 'g' });
  });
});

describe('what a workflow lacks', () => {
  const step = (label: string): ToolNode => ({ id: 's', type: 'workflowNode', position: { x: 0, y: 0 }, data: { label, paramValues: {} } });
  const two: ToolShape = { io: { inputs: [{ name: 'query', types: ['FASTA'] }, { name: 'target', types: ['FASTA'] }], outputs: [] } };
  const one: ToolShape = { io: { inputs: [{ name: 'in', types: ['FASTA'] }], outputs: [] } };
  const shapes: Rules = { ...rules, toolOf: (name) => ({ one, two, random: { io: { inputs: [], outputs: [] } } })[name] };

  it('says which input of a step nothing goes into', () => {
    const data = { id: 'i', type: 'inputWorkflowNode' as const, position: { x: 0, y: 0 }, data: { label: 'Input', outputs: { out: { kind: 'text', data: 'x' } } } };
    const canvas: Canvas = { nodes: [data, step('two')], edges: [{ source: 'i', sourceHandle: 'out', target: 's', targetHandle: 'query' }] };
    expect(workflowLacks(canvas, ['i', 's'], shapes)).toEqual([{ node: 's', kind: 'Needs data', text: 'two has nothing in target.' }]);
    expect(workflowLacks({ nodes: [step('one')], edges: [] }, ['s'], shapes)).toEqual([{ node: 's', kind: 'Needs data', text: 'one has nothing to read.' }]);
    expect(workflowLacks({ nodes: [step('random')], edges: [] }, ['s'], shapes)).toEqual([]);
  });

  it('says that a line does not fit, with the name of the file and the type it gives', () => {
    const csv = { id: 'i', type: 'inputWorkflowNode' as const, position: { x: 0, y: 0 }, data: { label: 'Input', fileName: 't.csv', outputs: { out: { kind: 'text', data: 'x' } } } };
    const canvas: Canvas = { nodes: [csv, step('one')], edges: [{ source: 'i', sourceHandle: 'out', target: 's', targetHandle: 'in' }] };
    const lacks = workflowLacks(canvas, ['i', 's'], { ...shapes, detectTypes: () => ['LIST'] });
    expect(lacks).toEqual([{ node: 's', kind: 'Needs data', text: 'one takes FASTA, and t.csv gives LIST.' }]);
  });
});

describe('the values of a saved step', () => {
  const saved = (paramValues: ToolNode['data']['paramValues']): Canvas => ({ nodes: [{ id: 'f', type: 'workflowNode', position: { x: 0, y: 0 }, data: { label: 'Filter (BCFtools)', paramValues } }], edges: [] });

  it('take the recipe default for a required parameter the file does not name', () => {
    const { canvas, notices } = reconcileParameters(saved({}), rules);
    expect((canvas.nodes[0] as ToolNode).data.paramValues).toEqual({ expression: { enabled: true, value: 'QUAL>20' } });
    expect(notices).toEqual([]);
  });

  it('leave out a value for a parameter the recipe no longer has, and say so', () => {
    const { canvas, notices } = reconcileParameters(saved({ expression: set('DP>3'), min_quality: set('30'), old_off: { enabled: false, value: '1' } }), rules);
    expect((canvas.nodes[0] as ToolNode).data.paramValues).toEqual({ expression: set('DP>3') });
    expect(notices).toEqual([{ severity: 'warning', text: leftOut('Filter (BCFtools)', 'min_quality') }]);
    expect(notices[0].text).toBe('Filter (BCFtools) does not have "min_quality" now, so its value was left out.');
  });
});
