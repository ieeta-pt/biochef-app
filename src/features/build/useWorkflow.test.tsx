// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ReactFlowProvider } from '@xyflow/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkflowFile } from '../../core/workflow/file';
import type { Canvas } from '../../core/workflow/types';
import type { ReadFile } from '../../services/files';
import type { Tool } from '../../services/registry/types';
import { boxOf } from './Frames';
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
vi.mock('../../services/drafts', () => ({ loadDraft: async () => null, saveDraft: (canvas: { testWith?: string }) => drafts.push(canvas), savedText: () => null }));
const toasts = vi.hoisted(() => [] as { title: string; body?: string }[]);
vi.mock('../../ui/Toasts', () => ({ toast: (notice: { title: string; body?: string }) => String(toasts.push(notice)), closeToast: () => {} }));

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
// Chooses another block, as a click on the canvas does.
let chooseBlock: (id: string | null) => void;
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
  const { rerender } = render(
    <ReactFlowProvider>
      <Harness chosen="input-1" />
    </ReactFlowProvider>,
  );
  chooseBlock = (id) =>
    rerender(
      <ReactFlowProvider>
        <Harness chosen={id} />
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

  describe('with an example that the person replaces', () => {
    const mask = { ...info, id: 'mask', name: 'Mask', io: { inputs: [{ name: 'in', types: ['FASTA'] }], outputs: [{ name: 'out', types: ['FASTA'] }] } } as unknown as Tool;
    const file = (name: string): ReadFile => ({ name, size: 6, value: { kind: 'text', data: '>a\nACGT' } as never });
    const seen = () => workflow.nodes.map((node) => (node.data.fileName as string) ?? node.data.label);
    const lines = () => workflow.edges.map((edge) => [edge.source, edge.target].map((id) => { const { label, fileName } = workflow.nodes.find((node) => node.id === id)!.data as { label: string; fileName?: string }; return fileName ?? label; }).join(' > '));
    async function after(adding: () => Promise<unknown>) {
      await act(async () => {
        const pending = adding();
        await settle();
        registry.loads.forEach((load) => load(true));
        await pending;
      });
      await settle();
    }
    beforeEach(async () => {
      registry.tools = [mask, { ...mask, id: 'trim', name: 'Trim', repo: 'pkg-trim' } as unknown as Tool];
      await after(() => workflow.addTry('Mask'));
    });

    it('keeps it for a tool let go of on its line, which goes between the two', async () => {
      await after(() => workflow.addTool('Trim', { into: workflow.edges[0].id }));
      expect(lines().sort()).toEqual(['Example FASTA > Trim', 'Trim > Mask']);
    });

    it('lets go of it for a file let go of on the step', () => {
      const step = workflow.nodes.find((node) => node.data.label === 'Mask')!.id;
      act(() => void workflow.takeFiles([file('genes.fa')], step));
      expect(seen().sort()).toEqual(['Mask', 'genes.fa']);
      expect(lines()).toEqual(['genes.fa > Mask']);
    });

    it('lets go of it for another block chosen in the panel', async () => {
      const step = workflow.nodes.find((node) => node.data.label === 'Mask')!.id;
      act(() => void workflow.addFiles([file('a.fa'), file('genes.fa')], 'nowhere'));
      const mine = workflow.nodes.find((node) => node.data.fileName === 'genes.fa')!.id;
      act(() => workflow.setInput(step, 'in', { node: mine, handle: 'out' }));
      expect(seen().sort()).toEqual(['Mask', 'genes.fa']);
      expect(lines()).toEqual(['genes.fa > Mask']);
    });

    it('takes the first of two files let go of on a step with one input, and leaves the other apart', () => {
      const step = workflow.nodes.find((node) => node.data.label === 'Mask')!.id;
      act(() => void workflow.takeFiles([file('one.fa'), file('two.fa')], step));
      expect(seen().sort()).toEqual(['Mask', 'one.fa', 'two.fa']);
      expect(lines()).toEqual(['one.fa > Mask']);
    });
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

describe('data for the chosen step', () => {
  const vcf = (name: string): ReadFile => ({ name, size: 90, value: { kind: 'text', data: '##fileformat=VCFv4.2\n#CHROM\tPOS\tID\tREF\tALT\tQUAL\tFILTER\tINFO\nchr1\t1\t.\tA\tC\t.\t.\t.\n' } });
  const fasta = (name: string): ReadFile => ({ name, size: 8, value: { kind: 'text', data: '>a\nACGT\n' } });
  async function step(tool: Tool) {
    registry.tools = [tool];
    act(() => void workflow.addTool(tool.name, { alone: true }));
    await act(async () => registry.loads.at(-1)!(true));
    await settle();
    const id = workflow.nodes.find((node) => node.data.label === tool.name)!.id;
    chooseBlock(id);
    return id;
  }
  const ends = () => workflow.edges.map((edge) => `${edge.source} ${edge.target} ${edge.targetHandle}`);
  const above = (data: string, of: string) => {
    const [a, b] = [data, of].map((id) => workflow.nodes.find((node) => node.id === id)!.position);
    return a.y < b.y;
  };

  it('goes above it, joined to the empty input that takes it, and the step stays chosen', async () => {
    const id = await step(info);
    let added = '';
    act(() => void (added = workflow.addExample('FASTA')));
    expect(ends()).toEqual([`${added} ${id} in`]);
    expect(above(added, id)).toBe(true);
    expect(workflow.nodes.find((node) => node.selected)?.id).toBe(id);
  });

  it('gives a step of two inputs two examples in a row, asking which the first time', async () => {
    const id = await step(align);
    let first = '';
    act(() => void (first = workflow.addExample('FASTA')));
    expect(workflow.choice).toMatchObject({ source: first, target: id, inputs: ['ref', 'reads'] });
    act(() => workflow.choose('ref'));
    let second = '';
    act(() => void (second = workflow.addExample('FASTA')));
    expect(ends().sort()).toEqual([`${first} ${id} ref`, `${second} ${id} reads`].sort());
    expect(workflow.nodes.find((node) => node.selected)?.id).toBe(id);
  });

  it('stays apart when no empty input takes it, and says why', async () => {
    await step(info);
    act(() => void workflow.addExample('VCF'));
    expect(workflow.edges).toEqual([]);
    expect(toasts.at(-1)?.title).toMatch(/takes FASTA/);
  });

  it('joins text still to type to the only empty input, and chooses the text', async () => {
    const id = await step(info);
    workflow.update('input-1', { outputs: { out: { kind: 'text', data: '>x\nA' } } });
    await settle();
    let added = '';
    act(() => void (added = workflow.addData()));
    expect(ends()).toEqual([`${added} ${id} in`]);
    expect(workflow.nodes.find((node) => node.selected)?.id).toBe(added);
  });

  it('takes files one by one, one question at a time, and those that also asked stay apart', async () => {
    const id = await step(align);
    let blocks: string[] = [];
    act(() => void (blocks = workflow.takeFiles([fasta('a.fa'), fasta('b.fa'), fasta('c.fa')])));
    expect(workflow.choice).toMatchObject({ source: blocks[0], target: id });
    expect(workflow.edges).toEqual([]);
    expect(blocks.slice(1).every((block) => !above(block, id) || workflow.nodes.find((node) => node.id === block)!.position.x !== workflow.nodes.find((node) => node.id === blocks[0])!.position.x)).toBe(true);
  });

  it('is as before with nothing chosen, with data chosen, and with a step that lacks nothing', async () => {
    const id = await step(info);
    chooseBlock(null);
    act(() => void workflow.addExample('FASTA'));
    expect(workflow.edges).toEqual([]);
    chooseBlock('input-1');
    act(() => void workflow.addExample('FASTA'));
    expect(workflow.edges).toEqual([]);
    chooseBlock(id);
    act(() => void workflow.addExample('FASTA'));
    expect(workflow.edges).toHaveLength(1);
    let last = '';
    act(() => void (last = workflow.addExample('FASTA')));
    expect(workflow.edges).toHaveLength(1);
    expect(workflow.nodes.find((node) => node.selected)?.id).toBe(last);
  });

  it('never takes the place of an input that has data, when only that one takes it', async () => {
    const two = { ...info, id: 'two', name: 'Two', io: { inputs: [{ name: 'seq', types: ['FASTA'] }, { name: 'calls', types: ['VCF'] }], outputs: [{ name: 'out', types: ['TEXT'] }] } } as unknown as Tool;
    const id = await step(two);
    act(() => void workflow.addExample('FASTA'));
    const [first] = workflow.edges;
    act(() => void workflow.addExample('FASTA'));
    expect(workflow.edges).toEqual([first]);
    expect(toasts.at(-1)?.title).toMatch(/VCF/);
    expect(first.target).toBe(id);
    toasts.length = 0;
    act(() => workflow.remove(first.source));
    act(() => void workflow.takeFiles([fasta('a.fa'), fasta('b.fa')]));
    expect(workflow.edges).toHaveLength(1);
    expect(toasts.at(-1)?.title).toMatch(/VCF/);
  });

  it('leaves the others apart when files go into a data block, even with a step chosen', async () => {
    await step(info);
    act(() => workflow.addFiles([fasta('a.fa'), fasta('b.fa')], 'input-1'));
    expect(workflow.nodes.find((node) => node.id === 'input-1')!.data.fileName).toBe('a.fa');
    expect(workflow.edges).toEqual([]);
  });

  it('joins nothing for a tool let go of on an empty spot, even with a step chosen', async () => {
    const id = await step(info);
    registry.tools = [info];
    act(() => void workflow.update('input-1', { outputs: { out: { kind: 'text', data: '>a\nACGT' } } }));
    chooseBlock('input-1');
    await act(async () => {
      const pending = workflow.addTool('Info (GTO)', { position: { x: 900, y: 900 } });
      await settle();
      registry.loads.forEach((load) => load(true));
      await pending;
    });
    const added = workflow.nodes.find((node) => node.data.label === 'Info (GTO)' && node.id !== id)!;
    expect(added.position).toEqual({ x: 900, y: 900 });
    expect(workflow.edges).toEqual([]);
  });

  it('takes the place of what an input had when let go of on the step, and of nothing otherwise', async () => {
    const id = await step(info);
    act(() => void workflow.takeFiles([fasta('a.fa')]));
    const [first] = workflow.edges;
    act(() => void workflow.takeFiles([fasta('b.fa')], id));
    expect(workflow.edges).toHaveLength(1);
    expect(workflow.edges[0].source).not.toBe(first.source);
    const said: string[] = [];
    act(() => void workflow.takeFiles([vcf('c.vcf')], id, (problem) => said.push(problem)));
    expect(workflow.edges).toHaveLength(1);
    expect(said[0]).toMatch(/takes FASTA/);
  });
});

describe('a tool let go of on the canvas', () => {
  async function drop(name: string, where: Parameters<typeof workflow.addTool>[1]) {
    let said: string | null = null;
    await act(async () => {
      const pending = workflow.addTool(name, where);
      await settle();
      registry.loads.forEach((load) => load(true));
      said = await pending;
    });
    await settle();
    return said;
  }

  it('goes after the block it falls on, under it and joined', async () => {
    registry.tools = [info];
    act(() => workflow.update('input-1', { outputs: { out: { kind: 'text', data: '>a\nACGT' } } }));
    expect(await drop('Info (GTO)', { onto: 'input-1' })).toBeNull();
    const step = workflow.nodes.find((node) => node.data.label === 'Info (GTO)')!;
    expect(workflow.edges.map((edge) => `${edge.source} ${edge.target}`)).toEqual([`input-1 ${step.id}`]);
    expect(step.position.y).toBeGreaterThan(workflow.nodes.find((node) => node.id === 'input-1')!.position.y);
  });

  it('goes apart when it does not take what the block gives, and says why', async () => {
    registry.tools = [info];
    act(() => workflow.update('input-1', { outputs: { out: { kind: 'text', data: '##fileformat=VCFv4.2\n#CHROM\tPOS\tID\tREF\tALT\tQUAL\tFILTER\tINFO\n' } } }));
    expect(await drop('Info (GTO)', { onto: 'input-1' })).toMatch(/takes FASTA/);
    expect(workflow.edges).toEqual([]);
    expect(workflow.nodes).toHaveLength(2);
  });

  it('goes between the two ends of a line, and all after it go down, none on another', async () => {
    const mask = { ...info, id: 'mask', name: 'Mask', io: { inputs: [{ name: 'in', types: ['FASTA'] }], outputs: [{ name: 'out', types: ['FASTA'] }] } } as unknown as Tool;
    registry.tools = [mask];
    act(() => workflow.update('input-1', { outputs: { out: { kind: 'text', data: '>a\nACGT' } } }));
    for (let n = 0; n < 5; n += 1) {
      const last = workflow.nodes.at(-1)!.id;
      await drop('Mask', { onto: last });
    }
    const chain = workflow.nodes.map((node) => node.id);
    const before = Object.fromEntries(workflow.nodes.map((node) => [node.id, node.position.y]));
    const middle = workflow.edges.find((edge) => edge.source === chain[2])!;
    expect(await drop('Mask', { into: middle.id })).toBeNull();
    const added = workflow.nodes.find((node) => !chain.includes(node.id))!;
    expect(workflow.edges.map((edge) => `${edge.source} ${edge.target}`)).toEqual(expect.arrayContaining([`${chain[2]} ${added.id}`, `${added.id} ${chain[3]}`]));
    expect(workflow.edges.some((edge) => edge.source === chain[2] && edge.target === chain[3])).toBe(false);
    for (const id of chain.slice(3)) expect(workflow.nodes.find((node) => node.id === id)!.position.y).toBeGreaterThan(before[id]);
    for (const id of chain.slice(0, 3)) expect(workflow.nodes.find((node) => node.id === id)!.position.y).toBe(before[id]);
    const boxes = workflow.nodes.map((node) => ({ ...node.position, w: 150, h: 62 }));
    const overlaps = boxes.filter((a, i) => boxes.some((b, j) => i !== j && a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h));
    expect(overlaps).toEqual([]);
  });

  it('goes apart when it cannot give the block after the line what it takes, and says why', async () => {
    const vcfTool = { ...info, id: 'v', name: 'Calls', io: { inputs: [{ name: 'in', types: ['FASTA'] }], outputs: [{ name: 'out', types: ['VCF'] }] } } as unknown as Tool;
    registry.tools = [info, vcfTool];
    act(() => workflow.update('input-1', { outputs: { out: { kind: 'text', data: '>a\nACGT' } } }));
    await drop('Info (GTO)', { onto: 'input-1' });
    const [line] = workflow.edges;
    const said = await drop('Calls', { into: line.id });
    expect(said).toMatch(/takes FASTA/);
    expect(workflow.edges).toEqual([line]);
  });
});

describe('the boxes of workflows', () => {
  const template: WorkflowFile = {
    nodes: [
      { id: 'in', type: 'inputWorkflowNode', position: { x: 0, y: 0 }, data: { label: 'Input', outputs: { out: { kind: 'text', data: '>a\nACGT' } } } },
      { id: 'two', type: 'workflowNode', position: { x: 0, y: 140 }, data: { label: 'Align (minimap2)' } },
    ],
    edges: [{ id: 'e', source: 'in', sourceHandle: 'out', target: 'two', targetHandle: 'reads' }],
  };
  const at = (id: string) => workflow.nodes.find((node) => node.id === id)!.position;
  const measure = () => act(() => workflow.onNodesChange(workflow.nodes.map((node) => ({ type: 'dimensions', id: node.id, dimensions: { width: 150, height: 62 }, setAttributes: true }))));
  const drag = (id: string, position: { x: number; y: number }, dragging: boolean) => act(() => workflow.onNodesChange([{ type: 'position', id, position, dragging }]));
  // Two workflows, the second a little way to the right of the first.
  async function two() {
    act(() => workflow.remove('input-1'));
    act(() => void workflow.bring(template, 'One'));
    act(() => void workflow.bring(template, 'Two'));
    await settle();
    return workflow.nodes.map((node) => node.id);
  }
  // How far apart the boxes of the two workflows are: the larger of the gaps across and down.
  const apart = () => {
    const ids = workflow.nodes.map((node) => node.id);
    const canvas = { nodes: workflow.nodes, edges: workflow.edges } as unknown as Canvas;
    const [one, other] = [ids.slice(0, 2), ids.slice(2)].map((members) => boxOf(canvas, members, false));
    return Math.max(other.x - (one.x + one.width), one.x - (other.x + other.width), other.y - (one.y + one.height), one.y - (other.y + other.height));
  };

  it('moves the one that is run into aside, whole, 16 px away, and leaves where it was put the one that was moved', async () => {
    const [a, b, c, d] = await two();
    measure();
    await settle();
    const shape = (x: string, y: string) => [Math.round(at(y).x - at(x).x), Math.round(at(y).y - at(x).y)];
    const [stays, theirs] = [at(d), shape(a, b)];
    const onto = { x: at(b).x + 40, y: at(b).y - 30 };
    drag(c, onto, true);
    await settle();
    // Nothing goes away while the block is held.
    expect(apart()).toBeLessThan(0);
    drag(c, onto, false);
    await settle();
    expect(at(c)).toEqual(onto);
    expect(at(d)).toEqual(stays);
    expect(shape(a, b)).toEqual(theirs);
    expect(Math.round(apart())).toBe(16);
  });

  it('waits until every block has its size', async () => {
    const [, b, c] = await two();
    const onto = { x: at(c).x, y: at(c).y };
    drag(b, onto, true);
    drag(b, onto, false);
    await settle();
    expect(at(c)).toEqual(onto);
  });

  it('pushes apart only the blocks of the same workflow when one is let go of on another', async () => {
    const [, b, c] = await two();
    const was = at(c);
    drag(b, { ...was }, false);
    act(() => workflow.settle());
    await settle();
    expect(at(c)).toEqual(was);
  });

  it('leaves a block moved with the arrow keys where they put it, and moves the other workflow aside', async () => {
    const [a, , c] = await two();
    measure();
    await settle();
    drag(c, at(c), true);
    drag(c, at(c), false);
    await settle();
    const onto = { x: at(c).x - 20, y: at(a).y };
    const was = at(c);
    drag(a, onto, false);
    await settle();
    expect(at(a)).toEqual(onto);
    expect(at(c)).not.toEqual(was);
  });

  it('takes the whole workflow with its box, and moves the others aside only once it is let go of', async () => {
    const [a, b, c, d] = await two();
    measure();
    await settle();
    const start = new Map([a, b].map((id) => [id, at(id)]));
    const from = at(a);
    const by = at(c).x - from.x;
    act(() => workflow.moveBy([a, b], start, by, 0));
    await settle();
    expect(at(a)).toEqual({ x: from.x + by, y: from.y });
    expect(at(b).x - at(a).x).toBe(start.get(b)!.x - start.get(a)!.x);
    const c0 = at(c);
    expect(c0.x).toBe(from.x + by);
    act(() => workflow.moveBy([a, b], null, 0, 0));
    await settle();
    expect(at(a)).toEqual({ x: from.x + by, y: from.y });
    expect(at(c)).not.toEqual(c0);
    expect(at(d).x - at(c).x).toBe(0);
  });
});
