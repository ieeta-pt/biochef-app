import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  fromFile,
  hasInputData,
  looksLikeWorkflow,
  matchTools,
  missingTool,
  NOT_A_WORKFLOW,
  NOT_JSON,
  toFile,
  toolReference,
  type CatalogueTool,
  type WorkflowFile,
} from './file';
import type { InputNode, ToolNode } from './types';

const NO_TOOLS = { toolOf: () => undefined };

const DIGEST = `sha256:${'a'.repeat(64)}`;
const NEWER = `sha256:${'b'.repeat(64)}`;

const canvas: WorkflowFile = {
  nodes: [
    { id: 'input-1', type: 'inputWorkflowNode', position: { x: 0, y: 200 }, data: { label: 'Input', outputs: { out: { kind: 'text', data: '>s\nACGT\n' } } } },
    {
      id: 'bcftools.view-2',
      type: 'workflowNode',
      position: { x: 200, y: 200 },
      data: {
        label: 'bcftools view',
        repo: toolReference('biochef-plugins-bcftools.view', DIGEST),
        version: '1.21-bc.1',
        paramValues: { threads: { enabled: true, value: '4' }, quiet: { enabled: false, value: true } },
      },
    },
    { id: 'output-3', type: 'outputWorkflowNode', position: { x: 400, y: 200 }, data: { label: 'Output' } },
  ],
  edges: [
    { id: 'e1', type: 'workflowEdge', source: 'input-1', sourceHandle: 'out', target: 'bcftools.view-2', targetHandle: 'in' },
    { id: 'e2', type: 'workflowEdge', source: 'bcftools.view-2', sourceHandle: 'out', target: 'output-3', targetHandle: 'in' },
  ],
  viewport: { x: 10, y: -20, zoom: 1.5 },
};

const catalogue: CatalogueTool[] = [
  { name: 'bcftools view', repo: 'biochef-plugins-bcftools.view', version: '1.21-bc.1', digest: DIGEST },
];

const opened = (text: string) => {
  const read = fromFile(text);
  if ('error' in read) throw new Error(read.error);
  return read.canvas;
};

const EXAMPLES = ['annotation-analysis', 'fasta-roundtrip', 'mas-tree', 'phylogenetics', 'secondary-analysis'];
const example = (name: string) => readFileSync(new URL(`../../../examples/workflows/${name}.json`, import.meta.url), 'utf8');

describe('a workflow file', () => {
  it('gives back the same canvas when it is exported and imported, with its results as Output blocks', () => {
    const rules = { toolOf: (name: string) => (name === 'bcftools view' ? { io: { outputs: [{ name: 'out', types: ['VCF'] }] } } : undefined) };
    const steps = canvas.nodes.filter((node) => node.type !== 'outputWorkflowNode');
    const plain: WorkflowFile = { ...canvas, nodes: steps, edges: [canvas.edges[0]] };
    const written = JSON.parse(toFile(plain, { withData: true, rules }));
    expect(written.nodes.filter((node: { type: string }) => node.type === 'outputWorkflowNode').map((node: { id: string }) => node.id)).toEqual(['output-bcftools.view-2-out']);
    const again = opened(toFile(plain, { withData: true, rules }));
    expect(again.edges).toEqual([canvas.edges[0]]);
    expect(again.viewport).toEqual(canvas.viewport);
    expect(again.nodes.map(({ id, type, position }) => ({ id, type, position }))).toEqual(steps.map(({ id, type, position }) => ({ id, type, position })));
    expect(again.nodes[0].data).toMatchObject(canvas.nodes[0].data);
    expect(again.nodes[1].data).toMatchObject({ ...canvas.nodes[1].data, results: ['out'] });
    expect(toFile(again, { withData: true, rules })).toBe(toFile(opened(toFile(again, { withData: true, rules })), { withData: true, rules }));
  });

  it('leaves the input data out unless asked for it', () => {
    const without = opened(toFile(canvas, { withData: false, rules: NO_TOOLS }));
    expect(without.nodes[0].data).toMatchObject({ outputs: {} });
    expect(hasInputData(canvas)).toBe(true);
    expect(hasInputData(without)).toBe(false);
  });

  it('names a file only when what it holds goes too', () => {
    const named = (out: unknown): WorkflowFile => ({ ...canvas, nodes: [{ id: 'input-1', type: 'inputWorkflowNode', position: { x: 0, y: 0 }, data: { label: 'Input', fileName: 'maria_silva.vcf', unzippedFrom: 'maria_silva.vcf.gz', readAs: 'VCF', outputs: { out } } }], edges: [] });
    const words = named({ kind: 'text', data: 'chr1' });
    expect(toFile(words, { withData: false, rules: NO_TOOLS })).not.toContain('maria_silva');
    expect(opened(toFile(words, { withData: false, rules: NO_TOOLS })).nodes[0].data).toMatchObject({ readAs: 'VCF' });
    expect(opened(toFile(words, { withData: true, rules: NO_TOOLS })).nodes[0].data).toMatchObject({ fileName: 'maria_silva.vcf', unzippedFrom: 'maria_silva.vcf.gz' });
    // A block with nothing in it is no example either.
    const sample = { ...words, nodes: [{ ...words.nodes[0], data: { ...words.nodes[0].data, label: 'Example VCF' } } as InputNode] };
    expect([false, true].map((withData) => opened(toFile(sample, { withData, rules: NO_TOOLS })).nodes[0].data.label)).toEqual(['Input', 'Example VCF']);
    // Only text goes in a file, so a BAM stays out even when the data was asked for.
    expect(toFile(named({ kind: 'binary', data: new Uint8Array([1]) }), { withData: true, rules: NO_TOOLS })).not.toContain('maria_silva');
  });

  it.each(EXAMPLES)('opens the example %s, made before tools named their build', (name) => {
    const file = JSON.parse(example(name));
    const read = opened(example(name));
    const outputs = new Set(file.nodes.filter((node: { type: string }) => node.type === 'outputWorkflowNode').map((node: { id: string }) => node.id));
    expect(read.nodes.map((node) => node.id)).toEqual(file.nodes.map((node: { id: string }) => node.id).filter((id: string) => !outputs.has(id)));
    expect(read.edges).toHaveLength(file.edges.filter((edge: { target: string }) => !outputs.has(edge.target)).length);
    const labels = file.nodes.filter((node: { type: string }) => node.type === 'workflowNode').map((node: { data: { label: string } }) => node.data.label);
    const tools = labels.map((label: string) => ({ name: label, repo: `pkg-${label}`, version: '1', digest: DIGEST }));
    const { canvas: matched, matches } = matchTools(read, tools);
    expect(matches.every((match) => match.state === 'same')).toBe(true);
    for (const node of matched.nodes.filter((node): node is ToolNode => node.type === 'workflowNode')) {
      expect(node.data.repo).toBe(`pkg-${node.data.label}@${DIGEST}`);
    }
  });

  it('opens a step that names its package and not its name, and one that has neither is refused', () => {
    const onlyRepo = JSON.stringify({ nodes: [{ id: 's', type: 'workflowNode', data: { repo: 'biochef-plugins-bcftools.view' } }] });
    const { canvas: matched } = matchTools(opened(onlyRepo), catalogue);
    expect(matched.nodes[0].data.label).toBe('bcftools view');
    expect(fromFile(JSON.stringify({ nodes: [{ id: 's', type: 'workflowNode', data: {} }] }))).toEqual({ error: missingTool('s') });
  });

  it.each([
    ['not JSON', '{"nodes": [', NOT_JSON],
    ['JSON of something else', '{"name": "a recipe"}', NOT_A_WORKFLOW],
    ['an array', '[1, 2]', NOT_A_WORKFLOW],
    ['null', 'null', NOT_A_WORKFLOW],
    ['a block without an id', '{"nodes": [{"type": "inputWorkflowNode"}]}', NOT_A_WORKFLOW],
    ['two blocks with the same id', '{"nodes": [{"id": "a", "type": "inputWorkflowNode"}, {"id": "a", "type": "outputWorkflowNode"}]}', NOT_A_WORKFLOW],
    ['a block of an unknown type', '{"nodes": [{"id": "a", "type": "script"}]}', NOT_A_WORKFLOW],
  ])('says what is wrong with %s', (_, text, error) => {
    expect(fromFile(text)).toEqual({ error });
  });

  it('keeps only the known fields, with the right types', () => {
    const read = opened(
      JSON.stringify({
        nodes: [
          { id: 'a', type: 'inputWorkflowNode', position: { x: 'far' }, data: { outputs: { out: { kind: 'reference', data: 'b_1' }, x: { kind: 'text', data: 3 } }, script: 'x' } },
          { id: 'b', type: 'workflowNode', data: { label: 'bcftools view', repo: 42, paramValues: { t: { enabled: 'yes', value: { x: 1 } }, __proto__: { enabled: true } }, run: 'rm -rf' } },
        ],
        edges: [{ source: 'a', target: 'b', sourceHandle: 5, onClick: 'x' }, { source: 'a', target: 'nobody' }, { source: 'nobody', target: 'b' }, 'edge'],
        viewport: { x: 1, y: 2, zoom: 'big' },
      }),
    );
    expect(read.nodes[0]).toEqual({ id: 'a', type: 'inputWorkflowNode', position: { x: 0, y: 0 }, data: { label: 'Input', outputs: {} } });
    expect(read.nodes[1].data).not.toHaveProperty('repo');
    expect(read.nodes[1].data).not.toHaveProperty('run');
    expect((read.nodes[1] as ToolNode).data.paramValues).toEqual({ t: { enabled: false } });
    expect(read.edges).toEqual([{ id: 'xy-edge__a-b', type: 'workflowEdge', source: 'a', sourceHandle: null, target: 'b', targetHandle: null }]);
    expect(read).not.toHaveProperty('viewport');
  });

  it('does not let a parameter called __proto__ change what an object is', () => {
    const read = opened('{"nodes": [{"id": "b", "type": "workflowNode", "data": {"label": "x", "paramValues": {"__proto__": {"enabled": true, "value": "1"}}}}]}');
    const parameters = (read.nodes[0] as ToolNode).data.paramValues!;
    expect(Object.getPrototypeOf(parameters)).toBe(Object.prototype);
    expect(Object.keys(parameters)).toEqual([]);
  });

  it('keeps data kept in the browser only when reading a draft', () => {
    const text = JSON.stringify({ nodes: [{ id: 'a', type: 'inputWorkflowNode', data: { outputs: { out: { kind: 'reference', data: 'b_1' } } } }] });
    expect(opened(text).nodes[0].data).toEqual({ label: 'Input', outputs: {} });
    const draft = fromFile(text, { references: true });
    expect('canvas' in draft && draft.canvas.nodes[0].data).toEqual({ label: 'Input', outputs: { out: { kind: 'reference', data: 'b_1' } } });
  });

  it('opens a file with 10 000 blocks', () => {
    const nodes = Array.from({ length: 10000 }, (_, i) => ({ id: `n${i}`, type: 'inputWorkflowNode', position: { x: i, y: 0 } }));
    expect(opened(JSON.stringify({ nodes, edges: [] })).nodes).toHaveLength(10000);
  });
});

describe('the tools of a file and the catalogue', () => {
  it('finds the same build', () => {
    const { canvas: matched, matches } = matchTools(canvas, catalogue);
    expect(matches).toEqual([{ step: 'bcftools.view-2', tool: 'bcftools view', state: 'same' }]);
    expect(matched.nodes[1].data).toMatchObject({ repo: `biochef-plugins-bcftools.view@${DIGEST}`, version: '1.21-bc.1' });
  });

  it('takes the build the catalogue has now, and says which versions', () => {
    const now = [{ ...catalogue[0], version: '1.24-bc.1', digest: NEWER }];
    const { canvas: matched, matches } = matchTools(canvas, now);
    expect(matches).toEqual([{ step: 'bcftools.view-2', tool: 'bcftools view', state: 'other version', was: '1.21-bc.1', now: '1.24-bc.1' }]);
    expect(matched.nodes[1].data).toMatchObject({ repo: `biochef-plugins-bcftools.view@${NEWER}`, version: '1.24-bc.1' });
  });

  it('sees another version when the file names no build', () => {
    const old: WorkflowFile = { ...canvas, nodes: canvas.nodes.map((node) => (node.type === 'workflowNode' ? { ...node, data: { ...node.data, repo: 'biochef-plugins-bcftools.view' } } : node)) };
    const { matches } = matchTools(old, [{ ...catalogue[0], version: '1.24-bc.1' }]);
    expect(matches[0]).toMatchObject({ state: 'other version', was: '1.21-bc.1', now: '1.24-bc.1' });
  });

  it('sees another build of the same version', () => {
    const { matches } = matchTools(canvas, [{ ...catalogue[0], digest: NEWER }]);
    expect(matches[0].state).toBe('other version');
  });

  it('leaves out a step whose tool is gone, with its edges', () => {
    const { canvas: matched, matches } = matchTools(canvas, []);
    expect(matches).toEqual([{ step: 'bcftools.view-2', tool: 'bcftools view', state: 'missing' }]);
    expect(matched.nodes.map((node) => node.id)).toEqual(['input-1', 'output-3']);
    expect(matched.edges).toEqual([]);
  });

  it('keeps only the package when the catalogue is not signed', () => {
    const { canvas: matched } = matchTools(canvas, [{ name: 'bcftools view', repo: 'biochef-dev-plugins-bcftools.view' }]);
    expect(matched.nodes[1].data).toMatchObject({ repo: 'biochef-dev-plugins-bcftools.view' });
    expect(matched.nodes[1].data).not.toHaveProperty('version');
  });
});

describe('a JSON file let go of on the canvas', () => {
  it('is a workflow when it has nodes, or names them and does not read, and data otherwise', () => {
    expect(looksLikeWorkflow('{"nodes": [], "edges": []}')).toBe(true);
    expect(looksLikeWorkflow('{"nodes": [{"id": "a"')).toBe(true);
    expect(looksLikeWorkflow('{"a": 1}')).toBe(false);
    expect(looksLikeWorkflow('[{"nodes": 1}]')).toBe(false);
    expect(looksLikeWorkflow('{"a": ')).toBe(false);
  });
});

describe('a workflow file written with results on the canvas', () => {
  it('is the same, byte for byte, as one written without them', () => {
    const rules = { toolOf: (name: string) => (name === 'bcftools view' ? { io: { outputs: [{ name: 'out', types: ['VCF'] }] } } : undefined) };
    const tested = {
      ...canvas,
      nodes: canvas.nodes.map((node) =>
        node.type === 'workflowNode'
          ? { ...node, data: { ...node.data, outputs: { out: { kind: 'text', data: '##fileformat=VCFv4.2\n' } }, run: { failed: false, message: '', log: 'ran' }, nodeRuns: [], progress: 'Node 1, 1 of 2', ran: { tool: 'x', values: '[]', inputs: [] } } }
          : node,
      ),
    } as typeof canvas;
    expect(toFile(tested, { withData: true, rules })).toBe(toFile(canvas, { withData: true, rules }));
    expect(toFile(tested, { withData: false, rules })).toBe(toFile(canvas, { withData: false, rules }));
  });
});
