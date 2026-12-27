// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { download, readFiles } from './files';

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
  const bytes = await zip.generateAsync({ type: 'arraybuffer' });
  const { files, problems } = await readFiles([
    new File([bytes], 'samples.zip'),
    new File(['MZ'], 'tool.exe'),
    new File(['>c\nTT\n'], 'c.fa'),
  ]);
  expect(files.map((file) => [file.name, file.size, file.value.kind])).toEqual([
    ['a.fasta', 8, 'text'],
    ['b.vcf', 21, 'text'],
    ['c.fa', 6, 'text'],
  ]);
  expect(problems).toEqual(['tool.exe is not a kind of file BioChef reads.']);
});

it('says it does not know a picture, and reads the rest', async () => {
  const picture = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'gel.png');
  const fasta = new File(['>a\nACGT\n'], 'a.fasta');
  const { files, problems } = await readFiles([picture, fasta]);
  expect(problems).toEqual(['gel.png is not a kind of file BioChef reads.']);
  expect(files.map((file) => file.name)).toEqual(['a.fasta']);
});
