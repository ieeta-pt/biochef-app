// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react';
import { ReactFlowProvider } from '@xyflow/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkflowFile } from '../../core/workflow/file';
import type { Tool } from '../../services/registry/types';
import { useWorkflow } from './useWorkflow';

const ports = (names: string[]) => names.map((name) => ({ name, types: ['FASTA'] }));
const tool = (name: string): Tool => ({ id: name, name, repo: `pkg-${name}`, io: { inputs: ports(['in']), outputs: ports(['out']) }, parameters: [] }) as unknown as Tool;
const catalogue = vi.hoisted(() => ({ tools: [] as Tool[] }));
vi.mock('../../services/registry/catalog', () => ({
  loadTool: async () => true,
  getTool: (name: string) => catalogue.tools.find((each) => each.name === name),
  catalogueTools: () => catalogue.tools.map((each) => ({ name: each.name, repo: each.repo })),
  toolReferenceOf: (each: Tool) => each.repo,
}));
// What is saved in this browser, as the drafts write and read it.
const saved = vi.hoisted(() => ({ text: null as string | null, canvas: null as WorkflowFile | null, writes: 0, full: false }));
vi.mock('../../services/drafts', () => ({
  loadDraft: async () => (saved.canvas ? { canvas: saved.canvas } : null),
  saveDraft: (canvas: WorkflowFile) => {
    if (saved.full) throw new Error('No room left.');
    saved.writes += 1;
    saved.canvas = JSON.parse(JSON.stringify({ ...canvas, nodes: canvas.nodes.map((node) => ({ ...node, data: { ...node.data, outputs: node.type === 'inputWorkflowNode' ? node.data.outputs : {}, run: undefined, ran: undefined } })) }));
    saved.text = `draft ${saved.writes}`;
    return saved.text;
  },
  savedText: () => saved.text,
}));
vi.mock('../../ui/Toasts', () => ({ toast: () => '' }));

let workflow: ReturnType<typeof useWorkflow>;
function Harness() {
  workflow = useWorkflow(null);
  return null;
}
// The builder, as when its page is opened.
async function come() {
  const view = render(
    <ReactFlowProvider>
      <Harness />
    </ReactFlowProvider>,
  );
  await act(async () => {
    await workflow.openDraft();
  });
  return view;
}

const tested = {
  nodes: [
    { id: 'in', type: 'inputWorkflowNode' as const, position: { x: 0, y: 0 }, data: { label: 'Input', outputs: { out: { kind: 'text', data: '>A\nACGT\n' } } } },
    { id: 'step', type: 'workflowNode' as const, position: { x: 0, y: 120 }, data: { label: 'Randbase (SEQTK)', repo: 'pkg-Randbase (SEQTK)' } },
  ],
  edges: [{ id: 'e', source: 'in', sourceHandle: 'out', target: 'step', targetHandle: 'in' }],
};
const gave = { outputs: { out: { kind: 'text', data: '>A\nACGT\n' } }, run: { failed: false, message: '', log: '' } };

beforeEach(() => {
  catalogue.tools = [tool('Randbase (SEQTK)'), tool('Fasta Mutate (GTO)')];
  saved.text = null;
  saved.full = false;
  // Nothing saved matches what the test before kept, so each test opens what is saved first.
  saved.canvas = { nodes: tested.nodes, edges: tested.edges };
});
afterEach(cleanup);

describe('a canvas left for another page', () => {
  it('comes back with what its test gave, the step no longer running', async () => {
    const view = await come();
    act(() => workflow.update('step', { ...gave, isRunning: true }));
    view.unmount();
    await come();
    const step = workflow.nodes.find((node) => node.id === 'step')!;
    expect(step.data).toMatchObject(gave);
    expect(step.data.isRunning).toBe(false);
  });

  it('comes back through the opening of a saved workflow, which leaves out a tool that is no longer there', async () => {
    const view = await come();
    act(() => workflow.update('step', gave));
    view.unmount();
    catalogue.tools = [tool('Fasta Mutate (GTO)')];
    await come();
    expect(workflow.nodes.map((node) => node.id)).toEqual(['in']);
  });

  it('comes back as it was when the browser had no room to save it', async () => {
    const view = await come();
    saved.full = true;
    act(() => workflow.onNodesChange([{ type: 'position', id: 'step', position: { x: 40, y: 200 }, dragging: false }]));
    view.unmount();
    await come();
    expect(workflow.nodes.find((node) => node.id === 'step')!.position).toEqual({ x: 40, y: 200 });
  });

  it('opens what is saved, without the results, when another window saved since', async () => {
    const view = await come();
    act(() => workflow.update('step', gave));
    view.unmount();
    saved.text = 'from another window';
    await come();
    expect(workflow.nodes.find((node) => node.id === 'step')!.data.run).toBeUndefined();
  });

  it('comes back with what can be undone', async () => {
    const view = await come();
    act(() => workflow.onNodesChange([{ type: 'position', id: 'step', position: { x: 40, y: 200 }, dragging: false }]));
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
    view.unmount();
    await come();
    expect(workflow.nodes.find((node) => node.id === 'step')!.position).toEqual({ x: 40, y: 200 });
    act(() => void workflow.undo());
    expect(workflow.nodes.find((node) => node.id === 'step')!.position).toEqual({ x: 0, y: 120 });
  });
});

describe('a window without the canvas', () => {
  function Without({ saves }: { saves: boolean }) {
    workflow = useWorkflow(null, false, saves);
    return null;
  }
  it('saves nothing, and closes the canvas when another window takes it', async () => {
    const view = render(
      <ReactFlowProvider>
        <Without saves />
      </ReactFlowProvider>,
    );
    await act(async () => void (await workflow.openDraft()));
    const writes = saved.writes;
    view.rerender(
      <ReactFlowProvider>
        <Without saves={false} />
      </ReactFlowProvider>,
    );
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
    act(() => workflow.update('step', { paramValues: { x: { enabled: true, value: '1' } } }));
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
    expect(workflow.opened).toBe(false);
    expect(saved.writes).toBe(writes);
  });
});
