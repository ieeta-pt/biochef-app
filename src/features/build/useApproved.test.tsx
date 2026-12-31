// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react';
import { ReactFlowProvider } from '@xyflow/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkflowFile } from '../../core/workflow/file';
import { workflows } from '../../core/workflow/graph';
import type { InStudy } from '../../core/workflow/inStudy';
import { nameOf } from '../../core/workflow/names';
import { formOf, oneWorkflow } from '../../core/workflow/studyForm';
import type { Tool } from '../../services/registry/types';
import { workflowRules } from '../../services/workflowRules';
import { useApproved } from './useApproved';
import { useLibrary } from './useLibrary';
import { asCanvas, useWorkflow } from './useWorkflow';

const port = (name: string) => [{ name, types: ['FASTA'] }];
const tool = (name: string): Tool => ({ id: name.toLowerCase(), name, repo: `pkg-${name}`, io: { inputs: port('in'), outputs: port('out') }, parameters: [{ name: 'seed', type: 'integer' }] }) as unknown as Tool;
const catalogue = vi.hoisted(() => ({ tools: [] as Tool[] }));
vi.mock('../../services/registry/catalog', () => ({
  loadTool: async () => true,
  getTool: (name: string) => catalogue.tools.find((each) => each.name === name),
  catalogueTools: () => catalogue.tools.map((each) => ({ name: each.name, repo: each.repo })),
  toolReferenceOf: (each: Tool) => each.repo,
}));
const saved = vi.hoisted(() => ({ canvas: null as WorkflowFile | null }));
vi.mock('../../services/drafts', () => ({
  loadDraft: async () => (saved.canvas ? { canvas: saved.canvas } : null),
  saveDraft: (canvas: WorkflowFile) => JSON.stringify((saved.canvas = JSON.parse(JSON.stringify(canvas)))),
  savedText: () => null,
}));
vi.mock('../../services/library', () => ({ library: { all: async () => [], put: async () => undefined, remove: async () => undefined } }));
const study = vi.hoisted(() => ({ signedIn: false, now: null as object | null, reads: 0 }));
vi.mock('../../services/login/login', () => ({ session: () => (study.signedIn ? {} : null) }));
vi.mock('../../services/inStudy', () => ({ readInStudy: async () => ((study.reads += 1), study.now) }));
vi.mock('../../ui/Toasts', () => ({ toast: () => '', closeToast: () => undefined }));

let workflow: ReturnType<typeof useWorkflow>;
let mine: ReturnType<typeof useLibrary>;
let approved: ReturnType<typeof useApproved>;
function Harness() {
  workflow = useWorkflow(null);
  mine = useLibrary(workflow, workflow.opened);
  approved = useApproved(workflow, mine.placed, mine.setStudy);
  return null;
}
const add = (name: string, where = {}) => act(async () => void (await workflow.addTool(name, where)));
const seed = (id: string, value: string) => act(() => workflow.update(id, { paramValues: { seed: { enabled: value !== '', value } } }));
const canvas = () => asCanvas(workflow.nodes, workflow.edges);
const names = () => workflows(canvas()).map((ids) => nameOf(canvas(), ids, workflow.names)).sort();
const labels = () => workflows(canvas()).map((ids) => ids.map((id) => workflow.nodes.find((node) => node.id === id)!.data.label).join(' > ')).sort();
const valueOf = (id: string) => (workflow.nodes.find((node) => node.id === id)!.data as { paramValues?: Record<string, { value?: unknown }> }).paramValues?.seed?.value;

// One > Two, called Counts, as version 4 of a study that two nodes approved.
async function approve(change: Partial<InStudy> = {}) {
  render(
    <ReactFlowProvider>
      <Harness />
    </ReactFlowProvider>,
  );
  await act(async () => void (await workflow.openDraft()));
  await add('One', { alone: true });
  await add('Two', { from: { node: 'one-1', handle: 'out' } });
  act(() => workflow.setNames({ 'one-1': 'Counts' }));
  const [members] = workflows(canvas());
  const form = formOf(oneWorkflow({ ...canvas(), names: workflow.names }, members), workflowRules);
  act(() => mine.setStudy(workflow.links['one-1'], { id: 's1', name: 'Rare variants', workflow: form, digest: 'sha256:w', version: 4, next: 5, approved: ['Node A', 'Node C'], same: true, ...change }));
}

beforeEach(() => {
  catalogue.tools = [tool('One'), tool('Two'), tool('Three')];
  saved.canvas = null;
  Object.assign(study, { signedIn: false, now: null, reads: 0 });
});
afterEach(cleanup);

describe('a workflow that nodes approved', () => {
  it('is asked about once it changes, and not when only its place or its name does', async () => {
    await approve();
    expect(mine.placed.map((each) => each.study.same)).toEqual([true]);
    act(() => workflow.onNodesChange([{ type: 'position', id: 'two-1', position: { x: 90, y: 400 } }]));
    act(() => workflow.setNames({ 'one-1': 'Another name' }));
    expect(approved.changed).toBeNull();
    seed('two-1', '7');
    expect(approved.changed).toMatchObject({ study: { version: 4, same: false }, members: ['one-1', 'two-1'] });
  });

  it('is asked about no more once it is answered, until it is the approved one again', async () => {
    await approve();
    seed('two-1', '7');
    act(() => approved.answer(approved.changed!.id));
    seed('two-1', '8');
    expect(approved.changed).toBeNull();
    seed('two-1', '');
    seed('two-1', '9');
    expect(approved.changed).not.toBeNull();
  });

  it('asks nothing of one that no node approved, or that opens already changed', async () => {
    await approve({ approved: [] });
    seed('two-1', '7');
    expect(approved.changed).toBeNull();
    act(() => mine.setStudy(workflow.links['one-1'], { ...mine.placed[0].study, approved: ['Node A'] }));
    expect(approved.changed).not.toBeNull();
    cleanup();
    await approve({ workflow: { nodes: [], edges: [] } });
    seed('two-1', '7');
    expect(mine.placed[0].study.same).toBe(false);
    expect(approved.changed).toBeNull();
  });

  it('goes back to what it was, without what came in since, and with one step back for the person', async () => {
    await approve();
    seed('two-1', '7');
    await add('Three', { from: { node: 'two-1', handle: 'out' } });
    act(() => workflow.remove('one-1'));
    const { members, was } = approved.changed!;
    act(() => workflow.putBack(members, was, was.members));
    expect(labels()).toEqual(['One > Two']);
    expect(valueOf('two-1')).not.toBe('7');
    expect(names()).toEqual(['Counts']);
    expect(mine.placed.map((each) => each.study.same)).toEqual([true]);
    expect(approved.changed).toBeNull();
    act(() => void workflow.undo());
    expect(labels()).toEqual(['Two > Three']);
  });

  it('gives back another workflow that was joined to it, with its name and as it is now', async () => {
    await approve();
    await add('Three', { alone: true });
    act(() => workflow.setNames((now) => ({ ...now, 'three-1': 'Reads' })));
    const other = workflow.links['three-1'];
    act(() => void workflow.connect({ source: 'two-1', sourceHandle: 'out', target: 'three-1', targetHandle: 'in' }));
    seed('three-1', '5');
    expect(labels()).toEqual(['One > Two > Three']);
    const { members, was } = approved.changed!;
    act(() => workflow.putBack(members, was, was.members));
    expect(labels()).toEqual(['One > Two', 'Three']);
    expect(names()).toEqual(['Counts', 'Reads']);
    expect(valueOf('three-1')).toBe('5');
    expect(workflow.links['three-1']).toBe(other);
  });

  it('reads what the nodes decided once for each version, for who is signed in', async () => {
    study.signedIn = true;
    study.now = { version: 4, next: 6, approved: ['Node A'] };
    await approve();
    await act(async () => undefined);
    seed('two-1', '7');
    await act(async () => undefined);
    expect(study.reads).toBe(1);
    expect(mine.placed[0].study).toMatchObject({ next: 6, approved: ['Node A'] });
  });

  it('is only the person’s once the study no longer has it', async () => {
    study.signedIn = true;
    await approve();
    await act(async () => undefined);
    expect(mine.placed).toEqual([]);
  });
});
