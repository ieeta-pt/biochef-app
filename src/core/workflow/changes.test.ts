import { describe, expect, it } from 'vitest';
import { changesOf } from './changes';
import type { Canvas, CanvasNode, ParameterValue, ToolNode, ToolShape } from './types';

const VIEW: ToolShape = { io: { inputs: [{ name: 'in', types: ['VCF'] }], outputs: [{ name: 'out', types: ['VCF'] }] }, parameters: [{ name: 'include', type: 'string' }, { name: 'drop_genotypes', type: 'flag' }] };
const rules = { toolOf: () => VIEW };
const on = (value: string): ParameterValue => ({ enabled: true, value });
const step = (id: string, label: string, paramValues: Record<string, ParameterValue> = {}): ToolNode => ({ id, type: 'workflowNode', position: { x: 0, y: 0 }, data: { label, paramValues } });
const data: CanvasNode = { id: 'input-1', type: 'inputWorkflowNode', position: { x: 0, y: 0 }, data: { label: 'Input' } };
const joined = (...ids: [string, string][]) => ids.map(([source, target]) => ({ id: `${source}-${target}`, source, sourceHandle: 'out', target, targetHandle: 'in' }));
const chain = (...steps: ToolNode[]): Canvas => ({ nodes: [data, ...steps], edges: joined(...steps.map((each, i): [string, string] => [i === 0 ? 'input-1' : steps[i - 1].id, each.id])) });

describe('what changed in an approved workflow', () => {
  const was = chain(step('view-1', 'View (BCFtools)', { include: on('INFO/DP>=20') }), step('query-1', 'Query (BCFtools)'));

  it('says which value changed, from what and to what', () => {
    const now = (values: Record<string, ParameterValue>) => changesOf(was, chain(step('view-1', 'View (BCFtools)', values), step('query-1', 'Query (BCFtools)')), rules);
    expect(now({ include: on('INFO/DP>=30') })).toEqual(['You changed include in View (BCFtools) from INFO/DP>=20 to INFO/DP>=30.']);
    expect(now({})).toEqual(['You took away include in View (BCFtools), which was INFO/DP>=20.']);
    expect(now({ include: on('INFO/DP>=20'), drop_genotypes: on('') })).toEqual(['You turned on drop genotypes in View (BCFtools).']);
    expect(now({ include: on(`INFO/DP>=20 && ${'A'.repeat(60)}`) })[0].length).toBeLessThan(110);
    expect(changesOf(chain(step('view-1', 'View (BCFtools)')), chain(step('view-1', 'View (BCFtools)', { include: on('a') })), rules)).toEqual(['You set include in View (BCFtools) to a.']);
  });

  it('says each step that came or went', () => {
    expect(changesOf(was, chain(step('view-1', 'View (BCFtools)', { include: on('INFO/DP>=20') }), step('sort-1', 'Sort (BCFtools)')), rules)).toEqual(['You added Sort (BCFtools).', 'You took out Query (BCFtools).']);
  });

  it('says it when only what comes back, or only the lines, changed', () => {
    const back = { ...was, nodes: was.nodes.map((node) => (node.id === 'view-1' ? ({ ...node, data: { ...node.data, results: ['out'] } } as ToolNode) : node)) };
    expect(changesOf(was, back, rules)).toEqual(['You changed what comes back from View (BCFtools).']);
    const two = chain(step('a-1', 'View (BCFtools)'), step('b-1', 'Query (BCFtools)'), step('c-1', 'Sort (BCFtools)'));
    const swapped: Canvas = { nodes: two.nodes, edges: joined(['input-1', 'b-1'], ['b-1', 'a-1'], ['a-1', 'c-1']) };
    expect(changesOf(two, swapped, rules)).toEqual(['You changed how its blocks join.']);
  });
});
