// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { ReactFlowProvider } from '@xyflow/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NodeResult } from '../../core/workflow/nodeRuns';
import type { CanvasNode } from '../../core/workflow/types';
import type { Tool } from '../../services/registry/types';
import { JOIN_TOOLS, joinKindOf } from './join';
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
    expect(cells()).toEqual(['125', '240']);
    fireEvent.click(screen.getByRole('button', { name: 'Save as a file' }));
    expect(saved.files[0]).toEqual(['sum-across-nodes.txt', '#Name\tValue\nTotal reads\t125\nMax read length\t240\n', 'text/plain']);
  });

  it('waits when a node sent nothing, and adds up the others when asked, saying who was left out', () => {
    open([ran('Node A', 40), ran('Node B'), ran('Node C', 60)]);
    expect(screen.getByText('Sum across nodes added nothing up, because Node B sent nothing.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save as a file' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Add up A and C only' }));
    expect(screen.getByText('Node B was left out.')).toBeTruthy();
    expect(cells()).toEqual(['100', '160']);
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

  it('is in the list of steps as a group of its own', () => {
    expect(JOIN_TOOLS.map((tool) => [tool.name, tool.category])).toEqual([
      ['Sum across nodes', 'Join results from nodes'],
      ['Mean across nodes', 'Join results from nodes'],
      ['Keep side by side', 'Join results from nodes'],
    ]);
    expect(JOIN_TOOLS.map(joinKindOf)).toEqual(['sum', 'mean', 'side']);
  });
});
