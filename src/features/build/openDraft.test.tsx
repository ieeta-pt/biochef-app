// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react';
import { ReactFlowProvider } from '@xyflow/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkflowFile } from '../../core/workflow/file';
import type { Tool } from '../../services/registry/types';
import { useWorkflow } from './useWorkflow';

const ports = (names: string[]) => names.map((name) => ({ name, types: ['FASTA'] }));
const tool = (name: string): Tool => ({ id: name, name, repo: `pkg-${name}`, io: { inputs: ports(['in']), outputs: ports(['out']) }, parameters: [] }) as unknown as Tool;
const tools = [tool('Fasta Mutate (GTO)'), tool('Randbase (SEQTK)')];
vi.mock('../../services/registry/catalog', () => ({
  loadTool: async () => true,
  getTool: (name: string) => tools.find((each) => each.name === name),
  catalogueTools: () => tools.map((each) => ({ name: each.name, repo: each.repo })),
  toolReferenceOf: (each: Tool) => each.repo,
}));
const draft = vi.hoisted(() => ({ canvas: null as WorkflowFile | null }));
vi.mock('../../services/drafts', () => ({ loadDraft: async () => (draft.canvas ? { canvas: draft.canvas } : null), saveDraft: () => undefined, savedText: () => null }));
const toasts = vi.hoisted(() => [] as string[]);
vi.mock('../../ui/Toasts', () => ({ toast: (notice: { title: string }) => toasts.push(notice.title) }));

const block = (id: string, label: string) => ({ id, type: 'workflowNode' as const, position: { x: 0, y: 0 }, data: { label, repo: `pkg-${label}` } });
const data = (id: string, fileName: string) => ({ id, type: 'inputWorkflowNode' as const, position: { x: 0, y: 0 }, data: { label: 'Input', fileName, outputs: { out: { kind: 'text', data: '>A\nACGT\n' } } } });
const line = (source: string, target: string) => ({ source, sourceHandle: 'out', target, targetHandle: 'in' });

let workflow: ReturnType<typeof useWorkflow>;
function Harness() {
  workflow = useWorkflow(null);
  return null;
}

async function open(saved: WorkflowFile) {
  draft.canvas = saved;
  render(
    <ReactFlowProvider>
      <Harness />
    </ReactFlowProvider>,
  );
  await act(async () => {
    await workflow.openDraft();
  });
}

beforeEach(() => {
  toasts.length = 0;
});
afterEach(cleanup);

describe('a draft the canvas would not let anyone make', () => {
  it('opens with a loop, without the line that closes it, and says so once', async () => {
    await open({ nodes: [data('i', 'um.fa'), block('mutate', 'Fasta Mutate (GTO)'), block('randbase', 'Randbase (SEQTK)')], edges: [line('mutate', 'randbase'), line('randbase', 'mutate')] });
    expect(workflow.opened).toBe(true);
    expect(workflow.nodes).toHaveLength(3);
    expect(workflow.edges.map((edge) => `${edge.source}>${edge.target}`)).toEqual(['mutate>randbase']);
    expect(toasts).toEqual(['A line from Randbase (SEQTK) back to Fasta Mutate (GTO) was left out, because it made a loop.']);
  });

  it('opens two lines in the same input with the last, and says so once', async () => {
    await open({ nodes: [data('um', 'um.fa'), data('dois', 'dois.fa'), block('randbase', 'Randbase (SEQTK)')], edges: [line('um', 'randbase'), line('dois', 'randbase')] });
    expect(workflow.edges.map((edge) => `${edge.source}>${edge.target}`)).toEqual(['dois>randbase']);
    expect(toasts).toEqual(['Randbase (SEQTK) took two things in the same input. The line from um.fa was left out.']);
  });
});

describe('a draft opened twice at once, as when the page mounts twice', () => {
  it('is shown and said by the last opening only', async () => {
    draft.canvas = { nodes: [data('um', 'um.fa'), data('dois', 'dois.fa'), block('randbase', 'Randbase (SEQTK)')], edges: [line('um', 'randbase'), line('dois', 'randbase')] };
    render(
      <ReactFlowProvider>
        <Harness />
      </ReactFlowProvider>,
    );
    await act(async () => {
      await Promise.all([workflow.openDraft(), workflow.openDraft()]);
    });
    expect(workflow.opened).toBe(true);
    expect(workflow.nodes).toHaveLength(3);
    expect(toasts).toEqual(['Randbase (SEQTK) took two things in the same input. The line from um.fa was left out.']);
  });
});
