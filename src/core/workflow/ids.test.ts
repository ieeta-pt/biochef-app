import { describe, expect, it } from 'vitest';
import { countedAlone, freshIds, makesRuleName, newId } from './ids';
import catalogue from './testdata/catalogue-ids.json';

describe('newId', () => {
  it('takes the first number free on the canvas', () => {
    expect(newId('input', [])).toBe('input-1');
    expect(newId('input', ['input-1', 'input-3'])).toBe('input-2');
    expect(newId('samtools.sort', ['samtools.sort-1', 'input-1'])).toBe('samtools.sort-2');
  });

  it('does not give an id that makes the same rule as another', () => {
    expect(newId('fastq.info', ['fastq-info-1'])).toBe('fastq.info-2');
  });

  it('gives ids the agent accepts', () => {
    for (const prefix of ['input', 'output', 'samtools.sort', 'bcftools.view', 'gto_fasta_to_seq', 'minimap2.align']) {
      expect(makesRuleName(newId(prefix, []))).toBe(true);
    }
    expect(makesRuleName('2pass-1')).toBe(false);
    expect(makesRuleName('a b-1')).toBe(false);
  });

  it('gives a usable id for each of the 255 tools of the catalogue', () => {
    expect(catalogue).toHaveLength(255);
    expect(catalogue.filter((id: string) => !makesRuleName(newId(id, [])))).toEqual([]);
  });
});

describe('countedAlone', () => {
  const step = (id: string) => ({ id, type: 'workflowNode' as const, position: { x: 0, y: 0 }, data: { label: 'View (BCFtools)' } });
  it('counts each kind of block from one, in the order they are, and the lines and the name go with them', () => {
    const alone = countedAlone({
      nodes: [{ id: 'input-3', type: 'inputWorkflowNode' as const, position: { x: 0, y: 0 }, data: { label: 'Input' } }, step('bcftools.view-7'), step('bcftools.view-4')],
      edges: [
        { id: 'a', source: 'input-3', sourceHandle: 'out', target: 'bcftools.view-7', targetHandle: 'in' },
        { id: 'b', source: 'bcftools.view-7', sourceHandle: 'out', target: 'bcftools.view-4', targetHandle: 'in' },
      ],
      names: { 'input-3': 'Allele frequency' },
    });
    expect(alone.nodes.map((node) => node.id)).toEqual(['input-1', 'bcftools.view-1', 'bcftools.view-2']);
    expect(alone.edges.map((edge) => `${edge.source}>${edge.target}`)).toEqual(['input-1>bcftools.view-1', 'bcftools.view-1>bcftools.view-2']);
    expect(alone.names).toEqual({ 'input-1': 'Allele frequency' });
    expect(countedAlone(alone)).toEqual(alone);
  });
});

describe('freshIds', () => {
  const template = {
    nodes: [
      { id: 'in', type: 'inputWorkflowNode' as const, position: { x: 0, y: 0 }, data: { label: 'Input' } },
      { id: '2pass', type: 'workflowNode' as const, position: { x: 0, y: 80 }, data: { label: 'Align (muscle)' } },
      { id: 'class', type: 'workflowNode' as const, position: { x: 0, y: 160 }, data: { label: 'Build Tree (FastTree)' } },
    ],
    edges: [
      { id: 'e1', source: 'in', sourceHandle: 'out', target: '2pass', targetHandle: 'in' },
      { id: 'e2', source: '2pass', sourceHandle: 'out', target: 'class', targetHandle: 'in' },
    ],
    names: { in: 'Alignment and tree' },
  };
  const toolId = (label: string) => (label === 'Align (muscle)' ? 'muscle.align' : undefined);

  it('gives each block an id free on the canvas, and the links and names go with it', () => {
    const fresh = freshIds(template, ['input-1'], toolId);
    expect(fresh.nodes.map((node) => node.id)).toEqual(['input-2', 'muscle.align-1', 'build-tree-fasttree-1']);
    expect(fresh.edges.map((edge) => `${edge.source}>${edge.target}`)).toEqual(['input-2>muscle.align-1', 'muscle.align-1>build-tree-fasttree-1']);
    expect(fresh.names).toEqual({ 'input-2': 'Alignment and tree' });
  });

  it('lets the same workflow in twice', () => {
    const first = freshIds(template, [], toolId);
    const second = freshIds(template, first.nodes.map((node) => node.id), toolId);
    const ids = [...first.nodes, ...second.nodes].map((node) => node.id);
    expect(new Set(ids).size).toBe(6);
    expect(new Set([...first.edges, ...second.edges].map((edge) => edge.id)).size).toBe(4);
  });

  it('never keeps an id that a node would refuse', () => {
    const fresh = freshIds(template, []);
    expect(fresh.nodes.map((node) => node.id)).not.toContain('2pass');
    expect(fresh.nodes.every((node) => makesRuleName(node.id))).toBe(true);
    const odd = freshIds({ nodes: [{ ...template.nodes[1], data: { label: '2-pass' } }], edges: [] }, []);
    expect(odd.nodes[0].id).toBe('step-1');
  });
});
