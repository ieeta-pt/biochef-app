import { describe, expect, it } from 'vitest';
import { sameAsStudy } from './inStudy';
import { formOf } from './studyForm';
import type { WorkflowFile } from './file';
import type { CanvasNode, ToolNode, ToolShape } from './types';

const VIEW: ToolShape = { io: { inputs: [{ name: 'in', types: ['VCF'] }], outputs: [{ name: 'out', types: ['VCF'] }] }, parameters: [{ name: 'include', type: 'string' }] };
const rules = { toolOf: () => VIEW };
const canvas = (include: string): WorkflowFile => ({
  nodes: [
    { id: 'input-1', type: 'inputWorkflowNode', position: { x: 0, y: 0 }, data: { label: 'Input' } },
    { id: 'bcftools.view-1', type: 'workflowNode', position: { x: 0, y: 100 }, data: { label: 'View (BCFtools)', repo: 'view@sha256:a', paramValues: { include: { enabled: true, value: include } } } },
  ],
  edges: [{ id: 'e', source: 'input-1', sourceHandle: 'out', target: 'bcftools.view-1', targetHandle: 'in' }],
  names: { 'input-1': 'Allele frequency' },
});

describe('a workflow is still the one the study has', () => {
  const study = { workflow: formOf(canvas('INFO/DP>=20'), rules) };

  it('after what the nodes do not see changes: the name, the places, the data, and a block that joins', () => {
    const now = canvas('INFO/DP>=20');
    const nodes: CanvasNode[] = [
      ...now.nodes.map((node) => ({ ...node, position: { x: 500, y: node.position.y * 2 }, data: { ...node.data, ...(node.type === 'inputWorkflowNode' && { fileName: 'a.vcf', outputs: { out: { kind: 'text', data: 'chr1' } } }) } }) as CanvasNode),
      { id: 'join-1', type: 'combineNode', position: { x: 0, y: 300 }, data: { label: 'Mean across nodes', kind: 'mean' } },
    ];
    const edges = [...now.edges, { id: 'j', source: 'bcftools.view-1', sourceHandle: 'out', target: 'join-1', targetHandle: 'in' }];
    expect(sameAsStudy({ nodes, edges, names: { 'input-1': 'Another name' } }, study, rules)).toBe(true);
  });

  it('and not after a value, a build of a tool or a step changes', () => {
    expect(sameAsStudy(canvas('INFO/DP>=30'), study, rules)).toBe(false);
    const built = canvas('INFO/DP>=20');
    (built.nodes[1] as ToolNode).data.repo = 'view@sha256:b';
    expect(sameAsStudy(built, study, rules)).toBe(false);
    const less = canvas('INFO/DP>=20');
    expect(sameAsStudy({ ...less, nodes: less.nodes.slice(0, 1), edges: [] }, study, rules)).toBe(false);
  });
});
