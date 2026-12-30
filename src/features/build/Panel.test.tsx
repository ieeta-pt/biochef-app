// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { ReactFlowProvider } from '@xyflow/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { workflows } from '../../core/workflow/graph';
import { runEachNode } from '../../core/workflow/nodeRuns';
import type { CanvasNode } from '../../core/workflow/types';
import { workflowRules } from '../../services/workflowRules';
import type { Tool } from '../../services/registry/types';
import { OldResults, stateOf } from './Blocks';
import { Failure, Panel } from './Panel';
import type { PhonePanel } from './PanelParts';
import { useWorkflow } from './useWorkflow';

const registry = vi.hoisted(() => ({ tools: [] as Tool[] }));
vi.mock('../../services/registry/catalog', () => ({
  loadTool: async () => true,
  getTool: (name: string) => registry.tools.find((tool) => tool.name === name),
  getAllTools: () => registry.tools,
  catalogueTools: () => [],
  toolReferenceOf: (tool: Tool) => tool.repo,
}));
vi.mock('../../services/drafts', () => ({ loadDraft: async () => null, saveDraft: () => undefined, savedText: () => null }));
vi.mock('../../ui/Toasts', () => ({ toast: () => '' }));
const server = vi.hoisted(() => ({ studies: true }));
vi.mock('../../services/settings', () => ({
  settings: () => ({ registryUrl: 'https://registry.test', ...(server.studies && { studies: { studiesUrl: 'https://studies.test', coordinatorUrl: 'https://coordinator.test', loginIssuer: 'https://login.test/', loginClientId: 'biochef-editor' } }) }),
}));
const saved = vi.hoisted(() => ({ files: [] as unknown[][] }));
vi.mock('../../services/files', async (original) => ({ ...(await original<object>()), download: (...file: unknown[]) => saved.files.push(file) }));

const text = (types: string[]) => [{ name: 'in', types }];
const sort = { name: 'Sort', repo: 'sort', io: { inputs: text(['TEXT']), outputs: [{ name: 'out', types: ['TEXT'] }] }, parameters: [{ name: 'key', type: 'string', required: true, flag: '-k' }, { name: 'lines', type: 'integer', flag: '-n' }] };
const join = { name: 'Join', repo: 'join', io: { inputs: [{ name: 'left', types: ['TEXT'] }, { name: 'right', types: ['TEXT'] }], outputs: [{ name: 'out', types: ['TEXT'] }] }, parameters: [] };
const count = { name: 'Count', repo: 'count', io: { inputs: [{ name: 'in', types: ['FASTA'] }], outputs: [] }, parameters: [] };
registry.tools = [sort, join, count] as unknown as Tool[];

const at = { x: 0, y: 0 };
const nodes: CanvasNode[] = [
  { id: 'i', type: 'inputWorkflowNode', position: at, data: { label: 'Notes', outputs: { out: { kind: 'text', data: 'some words\nand more words\n' } } } },
  { id: 's', type: 'workflowNode', position: at, data: { label: 'Sort', paramValues: {} } },
  { id: 't', type: 'workflowNode', position: at, data: { label: 'Sort', paramValues: { key: { enabled: true, value: '2' } } } },
  { id: 'j', type: 'workflowNode', position: at, data: { label: 'Join', paramValues: {} } },
];

let workflow: ReturnType<typeof useWorkflow>;
function Harness({ chosen, phone }: { chosen: string; phone?: PhonePanel }) {
  workflow = useWorkflow(chosen);
  const [tab, setTab] = useState('input');
  return <Panel nodes={workflow.nodes} edges={workflow.edges} names={workflow.names} chosen={chosen} tab={tab} setTab={setTab} workflow={workflow} phone={phone} />;
}

function open(chosen: string, edges: { source: string; sourceHandle: string; target: string; targetHandle: string }[] = [], phone?: PhonePanel) {
  const view = render(
    <ReactFlowProvider>
      <Harness chosen={chosen} phone={phone} />
    </ReactFlowProvider>,
  );
  act(() => workflow.show({ nodes, edges }, true));
  return view;
}

const choices = (select: HTMLElement) => within(select).getAllByRole('option').map((option) => option.textContent);
const pick = (select: HTMLElement, label: string) => {
  const option = within(select).getAllByRole('option').find((candidate) => candidate.textContent === label) as HTMLOptionElement;
  act(() => {
    fireEvent.change(select, { target: { value: option.value } });
  });
};
const into = (target: string) => workflow.edges.filter((edge) => edge.target === target).map((edge) => `${edge.source}>${edge.targetHandle}`);

afterEach(cleanup);

describe('a step that gave nothing', () => {
  it('says so, and not that it failed', () => {
    open('t');
    act(() => workflow.update('t', { run: { failed: false, message: '', log: '' }, outputs: { out: { kind: 'text', data: '' } } }));
    fireEvent.click(screen.getByRole('tab', { name: 'Output' }));
    expect(screen.getByText('It gave nothing.')).toBeTruthy();
    expect(screen.queryByText('It failed. The tool said:')).toBeNull();
  });
});

describe('what the tool wrote', () => {
  const log = '0\t98\n';
  const read = () => {
    const details = document.querySelector('details')!;
    act(() => {
      details.open = true;
      fireEvent(details, new Event('toggle'));
    });
    return document.querySelector('[aria-label="The log"]')?.textContent;
  };

  it('can be read in a step that went well and gave nothing', () => {
    open('t');
    act(() => workflow.update('t', { run: { failed: false, message: '0\t98', log }, outputs: { out: { kind: 'text', data: '' } } }));
    fireEvent.click(screen.getByRole('tab', { name: 'Output' }));
    expect(screen.getByText('It gave nothing.')).toBeTruthy();
    expect(document.querySelector('[aria-label="The log"]')).toBeNull();
    expect(read()).toBe(log);
  });

  it('can be read for each node', () => {
    open('t');
    act(() => workflow.update('t', { run: { failed: false, message: '', log: '' }, outputs: {}, nodeRuns: [{ name: 'Node A', files: 'a.txt', outputs: {}, run: { failed: false, message: '0\t98', log } }] }));
    fireEvent.click(screen.getByRole('tab', { name: 'Output' }));
    expect(document.querySelectorAll('details')).toHaveLength(1);
    expect(read()).toBe(log);
  });

  it('is not offered when it wrote nothing', () => {
    open('t');
    act(() => workflow.update('t', { run: { failed: false, message: '', log: '' }, outputs: { out: { kind: 'text', data: 'a\n' } } }));
    fireEvent.click(screen.getByRole('tab', { name: 'Output' }));
    expect(document.querySelector('details')).toBeNull();
  });
});

describe('Comes from', () => {
  it('connects, switches and takes away what feeds an input', () => {
    open('s');
    const select = screen.getByLabelText('Comes from');
    expect(choices(select)).toEqual(['Nothing yet', 'Notes', 'Sort', 'Join']);
    pick(select, 'Notes');
    expect(into('s')).toEqual(['i>in']);
    pick(screen.getByLabelText('Comes from'), 'Join');
    expect(into('s')).toEqual(['j>in']);
    pick(screen.getByLabelText('Comes from'), 'Nothing yet');
    expect(into('s')).toEqual([]);
  });

  it('has one list for each input of a tool with two', () => {
    open('j');
    const [left, right] = screen.getAllByLabelText('Comes from');
    pick(left, 'Notes');
    // The two Sort blocks are in workflows of their own, and each says which.
    expect(choices(screen.getAllByLabelText('Comes from')[1] ?? right)).toEqual(['Nothing yet', 'Notes', 'Sort, in Workflow 3', 'Sort, in Workflow 4']);
    pick(screen.getAllByLabelText('Comes from')[1] ?? right, 'Sort, in Workflow 3');
    expect(into('j').sort()).toEqual(['i>left', 's>right']);
    expect(screen.getByRole('region', { name: 'Left' })).toBeTruthy();
  });

  it('shows the block it comes from when that does not fit, and says so', () => {
    const view = render(
      <ReactFlowProvider>
        <Harness chosen="c" />
      </ReactFlowProvider>,
    );
    act(() => workflow.show({ nodes: [nodes[0], { id: 'c', type: 'workflowNode', position: at, data: { label: 'Count', paramValues: {} } }], edges: [{ source: 'i', sourceHandle: 'out', target: 'c', targetHandle: 'in' }] }, true));
    const select = within(view.container).getByLabelText('Comes from') as HTMLSelectElement;
    expect(choices(select)).toEqual(['Nothing yet', 'Notes, does not fit']);
    expect(select.options[select.selectedIndex].text).toBe('Notes, does not fit');
  });

  it('never offers a block that comes after the step', () => {
    open('s', [{ source: 's', sourceHandle: 'out', target: 't', targetHandle: 'in' }, { source: 't', sourceHandle: 'out', target: 'j', targetHandle: 'left' }]);
    expect(choices(screen.getByLabelText('Comes from'))).toEqual(['Nothing yet', 'Notes']);
  });
});

describe('the panel of a step', () => {
  it('names its tabs, and says what is missing on the field itself', () => {
    open('s');
    expect(screen.getByRole('tablist', { name: 'About Sort' })).toBeTruthy();
    act(() => {
      fireEvent.click(screen.getByRole('tab', { name: 'Parameters' }));
    });
    const key = screen.getByRole('textbox', { name: 'Key -k' });
    expect(key.getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByText('Needed')).toBeTruthy();
    expect(screen.getByText('From the recipe of Sort')).toBeTruthy();
    act(() => {
      fireEvent.change(key, { target: { value: '3' } });
    });
    expect(screen.queryByText('Needed')).toBeNull();
    act(() => {
      fireEvent.change(screen.getByRole('textbox', { name: 'Lines -n' }), { target: { value: '4x' } });
    });
    expect(screen.getByText('Needs a whole number')).toBeTruthy();
  });

  it('keeps each parameter in its place while it is filled in', () => {
    open('t');
    act(() => {
      fireEvent.click(screen.getByRole('tab', { name: 'Parameters' }));
    });
    const names = () => screen.getAllByRole('textbox').map((field) => document.querySelector(`label[for="${field.id}"]`)?.textContent ?? field.getAttribute('aria-label'));
    const before = names();
    act(() => {
      fireEvent.change(screen.getByRole('textbox', { name: 'Key -k' }), { target: { value: '' } });
    });
    act(() => {
      fireEvent.change(screen.getByRole('textbox', { name: 'Lines -n' }), { target: { value: '4' } });
    });
    expect(names()).toEqual(before);
  });

  it('starts again when another step is chosen', () => {
    const view = open('j');
    const choose = (chosen: string) =>
      view.rerender(
        <ReactFlowProvider>
          <Harness chosen={chosen} />
        </ReactFlowProvider>,
      );
    act(() => {
      fireEvent.click(screen.getByRole('tab', { name: 'Parameters' }));
    });
    expect(screen.getByText('This step has no parameters to set.')).toBeTruthy();
    choose('s');
    expect(screen.getByRole('textbox', { name: 'Key -k' })).toBeTruthy();
    act(() => {
      fireEvent.click(screen.getByRole('tab', { name: 'Output' }));
    });
    act(() => {
      fireEvent.click(screen.getByRole('checkbox', { name: 'Send this back from the nodes' }));
    });
    expect(screen.getByRole('alert').textContent).toBe('At least one result has to come back.');
    choose('t');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says the state of a block in words', () => {
    const fed = (id: string) => ({ nodes, edges: [{ source: 'i', sourceHandle: 'out', target: id, targetHandle: 'in' }] });
    expect(stateOf(nodes[1])).toBe('Needs data');
    expect(stateOf(nodes[1], fed('s'))).toBe('Needs a value');
    expect(stateOf(nodes[2], fed('t'))).toBeNull();
    expect(stateOf(nodes[2], { nodes: [nodes[0], nodes[2]], edges: [{ source: 'i', sourceHandle: 'out', target: 't', targetHandle: 'in' }] })).toBeNull();
    expect(stateOf({ ...nodes[2], data: { ...nodes[2].data, isRunning: true } } as unknown as CanvasNode)).toBe('Running');
    expect(stateOf({ ...nodes[2], data: { ...nodes[2].data, run: { failed: true, message: 'x', log: '' } } } as unknown as CanvasNode, fed('t'))).toBe('Failed');
    expect(stateOf({ ...nodes[2], data: { ...nodes[2].data, run: { failed: false, message: '', log: '' } } } as unknown as CanvasNode, fed('t'))).toBe('Done');
    expect(stateOf({ id: 'e', type: 'inputWorkflowNode', position: at, data: { label: 'Empty' } })).toBe('Needs a file');
  });

  it('says how to see what it gives, before the first run', () => {
    open('s');
    act(() => {
      fireEvent.click(screen.getByRole('tab', { name: 'Output' }));
    });
    expect(screen.getByText('Test its workflow to see what this step gives.')).toBeTruthy();
  });
});

describe('a failed step', () => {
  it('puts a log of 50 000 lines on the page only when it is opened, without blocking it', () => {
    const log = Array.from({ length: 50000 }, (_, line) => `line ${line} of what the tool said`).join('\n');
    const started = performance.now();
    const { container } = render(<Failure run={{ failed: true, message: 'Out of memory', log }} />);
    expect(screen.getByText('Out of memory')).toBeTruthy();
    expect(container.querySelector('[aria-label="The log"]')).toBeNull();
    const details = container.querySelector('details')!;
    act(() => {
      details.open = true;
      fireEvent(details, new Event('toggle'));
    });
    expect(container.querySelector('[aria-label="The log"]')?.textContent?.length).toBe(log.length);
    expect(performance.now() - started).toBeLessThan(1000);
  });
});

describe('a data block with an example', () => {
  it('says where its data comes from, until the person writes over it', () => {
    open('i');
    act(() => workflow.update('i', { label: 'Example TEXT' }));
    expect(screen.getByText('From BioChef')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('What it holds'), { target: { value: 'my own words' } });
    expect(workflow.nodes.find((node) => node.id === 'i')!.data).toMatchObject({ label: 'Input', outputs: { out: { kind: 'text', data: 'my own words' } } });
    expect(screen.queryByText('From BioChef')).toBeNull();
    expect((screen.getByLabelText('Typed here') as HTMLTextAreaElement).value).toBe('my own words');
  });
});

describe('on a phone', () => {
  const feed = [{ source: 'i', sourceHandle: 'out', target: 's', targetHandle: 'in' }];

  it('tests the workflow of the step from its foot, and shows what it gave', () => {
    const phone = { back: vi.fn(), run: vi.fn(), stop: vi.fn(), running: null };
    open('s', feed, phone);
    fireEvent.click(screen.getByRole('button', { name: 'Test it' }));
    expect(phone.run).toHaveBeenCalledWith(['i', 's']);
    expect(screen.getByRole('tab', { name: 'Output', selected: true })).toBeTruthy();
  });

  it('stops the workflow of the step from its foot while it runs', () => {
    const phone = { back: vi.fn(), run: vi.fn(), stop: vi.fn(), running: ['i', 's'] };
    open('s', feed, phone);
    expect(screen.queryByRole('button', { name: 'Test it' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(phone.stop).toHaveBeenCalled();
  });

  it('goes back to the canvas and tests a workflow from Test with', () => {
    const phone = { back: vi.fn(), run: vi.fn(), stop: vi.fn(), running: null };
    open('none', [{ source: 'i', sourceHandle: 'out', target: 't', targetHandle: 'in' }], phone);
    // The other two workflows of this canvas lack something, so they have no button.
    const [play, ...others] = screen.getAllByRole('button', { name: /^Test / });
    expect(others).toHaveLength(0);
    fireEvent.click(play);
    expect(phone.back).toHaveBeenCalled();
    expect(phone.run).toHaveBeenCalledWith(['i', 't']);
  });

  it('goes back to the canvas with the arrow', () => {
    const phone = { back: vi.fn(), run: vi.fn(), stop: vi.fn(), running: null };
    open('s', feed, phone);
    fireEvent.click(screen.getByRole('button', { name: 'Back to the canvas' }));
    expect(phone.back).toHaveBeenCalled();
  });

  it('has Remove and Use another file under a data block', () => {
    open('i', [], { back: vi.fn(), run: vi.fn(), stop: vi.fn(), running: null });
    expect(screen.getByRole('button', { name: 'Remove' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Use another file' })).toBeTruthy();
  });

  it('keeps the big screen as it was: only Remove, and no arrow', () => {
    open('s', feed);
    expect(screen.queryByRole('button', { name: 'Test it' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Back to the canvas' })).toBeNull();
    cleanup();
    open('i');
    expect(screen.queryByRole('button', { name: 'Use another file' })).toBeNull();
  });
});

describe('What a step gave', () => {
  it('shows a table, and saves it named after the step with the extension of its type', () => {
    render(
      <ReactFlowProvider>
        <Harness chosen="s" />
      </ReactFlowProvider>,
    );
    const ran = { ...nodes[1], data: { ...nodes[1].data, outputs: { out: { kind: 'text', data: 'chrom\tdepth\nchr1\t3\nchr2\t4\n' } }, run: { failed: false, message: '', log: '' } } } as unknown as CanvasNode;
    act(() => workflow.show({ nodes: [nodes[0], ran], edges: [] }, true));
    fireEvent.click(screen.getByRole('tab', { name: 'Output' }));
    const table = screen.getByRole('region', { name: 'What Out gave' });
    expect(within(table).getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual(['chrom', 'depth']);
    fireEvent.click(screen.getByRole('button', { name: 'Save as a file' }));
    expect(saved.files).toEqual([['sort.txt', 'chrom\tdepth\nchr1\t3\nchr2\t4\n', 'text/plain']]);
  });
});

describe('Test with', () => {
  const file = (name: string) => ({ name, value: { kind: 'text', data: `${name}\n` } }) as never;

  const rows = () => within(screen.getByRole('list', { name: 'Files of Notes' })).getAllByRole('listitem').map((item) => item.textContent);

  it('gives each file of a data block a node, and the first takes the place of the data it had', () => {
    open('none', [{ source: 'i', sourceHandle: 'out', target: 'j', targetHandle: 'left' }]);
    expect(screen.getByRole('radio', { name: /The data in each block/ }).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByText('Runs once, on Notes.')).toBeTruthy();
    act(() => fireEvent.click(screen.getByRole('radio', { name: /My files, one per node/ })));
    expect(workflow.testWith).toBe('files');
    expect(screen.queryByRole('list', { name: 'Files of Notes' })).toBeNull();
    expect(screen.getByText('No file yet. Add one for each node. Until then a test runs once, on the data in the block.')).toBeTruthy();
    act(() => workflow.addNodeFiles('i', [file('reads_A.fastq'), file('reads_B.fastq')]));
    act(() => workflow.addNodeFiles('i', [file('reads_C.fastq')]));
    expect(rows()).toEqual([expect.stringContaining('reads_A.fastqLIST, 14 Bas Node A'), expect.stringContaining('reads_B.fastqLIST, 14 Bas Node B'), expect.stringContaining('reads_C.fastqLIST, 14 Bas Node C')]);
    const input = workflow.nodes.find((node) => node.id === 'i')!.data as { fileName?: string; outputs?: unknown; moreFiles?: { fileName: string }[] };
    expect([input.fileName, input.outputs]).toEqual(['reads_A.fastq', { out: { kind: 'text', data: 'reads_A.fastq\n' } }]);
    expect(input.moreFiles?.map((each) => each.fileName)).toEqual(['reads_B.fastq', 'reads_C.fastq']);
    expect(screen.getByText('Runs once, on reads_A.fastq, the first of its 3 files.')).toBeTruthy();

    act(() => fireEvent.click(screen.getByRole('button', { name: 'Remove reads_A.fastq, Node A' })));
    expect(rows()).toEqual([expect.stringContaining('reads_B.fastqLIST, 14 Bas Node A'), expect.stringContaining('reads_C.fastqLIST, 14 Bas Node B')]);
  });

  it('says beside a file why it cannot run', () => {
    open('none', [{ source: 'i', sourceHandle: 'out', target: 'j', targetHandle: 'left' }]);
    act(() => workflow.setTestWith('files'));
    act(() => workflow.addNodeFiles('i', [file('reads_A.fastq'), { name: 'empty.txt', value: { kind: 'text', data: '' } } as never]));
    expect(rows()).toEqual([expect.not.stringContaining('empty'), expect.stringContaining('It is empty.')]);
  });

  it('shows the pairs of two inputs, and says which one lacks a file', () => {
    open('none');
    act(() => {
      workflow.show(
        {
          nodes: [
            { id: 'r', type: 'inputWorkflowNode', position: at, data: { label: 'Reads', outputs: {} } },
            { id: 'v', type: 'inputWorkflowNode', position: at, data: { label: 'Variants', outputs: {} } },
            nodes[3],
          ],
          edges: [
            { source: 'r', sourceHandle: 'out', target: 'j', targetHandle: 'left' },
            { source: 'v', sourceHandle: 'out', target: 'j', targetHandle: 'right' },
          ],
          testWith: 'files',
        },
        true,
      );
    });
    act(() => workflow.addNodeFiles('r', [file('reads_A.fastq'), file('reads_B.fastq'), file('reads_C.fastq')]));
    act(() => workflow.addNodeFiles('v', [file('calls_A.vcf'), file('calls_B.vcf')]));
    expect(screen.getByRole('alert').textContent).toBe('Each data block needs one file for each node, and there are 3 nodes. Variants needs 1 more file.');
    act(() => workflow.addNodeFiles('v', [file('calls_C.vcf')]));
    expect(within(screen.getByRole('list', { name: 'Files of each node' })).getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      'Node A: reads_A.fastq and calls_A.vcf',
      'Node B: reads_B.fastq and calls_B.vcf',
      'Node C: reads_C.fastq and calls_C.vcf',
    ]);
  });
});

describe('Output of each node', () => {
  it('shows what each node gave, and the message of the one that failed', () => {
    open('t');
    const ok = (data: string) => ({ failed: false, message: '', log: '', data });
    act(() =>
      workflow.update('t', {
        run: { failed: true, message: 'no INFO/AN in the file', log: '' },
        nodeRuns: [
          { name: 'Node A', files: 'test_A.vcf', outputs: { out: { kind: 'text', data: 'a\n' } }, run: ok('a') },
          { name: 'Node B', files: 'test_B.vcf', outputs: {}, run: { failed: true, message: 'no INFO/AN in the file', log: '' } },
          { name: 'Node C', files: 'test_C.vcf', outputs: { out: { kind: 'text', data: 'c\n' } }, run: ok('c') },
        ],
      }),
    );
    act(() => fireEvent.click(screen.getByRole('tab', { name: 'Output' })));
    expect(screen.getByText('Failed on test_B.vcf')).toBeTruthy();
    const b = screen.getByRole('region', { name: 'Node B, test_B.vcf' });
    expect(within(b).getByText('no INFO/AN in the file')).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Node A, test_A.vcf' }).textContent).toContain('a');
    expect(screen.getByRole('region', { name: 'Node C, test_C.vcf' }).textContent).not.toContain('It failed');
  });
});

describe('what a workflow lacks, in the panel and at the play', () => {
  const line = (source: string, target: string, targetHandle = 'in') => ({ source, sourceHandle: 'out', target, targetHandle });
  const empty: CanvasNode = { id: 'e', type: 'inputWorkflowNode', position: at, data: { label: 'Empty' } };
  const count: CanvasNode = { id: 'c', type: 'workflowNode', position: at, data: { label: 'Count', paramValues: {} } };
  const cases: [string, CanvasNode[], ReturnType<typeof line>[]][] = [
    ['a step with nothing to read', [nodes[2]], []],
    ['a value missing', [nodes[0], nodes[1]], [line('i', 's')]],
    ['one input of two empty', [nodes[0], nodes[3]], [line('i', 'j', 'left')]],
    ['a data block with no file', [empty, nodes[2]], [line('e', 't')]],
    ['a line that does not fit', [nodes[0], count], [line('i', 'c')]],
  ];

  it.each(cases)('says the same of %s', async (_, shown, edges) => {
    render(
      <ReactFlowProvider>
        <Harness chosen="" />
      </ReactFlowProvider>,
    );
    act(() => workflow.show({ nodes: shown, edges }, true));
    const said = within(screen.getByRole('list', { name: 'Workflows' })).getAllByRole('listitem').slice(1).map((item) => item.textContent);
    expect(said.length).toBeGreaterThan(0);
    const canvas = { nodes: shown, edges };
    const tested = await runEachNode({ canvas, members: workflows(canvas)[0], rules: workflowRules, perNode: false, runOne: async () => undefined, ends: () => false, starting: () => undefined, finished: () => undefined });
    expect('reason' in tested && tested.reason).toBe(said[0]);
    expect(screen.getByRole('list', { name: 'Workflows' }).textContent).not.toContain('Ready to test here');
  });
});

describe('the type of a data block', () => {
  it('can be any text type a step takes, after the ones its content fits, and the steps read it as that', () => {
    const before = registry.tools;
    const samples = { name: 'Samples', repo: 'samples', io: { inputs: [{ name: 'in', types: ['SAMPLE_LIST'] }], outputs: [] }, parameters: [] };
    registry.tools = [...before, samples] as unknown as Tool[];
    try {
      open('i');
      const select = screen.getByLabelText('Read as');
      const group = within(select).getByRole('group', { name: 'Other types' });
      expect(within(group).getAllByRole('option').map((option) => option.textContent)).toContain('SAMPLE_LIST');
      expect(choices(select).indexOf('SAMPLE_LIST')).toBeGreaterThan(0);
      pick(select, 'SAMPLE_LIST');
      expect(workflow.nodes.find((node) => node.id === 'i')?.data.readAs).toBe('SAMPLE_LIST');
      expect((screen.getByLabelText('Read as') as HTMLSelectElement).value).toBe('SAMPLE_LIST');
    } finally {
      registry.tools = before;
    }
  });
});

describe('a file unzipped in the browser', () => {
  it('says the .gz it came in, and stops saying it once the block holds another file', () => {
    open('i');
    act(() => workflow.addFiles([{ name: 'reads.fastq', size: 16, value: { kind: 'text', data: '@r1\nACGT\n+\nIIII\n' }, unzippedFrom: 'reads.fastq.gz' }], 'i'));
    expect(screen.getByText('Unzipped here from reads.fastq.gz')).toBeTruthy();
    act(() => workflow.addFiles([{ name: 'a.fa', size: 8, value: { kind: 'text', data: '>a\nACGT\n' } }], 'i'));
    expect(screen.queryByText(/Unzipped here/)).toBeNull();
  });

  it('says it of the first file of the nodes, and of the next one when that is taken out', () => {
    open('i');
    const reads = (name: string, unzippedFrom?: string) => ({ name, size: 16, value: { kind: 'text' as const, data: `@${name}\nACGT\n+\nIIII\n` }, unzippedFrom });
    act(() => workflow.addNodeFiles('i', [reads('a.fastq', 'a.fastq.gz'), reads('b.fastq'), reads('c.fastq', 'c.fastq.gz')]));
    expect(screen.getByText('Unzipped here from a.fastq.gz')).toBeTruthy();
    act(() => workflow.removeNodeFile('i', 0));
    expect(screen.queryByText(/Unzipped here/)).toBeNull();
    act(() => workflow.removeNodeFile('i', 0));
    expect(screen.getByText('Unzipped here from c.fastq.gz')).toBeTruthy();
  });
});

describe('a parameter the person has not set', () => {
  it('says the value the recipe runs with, and is not set until changed', () => {
    const before = registry.tools;
    const trim = { name: 'Trim', repo: 'trim', io: { inputs: text(['TEXT']), outputs: [] }, parameters: [{ name: 'quality', type: 'integer', flag: '-q', default: 0 }, { name: 'adapter', type: 'string', flag: '-a' }] };
    registry.tools = [...before, trim] as unknown as Tool[];
    try {
      open('trim');
      act(() => workflow.show({ nodes: [...nodes, { id: 'trim', type: 'workflowNode', position: at, data: { label: 'Trim', paramValues: {} } }], edges: [] }, true));
      fireEvent.click(screen.getByRole('tab', { name: 'Parameters' }));
      expect(screen.getByPlaceholderText('0 unless you change it')).toBeTruthy();
      expect(screen.getByPlaceholderText('Not set')).toBeTruthy();
      expect(workflow.nodes.find((node) => node.id === 'trim')?.data.paramValues).toEqual({});
    } finally {
      registry.tools = before;
    }
  });
});

describe('a server without studies', () => {
  it('does not offer to send a result back from the nodes', () => {
    server.studies = false;
    try {
      open('s');
      act(() => fireEvent.click(screen.getByRole('tab', { name: 'Output' })));
      expect(screen.getByText('Test its workflow to see what this step gives.')).toBeTruthy();
      expect(screen.queryByRole('checkbox', { name: 'Send this back from the nodes' })).toBeNull();
    } finally {
      server.studies = true;
    }
  });
});

describe('a result from before a change', () => {
  const done = (node: CanvasNode, run = { failed: false, message: '', log: '' }) => ({ ...node, data: { ...node.data, run } }) as unknown as CanvasNode;
  const fed = { nodes, edges: [{ source: 'i', sourceHandle: 'out', target: 't', targetHandle: 'in' }] };

  it('says Out of date in the place of Done and of Failed, and only after Running and what the step lacks', () => {
    const old = new Set(['t']);
    expect(stateOf(done(nodes[2]), fed, old)).toBe('Out of date');
    expect(stateOf(done(nodes[2], { failed: true, message: 'x', log: '' }), fed, old)).toBe('Out of date');
    expect(stateOf(done(nodes[2]), fed)).toBe('Done');
    expect(stateOf({ ...done(nodes[2]), data: { ...done(nodes[2]).data, isRunning: true } } as unknown as CanvasNode, fed, old)).toBe('Running');
    expect(stateOf(done(nodes[2]), { nodes, edges: [] }, old)).toBe('Needs data');
  });

  it('says over the result in the Output that it is from before, and still shows it', () => {
    function Old() {
      workflow = useWorkflow('t');
      const [tab, setTab] = useState('output');
      return (
        <OldResults.Provider value={new Set(['t'])}>
          <Panel nodes={workflow.nodes} edges={workflow.edges} names={workflow.names} chosen="t" tab={tab} setTab={setTab} workflow={workflow} />
        </OldResults.Provider>
      );
    }
    render(
      <ReactFlowProvider>
        <Old />
      </ReactFlowProvider>,
    );
    act(() => workflow.show({ nodes: [nodes[0], { ...done(nodes[2]), data: { ...done(nodes[2]).data, outputs: { out: { kind: 'text', data: 'and more words\nsome words\n' } } } } as CanvasNode], edges: fed.edges }, true));
    expect(screen.getByRole('status').textContent).toBe('This is from before you changed it. Run it again to see what it gives now.');
    expect(document.body.textContent).toContain('and more words');
  });
});
