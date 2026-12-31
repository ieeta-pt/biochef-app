// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react';
import type { Edge, Node } from '@xyflow/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Tool } from '../../services/registry/types';
import { useRun } from './useRun';

const tool = { id: 'gto.info', name: 'Info (GTO)', repo: 'pkg-info', runtime: { modes: ['wasm'], wasm: { wasm_digest: 'a', js_digest: 'b' } }, io: { inputs: [{ name: 'in', types: ['FASTA'] }], outputs: [{ name: 'out', types: ['TEXT'] }] }, parameters: [] } as unknown as Tool;
vi.mock('../../services/registry/catalog', () => ({
  loadTool: async () => true,
  getTool: (name: string) => (name === tool.name ? tool : undefined),
  getAllTools: () => [tool],
  catalogueTools: () => [{ name: tool.name, repo: tool.repo }],
  toolReferenceOf: (each: Tool) => each.repo,
}));
// A test that runs until it is stopped.
const runtime = vi.hoisted(() => ({ signal: null as AbortSignal | null }));
vi.mock('../../services/browserRuntime', () => {
  class Stopped extends Error {}
  return {
    Stopped,
    runTools: (_: unknown, __: unknown, { signal }: { signal: AbortSignal }) => {
      runtime.signal = signal;
      return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Stopped())));
    },
  };
});
const toasts = vi.hoisted((): { title: string; closed?: boolean }[] => []);
vi.mock('../../ui/Toasts', () => ({ toast: (notice: { title: string }) => String(toasts.push(notice) - 1), closeToast: (id: string) => void (toasts[Number(id)].closed = true) }));

const nodes = [
  { id: 'in', type: 'inputWorkflowNode', position: { x: 0, y: 0 }, data: { label: 'Input', outputs: { out: { kind: 'text', data: '>A\nACGT\n' } } } },
  { id: 'step', type: 'workflowNode', position: { x: 0, y: 120 }, data: { label: 'Info (GTO)', repo: 'pkg-info' } },
] as Node[];
const edges = [{ id: 'e', source: 'in', sourceHandle: 'out', target: 'step', targetHandle: 'in' }] as Edge[];

let run: ReturnType<typeof useRun>;
const patches: Record<string, unknown>[] = [];
function Harness() {
  run = useRun({ nodes, edges, testWith: 'example', update: (_id, patch) => void patches.push(patch), showStep: () => {} });
  return null;
}

afterEach(cleanup);

describe('a test of a workflow', () => {
  it('keeps on each step what it runs on, and stops when the builder is left', async () => {
    const view = render(<Harness />);
    await act(async () => {
      void run.run(['in', 'step']);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(patches[0]).toMatchObject({ isRunning: true, ran: { tool: 'pkg-info ', inputs: [{ input: 'in', from: 'in' }] } });
    expect(runtime.signal?.aborted).toBe(false);
    view.unmount();
    expect(runtime.signal?.aborted).toBe(true);
  });

  it('takes away what it said when asked, as when a dialog opens', async () => {
    toasts.length = 0;
    render(<Harness />);
    await act(async () => {
      const over = run.run(['in', 'step']);
      await new Promise((resolve) => setTimeout(resolve, 0));
      run.stop();
      await over;
    });
    expect(toasts).toMatchObject([{ title: 'Stopped' }]);
    expect(toasts[0].closed).toBeUndefined();
    run.hush();
    expect(toasts[0].closed).toBe(true);
  });
});
