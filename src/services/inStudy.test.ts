import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fromFile, type WorkflowFile } from '../core/workflow/file';
import type { InStudy } from '../core/workflow/inStudy';
import type { KeptWorkflow } from '../core/workflow/library';
import type { StudyView } from './studies';

const svc = vi.hoisted(() => ({ view: null as unknown, cells: [] as { node: string; state: string }[], kept: new Map<string, unknown>() }));
vi.mock('./studies', () => ({ studies: { view: async () => svc.view } }));
vi.mock('./siteList', () => ({ readSiteList: async () => ({ list: { nodes: [] }, expired: false }) }));
// What each node decided, checked with its key, has its own tests.
vi.mock('../core/approvals', () => ({ workflowCells: async () => ({ cells: svc.cells }) }));
vi.mock('./library', () => ({ library: { all: async () => [...svc.kept.values()], put: async (each: { id: string }) => void svc.kept.set(each.id, each) } }));

const { keepShared, readInStudy, versionIn } = await import('./inStudy');

const shared = (digest: string, name: string | null, day: number, change = {}) => ({ digest, study_version: 1, withdrawn: false, about: name === null ? null : { name, canvas: null }, added_at: `2026-12-${day}T10:00:00Z`, ...change });
const view = () => ({ versions: [{ version: 1, digest: 'sha256:v', nodes: [] }], workflows: [shared('sha256:a', 'Counts', 10), shared('sha256:b', 'Reads', 11), shared('sha256:c', 'Counts', 12), shared('sha256:d', 'Counts', 13, { withdrawn: true })] }) as unknown as StudyView;

beforeEach(() => {
  svc.view = view();
  svc.cells = [{ node: 'Node A', state: 'approved' }, { node: 'Node B', state: 'pending' }];
  svc.kept.clear();
});

describe('how a workflow stands in its study', () => {
  it('has its version among those with its name, and the one the next would be', () => {
    expect(versionIn(view(), 'sha256:a')).toEqual({ version: 1, next: 4 });
    expect(versionIn(view(), 'sha256:c')).toEqual({ version: 2, next: 4 });
    expect(versionIn(view(), 'sha256:b')).toEqual({ version: 1, next: 2 });
  });

  it('has the nodes that approved it, and is nothing when the study no longer has it or it was taken back', async () => {
    expect(await readInStudy({ id: 's1', digest: 'sha256:c' })).toEqual({ version: 2, next: 4, approved: ['Node A'] });
    expect(await readInStudy({ id: 's1', digest: 'sha256:gone' })).toBeNull();
    expect(await readInStudy({ id: 's1', digest: 'sha256:d' })).toBeNull();
  });

  it('is kept with the one of the library that was shared, or with the tool that was shared as it was tried', async () => {
    svc.kept.set('one', { id: 'one', name: 'Counts' } as KeptWorkflow);
    const study = { id: 's1', name: 'Rare variants', version: 1 } as InStudy;
    const tried: WorkflowFile = { nodes: [{ id: 'sort-1', type: 'workflowNode', position: { x: 0, y: 0 }, data: { label: 'Sort', repo: 'sort', paramValues: {} } }], edges: [], names: { 'sort-1': 'Try Sort' } };
    await keepShared('one', tried, 'Read counts', study);
    await keepShared('two', tried, 'Sorted', study);
    const [one, two] = [...svc.kept.values()] as KeptWorkflow[];
    expect(one).toEqual({ id: 'one', name: 'Read counts', study, named: true });
    expect(two).toMatchObject({ id: 'two', name: 'Sorted', steps: ['Sort'], files: [], study, named: true });
    const read = fromFile(two.file);
    expect('canvas' in read && read.canvas.nodes.map((node) => node.data.label)).toEqual(['Sort']);
  });
});
