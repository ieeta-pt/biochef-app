import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CanvasNode } from '../core/workflow/types';

const folder = new URL('../../examples/workflows/', import.meta.url);
const read = (name: string) => readFileSync(new URL(name, folder), 'utf8');
const fetched = vi.hoisted(() => ({ names: [] as string[] }));
vi.stubGlobal('fetch', async (url: string) => {
  const name = url.replace('examples/workflows/', '');
  fetched.names.push(name);
  try {
    return new Response(read(name));
  } catch {
    return new Response('', { status: 404 });
  }
});

// A catalogue made in the test from the tools the templates name, with the inputs and outputs
// their links use and the parameters their steps set.
type Ports = { inputs: Set<string>; outputs: Set<string>; parameters: Map<string, string> };
const catalogue = vi.hoisted(() => ({ tools: new Map<string, Ports>(), gone: '' }));
vi.mock('./registry/catalog', () => ({
  catalogueTools: () => [...catalogue.tools.keys()].filter((name) => name !== catalogue.gone).map((name) => ({ name, repo: `pkg-${name}`, version: '1', digest: 'sha256:a' })),
  loadTool: async () => true,
  getTool: (name: string) => {
    const ports = catalogue.tools.get(name);
    const list = (names: Set<string> | undefined) => [...(names ?? [])].map((port) => ({ name: port, types: ['TEXT'] }));
    return ports && { io: { inputs: list(ports.inputs), outputs: list(ports.outputs) }, parameters: [...ports.parameters].map(([name, type]) => ({ name, type })) };
  },
}));

const { loadTemplate, loadTemplates, templatesUsing } = await import('./templates');
const { openWorkflow } = await import('./openWorkflow');

const index = JSON.parse(read('index.json')) as { file: string; name: string }[];
for (const { file } of index) {
  const workflow = JSON.parse(read(file)) as { nodes: CanvasNode[]; edges: { source: string; target: string; sourceHandle: string; targetHandle: string }[] };
  const label = (id: string) => workflow.nodes.find((node) => node.id === id && node.type === 'workflowNode')?.data.label;
  for (const node of workflow.nodes) if (node.type === 'workflowNode') catalogue.tools.set(node.data.label, catalogue.tools.get(node.data.label) ?? { inputs: new Set(), outputs: new Set(), parameters: new Map() });
  for (const node of workflow.nodes) {
    if (node.type !== 'workflowNode') continue;
    for (const [name, value] of Object.entries(node.data.paramValues ?? {})) catalogue.tools.get(node.data.label)!.parameters.set(name, typeof value.value === 'boolean' ? 'boolean' : typeof value.value === 'number' ? 'integer' : 'string');
  }
  for (const edge of workflow.edges) {
    const from = label(edge.source);
    const to = label(edge.target);
    if (from) catalogue.tools.get(from)!.outputs.add(edge.sourceHandle);
    if (to) catalogue.tools.get(to)!.inputs.add(edge.targetHandle);
  }
}

beforeEach(() => {
  catalogue.gone = '';
});

describe('the templates', () => {
  it('come from the index next to the page, asked for once', async () => {
    fetched.names = [];
    const templates = await loadTemplates();
    await loadTemplates();
    expect(templates.map((template) => template.file)).toEqual(index.map((entry) => entry.file));
    expect(fetched.names).toEqual(['index.json']);
  });

  it.each(index.map((entry) => entry.file))('%s opens with every link and every step', async (file) => {
    const template = (await loadTemplates()).find((entry) => entry.file === file)!;
    const saved = await loadTemplate(template);
    const result = await openWorkflow(saved);
    if ('notLoaded' in result) throw new Error(result.notLoaded.join());
    expect(result.notices.map((notice) => notice.text)).toEqual([]);
    expect(result.canvas.edges).toHaveLength(saved.edges.length);
    expect(result.canvas.nodes).toHaveLength(saved.nodes.length);
    const inputs = result.canvas.nodes.filter((node) => node.type === 'inputWorkflowNode');
    expect(inputs.every((node) => node.data.outputs?.out)).toBe(true);
  });

  it('say which tool the catalogue no longer has, and open without it', async () => {
    catalogue.gone = 'Build Tree (FastTree)';
    const template = (await loadTemplates()).find((entry) => entry.file === 'mas-tree.json')!;
    const result = await openWorkflow(await loadTemplate(template));
    if ('notLoaded' in result) throw new Error(result.notLoaded.join());
    expect(result.notices.map((notice) => notice.text).join(' ')).toContain('Build Tree (FastTree)');
    expect(result.canvas.nodes.map((node) => node.id)).not.toContain('tree');
  });

  it('are found by the tools their steps use', async () => {
    expect((await templatesUsing('Align (muscle)')).map((template) => template.file)).toEqual(['mas-tree.json', 'phylogenetics.json']);
    expect(await templatesUsing('Nothing like it')).toEqual([]);
  });
});

describe('the index', () => {
  it('says the types each template takes, as the editor reads its example data', async () => {
    const { workflowRules } = await import('./workflowRules');
    for (const template of await loadTemplates()) {
      const saved = await loadTemplate(template);
      const given = saved.nodes.flatMap((node) => (node.type === 'inputWorkflowNode' ? workflowRules.detectTypes(node.data.outputs?.out).slice(0, 1) : []));
      expect([template.file, ...new Set(given)].sort()).toEqual([template.file, ...template.takes].sort());
    }
  });
});
