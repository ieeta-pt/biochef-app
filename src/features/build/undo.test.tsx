// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react';
import { ReactFlowProvider, type Edge, type Node } from '@xyflow/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Tool } from '../../services/registry/types';
import { remembered, useWorkflow } from './useWorkflow';

const runtime = { modes: ['wasm'], wasm: { wasm_digest: 'a', js_digest: 'b' } };
const make = (name: string, inputs: string[]): Tool => ({ id: name, name, repo: `pkg-${name}`, runtime, io: { inputs: inputs.map((input) => ({ name: input, types: ['FASTA'] })), outputs: [{ name: 'out', types: ['FASTA'] }] }, parameters: [{ name: 'seed', type: 'string', flag: '-s' }] }) as unknown as Tool;
const tools = [make('One', ['in']), make('Two', ['a', 'b'])];
vi.mock('../../services/registry/catalog', () => ({
  loadTool: async () => true,
  getTool: (name: string) => tools.find((each) => each.name === name),
  getAllTools: () => tools,
  catalogueTools: () => tools.map((each) => ({ name: each.name, repo: each.repo })),
  toolReferenceOf: (each: Tool) => each.repo,
}));
vi.mock('../../services/drafts', () => ({ loadDraft: async () => null, saveDraft: () => 'saved', savedText: () => null }));
const toasts = vi.hoisted(() => [] as { title: string; closed?: boolean; actions?: { label: string; onClick: () => void }[] }[]);
vi.mock('../../ui/Toasts', () => ({ toast: (notice: { title: string }) => String(toasts.push(notice) - 1), closeToast: (id: string) => void (toasts[Number(id)].closed = true) }));

let workflow: ReturnType<typeof useWorkflow>;
function Harness() {
  workflow = useWorkflow(null);
  return null;
}
const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));

// The canvas as a person sees it: its blocks and what they hold, the lines, the names and the places.
const own = (node: Node) => {
  const { outputs, run, nodeRuns, ran, isRunning, progress, ...rest } = node.data as Record<string, unknown>;
  return node.type === 'workflowNode' ? rest : { ...rest, outputs };
};
const seen = () =>
  JSON.stringify({
    nodes: workflow.nodes.map((node) => [node.id, node.type, own(node), Math.round(node.position.x), Math.round(node.position.y)]),
    edges: workflow.edges.map((edge: Edge) => `${edge.source} ${edge.sourceHandle} ${edge.target} ${edge.targetHandle}`).sort(),
    names: Object.entries(workflow.names).sort(),
    testWith: workflow.testWith,
  });

// The clock moves two seconds at each change, so that no two changes are taken for typing on.
let clock = 1_000_000;
beforeEach(async () => {
  toasts.length = 0;
  vi.spyOn(Date, 'now').mockImplementation(() => clock);
  render(
    <ReactFlowProvider>
      <Harness />
    </ReactFlowProvider>,
  );
  await act(async () => void (await workflow.openDraft()));
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('undo', () => {
  it('puts back each of 200 changes made at random, in blocks, lines, values, names and places, with the boxes kept apart', async () => {
    let seed = 7;
    const random = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
    const any = <T,>(list: T[]) => list[Math.floor(random() * list.length)];
    const states = [seen()];
    for (let change = 0; change < 200; change += 1) {
      clock += 2000;
      const nodes = workflow.nodes;
      const steps = nodes.filter((node) => node.type === 'workflowNode');
      const data = nodes.filter((node) => node.type === 'inputWorkflowNode');
      const kind = nodes.length < 3 ? any(['data', 'step']) : any(['data', 'step', 'remove', 'line', 'cut', 'move', 'value', 'text', 'name', 'test with']);
      if (kind === 'data') act(() => void workflow.addExample('FASTA'));
      if (kind === 'step') await act(async () => void (await workflow.addTool(any(tools).name, {})));
      if (kind === 'remove') act(() => workflow.remove(any(nodes).id));
      if (kind === 'line' && steps.length && data.length) {
        const step = any(steps);
        act(() => workflow.connect({ id: `l${change}`, source: any(data).id, sourceHandle: 'out', target: step.id, targetHandle: step.data.label === 'Two' ? any(['a', 'b']) : 'in' } as never));
      }
      if (kind === 'cut' && workflow.edges.length) act(() => workflow.onEdgesChange([{ type: 'remove', id: any(workflow.edges).id }]));
      if (kind === 'move') {
        const node = any(nodes);
        act(() => workflow.onNodesChange([{ type: 'position', id: node.id, position: { x: node.position.x + 37, y: node.position.y - 23 }, dragging: false }]));
      }
      if (kind === 'value' && steps.length) act(() => workflow.update(any(steps).id, { paramValues: { seed: { enabled: true, value: String(change) } } }));
      if (kind === 'text' && data.length) act(() => workflow.update(any(data).id, { outputs: { out: { kind: 'text', data: `>s${change}\nACGT\n` } } }));
      if (kind === 'name' && Object.keys(workflow.names).length) act(() => workflow.setNames({ ...workflow.names, [any(Object.keys(workflow.names))]: `Name ${change}` }));
      if (kind === 'test with') act(() => workflow.setTestWith(workflow.testWith === 'example' ? 'files' : 'example'));
      await settle();
      // Each block gets its size, as the canvas measures it, and then the boxes keep apart.
      const unmeasured = workflow.nodes.filter((node) => !node.measured?.width);
      if (unmeasured.length) act(() => workflow.onNodesChange(unmeasured.map((node) => ({ type: 'dimensions', id: node.id, dimensions: { width: 150, height: 62 }, setAttributes: true }))));
      await settle();
      await settle();
      const now = seen();
      if (now !== states.at(-1)) states.push(now);
    }
    // All that is kept is the last 50.
    const kept = states.slice(-51);
    for (let back = kept.length - 2; back >= 0; back -= 1) {
      clock += 2000;
      let did = false;
      act(() => void (did = workflow.undo()));
      await settle();
      expect(did).toBe(true);
      expect(seen()).toBe(kept[back]);
    }
    expect(workflow.undo()).toBe(false);
  });

  it('keeps what a test gave a step that comes back, and leaves no step running', async () => {
    await act(async () => void (await workflow.addTool('One', {})));
    await settle();
    clock += 2000;
    const id = workflow.nodes[0].id;
    act(() => workflow.update(id, { paramValues: { seed: { enabled: true, value: '1' } } }));
    await settle();
    act(() => workflow.update(id, { isRunning: true, run: { failed: false, message: '', log: '' } }));
    clock += 2000;
    act(() => workflow.remove(id));
    await settle();
    expect(toasts.at(-1)?.title).toBe('Removed One');
    act(() => toasts.at(-1)!.actions![0].onClick());
    await settle();
    expect(workflow.nodes[0].data).toMatchObject({ isRunning: false, run: { failed: false } });
    expect(workflow.nodes[0].selected).toBe(false);
    act(() => void workflow.undo());
    await settle();
    expect(workflow.nodes[0].data.paramValues).toEqual({ seed: { enabled: false, value: '' } });
    expect(workflow.nodes[0].data.run).toEqual({ failed: false, message: '', log: '' });
  });

  it('takes letters typed on in the same field as one change, and says what was taken away', async () => {
    await act(async () => void (await workflow.addTool('One', {})));
    act(() => void workflow.addExample('FASTA'));
    await settle();
    const id = workflow.nodes.find((node) => node.type === 'workflowNode')!.id;
    for (const value of ['a', 'ab', 'abc']) {
      clock += 300;
      act(() => workflow.update(id, { paramValues: { seed: { enabled: true, value } } }));
      await settle();
    }
    clock += 2000;
    act(() => void workflow.undo());
    await settle();
    expect(workflow.nodes.find((node) => node.id === id)!.data.paramValues).toEqual({ seed: { enabled: false, value: '' } });
    clock += 2000;
    act(() => workflow.clear());
    await settle();
    expect(toasts.at(-1)?.title).toBe('Cleared the canvas');
    act(() => void workflow.undo());
    await settle();
    expect(workflow.nodes).toHaveLength(2);
  });

  it('takes a drag of many moves as one change', async () => {
    await act(async () => void (await workflow.addTool('One', {})));
    await settle();
    const id = workflow.nodes[0].id;
    const from = workflow.nodes[0].position;
    for (let step = 1; step <= 5; step += 1) {
      clock += 2000;
      act(() => workflow.onNodesChange([{ type: 'position', id, position: { x: from.x + step * 10, y: from.y }, dragging: true }]));
      await settle();
    }
    act(() => workflow.onNodesChange([{ type: 'position', id, position: { x: from.x + 50, y: from.y }, dragging: false }]));
    await settle();
    clock += 2000;
    act(() => void workflow.undo());
    await settle();
    expect(workflow.nodes[0].position).toEqual(from);
  });

  it('takes the arrow keys that move a block on as one change', async () => {
    await act(async () => void (await workflow.addTool('One', {})));
    await settle();
    const id = workflow.nodes[0].id;
    const from = workflow.nodes[0].position;
    clock += 2000;
    for (let press = 1; press <= 5; press += 1) {
      clock += 40;
      act(() => workflow.onNodesChange([{ type: 'position', id, position: { x: from.x + press * 5, y: from.y }, dragging: false }]));
      await settle();
    }
    act(() => void workflow.undo());
    await settle();
    expect(workflow.nodes[0].position).toEqual(from);
  });

  it('takes a large file into an empty block as one change', async () => {
    act(() => void workflow.addData());
    await settle();
    clock += 2000;
    const id = workflow.nodes[0].id;
    act(() => workflow.update(id, { fileName: 'reads.bam', outputs: { out: { kind: 'binary', data: new Uint8Array(40 * 1024 * 1024) } } }));
    await settle();
    clock += 2000;
    act(() => workflow.update(id, { outputs: { out: { kind: 'binary', data: new Uint8Array(40 * 1024 * 1024) } } }));
    await settle();
    act(() => void workflow.undo());
    act(() => void workflow.undo());
    await settle();
    expect(workflow.nodes[0].data).toEqual({ label: 'Input' });
  });

  it('sees a change at the end of a long text', async () => {
    const long = `>seq\n${'ACGT'.repeat(3000)}`;
    const text = () => (workflow.nodes[0].data as { outputs: { out: { data: string } } }).outputs.out.data;
    act(() => void workflow.addData());
    for (const data of [long, `${long}GGGG`]) {
      await settle();
      clock += 2000;
      act(() => workflow.update(workflow.nodes[0].id, { outputs: { out: { kind: 'text', data } } }));
    }
    await settle();
    act(() => void workflow.undo());
    await settle();
    expect(text()).toBe(long);
  });

  it('keeps what a test gave only with a step that was taken away', () => {
    const tested = { id: 'one', type: 'workflowNode', position: { x: 0, y: 0 }, data: { label: 'One', outputs: { out: { kind: 'text', data: 'given' } }, run: { failed: false, message: '', log: '' } } };
    const was = { nodes: [tested], edges: [], names: {}, links: {}, testWith: 'example' as const };
    expect(remembered(was, was).nodes[0].data).toEqual({ label: 'One' });
    expect(remembered(was, { ...was, nodes: [] }).nodes[0].data).toEqual(tested.data);
  });

  it('closes the notice of what was taken away at the next change, because its Undo is for that alone', async () => {
    await act(async () => void (await workflow.addTool('One', {})));
    await act(async () => void (await workflow.addTool('Two', {})));
    await settle();
    const [one, two] = workflow.nodes.map((node) => node.id);
    clock += 2000;
    act(() => workflow.remove(one));
    await settle();
    expect(toasts).toMatchObject([{ title: 'Removed One' }]);
    expect(toasts[0].closed).toBeUndefined();
    clock += 2000;
    act(() => workflow.remove(two));
    await settle();
    expect(toasts).toMatchObject([{ title: 'Removed One', closed: true }, { title: 'Removed Two' }]);
    expect(toasts[1].closed).toBeUndefined();
    act(() => void workflow.undo());
    await settle();
    expect(toasts[1].closed).toBe(true);
  });

  it('says nothing when the examples of a try leave by themselves', async () => {
    await act(async () => void (await workflow.addTry('One')));
    await settle();
    clock += 2000;
    act(() => void workflow.addExample('FASTA'));
    await settle();
    const step = workflow.nodes.find((node) => node.type === 'workflowNode')!.id;
    const mine = workflow.nodes.filter((node) => node.type === 'inputWorkflowNode').at(-1)!.id;
    const before = workflow.nodes.length;
    clock += 2000;
    act(() => workflow.connect({ id: 'mine', source: mine, sourceHandle: 'out', target: step, targetHandle: 'in' } as never));
    await settle();
    expect(workflow.nodes).toHaveLength(before - 1);
    act(() => void workflow.undo());
    await settle();
    expect(workflow.nodes).toHaveLength(before);
    clock += 2000;
    act(() => void workflow.takeFiles([{ name: 'genes.fa', size: 8, value: { kind: 'text', data: '>a\nACGT\n' } }], step));
    await settle();
    // The file came in, and the example went.
    expect(workflow.nodes).toHaveLength(before);
    expect(workflow.edges).toHaveLength(1);
    clock += 2000;
    act(() => workflow.setInput(step, 'in', { node: mine, handle: 'out' }));
    await settle();
    expect(toasts.map((notice) => notice.title).filter((title) => title.startsWith('Removed'))).toEqual([]);
  });
});
