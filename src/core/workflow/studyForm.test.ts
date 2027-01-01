import { describe, expect, it } from 'vitest';
import vectors from '../signed/vectors.json';
import { digest } from '../signed';
import { fromFile, type CatalogueTool, type WorkflowFile } from './file';
import { workflows } from './graph';
import { freshIds } from './ids';
import { ONE_RESULT } from './results';
import {
  drawingMatches,
  drawingOf,
  drawingOfApproved,
  edgeDoesNotFit,
  formOf,
  noDigest,
  notInCatalogue,
  ONE_WORKFLOW,
  oneWorkflow,
  studyForm,
  oneOfEach,
  versionsByName,
  type StudyWorkflow,
} from './studyForm';
import type { Canvas, InputNode, Rules, ToolNode, ToolShape } from './types';

const VIEW = `sha256:${'b'.repeat(64)}`;
const QUERY = `sha256:${'d'.repeat(64)}`;

const TOOLS: Record<string, ToolShape> = {
  'View (BCFtools)': {
    io: { inputs: [{ name: 'in', types: ['VCF'] }], outputs: [{ name: 'out', types: ['VCF'] }] },
    parameters: [
      { name: 'command', type: 'string' },
      { name: 'include', type: 'string' },
      { name: 'threads', type: 'integer' },
      { name: 'drop_genotypes', type: 'flag' },
      { name: 'samples', type: 'string' },
    ],
  },
  'Query (BCFtools)': {
    io: { inputs: [{ name: 'in', types: ['VCF'] }], outputs: [{ name: 'out', types: ['TEXT'] }] },
    parameters: [
      { name: 'command', type: 'string' },
      { name: 'format', type: 'string', required: true },
      { name: 'regions', type: 'string' },
      { name: 'print_header', type: 'flag' },
      { name: 'min_af', type: 'float' },
    ],
  },
};
const rules: Rules = { toolOf: (name) => TOOLS[name], detectTypes: () => ['VCF'], isBinaryType: () => false };
const catalogue: CatalogueTool[] = [
  { name: 'View (BCFtools)', repo: 'biochef-plugins-bcftools.view', digest: VIEW },
  { name: 'Query (BCFtools)', repo: 'biochef-plugins-bcftools.query', digest: QUERY },
];

const fromVectors = (): WorkflowFile => {
  const read = fromFile(JSON.stringify(vectors.canvas_file));
  if ('error' in read) throw new Error(read.error);
  return read.canvas;
};
const tool = (canvas: Canvas, id: string) => canvas.nodes.find((node) => node.id === id) as ToolNode;
const withStep = (canvas: Canvas, id: string, change: (node: ToolNode) => ToolNode): Canvas => ({
  ...canvas,
  nodes: canvas.nodes.map((node) => (node.id === id ? change(node as ToolNode) : node)),
});
const formDigest = (canvas: Canvas) => digest(formOf(canvas, rules));
const QUERY_ID = 'bcftools.query-1766432150000';
const VIEW_ID = 'bcftools.view-1766432100000';

describe('the workflow the nodes approve', () => {
  it('is, from a file of the builder, the workflow and the digest of the example, in any order', async () => {
    const canvas = fromVectors();
    const made = studyForm(canvas, rules, catalogue);
    expect(made).toEqual({ workflow: vectors.canvas_workflow });
    expect(await formDigest(canvas)).toBe(vectors.canvas_workflow_digest);
    const reversed = { ...canvas, nodes: [...canvas.nodes].reverse(), edges: [...canvas.edges].reverse() };
    expect(await formDigest(reversed)).toBe(vectors.canvas_workflow_digest);
  });

  it('puts the blocks in the same order in every language, capitals first', () => {
    const step = (id: string): ToolNode => ({ ...tool(fromVectors(), VIEW_ID), id });
    const ids = formOf({ nodes: [step('a-step'), step('Z-step'), step('é-step')], edges: [] }, rules).nodes.map((node) => node.id);
    expect(ids.filter((id) => id.endsWith('-step'))).toEqual(['Z-step', 'a-step', 'é-step']);
  });

  it('keeps its digest when a block moves or the workflow has another name', async () => {
    const canvas = fromVectors();
    const moved = withStep(canvas, VIEW_ID, (node) => ({ ...node, position: { x: 400, y: 900 }, data: { ...node.data } }));
    expect(await formDigest({ ...moved, names: { [VIEW_ID]: 'Another name' } } as WorkflowFile)).toBe(vectors.canvas_workflow_digest);
  });

  it('changes its digest with a value, an edge or the digest of a tool', async () => {
    const canvas = fromVectors();
    const value = withStep(canvas, VIEW_ID, (node) => ({ ...node, data: { ...node.data, paramValues: { ...node.data.paramValues, threads: { enabled: true, value: 2 } } } }));
    const edge = { ...canvas, edges: canvas.edges.map((e) => (e.target === QUERY_ID ? { ...e, targetHandle: 'other' } : e)) };
    const build = withStep(canvas, QUERY_ID, (node) => ({ ...node, data: { ...node.data, repo: `biochef-plugins-bcftools.query@sha256:${'e'.repeat(64)}` } }));
    for (const changed of [value, edge, build]) expect(await formDigest(changed)).not.toBe(vectors.canvas_workflow_digest);
  });

  it('keeps a value as text, leaves out what the recipe lacks and what is off, and a flag has no value', () => {
    const canvas = withStep(fromVectors(), QUERY_ID, (node) => ({
      ...node,
      data: {
        ...node.data,
        paramValues: {
          format: { enabled: true, value: '%POS' },
          min_af: { enabled: true, value: 0.05 },
          gone_from_recipe: { enabled: true, value: 'x' },
          regions: { enabled: false, value: 'chr22' },
          print_header: { enabled: true, value: true },
        },
      },
    }));
    const query = formOf(canvas, rules).nodes.find((node) => node.id === QUERY_ID);
    expect(query).toEqual({
      id: QUERY_ID,
      type: 'workflowNode',
      data: { repo: tool(canvas, QUERY_ID).data.repo, paramValues: { format: { enabled: true, value: '%POS' }, min_af: { enabled: true, value: '0.05' }, print_header: { enabled: true, value: '' } } },
    });
    expect(JSON.stringify(formOf(canvas, rules))).not.toMatch(/":-?\d/);
  });

  it('brings back an output of a step in the middle when it is chosen', () => {
    const canvas = withStep(fromVectors(), VIEW_ID, (node) => ({ ...node, data: { ...node.data, results: ['out'] } }));
    const { nodes, edges } = formOf(canvas, rules);
    expect(nodes.map((node) => node.id)).toContain(`output-${VIEW_ID}-out`);
    expect(edges).toContainEqual({ source: VIEW_ID, sourceHandle: 'out', target: `output-${VIEW_ID}-out` });
    expect(edges).toContainEqual({ source: VIEW_ID, sourceHandle: 'out', target: QUERY_ID, targetHandle: 'in' });
  });

  it('leaves out the data and the block that joins', () => {
    const base = fromVectors();
    const input = base.nodes.find((node) => node.type === 'inputWorkflowNode') as InputNode;
    const canvas: Canvas = {
      nodes: [
        ...base.nodes.map((node) => (node.id === input.id ? { ...input, data: { ...input.data, fileName: 'person_01.vcf', outputs: { out: { kind: 'text', data: '##fileformat=VCFv4.2\nchr1\t5\n' } } } } : node)),
        { id: 'combine-1', type: 'combineNode', position: { x: 0, y: 600 }, data: { label: 'Sum across nodes', kind: 'sum' } },
      ],
      edges: [...base.edges, { source: QUERY_ID, sourceHandle: 'out', target: 'combine-1', targetHandle: 'in' }],
    };
    expect(studyForm(canvas, rules, catalogue)).toEqual({ workflow: vectors.canvas_workflow });
  });

  it('says what keeps the nodes from approving it', () => {
    const base = fromVectors();
    const noBuild = withStep(base, VIEW_ID, (node) => ({ ...node, data: { ...node.data, repo: 'biochef-plugins-bcftools.view' } }));
    expect(studyForm(noBuild, rules, catalogue)).toEqual({ problems: [noDigest('View (BCFtools)')] });
    const otherBuild = withStep(base, VIEW_ID, (node) => ({ ...node, data: { ...node.data, repo: `biochef-plugins-bcftools.view@sha256:${'f'.repeat(64)}` } }));
    expect(studyForm(otherBuild, rules, catalogue)).toEqual({ problems: [notInCatalogue('View (BCFtools)')] });
    const empty = withStep(base, QUERY_ID, (node) => ({ ...node, data: { ...node.data, paramValues: { format: { enabled: true, value: ' ' } } } }));
    expect(studyForm(empty, rules, catalogue)).toEqual({ problems: ['Query (BCFtools) needs a value for format.'] });
    const wrongEdge = { ...base, edges: base.edges.map((e) => (e.target === QUERY_ID ? { ...e, sourceHandle: 'nope' } : e)) };
    expect(studyForm(wrongEdge, rules, catalogue)).toEqual({ problems: [edgeDoesNotFit('View (BCFtools)', 'Query (BCFtools)')] });
    const noRules = { ...rules, toolOf: (name: string) => (name === 'Query (BCFtools)' ? { ...TOOLS[name], io: { ...TOOLS[name].io, outputs: [] } } : TOOLS[name]) };
    const nothingBack = withStep(base, QUERY_ID, (node) => ({ ...node, data: { ...node.data, results: [] } }));
    expect(studyForm(nothingBack, noRules, catalogue)).toEqual({ problems: [ONE_RESULT] });
    const two = { ...base, nodes: [...base.nodes, { ...tool(base, VIEW_ID), id: 'bcftools.view-9' }] };
    expect(studyForm(two, rules, catalogue)).toEqual({ problems: [ONE_WORKFLOW] });
  });
});

describe('the drawing that goes with it', () => {
  const withFiles = (): WorkflowFile => {
    const base = fromVectors();
    return {
      ...base,
      names: { 'input-1766432000000': 'Allele frequency' },
      nodes: base.nodes.map((node) =>
        node.type === 'inputWorkflowNode'
          ? {
              ...node,
              data: {
                ...node.data,
                label: 'Input',
                fileName: 'person_01.vcf',
                outputs: { out: { kind: 'text', data: 'chr1\t101\tsecret_line_a\n' } },
                moreFiles: [
                  { fileName: 'person_02.vcf', out: { kind: 'text', data: 'chr1\t102\tsecret_line_b\n' } },
                  { fileName: 'person_03.vcf', out: { kind: 'text', data: 'chr1\t103\tsecret_line_c\n' } },
                ],
              },
            }
          : node,
      ),
    };
  };

  it('has no file name and no line of the data, with three files in a data block', () => {
    const text = JSON.stringify({ workflow: formOf(withFiles(), rules), about: { name: 'Allele frequency', canvas: drawingOf(withFiles(), rules) } });
    expect(text).not.toMatch(/person_0|secret_line|chr1/);
    expect(text).toContain('Allele frequency');
  });

  it('has none of the values that are off, which the nodes would not see either', () => {
    const off = withStep(withFiles(), VIEW_ID, (node) => ({ ...node, data: { ...node.data, paramValues: { ...node.data.paramValues, samples: { enabled: false, value: 'person_07' } } } })) as WorkflowFile;
    const drawing = drawingOf(off, rules);
    expect(JSON.stringify(drawing)).not.toContain('person_07');
    expect(JSON.stringify(formOf(off, rules))).toBe(JSON.stringify(formOf(withFiles(), rules)));
  });

  it('keeps only the blocks and the name of the workflow shared', () => {
    const canvas = withFiles();
    const other = { id: 'grep-1', type: 'workflowNode', position: { x: 900, y: 0 }, data: { label: 'Grep', paramValues: {} } } as ToolNode;
    const both: WorkflowFile = { ...canvas, nodes: [...canvas.nodes, other], names: { ...canvas.names, 'grep-1': 'person_04 checks' } };
    const one = oneWorkflow(both, canvas.nodes.map((node) => node.id));
    expect(one.nodes.map((node) => node.id)).not.toContain('grep-1');
    expect(JSON.stringify(drawingOf(one, rules))).not.toContain('person_04');
  });

  it('opens only when its form gives the digest of the workflow', async () => {
    const canvas = withFiles();
    const drawing = drawingOf(canvas, rules);
    expect(await drawingMatches(drawing, vectors.canvas_workflow_digest, rules)).not.toBeNull();
    const another = drawingOf(withStep(canvas, VIEW_ID, (node) => ({ ...node, data: { ...node.data, paramValues: {} } })), rules);
    expect(await drawingMatches(another, vectors.canvas_workflow_digest, rules)).toBeNull();
    // A drawing whose blocks name another tool than their package fools nobody either.
    const renamed = JSON.parse(JSON.stringify(drawing)) as { nodes: { id: string; data: { label: string } }[] };
    renamed.nodes.find((node) => node.id === VIEW_ID)!.data.label = 'Query (BCFtools)';
    expect(await drawingMatches(renamed, vectors.canvas_workflow_digest, rules)).toBeNull();
    expect(await drawingMatches(null, vectors.canvas_workflow_digest, rules)).toBeNull();
    expect(await drawingMatches('not a canvas', vectors.canvas_workflow_digest, rules)).toBeNull();
  });

  it('is drawn from the approved workflow, one block under the other, when it does not match', () => {
    const drawn = drawingOfApproved(vectors.canvas_workflow as StudyWorkflow);
    const ys = Object.fromEntries(drawn.nodes.map((node) => [node.id, node.position.y]));
    expect(ys['input-1766432000000']).toBeLessThan(ys[VIEW_ID]);
    expect(ys[VIEW_ID]).toBeLessThan(ys[QUERY_ID]);
    expect(tool(drawn, QUERY_ID).data).toMatchObject({ repo: tool(fromVectors(), QUERY_ID).data.repo, results: ['out'] });
    expect(drawn.edges).toHaveLength(2);
  });
});

describe('a workflow made beside another that uses the same tools', () => {
  const TOOL_IDS: Record<string, string> = { 'View (BCFtools)': 'bcftools.view', 'Query (BCFtools)': 'bcftools.query' };
  const beside = (canvas: WorkflowFile, incoming: WorkflowFile): WorkflowFile => {
    const added = freshIds(incoming, canvas.nodes.map((node) => node.id), (label) => TOOL_IDS[label]);
    return { nodes: [...canvas.nodes, ...added.nodes], edges: [...canvas.edges, ...added.edges], names: { ...canvas.names, ...added.names } };
  };
  const EMPTY: WorkflowFile = { nodes: [], edges: [] };
  const sent = (canvas: WorkflowFile, which: number) => formDigest(oneWorkflow(canvas, workflows(canvas)[which]));

  it('goes to a study with the digest it has when it is alone', async () => {
    const alone = beside(EMPTY, fromVectors());
    const two = beside(alone, fromVectors());
    expect(two.nodes.map((node) => node.id)).toContain('bcftools.view-2');
    expect([await sent(two, 0), await sent(two, 1)]).toEqual([await sent(alone, 0), await sent(alone, 0)]);
  });

  it('comes back from the study as the one the nodes approved, beside another too', async () => {
    const two = beside(beside(EMPTY, fromVectors()), fromVectors());
    const one = oneWorkflow(two, workflows(two)[1]);
    const read = fromFile(JSON.stringify(drawingOf(one, rules)));
    if ('error' in read) throw new Error(read.error);
    expect(await sent(beside(two, read.canvas), 2)).toBe(await formDigest(one));
  });

  it('comes back as the same one without its drawing, with more than nine steps of one tool', async () => {
    const chain = (count: number): WorkflowFile => ({
      nodes: [
        { id: 'input-1', type: 'inputWorkflowNode', position: { x: 0, y: 0 }, data: { label: 'Input' } },
        ...Array.from({ length: count }, (_, i): ToolNode => ({ id: `bcftools.view-${i + 1}`, type: 'workflowNode', position: { x: 0, y: (i + 1) * 100 }, data: { label: 'View (BCFtools)', repo: `biochef-plugins-bcftools.view@${VIEW}`, paramValues: { threads: { enabled: true, value: String(i + 1) } } } })),
      ],
      edges: Array.from({ length: count }, (_, i) => ({ id: `e${i}`, source: i === 0 ? 'input-1' : `bcftools.view-${i}`, sourceHandle: 'out', target: `bcftools.view-${i + 1}`, targetHandle: 'in' })),
    });
    const approved = formOf(chain(11), rules);
    const drawn = drawingOfApproved(approved);
    const named = { ...drawn, nodes: drawn.nodes.map((node) => (node.type === 'workflowNode' ? { ...node, data: { ...node.data, label: 'View (BCFtools)' } } : node)) } as WorkflowFile;
    expect(await sent(beside(EMPTY, named), 0)).toBe(await digest(approved));
  });
});

describe('the version of a shared workflow', () => {
  it('is its place among those with the same name, by date, and by digest in the same instant', () => {
    const versions = versionsByName([
      { digest: 'sha256:c', about: { name: 'Allele frequency' }, added_at: '2026-12-20T10:00:00Z' },
      { digest: 'sha256:b', about: { name: 'Allele frequency' }, added_at: '2026-12-21T10:00:00Z' },
      { digest: 'sha256:a', about: { name: 'Allele frequency' }, added_at: '2026-12-21T10:00:00Z' },
      { digest: 'sha256:d', about: { name: 'Reads' }, added_at: '2026-12-22T10:00:00Z' },
      { digest: 'sha256:e', about: null, added_at: '2026-12-22T10:00:00Z' },
    ]);
    expect(Object.fromEntries(versions)).toEqual({ 'sha256:c': 1, 'sha256:a': 2, 'sha256:b': 3, 'sha256:d': 1, 'sha256:e': 1 });
  });

  it('counts once one that is in two versions of the study, as the newest of them has it', () => {
    const shared = (digest: string, day: number, study_version: number) => ({ digest, about: { name: 'Allele frequency' }, added_at: `2026-12-${day}T10:00:00Z`, study_version });
    const all = [shared('sha256:a', 20, 1), shared('sha256:b', 21, 1), shared('sha256:c', 22, 1), shared('sha256:b', 21, 2), shared('sha256:c', 22, 2), shared('sha256:d', 23, 2)];
    // The first was taken back before the second version, and keeps its number.
    expect(Object.fromEntries(versionsByName(all))).toEqual({ 'sha256:a': 1, 'sha256:b': 2, 'sha256:c': 3, 'sha256:d': 4 });
    // By when it was first added, whatever the order they come in.
    expect(versionsByName([shared('sha256:a', 25, 2), shared('sha256:b', 21, 1), shared('sha256:a', 20, 1)]).get('sha256:a')).toBe(1);
    expect(oneOfEach(all).map((w) => [w.digest, w.study_version])).toEqual([['sha256:a', 1], ['sha256:b', 2], ['sha256:c', 2], ['sha256:d', 2]]);
  });
});
