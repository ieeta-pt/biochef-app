import { fromFile, written, type Read, type WorkflowFile } from '../core/workflow/file';
import { makeBinaryDataValue, makeReferenceDataValue, makeTextDataValue, type DataValue } from '../core/types/dataValue';
import logger from '../core/logger';
import { getBlob, putBlob, removeUnreferencedBlobs } from './blobStore';
import { workflowRules } from './workflowRules';

const KEY = 'workflow';
// Text up to this length stays in localStorage. Larger text goes to IndexedDB, like binary data.
const INLINE_TEXT_LIMIT = 100000;

// The draft is saved on every change, so a value is written to IndexedDB only when it changed.
const stored = new Map<string, unknown>();
const writing = new Set<Promise<unknown>>();

function storeOnce(id: string, value: DataValue): void {
  if (stored.get(id) === value.data) return;
  stored.set(id, value.data);
  const write = putBlob(id, value.data, value.kind)
    .catch((error: unknown) => {
      stored.delete(id);
      logger.error(error);
    })
    .finally(() => writing.delete(write));
  writing.add(write);
}

// Ends when nothing of the draft is left to write, so the page can be left without losing a file.
export async function draftSaved(): Promise<void> {
  while (writing.size > 0) await Promise.allSettled([...writing]);
}

const goesToIndexedDb = (value: DataValue) =>
  value.kind === 'binary' || (value.kind === 'text' && value.data.length > INLINE_TEXT_LIMIT);

// Throws when the browser has no room for it.
// Gives back what it wrote.
export function saveDraft(canvas: WorkflowFile): string {
  const kept = new Set<string>();
  // Saved as a file is, with the results as Output blocks and the blocks that join apart.
  const draft = written(canvas, workflowRules, (value, node, key) => {
    const data = value as DataValue | undefined;
    if (!data || (data.kind !== 'text' && data.kind !== 'binary')) return;
    if (!goesToIndexedDb(data)) return data;
    const id = node + key;
    kept.add(id);
    storeOnce(id, data);
    return makeReferenceDataValue(id);
  });
  // Forget the values of inputs that are gone, so a deleted large input does not stay in memory.
  for (const id of stored.keys()) if (!kept.has(id)) stored.delete(id);
  const text = JSON.stringify({ ...draft, ...(canvas.links && { links: canvas.links }) });
  localStorage.setItem(KEY, text);
  return text;
}

// What is saved in this browser now, as it was written, to tell whether another window changed it.
export const savedText = (): string | null => localStorage.getItem(KEY);

async function readBlob(id: string): Promise<DataValue> {
  try {
    const blob = await getBlob(id);
    if (blob?.type === 'text') return makeTextDataValue(blob.bytes);
    return makeBinaryDataValue(blob?.bytes ?? new Uint8Array());
  } catch (error) {
    logger.error(error);
    return makeBinaryDataValue(new Uint8Array());
  }
}

// The draft of this browser, with the data of its inputs, or null when there is none.
// IndexedDB keeps only what the draft still uses.
export async function loadDraft(): Promise<Read | null> {
  const text = localStorage.getItem(KEY);
  if (text === null) return null;
  const read = fromFile(text, { references: true });
  if ('error' in read) return read;

  const used: string[] = [];
  for (const node of read.canvas.nodes) {
    if (node.type !== 'inputWorkflowNode') continue;
    for (const [key, value] of Object.entries(node.data.outputs ?? {})) {
      const data = value as DataValue;
      if (data.kind !== 'reference') continue;
      used.push(data.data);
      node.data.outputs![key] = await readBlob(data.data);
    }
    for (const file of node.data.moreFiles ?? []) {
      const data = file.out as DataValue;
      if (data.kind !== 'reference') continue;
      used.push(data.data);
      file.out = await readBlob(data.data);
    }
  }
  removeUnreferencedBlobs(used).catch((error: unknown) => logger.error(error));
  return read;
}
