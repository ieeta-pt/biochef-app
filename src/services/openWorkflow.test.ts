import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkflowFile } from '../core/workflow/file';

const tools: Record<string, { inputs: string[]; outputs: string[] }> = {
  Sort: { inputs: ['in'], outputs: ['out'] },
  Cut: { inputs: ['in'], outputs: ['out'] },
};
const load = vi.hoisted(() => ({ tool: vi.fn() }));
vi.mock('./registry/catalog', () => ({
  catalogueTools: () => Object.keys(tools).map((name) => ({ name, repo: `pkg-${name}`, version: '1', digest: 'sha256:a' })),
  loadTool: load.tool,
  getTool: (name: string) => {
    const ports = (names: string[]) => names.map((port) => ({ name: port, types: ['TEXT'] }));
    return { io: { inputs: ports(tools[name].inputs), outputs: ports(tools[name].outputs) } };
  },
}));

const { openWorkflow } = await import('./openWorkflow');

const step = (label: string) => ({ id: label, type: 'workflowNode' as const, position: { x: 0, y: 0 }, data: { label } });
const edge = (source: string, target: string, sourceHandle: string | null = 'out', targetHandle: string | null = 'in') => ({ source, target, sourceHandle, targetHandle });
const saved: WorkflowFile = {
  nodes: [
    { id: 'i', type: 'inputWorkflowNode', position: { x: 0, y: 0 }, data: { label: 'Input' } },
    step('Sort'),
    step('Cut'),
    { id: 'o', type: 'outputWorkflowNode', position: { x: 0, y: 0 }, data: { label: 'Output' } },
  ],
  edges: [edge('i', 'Sort'), edge('Sort', 'Cut'), edge('Cut', 'o', 'out', null)],
};
const opened = async (...from: Parameters<typeof openWorkflow>) => {
  const result = await openWorkflow(...from);
  if ('notLoaded' in result) throw new Error(result.notLoaded.join());
  return result;
};
const pairs = (canvas: WorkflowFile) => canvas.edges.map((e) => `${e.source}>${e.target}`);

beforeEach(() => {
  load.tool.mockReset();
  load.tool.mockResolvedValue(true);
});

describe('opening a saved workflow', () => {
  it('opens a workflow with a loop without the line that closes it', async () => {
    const { canvas, notices } = await opened({ ...saved, edges: [edge('Sort', 'Cut'), edge('Cut', 'o', 'out', null), edge('Cut', 'Sort')] });
    expect(pairs(canvas)).toEqual(['Sort>Cut', 'Cut>o']);
    expect(notices.map((notice) => notice.text)).toEqual(['A line from Cut back to Sort was left out, because it made a loop.']);
  });

  it('opens two lines in the same input with the last one', async () => {
    const two = { ...saved, nodes: [...saved.nodes, { id: 'j', type: 'inputWorkflowNode' as const, position: { x: 0, y: 0 }, data: { label: 'Input', fileName: 'dois.fa' } }], edges: [...saved.edges, edge('j', 'Sort')] };
    const { canvas, notices } = await opened(two);
    expect(pairs(canvas)).toEqual(['Sort>Cut', 'Cut>o', 'j>Sort']);
    expect(notices.map((notice) => notice.text)).toEqual(['Sort took two things in the same input. The line from Input was left out.']);
  });

  it('brings all of it, and asks for each tool once', async () => {
    const twice = { ...saved, nodes: [...saved.nodes, { ...step('Sort'), id: 'Sort-2' }] };
    const { canvas, notices } = await opened(twice);
    expect(canvas.nodes).toHaveLength(5);
    expect(pairs(canvas)).toEqual(['i>Sort', 'Sort>Cut', 'Cut>o']);
    expect(notices).toEqual([]);
    expect(load.tool.mock.calls).toEqual([['Sort'], ['Cut']]);
  });

  it.each([
    ['is not answered', () => Promise.resolve(false)],
    ['has no bundle', () => Promise.resolve(undefined)],
    ['is not the one that was signed', () => Promise.reject(new Error('digest'))],
  ])('stops, and names the tool, when it %s', async (_, answer) => {
    load.tool.mockImplementation((name: string) => (name === 'Cut' ? answer() : Promise.resolve(true)));
    expect(await openWorkflow(saved)).toEqual({ notLoaded: ['Cut'] });
  });

  it('goes on without a tool when the person chose so, and does not ask for it again', async () => {
    const { canvas, notices } = await opened(saved, ['Cut']);
    expect(canvas.nodes.map((node) => node.id)).toEqual(['i', 'Sort', 'o']);
    expect(pairs(canvas)).toEqual(['i>Sort']);
    expect(notices).toEqual([]);
    expect(load.tool.mock.calls).toEqual([['Sort']]);
  });

  it('leaves out the step of a tool the catalogue no longer has', async () => {
    const { canvas, notices } = await opened({ ...saved, nodes: [...saved.nodes, step('Gone')], edges: [...saved.edges, edge('Sort', 'Gone')] });
    expect(canvas.nodes.map((node) => node.id)).toEqual(['i', 'Sort', 'Cut', 'o']);
    expect(notices.map((notice) => notice.text)).toEqual(['Gone is not in the catalogue, so its step was left out.']);
  });

  it.each([
    ['an input its tool does not have now', edge('i', 'Sort', 'out', 'old')],
    ['no input', edge('i', 'Sort', 'out', null)],
    ['an output its tool does not have now', edge('Sort', 'Cut', 'old')],
    ['the input of an Input block', edge('Sort', 'i')],
  ])('leaves out a connection to %s, and says so', async (_, loose) => {
    const { canvas, notices } = await opened({ ...saved, edges: [loose, edge('Cut', 'o', 'out', 'in')] });
    expect(canvas.edges).toEqual([edge('Cut', 'o', 'out', null)]);
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({ severity: 'warning', text: expect.stringContaining('was left out') });
  });
});
