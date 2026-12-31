// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react';
import { ReactFlowProvider } from '@xyflow/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fromFile, type WorkflowFile } from '../../core/workflow/file';
import type { KeptWorkflow } from '../../core/workflow/library';
import type { Tool } from '../../services/registry/types';
import { useLibrary } from './useLibrary';
import { useWorkflow } from './useWorkflow';

const port = (name: string) => [{ name, types: ['FASTA'] }];
const tool = (name: string): Tool => ({ id: name.toLowerCase(), name, repo: `pkg-${name}`, io: { inputs: port('in'), outputs: port('out') }, parameters: [{ name: 'seed', type: 'integer' }] }) as unknown as Tool;
const catalogue = vi.hoisted(() => ({ tools: [] as Tool[] }));
vi.mock('../../services/registry/catalog', () => ({
  loadTool: async () => true,
  getTool: (name: string) => catalogue.tools.find((each) => each.name === name),
  catalogueTools: () => catalogue.tools.map((each) => ({ name: each.name, repo: each.repo })),
  toolReferenceOf: (each: Tool) => each.repo,
}));
const saved = vi.hoisted(() => ({ canvas: null as WorkflowFile | null, writes: 0 }));
vi.mock('../../services/drafts', () => ({
  loadDraft: async () => (saved.canvas ? { canvas: saved.canvas } : null),
  saveDraft: (canvas: WorkflowFile) => {
    saved.writes += 1;
    saved.canvas = JSON.parse(JSON.stringify(canvas));
    return `draft ${saved.writes}`;
  },
  // Another window changed it, so what is saved opens.
  savedText: () => null,
}));
const kept = vi.hoisted(() => ({ all: new Map<string, KeptWorkflow>(), puts: 0, full: false }));
vi.mock('../../services/library', () => ({
  library: {
    all: async () => [...kept.all.values()],
    put: async (each: KeptWorkflow) => {
      if (kept.full) throw new Error('QuotaExceededError');
      kept.puts += 1;
      kept.all.set(each.id, each);
    },
    remove: async (id: string) => void kept.all.delete(id),
  },
}));
vi.mock('../../ui/Toasts', () => ({ toast: () => '', closeToast: () => undefined }));

let workflow: ReturnType<typeof useWorkflow>;
let mine: ReturnType<typeof useLibrary>;
function Harness({ on }: { on: boolean }) {
  workflow = useWorkflow(null);
  mine = useLibrary(workflow, workflow.opened && on);
  return null;
}
async function come(on = true) {
  const view = render(
    <ReactFlowProvider>
      <Harness on={on} />
    </ReactFlowProvider>,
  );
  await act(async () => void (await workflow.openDraft()));
  return view;
}
const rest = () => act(async () => void (await vi.advanceTimersByTimeAsync(900)));
const add = (name: string, where = {}) => act(async () => void (await workflow.addTool(name, where)));
const steps = () => [...kept.all.values()].map((each) => each.steps.join(' > '));

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  catalogue.tools = [tool('One'), tool('Two')];
  saved.canvas = null;
  kept.all.clear();
  kept.puts = 0;
  kept.full = false;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('the workflows this browser keeps', () => {
  it('have each workflow of the canvas, as it is after the last change, and still have it when the canvas is cleared', async () => {
    await come();
    await add('One', { alone: true });
    await rest();
    expect(steps()).toEqual(['One']);
    await add('Two', { from: { node: 'one-1', handle: 'out' } });
    await rest();
    expect(steps()).toEqual(['One > Two']);
    act(() => workflow.clear());
    await rest();
    expect(steps()).toEqual(['One > Two']);
  });

  it('are not written again when nothing changed, nor when the workflow only moved', async () => {
    await come();
    await add('One', { alone: true });
    await rest();
    const [first] = kept.all.values();
    act(() => workflow.onNodesChange([{ type: 'position', id: 'one-1', position: { x: 300, y: 40 } }]));
    await rest();
    expect(kept.puts).toBe(1);
    cleanup();
    await come();
    await rest();
    expect(kept.puts).toBe(1);
    expect([...kept.all.values()]).toEqual([first]);
  });

  it('have a tool being tried once it gets another step, with the id it had', async () => {
    await come();
    await act(async () => void (await workflow.addTry('One')));
    await rest();
    expect(kept.puts).toBe(0);
    const [id] = Object.values(workflow.links);
    expect(id).toBeTruthy();
    await add('Two', { from: { node: 'one-1', handle: 'out' } });
    await rest();
    expect([...kept.all.keys()]).toEqual([id]);
    expect(steps()).toEqual(['One > Two']);
  });

  it('go on being the same one after a reload, before the first rest', async () => {
    const view = await come();
    await add('One', { alone: true });
    view.unmount();
    await rest();
    const [id] = kept.all.keys();
    await come();
    await add('Two', { from: { node: 'one-1', handle: 'out' } });
    await rest();
    expect([...kept.all.keys()]).toEqual([id]);
    expect(steps()).toEqual(['One > Two']);
  });

  it('go on being the same one when it is opened again, with a name or without', async () => {
    await come();
    await add('One', { alone: true });
    await rest();
    const [first] = kept.all.values();
    expect(first.name).toBeNull();
    for (const name of [undefined, 'Mine']) {
      act(() => workflow.clear());
      await rest();
      const read = fromFile(first.file);
      if ('error' in read) throw new Error(read.error);
      act(() => void workflow.bring({ ...read.canvas, ...(name && { names: { [read.canvas.nodes[0].id]: name } }) }, undefined, first.id));
      await rest();
      expect(Object.values(workflow.links)).toEqual([first.id]);
      expect([...kept.all.keys()]).toEqual([first.id]);
      if (!name) expect([...kept.all.values()]).toEqual([first]);
    }
  });

  it('get another one when a workflow splits, and lose none when two join', async () => {
    await come();
    await add('One', { alone: true });
    await add('Two', { from: { node: 'one-1', handle: 'out' } });
    await rest();
    const [first] = kept.all.keys();
    act(() => workflow.onEdgesChange(workflow.edges.map((edge) => ({ type: 'remove' as const, id: edge.id }))));
    await rest();
    expect(steps().sort()).toEqual(['One', 'Two']);
    expect(kept.all.get(first)!.steps).toEqual(['One']);
    act(() => void workflow.connect({ source: 'one-1', sourceHandle: 'out', target: 'two-1', targetHandle: 'in' }));
    await rest();
    expect(kept.all.get(first)!.steps).toEqual(['One', 'Two']);
    expect(steps().sort()).toEqual(['One > Two', 'Two']);
  });

  it('give the canvas the name one was shared with from another page, once', async () => {
    await come();
    await add('One', { alone: true });
    await rest();
    cleanup();
    const [one] = kept.all.values();
    kept.all.set(one.id, { ...one, name: 'Read counts', study: { id: 's1', name: 'Reads', workflow: { nodes: [], edges: [] }, digest: 'sha256:w', version: 1, next: 2, approved: [], same: true }, named: true });
    const view = await come();
    await rest();
    expect(workflow.names).toEqual({ 'one-1': 'Read counts' });
    expect(kept.all.get(one.id)).toMatchObject({ name: 'Read counts', study: { id: 's1' } });
    // A new name given on the canvas is not lost to the one of the library, as when the page closes
    // before the library has it.
    act(() => workflow.setNames(() => ({ 'one-1': 'Mine' })));
    const old = kept.all.get(one.id)!;
    view.unmount();
    await rest();
    kept.all.set(one.id, old);
    await come();
    await rest();
    expect(workflow.names).toEqual({ 'one-1': 'Mine' });
    expect(kept.all.get(one.id)!.name).toBe('Mine');
  });

  it('have none of a window that does not have the canvas', async () => {
    await come(false);
    await add('One', { alone: true });
    await rest();
    expect(kept.puts).toBe(0);
    expect(workflow.links).toEqual({});
    // Nor of one that had it, and still has its workflows on the page.
    act(() => workflow.setLinks(() => ({ 'one-1': 'a' })));
    await rest();
    expect(kept.puts).toBe(0);
  });

  it('have nothing of a change made just before another window took the canvas', async () => {
    const view = await come();
    await add('One', { alone: true });
    view.rerender(
      <ReactFlowProvider>
        <Harness on={false} />
      </ReactFlowProvider>,
    );
    view.unmount();
    await rest();
    expect(kept.puts).toBe(0);
  });

  it('say when this browser has no room for them', async () => {
    await come();
    await add('One', { alone: true });
    await rest();
    expect(mine.works).toBe(true);
    kept.full = true;
    await add('Two', { from: { node: 'one-1', handle: 'out' } });
    await rest();
    expect(mine.works).toBe(false);
  });

  it('have again one that was taken out and that an undo brings back to the canvas', async () => {
    await come();
    await add('One', { alone: true });
    await rest();
    const [id] = kept.all.keys();
    act(() => workflow.clear());
    await rest();
    await act(async () => mine.remove(id));
    expect(steps()).toEqual([]);
    act(() => void workflow.undo());
    await rest();
    expect([...kept.all.keys()]).toEqual([id]);
  });
});
