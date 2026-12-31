// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fromFile, toFile, type WorkflowFile } from '../core/workflow/file';

const blobs = vi.hoisted(() => new Map<string, { bytes: unknown; type: string }>());
vi.mock('./blobStore', () => ({
  putBlob: async (id: string, bytes: unknown, type: string) => blobs.set(id, { bytes, type }),
  getBlob: async (id: string) => blobs.get(id) ?? null,
  removeUnreferencedBlobs: async (keep: string[]) => {
    for (const id of [...blobs.keys()]) if (!keep.includes(id)) blobs.delete(id);
  },
}));

const { loadDraft, saveDraft } = await import('./drafts');

const big = 'A'.repeat(100001);
const bytes = new Uint8Array([0x1f, 0x8b, 8, 0]);

const canvas = (outputs: Record<string, unknown>): WorkflowFile => ({
  nodes: [
    { id: 'in', type: 'inputWorkflowNode', position: { x: 0, y: 0 }, data: { label: 'Reads', outputs } },
    { id: 'step', type: 'workflowNode', position: { x: 1, y: 2 }, data: { label: 'Sort', repo: 'biochef-plugins-sort', paramValues: { k: { enabled: true, value: '2' } } } },
  ],
  edges: [{ id: 'e', type: 'workflowEdge', source: 'in', sourceHandle: 'out', target: 'step', targetHandle: 'in' }],
  viewport: { x: 0, y: 0, zoom: 1 },
});

const flush = () => new Promise((resolve) => setTimeout(resolve));

beforeEach(() => {
  localStorage.clear();
  blobs.clear();
});

describe('the draft in the browser', () => {
  it('keeps the names of the workflows', async () => {
    saveDraft({ ...canvas({}), names: { step: 'Allele frequency' } });
    const read = await loadDraft();
    expect(read && 'canvas' in read && read.canvas.names).toEqual({ step: 'Allele frequency' });
  });

  it('keeps which workflow of the library each one is, which an export never has', async () => {
    const mine = { ...canvas({}), names: { step: 'Allele frequency' }, links: { step: 'one-of-mine' } };
    saveDraft(mine);
    const read = await loadDraft();
    expect(read && 'canvas' in read && read.canvas.links).toEqual({ step: 'one-of-mine' });
    const exported = toFile(mine, { withData: true, rules: { toolOf: () => undefined } });
    expect(exported).not.toContain('one-of-mine');
    const imported = fromFile(JSON.stringify({ ...JSON.parse(exported), links: { step: 'of-another-browser' } }));
    expect('canvas' in imported && imported.canvas.links).toBeUndefined();
  });

  it('keeps a block that joins what the nodes sent, apart from the workflow', async () => {
    const base = canvas({});
    const join = { id: 'join-1', type: 'combineNode' as const, position: { x: 1, y: 9 }, data: { label: 'Mean across nodes', kind: 'mean' as const, columns: { k: 'name' as const } } };
    saveDraft({ ...base, nodes: [...base.nodes, join], edges: [...base.edges, { id: 'j', source: 'step', sourceHandle: 'out', target: 'join-1', targetHandle: 'in' }] });
    expect(JSON.parse(localStorage.getItem('workflow')!).nodes.some((node: { type: string }) => node.type === 'combineNode')).toBe(false);
    const read = await loadDraft();
    expect(read && 'canvas' in read && read.canvas.nodes.find((node) => node.id === 'join-1')).toEqual(join);
  });

  it('is nothing before anything is saved', async () => {
    expect(await loadDraft()).toBeNull();
  });

  it('brings back the blocks, edges, parameters and input data, in text and in binary', async () => {
    saveDraft(canvas({ small: { kind: 'text', data: 'ACGT' }, big: { kind: 'text', data: big }, bam: { kind: 'binary', data: bytes } }));
    await flush();
    expect(localStorage.getItem('workflow')!.length).toBeLessThan(2000);

    const read = await loadDraft();
    if (!read || 'error' in read) throw new Error('no draft');
    expect(read.canvas.edges).toEqual(canvas({}).edges);
    expect(read.canvas.viewport).toEqual({ x: 0, y: 0, zoom: 1 });
    expect(read.canvas.nodes[1].data).toMatchObject({ label: 'Sort', paramValues: { k: { enabled: true, value: '2' } } });
    expect(read.canvas.nodes[0].data).toEqual({
      label: 'Reads',
      outputs: { small: { kind: 'text', data: 'ACGT' }, big: { kind: 'text', data: big }, bam: { kind: 'binary', data: bytes } },
    });
    await flush();
    expect(blobs.size).toBe(2);
  });

  it('forgets in IndexedDB the data of an input that is gone', async () => {
    saveDraft(canvas({ bam: { kind: 'binary', data: new Uint8Array([1, 2, 3]) } }));
    await flush();
    expect(blobs.size).toBe(1);
    saveDraft(canvas({}));
    await loadDraft();
    await flush();
    expect(blobs.size).toBe(0);
  });

  it('writes the data again when an input comes back after it was removed', async () => {
    const value = { kind: 'binary', data: new Uint8Array([4, 5]) };
    saveDraft(canvas({ bam: value }));
    await flush();
    saveDraft(canvas({}));
    await loadDraft();
    await flush();
    saveDraft(canvas({ bam: value }));
    await flush();
    expect(blobs.size).toBe(1);
  });

  it('says what is wrong with a draft that cannot be read', async () => {
    localStorage.setItem('workflow', '{"nodes": [');
    expect(await loadDraft()).toEqual({ error: 'This file is not JSON.' });
  });

  it('lets the caller know when the browser has no room for it', () => {
    vi.spyOn(localStorage, 'setItem').mockImplementationOnce(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    expect(() => saveDraft(canvas({}))).toThrow('full');
  });

  it('saves, closes and opens three files of 5 MB, one per node, with the big ones out of localStorage', async () => {
    const file = (letter: string) => ({ fileName: `reads_${letter}.fastq`, out: { kind: 'text', data: letter.repeat(5_000_000) } });
    const [first, ...more] = ['A', 'B', 'C'].map(file);
    const saved = canvas({ out: first.out });
    const input = saved.nodes[0];
    if (input.type !== 'inputWorkflowNode') throw new Error('no input');
    input.data = { ...input.data, fileName: first.fileName, moreFiles: more };
    saveDraft({ ...saved, testWith: 'files' });
    await flush();
    expect(localStorage.getItem('workflow')!.length).toBeLessThan(3000);
    expect([...blobs.keys()].sort()).toEqual(['inmore0', 'inmore1', 'inout']);

    const read = await loadDraft();
    if (!read || !('canvas' in read)) throw new Error('not read');
    expect(read.canvas.testWith).toBe('files');
    const back = read.canvas.nodes[0];
    if (back.type !== 'inputWorkflowNode') throw new Error('no input');
    expect(back.data.fileName).toBe('reads_A.fastq');
    expect((back.data.outputs!.out as { data: string }).data).toHaveLength(5_000_000);
    expect(back.data.moreFiles!.map((each) => [each.fileName, (each.out as { data: string }).data.slice(0, 3), (each.out as { data: string }).data.length])).toEqual([
      ['reads_B.fastq', 'BBB', 5_000_000],
      ['reads_C.fastq', 'CCC', 5_000_000],
    ]);
  });
});
