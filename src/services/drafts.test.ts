// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkflowFile } from '../core/workflow/file';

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
});
