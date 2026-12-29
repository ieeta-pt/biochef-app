// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ReactFlowProvider } from '@xyflow/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkflowFile } from '../../core/workflow/file';
import type { ReadFile } from '../../services/files';
import type { Tool } from '../../services/registry/types';
import { StepPicker } from './StepPicker';
import { useWorkflow } from './useWorkflow';

const registry = vi.hoisted(() => ({
  tools: [] as Tool[],
  loads: [] as ((loaded: boolean) => void)[],
}));
vi.mock('../../services/registry/catalog', () => ({
  loadTool: () => new Promise<boolean>((resolve) => registry.loads.push(resolve)),
  getTool: (name: string) => registry.tools.find((tool) => tool.name === name),
  getAllTools: () => registry.tools,
  catalogueTools: () => registry.tools.map((tool) => ({ name: tool.name, repo: tool.repo })),
  toolReferenceOf: (tool: Tool) => tool.repo,
}));
const drafts = vi.hoisted(() => [] as { testWith?: string }[]);
vi.mock('../../services/drafts', () => ({ loadDraft: async () => null, saveDraft: (canvas: { testWith?: string }) => drafts.push(canvas) }));
const toasts = vi.hoisted(() => [] as { title: string; body?: string }[]);
vi.mock('../../ui/Toasts', () => ({ toast: (notice: { title: string; body?: string }) => toasts.push(notice) }));

const runtime = { modes: ['wasm'], wasm: { wasm_digest: 'a', js_digest: 'b' } };
const align: Tool = {
  id: 'minimap2.align',
  name: 'Align (minimap2)',
  repo: 'biochef-plugins-minimap2.align',
  runtime,
  inputTypes: ['FASTA', 'FASTQ', 'MMI'],
  outputTypes: ['SAM', 'TEXT'],
  io: {
    inputs: [{ name: 'ref', types: ['FASTA', 'MMI'] }, { name: 'reads', types: ['FASTA', 'FASTQ'] }],
    outputs: [{ name: 'out', types: ['SAM', 'TEXT'] }],
  },
  parameters: [],
} as unknown as Tool;

const info: Tool = {
  ...align,
  id: 'gto.info',
  name: 'Info (GTO)',
  io: { inputs: [{ name: 'in', types: ['FASTA'] }], outputs: [{ name: 'out', types: ['TEXT'] }] },
} as unknown as Tool;

let workflow: ReturnType<typeof useWorkflow>;
function Harness({ chosen }: { chosen: string | null }) {
  workflow = useWorkflow(chosen);
  return null;
}

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

beforeEach(async () => {
  registry.tools = [align];
  registry.loads = [];
  toasts.length = 0;
  render(
    <ReactFlowProvider>
      <Harness chosen="input-1" />
    </ReactFlowProvider>,
  );
  await act(async () => {
    await workflow.openDraft();
  });
  expect(workflow.nodes).toEqual([]);
  // The empty data block most of these start from, which the builder used to put on a new canvas.
  act(() => void workflow.addData());
});

afterEach(cleanup);

describe('adding a step', () => {
  it('starts from an empty canvas, with one empty data block to type in however often it is asked for', () => {
    expect(workflow.nodes.map((node) => node.id)).toEqual(['input-1']);
    act(() => void workflow.addData());
    expect(workflow.nodes.map((node) => node.id)).toEqual(['input-1']);
    act(() => workflow.update('input-1', { outputs: { out: { kind: 'text', data: '>a' } } }));
    let added = '';
    act(() => void (added = workflow.addData()));
    expect(added).toBe('input-2');
    expect(workflow.nodes.map((node) => node.id)).toEqual(['input-1', 'input-2']);
  });

  it('adds it once when it is clicked again while it loads', async () => {
    act(() => {
      workflow.addTool('Align (minimap2)');
      workflow.addTool('Align (minimap2)');
    });
    expect(workflow.loading).toEqual(['Align (minimap2)']);
    expect(registry.loads).toHaveLength(1);
    await act(async () => registry.loads[0](true));
    await settle();
    expect(workflow.nodes.map((node) => node.id)).toEqual(['input-1', 'minimap2.align-1']);
    expect(workflow.loading).toEqual([]);
  });

  it('stops asking which input takes the data once one of the blocks goes, or another joins', async () => {
    act(() => {
      workflow.onNodesChange([{ type: 'replace', id: 'input-1', item: { ...workflow.nodes[0], data: { label: 'Input', outputs: { out: { kind: 'text', data: '>a\nACGT\n' } } } } }]);
    });
    const ask = async (load: number) => {
      act(() => void workflow.addTool('Align (minimap2)'));
      await act(async () => registry.loads[load](true));
      await settle();
      expect(workflow.choice).not.toBeNull();
    };
    await ask(0);
    act(() => workflow.remove(workflow.choice!.target));
    expect(workflow.choice).toBeNull();
    await ask(1);
    act(() => void workflow.addData());
    expect(workflow.choice).toBeNull();
  });

  it('says why it could not be added', async () => {
    act(() => {
      workflow.addTool('Align (minimap2)');
    });
    await act(async () => registry.loads[0](false));
    await settle();
    expect(toasts).toEqual([{ title: 'Align (minimap2) could not be added.', body: 'The registry did not send it.', kind: 'error' }]);
    expect(workflow.nodes).toHaveLength(1);
  });

  it('asks which input takes the data when two could, and joins the one chosen', async () => {
    act(() => {
      workflow.onNodesChange([{ type: 'replace', id: 'input-1', item: { ...workflow.nodes[0], data: { label: 'Input', outputs: { out: { kind: 'text', data: '>a\nACGT\n' } } } } }]);
    });
    act(() => {
      workflow.addTool('Align (minimap2)');
    });
    await act(async () => registry.loads[0](true));
    await settle();
    expect(workflow.edges).toEqual([]);
    expect(workflow.choice).toMatchObject({ source: 'input-1', target: 'minimap2.align-1', inputs: ['ref', 'reads'] });
    act(() => workflow.choose('reads'));
    expect(workflow.edges.map((edge) => `${edge.source}.${edge.sourceHandle}->${edge.target}.${edge.targetHandle}`)).toEqual(['input-1.out->minimap2.align-1.reads']);
    expect(workflow.choice).toBeNull();
  });

  it('puts a step beside what is there without joining the chosen block, when asked to', async () => {
    act(() => {
      workflow.onNodesChange([{ type: 'replace', id: 'input-1', item: { ...workflow.nodes[0], data: { label: 'Input', outputs: { out: { kind: 'text', data: '>a\nACGT\n' } } } } }]);
    });
    act(() => {
      workflow.addTool('Align (minimap2)', { alone: true });
    });
    await act(async () => registry.loads[0](true));
    await settle();
    expect(workflow.nodes.map((node) => node.id)).toEqual(['input-1', 'minimap2.align-1']);
    expect(workflow.edges).toEqual([]);
    expect(workflow.choice).toBeNull();
  });

  it('joins two steps to the same block, side by side under it', async () => {
    registry.tools = [info];
    act(() => {
      workflow.onNodesChange([{ type: 'replace', id: 'input-1', item: { ...workflow.nodes[0], data: { label: 'Input', outputs: { out: { kind: 'text', data: '>a\nACGT\n' } } } } }]);
    });
    for (const time of [0, 1]) {
      act(() => {
        workflow.addTool('Info (GTO)');
      });
      await act(async () => registry.loads[time](true));
      await settle();
    }
    expect(workflow.edges.map((edge) => `${edge.source}>${edge.target}`)).toEqual(['input-1>gto.info-1', 'input-1>gto.info-2']);
    const [from, first, second] = workflow.nodes.map((node) => node.position);
    expect(first).toEqual({ x: from.x, y: from.y + 118 });
    expect(second).toEqual({ x: first.x + 174, y: first.y });
  });

  it('puts a step the chosen block cannot feed beside it, not under it', async () => {
    registry.tools = [info];
    act(() => {
      workflow.addTool('Info (GTO)');
    });
    await act(async () => registry.loads[0](true));
    await settle();
    expect(workflow.edges).toEqual([]);
    const [from, step] = workflow.nodes.map((node) => node.position);
    expect(step.x === from.x && step.y > from.y).toBe(false);
  });
});

describe('files chosen from a data block', () => {
  it('go one into the block and each other one into a block of its own, apart from the rest', () => {
    const file = (name: string) => ({ name, size: 4, value: { kind: 'text', data: 'ACGT' } }) as ReadFile;
    act(() => workflow.addFiles([file('a.fa'), file('b.fa'), file('c.fa'), file('d.fa')], 'input-1'));
    expect(workflow.nodes.map((node) => [node.id, node.data.fileName])).toEqual([
      ['input-1', 'a.fa'],
      ['input-2', 'b.fa'],
      ['input-3', 'c.fa'],
      ['input-4', 'd.fa'],
    ]);
    // The name of a file is in one place, so that a file made without the data can leave it out.
    expect(workflow.nodes.map((node) => node.data.label)).toEqual(['Input', 'Input', 'Input', 'Input']);
    // A frame takes 52 over its blocks and 24 around them.
    const added = workflow.nodes.slice(1).map((node) => node.position);
    for (const [index, one] of added.entries()) for (const other of added.slice(index + 1)) expect(Math.abs(one.x - other.x) >= 198 || Math.abs(one.y - other.y) >= 138).toBe(true);
  });
});

describe('what a test runs on', () => {
  it('is kept with the draft, and goes back to the usual when the canvas is cleared', () => {
    act(() => workflow.setTestWith('files'));
    expect(drafts.at(-1)?.testWith).toBe('files');
    act(() => workflow.clear());
    expect(drafts.at(-1)?.testWith).toBe('example');
  });
});

describe('a file in the place of an example', () => {
  it('takes the name of the example off the block, and leaves another name as it is', () => {
    const file = { name: 'a.fa', size: 4, value: { kind: 'text', data: 'ACGT' } } as ReadFile;
    act(() => workflow.update('input-1', { label: 'Example FASTA', outputs: { out: { kind: 'text', data: '>x' } } }));
    act(() => workflow.addFiles([file], 'input-1'));
    expect(workflow.nodes[0].data).toMatchObject({ label: 'Input', fileName: 'a.fa' });
    act(() => workflow.update('input-1', { label: 'Example FASTA', outputs: { out: { kind: 'text', data: '>x' } }, fileName: undefined }));
    act(() => workflow.addNodeFiles('input-1', [file, { ...file, name: 'b.fa' }]));
    expect(workflow.nodes[0].data).toMatchObject({ label: 'Input', fileName: 'a.fa', moreFiles: [{ fileName: 'b.fa' }] });
    act(() => workflow.update('input-1', { label: 'Tumour reads' }));
    act(() => workflow.addFiles([file], 'input-1'));
    expect(workflow.nodes[0].data.label).toBe('Tumour reads');
  });
});

describe('the steps that take what a dot gives', () => {
  it('close with Escape and add nothing', () => {
    const close = vi.fn();
    const add = vi.fn();
    render(<StepPicker left={10} top={10} canvasWidth={800} canvasHeight={600} types={['FASTA']} tools={[align]} add={add} loading={[]} close={close} order={[]} />);
    expect(screen.getByRole('dialog', { name: /Steps that take FASTA/ })).toBeTruthy();
    fireEvent.keyDown(screen.getByPlaceholderText('Search the 1 that take FASTA'), { key: 'Escape' });
    expect(close).toHaveBeenCalledOnce();
    expect(add).not.toHaveBeenCalled();
  });
});

describe('trying a tool', () => {
  it('puts it beside the canvas with example data in each input, joined, in a workflow named after it', async () => {
    let tried: Awaited<ReturnType<typeof workflow.addTry>> = null;
    await act(async () => {
      const pending = workflow.addTry('Align (minimap2)');
      await settle();
      registry.loads.forEach((load) => load(true));
      tried = await pending;
    });
    const added = workflow.nodes.filter((node) => tried!.members.includes(node.id));
    expect(added.map((node) => node.data.label)).toEqual(['Example FASTA', 'Example FASTA', 'Align (minimap2)']);
    expect(workflow.edges.filter((edge) => edge.target === tried!.step).map((edge) => edge.targetHandle)).toEqual(['ref', 'reads']);
    expect(Object.values(workflow.names)).toContain('Try Align (minimap2)');
    // The empty data block of a new canvas gave way to it.
    expect(workflow.nodes.map((node) => node.data.label)).toEqual(['Example FASTA', 'Example FASTA', 'Align (minimap2)']);
  });

  it('leaves a data block that holds something', async () => {
    act(() => workflow.update('input-1', { outputs: { out: { kind: 'text', data: '>a\nACGT' } } }));
    await act(async () => {
      const pending = workflow.addTry('Align (minimap2)');
      await settle();
      registry.loads.forEach((load) => load(true));
      await pending;
    });
    expect(workflow.nodes.map((node) => node.data.label)).toEqual(['Input', 'Example FASTA', 'Example FASTA', 'Align (minimap2)']);
  });

  it('lets go of an example when a line of the person takes its place, and keeps one that gives elsewhere', async () => {
    act(() => workflow.update('input-1', { outputs: { out: { kind: 'text', data: '>a\nACGT' } } }));
    let tried: Awaited<ReturnType<typeof workflow.addTry>> = null;
    await act(async () => {
      const pending = workflow.addTry('Align (minimap2)');
      await settle();
      registry.loads.forEach((load) => load(true));
      tried = await pending;
    });
    const [ref, reads] = ['ref', 'reads'].map((input) => workflow.edges.find((edge) => edge.target === tried!.step && edge.targetHandle === input)!.source);
    act(() => workflow.connect({ source: reads, sourceHandle: 'out', target: tried!.step, targetHandle: 'ref' }));
    expect(workflow.nodes.map((node) => node.id)).not.toContain(ref);
    act(() => workflow.connect({ source: 'input-1', sourceHandle: 'out', target: tried!.step, targetHandle: 'reads' }));
    // The other example still gives to the first input.
    expect(workflow.nodes.map((node) => node.id)).toContain(reads);
  });

  it('goes into another workflow without the examples it was tried on, and asks which input when two take it', async () => {
    act(() => workflow.update('input-1', { outputs: { out: { kind: 'text', data: '>a\nACGT' } } }));
    let tried: Awaited<ReturnType<typeof workflow.addTry>> = null;
    await act(async () => {
      const pending = workflow.addTry('Align (minimap2)');
      await settle();
      registry.loads.forEach((load) => load(true));
      tried = await pending;
    });
    act(() => workflow.joinTried(tried!.step, { node: 'input-1', handle: 'out' }));
    expect(workflow.nodes.map((node) => node.data.label)).toEqual(['Input', 'Align (minimap2)']);
    expect(workflow.edges).toEqual([]);
    expect(workflow.choice).toMatchObject({ source: 'input-1', target: tried!.step, inputs: ['ref', 'reads'] });
  });

  it('says why when an input has no example, and adds nothing', async () => {
    registry.tools = [{ ...align, io: { inputs: [{ name: 'ref', types: ['MMI'] }], outputs: [] } } as unknown as Tool];
    const before = workflow.nodes.length;
    let tried: Awaited<ReturnType<typeof workflow.addTry>> = null;
    await act(async () => {
      const pending = workflow.addTry('Align (minimap2)');
      await settle();
      registry.loads.forEach((load) => load(true));
      tried = await pending;
    });
    expect(tried).toBeNull();
    expect(workflow.nodes.length).toBe(before);
    expect(toasts.at(-1)?.title).toBe('Align (minimap2) has no example data for each of its inputs, so it cannot be tried here.');
  });
});

describe('a workflow from a file or a template', () => {
  const template: WorkflowFile = {
    nodes: [
      { id: 'in', type: 'inputWorkflowNode', position: { x: 0, y: 0 }, data: { label: 'Input', outputs: { out: { kind: 'text', data: '>a\nACGT' } } } },
      { id: '2pass', type: 'workflowNode', position: { x: 0, y: 80 }, data: { label: 'Align (minimap2)' } },
    ],
    edges: [{ id: 'e', source: 'in', sourceHandle: 'out', target: '2pass', targetHandle: 'reads' }],
  };

  it('takes the place of the empty starting block, with new ids and its name', () => {
    act(() => void workflow.bring(template, 'Alignment'));
    expect(workflow.nodes.map((node) => node.id)).toEqual(['input-1', 'minimap2.align-1']);
    expect(workflow.edges.map((edge) => `${edge.source}>${edge.target}`)).toEqual(['input-1>minimap2.align-1']);
    expect(Object.values(workflow.names)).toEqual(['Alignment']);
  });

  it('comes in twice beside what is on the canvas, and deletes nothing', () => {
    act(() => workflow.update('input-1', { outputs: { out: { kind: 'text', data: '>b\nTTTT' } } }));
    const before = workflow.nodes[0].position;
    let first: string[] = [];
    let second: string[] = [];
    act(() => void (first = workflow.bring(template, 'Alignment')));
    act(() => void (second = workflow.bring(template, 'Alignment')));
    expect(workflow.nodes.map((node) => node.id)).toEqual(['input-1', 'input-2', 'minimap2.align-1', 'input-3', 'minimap2.align-2']);
    expect(new Set([...first, ...second]).size).toBe(4);
    expect(workflow.edges).toHaveLength(2);
    const at = (id: string) => workflow.nodes.find((node) => node.id === id)!.position;
    expect(at('input-3').x).toBeGreaterThan(at('input-2').x);
    expect(at('input-1')).toEqual(before);
    expect(Object.values(workflow.names)).toEqual(expect.arrayContaining(['Alignment', 'Alignment 2']));
  });
});

describe('data at the start', () => {
  it('puts an example in the empty starting block, and in a new block after that', () => {
    act(() => workflow.addExample('FASTA'));
    expect(workflow.nodes.map((node) => [node.id, node.data.label, node.data.readAs])).toEqual([['input-1', 'Example FASTA', 'FASTA']]);
    act(() => workflow.addExample('VCF'));
    expect(workflow.nodes.map((node) => node.data.label)).toEqual(['Example FASTA', 'Example VCF']);
  });

  it('puts the first file in the empty starting block and each other one in a new block', () => {
    const file = (name: string) => ({ name, size: 4, value: { kind: 'text', data: 'ACGT' } }) as ReadFile;
    act(() => workflow.takeFiles([file('a.fa'), file('b.fa')]));
    expect(workflow.nodes.map((node) => [node.id, node.data.fileName])).toEqual([
      ['input-1', 'a.fa'],
      ['input-2', 'b.fa'],
    ]);
  });

  it('puts each file in a block of its own on an empty canvas, and chooses the first', () => {
    const file = (name: string) => ({ name, size: 4, value: { kind: 'text', data: 'ACGT' } }) as ReadFile;
    act(() => workflow.clear());
    let ids: string[] = [];
    act(() => void (ids = workflow.takeFiles([file('a.fa'), file('b.fa')])));
    expect(ids).toEqual(['input-1', 'input-2']);
    expect(workflow.nodes.map((node) => [node.id, node.data.fileName, node.selected])).toEqual([
      ['input-1', 'a.fa', true],
      ['input-2', 'b.fa', false],
    ]);
  });
});

describe('connect', () => {
  it('gives an input one line only: a new one takes the place of the old', () => {
    const data = (id: string) => ({ id, type: 'inputWorkflowNode' as const, position: { x: 0, y: 0 }, data: { label: id } });
    const step = { id: 'step', type: 'workflowNode' as const, position: { x: 0, y: 0 }, data: { label: 'Align (minimap2)' } };
    act(() => workflow.show({ nodes: [data('a'), data('b'), data('c'), step], edges: [] }, true));
    act(() => workflow.connect({ source: 'a', sourceHandle: 'out', target: 'step', targetHandle: 'reads' }));
    act(() => workflow.connect({ source: 'b', sourceHandle: 'out', target: 'step', targetHandle: 'ref' }));
    act(() => workflow.connect({ source: 'c', sourceHandle: 'out', target: 'step', targetHandle: 'reads' }));
    expect(workflow.edges.map((edge) => `${edge.source}>${edge.targetHandle}`)).toEqual(['b>ref', 'c>reads']);
  });
});
