// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { download, jsonText, readFiles } from './files';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('keeps the address of a file long enough for the browser to save it', () => {
  vi.useFakeTimers();
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:one');
  const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
  download('keys.age', new Uint8Array([1]), 'application/octet-stream');
  expect(click).toHaveBeenCalledOnce();
  vi.advanceTimersByTime(10_000);
  expect(revoke).not.toHaveBeenCalled();
  vi.advanceTimersByTime(60_000);
  expect(revoke).toHaveBeenCalledWith('blob:one');
});

it('reads each file of a .zip as chosen, and says which files it cannot read', async () => {
  const { default: JSZip } = await import('jszip');
  const { readFiles } = await import('./files');
  const zip = new JSZip();
  zip.file('reads/a.fasta', '>a\nACGT\n');
  zip.file('reads/b.vcf', '##fileformat=VCFv4.2\n');
  zip.folder('empty');
  zip.file('__MACOSX/reads/._a.fasta', 'a mark of macOS');
  zip.file('reads/.DS_Store', 'another');
  const bytes = await zip.generateAsync({ type: 'arraybuffer' });
  const { files, problems } = await readFiles([
    new File([bytes], 'samples.zip'),
    new File([new Uint8Array([0x4d, 0x5a, 0x90, 0])], 'tool.exe'),
    new File(['>c\nTT\n'], 'c.fa'),
  ]);
  expect(files.map((file) => [file.name, file.size, file.value.kind])).toEqual([
    ['a.fasta', 8, 'text'],
    ['b.vcf', 21, 'text'],
    ['c.fa', 6, 'text'],
  ]);
  expect(problems).toEqual(['tool.exe is not a kind of file BioChef reads.']);
});

it('says that a file is too big before it reads any of it, and reads the rest', async () => {
  const read = vi.fn();
  const big = (name: string) => ({ name, size: 2_100_000_000, arrayBuffer: read }) as unknown as File;
  const found = await readFiles([big('reads.fastq'), big('all.zip'), new File(['>A\nACGT\n'], 'a.fa')]);
  expect(found.problems).toEqual(['reads.fastq is too big for this browser. It has 2.1 GB, and a file here can have 500 MB.', 'all.zip is too big for this browser. It has 2.1 GB, and a file here can have 500 MB.']);
  expect(found.files.map((file) => file.name)).toEqual(['a.fa']);
  expect(read).not.toHaveBeenCalled();
});

it('reads a JSON file let go of over the canvas only when it is not too big', async () => {
  const read = vi.fn(async () => '{}');
  const json = (size: number) => ({ name: 'variants.json', size, text: read }) as unknown as File;
  expect(await jsonText(json(2_100_000_000))).toBeNull();
  expect(read).not.toHaveBeenCalled();
  expect(await jsonText(json(2))).toBe('{}');
  expect(await jsonText(new File(['{}'], 'a.fa'))).toBeNull();
});

it('says it does not know a picture, and reads the rest', async () => {
  const picture = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d])], 'gel.png');
  const fasta = new File(['>a\nACGT\n'], 'a.fasta');
  const { files, problems } = await readFiles([picture, fasta]);
  expect(problems).toEqual(['gel.png is not a kind of file BioChef reads.']);
  expect(files.map((file) => file.name)).toEqual(['a.fasta']);
});

it('reads a file by what it holds, whatever its name says', async () => {
  const { readFiles } = await import('./files');
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d]);
  const { files, problems } = await readFiles([
    new File(['gene\tcount\nA\t1\n'], 'counts.tsv'),
    new File(['(a:1,b:2);\n'], 'tree.nwk'),
    new File(['>a\nACGT\n'], 'reference'),
    new File([new Uint8Array([0x42, 0x41, 0x4d, 1, 0, 0])], 'reads.bam'),
    new File([png], 'plot.png'),
    new File([''], 'empty.txt'),
  ]);
  expect(files.map((file) => [file.name, file.value.kind])).toEqual([
    ['counts.tsv', 'text'],
    ['tree.nwk', 'text'],
    ['reference', 'text'],
    ['reads.bam', 'binary'],
    ['empty.txt', 'text'],
  ]);
  expect(problems).toEqual(['plot.png is not a kind of file BioChef reads.']);
});

it('asks for any data file, since an iPhone hides the kinds it does not know', async () => {
  const { chooseFiles } = await import('./files');
  let asked: HTMLInputElement | null = null;
  vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function (this: HTMLInputElement) {
    asked = this;
  });
  void chooseFiles();
  expect(asked!.multiple).toBe(true);
  expect(asked!.getAttribute('accept') ?? '').toBe('');
});

it('unzips a .gz of text it does not know compressed, and leaves one it knows, such as a VCF_GZ', async () => {
  const { gzipSync, deflateRawSync, crc32 } = await import('node:zlib');
  const fastq = '@r1\nACGT\n+\nIIII\n';
  // One BGZF block, as bgzip writes a VCF: a gzip member with the BC field.
  const vcf = Buffer.from('##fileformat=VCFv4.2\n#CHROM\tPOS\tID\tREF\tALT\tQUAL\tFILTER\tINFO\nchr1\t1\t.\tA\tC\t.\t.\t.\n');
  const body = deflateRawSync(vcf);
  const size = 18 + body.length + 8 - 1;
  const head = Buffer.from([0x1f, 0x8b, 8, 4, 0, 0, 0, 0, 0, 0xff, 6, 0, 0x42, 0x43, 2, 0, size & 0xff, size >> 8]);
  const tail = Buffer.alloc(8);
  tail.writeUInt32LE(crc32(vcf), 0);
  tail.writeUInt32LE(vcf.length, 4);
  const bgzf = Buffer.concat([head, body, tail]);
  const { files, problems } = await readFiles([new File([gzipSync(fastq)], 'reads.fastq.gz'), new File([bgzf], 'calls.vcf.gz')]);
  expect(problems).toEqual([]);
  expect(files.map((file) => [file.name, file.value.kind, file.unzippedFrom])).toEqual([
    ['reads.fastq', 'text', 'reads.fastq.gz'],
    ['calls.vcf.gz', 'binary', undefined],
  ]);
  expect(files[0].value.data).toBe(fastq);
});

it('says which .gz did not come whole, and goes on with the others', async () => {
  const { gzipSync } = await import('node:zlib');
  const { default: JSZip } = await import('jszip');
  const reads = (letter: string) => Array.from({ length: 5000 }, (_, index) => `@${letter}${index}\nACGT\n+\nIIII\n`).join('');
  const zip = new JSZip();
  zip.file('a.fastq.gz', gzipSync(reads('a')).subarray(0, 5000));
  zip.file('b.fastq.gz', gzipSync(reads('b')));
  const { files, problems } = await readFiles([new File([await zip.generateAsync({ type: 'arraybuffer' })], 'run.zip')]);
  expect(files.map((file) => [file.name, file.value.data === reads('b')])).toEqual([['b.fastq', true]]);
  expect(problems).toEqual(['a.fastq.gz could not be read. It ends in the middle, as when a download stops halfway.']);
});
