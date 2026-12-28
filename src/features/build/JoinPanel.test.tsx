// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { ReactFlowProvider } from '@xyflow/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NodeResult } from '../../core/workflow/nodeRuns';
import type { CanvasNode, CombineNode, Rules } from '../../core/workflow/types';
import type { Tool } from '../../services/registry/types';
import { JOIN_TOOLS, joiningOf, withJoins } from './join';
import { Panel } from './Panel';
import { useWorkflow } from './useWorkflow';

const info = { name: 'Fastq Info', repo: 'info', io: { inputs: [{ name: 'in', types: ['FASTQ'] }], outputs: [{ name: 'out', types: ['TEXT'] }] }, parameters: [] };
vi.mock('../../services/registry/catalog', () => ({
  loadTool: async () => true,
  getTool: () => info,
  getAllTools: () => [info],
  catalogueTools: () => [],
  toolReferenceOf: (tool: Tool) => tool.repo,
  toolHasNoInputs: () => false,
}));
vi.mock('../../services/drafts', () => ({ loadDraft: async () => null, saveDraft: () => undefined }));
vi.mock('../../ui/Toasts', () => ({ toast: () => '' }));
const saved = vi.hoisted(() => ({ files: [] as unknown[][] }));
vi.mock('../../services/files', async (original) => ({ ...(await original<object>()), download: (...file: unknown[]) => saved.files.push(file) }));

const ran = (name: string, reads?: number): NodeResult => ({
  name,
  files: name,
  outputs: reads === undefined ? {} : { out: { kind: 'text', data: `Total reads     : ${reads}\nMax read length : 80\n` } },
  run: reads === undefined ? { failed: true, message: 'It broke', log: '' } : { failed: false, message: '', log: '' },
});

const at = { x: 0, y: 0 };
const canvas = (runs: NodeResult[]) => ({
  nodes: [
    { id: 'info', type: 'workflowNode', position: at, data: { label: 'Fastq Info', paramValues: {}, run: runs[0]?.run, nodeRuns: runs } },
    { id: 'join-1', type: 'combineNode', position: at, data: { label: 'Sum across nodes', kind: 'sum' } },
  ] as unknown as CanvasNode[],
  edges: [{ id: 'e', source: 'info', sourceHandle: 'out', target: 'join-1', targetHandle: 'in' }],
});

let workflow: ReturnType<typeof useWorkflow>;
function Harness() {
  workflow = useWorkflow('join-1');
  const [tab, setTab] = useState('output');
  return <Panel nodes={workflow.nodes} edges={workflow.edges} names={workflow.names} chosen="join-1" tab={tab} setTab={setTab} workflow={workflow} />;
}

function open(runs: NodeResult[]) {
  render(
    <ReactFlowProvider>
      <Harness />
    </ReactFlowProvider>,
  );
  act(() => workflow.show(canvas(runs), true));
}

const cells = () => within(screen.getByRole('region', { name: 'What Sum across nodes gave' })).getAllByRole('cell').map((cell) => cell.textContent);

afterEach(() => {
  cleanup();
  saved.files = [];
});

describe('The block that joins what the nodes sent', () => {
  it('adds up 40, 25 and 60 reads to 125, and saves it', () => {
    open([ran('Node A', 40), ran('Node B', 25), ran('Node C', 60)]);
    expect(screen.getByText('Joins results from nodes')).toBeTruthy();
    expect(screen.getByText('In your editor')).toBeTruthy();
    expect(cells()).toEqual(['40', '25', '60', '125']);
    expect(screen.getByText('Not added up, because a sum of them means nothing: Max read length.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Save as a file' }));
    expect(saved.files[0]).toEqual(['sum-across-nodes.txt', '# Not added up, because a sum of them means nothing: Max read length.\n#Name\tValue\nTotal reads\t125\n', 'text/plain']);
  });

  it('waits when a node sent nothing, and adds up the others when asked, saying who was left out', () => {
    open([ran('Node A', 40), ran('Node B'), ran('Node C', 60)]);
    expect(screen.getByText('Sum across nodes added nothing up, because Node B sent nothing.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save as a file' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Add up A and C only' }));
    expect(screen.getByText('Node B was left out.')).toBeTruthy();
    expect(cells()).toEqual(['40', '60', '100']);
    fireEvent.click(screen.getByRole('button', { name: 'Save as a file' }));
    expect(String(saved.files[0][1]).startsWith('# Node B was left out.\n')).toBe(true);
  });

  it('counts a node that never reached the step as sending nothing', () => {
    const two = canvas([ran('Node A', 40), ran('Node B', 25)]);
    const first = { id: 'first', type: 'workflowNode', position: at, data: { label: 'Fastq Info', nodeRuns: [ran('Node A', 1), ran('Node B', 1), ran('Node C')] } } as unknown as CanvasNode;
    open([ran('Node A', 40)]);
    act(() => workflow.show({ nodes: [first, ...two.nodes], edges: [...two.edges, { id: 'f', source: 'first', sourceHandle: 'out', target: 'info', targetHandle: 'in' }] }, true));
    expect(screen.getByText('Sum across nodes added nothing up, because Node C sent nothing.')).toBeTruthy();
  });

  it('counts the nodes a stopped test did not reach as sending nothing', () => {
    const file = (name: string) => ({ fileName: name, out: { kind: 'text', data: '@r' } });
    const reads = { id: 'reads', type: 'inputWorkflowNode', position: at, data: { label: 'Reads', outputs: { out: file('a').out }, fileName: 'a.fastq', moreFiles: [file('b.fastq'), file('c.fastq')] } } as unknown as CanvasNode;
    open([ran('Node A', 40)]);
    const one = canvas([ran('Node A', 40)]);
    act(() => workflow.show({ nodes: [reads, ...one.nodes], edges: [...one.edges, { id: 'f', source: 'reads', sourceHandle: 'out', target: 'info', targetHandle: 'in' }] }, true));
    expect(screen.getByText('Sum across nodes added nothing up, because Node B and Node C sent nothing.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Use Node A only' })).toBeTruthy();
  });

  it('joins a result once, however often the canvas is drawn', () => {
    const { nodes, edges } = canvas([ran('Node A', 40), ran('Node B', 25)]);
    const join = nodes[1] as CombineNode;
    const first = joiningOf({ nodes, edges }, join);
    const moved = { ...join, position: { x: 50, y: 50 } };
    expect(joiningOf({ nodes: [nodes[0], moved], edges }, moved).combined).toBe(first.combined);
    const mean = joiningOf({ nodes, edges }, { ...join, data: { ...join.data, kind: 'mean' } });
    expect(mean.combined).not.toBe(first.combined);
    expect(joiningOf(canvas([ran('Node A', 40), ran('Node B', 25)]), join).combined).not.toBe(first.combined);
  });

  it('says which value keeps a column from adding up, and lets words stay out', () => {
    const counts = (name: string, text: string) => ({ ...ran(name, 1), outputs: { out: { kind: 'text', data: text } } });
    open([counts('Node A', '#pos\tid\tac\n10\tx\t3\n20\ty\t1,2\n'), counts('Node B', '#pos\tid\tac\n10\tz\t5\n')]);
    fireEvent.click(screen.getByRole('tab', { name: 'Parameters' }));
    expect(screen.getByText('Not added up, because “1,2” is not a number.')).toBeTruthy();
    const id = screen.getByLabelText('id');
    expect(within(id).getAllByRole('option').map((option) => option.textContent)).toEqual(['Names the row', 'Left out']);
    act(() => {
      fireEvent.change(id, { target: { value: 'out' } });
    });
    expect(workflow.nodes.find((node) => node.id === 'join-1')!.data).toMatchObject({ columns: { id: 'out' } });
  });

  it('counts a node that failed as sending nothing, even when the step wrote something before it failed', () => {
    open([ran('Node A', 40), { ...ran('Node B', 25), run: { failed: true, message: 'It broke', log: '' } }]);
    expect(screen.getByText('Sum across nodes added nothing up, because Node B sent nothing.')).toBeTruthy();
  });

  it('lets a column of numbers name the row, and offers side by side when it cannot add up', () => {
    open([ran('Node A', 40), ran('Node B', 25)]);
    fireEvent.click(screen.getByRole('tab', { name: 'Parameters' }));
    const value = screen.getByLabelText('Value');
    expect(within(value).getAllByRole('option').map((option) => option.textContent)).toEqual(['Adds up', 'Names the row', 'Left out']);
    act(() => {
      fireEvent.change(value, { target: { value: 'out' } });
    });
    expect(workflow.nodes.find((node) => node.id === 'join-1')!.data).toMatchObject({ columns: { Value: 'out' } });
    act(() => workflow.update('info', { nodeRuns: [{ ...ran('Node A', 1), outputs: { out: { kind: 'text', data: 'just words' } } }, ran('Node B', 2)] }));
    fireEvent.click(screen.getByRole('tab', { name: 'Output' }));
    expect(screen.getByText('What Node A sent is not a table, so it cannot be added up.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Keep side by side instead' }));
    expect(screen.getByRole('region', { name: 'Node A' })).toBeTruthy();
  });

  it('takes from one output only, so a new edge takes the place of the old', () => {
    open([ran('Node A', 40)]);
    act(() => workflow.show({ nodes: [...canvas([ran('Node A', 40)]).nodes, { id: 'other', type: 'workflowNode', position: at, data: { label: 'Fastq Info', paramValues: {} } } as unknown as CanvasNode], edges: canvas([]).edges }, true));
    act(() => workflow.connect({ source: 'other', sourceHandle: 'out', target: 'join-1', targetHandle: 'in' }));
    expect(workflow.edges.filter((edge) => edge.target === 'join-1').map((edge) => edge.source)).toEqual(['other']);
  });

  it('is in the lists of steps as a group of its own, first after a step that runs on several nodes', () => {
    expect(JOIN_TOOLS.map((tool) => [tool.name, tool.category])).toEqual([
      ['Sum across nodes', 'Join results from nodes'],
      ['Mean across nodes', 'Join results from nodes'],
      ['Keep side by side', 'Join results from nodes'],
    ]);
    const file = (name: string) => ({ fileName: name, out: { kind: 'text', data: '@r' } });
    const reads = (more: number) => ({ id: 'reads', type: 'inputWorkflowNode', position: at, data: { label: 'Reads', outputs: { out: file('a').out }, fileName: 'a.fastq', moreFiles: [file('b.fastq'), file('c.fastq')].slice(0, more) } }) as unknown as CanvasNode;
    const on = (more: number) => ({ nodes: [reads(more), canvas([]).nodes[0]], edges: [{ source: 'reads', sourceHandle: 'out', target: 'info', targetHandle: 'in' }] });
    const rules = (types: string[]): Rules => ({ toolOf: () => ({ io: { inputs: [], outputs: [{ name: 'out', types }] } }), detectTypes: () => ['FASTQ'], isBinaryType: (type) => type === 'BAM' });
    const step = { id: 'x', name: 'Sort', description: '', category: '', inputTypes: ['TEXT'], outputTypes: ['TEXT'] };
    const first = (more: number, after: string | undefined, testWith: 'files' | 'example' = 'files', types = ['TEXT']) => withJoins([step], on(more), on(more).nodes.find((node) => node.id === after), testWith, rules(types)).map((tool) => tool.name);
    expect(first(2, 'info')[0]).toBe('Sum across nodes');
    expect(first(2, 'info', 'example')[0]).toBe('Sort');
    expect(first(0, 'info')).toEqual(['Sort', 'Sum across nodes', 'Mean across nodes', 'Keep side by side']);
    expect(first(2, undefined)[0]).toBe('Sort');
    // They take text, and from a step only.
    expect(first(2, 'reads')).toEqual(['Sort']);
    expect(first(2, 'info', 'files', ['BAM'])).toEqual(['Sort']);
  });

  it('is added by its name from any list, joined to the step it comes from', async () => {
    open([ran('Node A', 40)]);
    act(() => workflow.show({ nodes: [canvas([ran('Node A', 40)]).nodes[0]], edges: [] }, true));
    await act(async () => workflow.addTool('Mean across nodes', { position: { x: 0, y: 300 }, from: { node: 'info', handle: 'out' } }));
    expect(workflow.nodes.map((node) => [node.type, node.data.label])).toEqual([['workflowNode', 'Fastq Info'], ['combineNode', 'Mean across nodes']]);
    expect(workflow.edges.map((edge) => [edge.source, edge.targetHandle])).toEqual([['info', 'in']]);
    await act(async () => workflow.addTool('Keep side by side', { position: { x: 400, y: 300 } }));
    expect(workflow.nodes).toHaveLength(3);
    expect(workflow.edges).toHaveLength(1);
  });
});
