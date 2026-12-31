import JSZip from 'jszip';
import { makeBinaryDataValue, makeTextDataValue, type DataValue } from '../core/types/dataValue';
import { detectAllDataTypes, detectIsBinaryFile } from '../core/types/detectDataType';
import { gunzip, isGzip, TooLarge } from '../core/gunzip';
import { FILE_LIMIT } from '../core/workflow/room';
import { sizeOf } from '../core/workflow/run';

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

// The same window, for several data files at once. It takes any file, because Safari on an iPhone,
// given a list of extensions, can leave out the ones it does not know, such as .fasta or .bam.
export function chooseFiles(): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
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
  // The .gz it was unzipped from, here in the browser.
  unzippedFrom?: string;
}

const ZIP_FILES = 100;

// Why a file does not enter, said before any of it is read.
export const overLimit = (file: File): string | null =>
  file.size > FILE_LIMIT ? `${file.name} is too big for this browser. It has ${sizeOf(file.size)}, and a file here can have ${FILE_LIMIT / 1_000_000} MB.` : null;

// The text of a JSON file let go of over the canvas, to tell whether it is a workflow. One too big for
// this browser is not read here: it goes on as data, and readFiles says why it does not enter.
export const jsonText = async (file: File): Promise<string | null> => (file.name.toLowerCase().endsWith('.json') && !overLimit(file) ? file.text() : null);

// Text has no zero byte, and a file with one near its start is something else.
const isText = (bytes: Uint8Array) => !bytes.subarray(0, 8000).includes(0);

// What a file holds, from its first bytes and not from its name: a binary type BioChef knows, or
// text of any kind. Nothing when it is neither, such as an image.
function valueOf(bytes: Uint8Array): DataValue | null {
  if (detectIsBinaryFile(bytes)) return makeBinaryDataValue(bytes);
  return isText(bytes) ? makeTextDataValue(new TextDecoder('utf-8').decode(bytes)) : null;
}

// What macOS adds to a .zip by itself, which nobody chose.
const addedByMacos = (path: string) => /(^|\/)\.(_|DS_Store$)/.test(path);

// The files a person chose, as data for the canvas. Each file inside a .zip counts as chosen, and
// what cannot be read is said, one line for each.
export async function readFiles(files: File[]): Promise<{ files: ReadFile[]; problems: string[] }> {
  const read: ReadFile[] = [];
  const problems: string[] = [];
  const take = (name: string, bytes: Uint8Array) => {
    // A .gz of a type BioChef does not know compressed, as nearly every FASTQ is, holds text.
    if (isGzip(bytes) && detectAllDataTypes(makeBinaryDataValue(bytes)).length === 0) {
      try {
        const inside = gunzip(bytes, FILE_LIMIT);
        if (isText(inside)) {
          read.push({ name: name.replace(/\.gz$/i, ''), size: inside.length, value: makeTextDataValue(new TextDecoder('utf-8').decode(inside)), unzippedFrom: name });
          return;
        }
      } catch (error) {
        problems.push(`${name} ${error instanceof TooLarge ? 'is larger than 500 MB once unzipped.' : `could not be read. ${(error as Error).message}`}`);
        return;
      }
    }
    const value = valueOf(bytes);
    if (value) read.push({ name, size: bytes.length, value });
    else problems.push(`${name} is not a kind of file BioChef reads.`);
  };
  for (const file of files) {
    try {
      const problem = overLimit(file);
      if (problem) {
        problems.push(problem);
        continue;
      }
      if (!file.name.toLowerCase().endsWith('.zip')) {
        take(file.name, new Uint8Array(await file.arrayBuffer()));
        continue;
      }
      const zip = await JSZip.loadAsync(await file.arrayBuffer());
      const inside = Object.values(zip.files).filter((entry) => !entry.dir && !addedByMacos(entry.name));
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
