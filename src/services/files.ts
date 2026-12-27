import JSZip from 'jszip';
import { makeBinaryDataValue, makeTextDataValue, type DataValue } from '../utils/dataValue';
import { detectIsBinaryFile } from '../utils/detectDataType';
import { getUploadExtensions } from '../utils/typeDefinitions';

// The browser's own windows to choose a file and to save one.

export function chooseFile(accept: string): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.oncancel = () => resolve(null);
    input.click();
  });
}

export function download(name: string, content: string | Uint8Array<ArrayBuffer>, type = 'application/json'): void {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  // Safari opens the address a moment after the click, and saves nothing if it is gone by then.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

// The same window, for several files at once.
export function chooseFiles(accept: string): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.multiple = true;
    input.onchange = () => resolve([...(input.files ?? [])]);
    input.oncancel = () => resolve([]);
    input.click();
  });
}

export interface ReadFile {
  name: string;
  size: number;
  value: DataValue;
}

const ZIP_LIMIT = 500 * 1000 * 1000;
const ZIP_FILES = 100;

export const UPLOAD_EXTENSIONS: string[] = getUploadExtensions();
export const ACCEPT = [...UPLOAD_EXTENSIONS, '.zip'].join(',');

const extensionOf = (name: string) => `.${name.split('.').pop()?.toLowerCase() ?? ''}`;

function valueOf(bytes: Uint8Array): DataValue {
  return detectIsBinaryFile(bytes) ? makeBinaryDataValue(bytes) : makeTextDataValue(new TextDecoder('utf-8').decode(bytes));
}

// The files a person chose, as data for the canvas. Each file inside a .zip counts as chosen, and
// what cannot be read is said, one line for each.
export async function readFiles(files: File[]): Promise<{ files: ReadFile[]; problems: string[] }> {
  const read: ReadFile[] = [];
  const problems: string[] = [];
  const take = (name: string, bytes: Uint8Array) => {
    if (!UPLOAD_EXTENSIONS.includes(extensionOf(name))) problems.push(`${name} is not a kind of file BioChef reads.`);
    else read.push({ name, size: bytes.length, value: valueOf(bytes) });
  };
  for (const file of files) {
    try {
      if (extensionOf(file.name) !== '.zip') {
        take(file.name, new Uint8Array(await file.arrayBuffer()));
        continue;
      }
      if (file.size > ZIP_LIMIT) {
        problems.push(`${file.name} is larger than 500 MB.`);
        continue;
      }
      const zip = await JSZip.loadAsync(await file.arrayBuffer());
      const inside = Object.values(zip.files).filter((entry) => !entry.dir);
      if (inside.length > ZIP_FILES) {
        problems.push(`${file.name} has more than ${ZIP_FILES} files.`);
        continue;
      }
      for (const entry of inside) take(entry.name.split('/').pop() ?? entry.name, await entry.async('uint8array'));
    } catch (error) {
      problems.push(`${file.name} could not be read: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return { files: read, problems };
}
