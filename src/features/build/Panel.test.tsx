// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { ReactFlowProvider } from '@xyflow/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CanvasNode } from '../../core/workflow/types';
import type { Tool } from '../../services/registry/types';
import { stateOf } from './Blocks';
import { Failure, Panel, type PhonePanel } from './Panel';
import { useWorkflow } from './useWorkflow';

const registry = vi.hoisted(() => ({ tools: [] as Tool[] }));
vi.mock('../../services/registry/catalog', () => ({
  loadTool: async () => true,
  getTool: (name: string) => registry.tools.find((tool) => tool.name === name),
  getAllTools: () => registry.tools,
  catalogueTools: () => [],
  toolReferenceOf: (tool: Tool) => tool.repo,
  toolHasNoInputs: () => false,
}));
vi.mock('../../services/drafts', () => ({ loadDraft: async () => null, saveDraft: () => undefined }));
vi.mock('../../ui/Toasts', () => ({ toast: () => '' }));
const saved = vi.hoisted(() => ({ files: [] as unknown[][] }));
vi.mock('../../services/files', async (original) => ({ ...(await original<object>()), download: (...file: unknown[]) => saved.files.push(file) }));

const text = (types: string[]) => [{ name: 'in', types }];
const sort = { name: 'Sort', repo: 'sort', io: { inputs: text(['TEXT']), outputs: [{ name: 'out', types: ['TEXT'] }] }, parameters: [{ name: 'key', type: 'string', required: true, flag: '-k' }, { name: 'lines', type: 'integer', flag: '-n' }] };
const join = { name: 'Join', repo: 'join', io: { inputs: [{ name: 'left', types: ['TEXT'] }, { name: 'right', types: ['TEXT'] }], outputs: [{ name: 'out', types: ['TEXT'] }] }, parameters: [] };
registry.tools = [sort, join] as unknown as Tool[];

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
    pick(screen.getAllByLabelText('Comes from')[1] ?? right, 'Sort');
    expect(into('j').sort()).toEqual(['i>left', 's>right']);
    expect(screen.getByRole('region', { name: 'Left' })).toBeTruthy();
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
    expect(stateOf(nodes[1])).toBe('Needs a value');
    expect(stateOf(nodes[2])).toBeNull();
    expect(stateOf({ ...nodes[2], data: { ...nodes[2].data, isRunning: true } } as unknown as CanvasNode)).toBe('Running');
    expect(stateOf({ ...nodes[2], data: { ...nodes[2].data, run: { failed: true, message: 'x', log: '' } } } as unknown as CanvasNode)).toBe('Failed');
    expect(stateOf({ ...nodes[2], data: { ...nodes[2].data, run: { failed: false, message: '', log: '' } } } as unknown as CanvasNode)).toBe('Done');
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
    const phone = { back: vi.fn(), run: vi.fn() };
    open('s', feed, phone);
    fireEvent.click(screen.getByRole('button', { name: 'Test it' }));
    expect(phone.run).toHaveBeenCalledWith(['i', 's']);
    expect(screen.getByRole('tab', { name: 'Output', selected: true })).toBeTruthy();
  });

  it('goes back to the canvas with the arrow', () => {
    const phone = { back: vi.fn(), run: vi.fn() };
    open('s', feed, phone);
    fireEvent.click(screen.getByRole('button', { name: 'Back to the canvas' }));
    expect(phone.back).toHaveBeenCalled();
  });

  it('has Remove and Use another file under a data block', () => {
    open('i', [], { back: vi.fn(), run: vi.fn() });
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
    const ran = { ...nodes[1], data: { ...nodes[1].data, outputs: { out: { kind: 'text', data: 'chrom\tdepth\nchr1\t3\nchr2\t4\n' } }, run: { failed: false, message: '', log: '' } } };
    act(() => workflow.show({ nodes: [nodes[0], ran], edges: [] }, true));
    fireEvent.click(screen.getByRole('tab', { name: 'Output' }));
    const table = screen.getByRole('region', { name: 'What Out gave' });
    expect(within(table).getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual(['chrom', 'depth']);
    fireEvent.click(screen.getByRole('button', { name: 'Save as a file' }));
    expect(saved.files).toEqual([['sort.txt', 'chrom\tdepth\nchr1\t3\nchr2\t4\n', 'text/plain']]);
  });
});
