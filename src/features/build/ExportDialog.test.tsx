// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ExportDialog, type ExportPart, type WhatRan } from './ExportDialog';

afterEach(cleanup);

const parts: ExportPart[] = [
  { title: 'New workflow', fileName: 'new-workflow', blocks: 2, withText: 1, members: ['a', 'b'] },
  { title: 'Workflow 2', fileName: 'workflow-2', blocks: 3, withText: 0, members: ['c', 'd', 'e'] },
  { title: '2 workflows', fileName: '2-workflows', blocks: 5, withText: 1, members: null },
];

const never = () => new Promise<WhatRan>(() => undefined);

it('asks which workflow when there is more than one, opens with the chosen one, and exports only it', () => {
  const onExport = vi.fn();
  render(<ExportDialog open onOpenChange={() => undefined} parts={parts} start={1} readRan={never} onExport={onExport} />);
  expect(screen.getByRole('heading', { name: 'Export “Workflow 2”' })).toBeTruthy();
  const radios = screen.getAllByRole('radio', { name: /blocks?$/ });
  expect(radios.map((radio) => radio.closest('label')?.textContent)).toEqual(['New workflow2 blocks', 'Workflow 23 blocks', 'All of them, in one file5 blocks']);
  expect((radios[1] as HTMLInputElement).checked).toBe(true);
  act(() => fireEvent.click(screen.getByRole('button', { name: 'Export' })));
  expect(onExport).toHaveBeenLastCalledWith('workflow-2.json', false, ['c', 'd', 'e'], undefined);
  act(() => fireEvent.click(radios[2]));
  expect(screen.getByRole('heading', { name: 'Export “2 workflows”' })).toBeTruthy();
  act(() => fireEvent.click(screen.getByRole('button', { name: 'Export' })));
  expect(onExport).toHaveBeenLastCalledWith('2-workflows.json', false, null, undefined);
});

it('does not ask when the canvas has one workflow', () => {
  render(<ExportDialog open onOpenChange={() => undefined} parts={[parts[2]]} start={0} readRan={never} onExport={() => undefined} />);
  expect(screen.queryByText('Which workflow')).toBeNull();
});

it.each([
  [1, 'with its block, its parameters and the version of each tool.'],
  [3, 'with its 3 blocks, their parameters and the version of each tool.'],
])('says what goes in the file of a workflow with %i blocks', (blocks, words) => {
  render(<ExportDialog open onOpenChange={() => undefined} parts={[{ ...parts[1], blocks }]} start={0} readRan={never} onExport={() => undefined} />);
  expect(screen.getByRole('dialog').textContent).toContain(words);
});

describe('exporting what ran', () => {
  const one: ExportPart = { title: 'Allele frequency', fileName: 'allele-frequency.json', blocks: 4, withText: 0, members: ['a', 'b'], steps: 3, values: 5, ran: true };
  const both = () => screen.getByRole('radio', { name: /^The workflow and what ran/ }) as HTMLInputElement;
  const send = () => screen.getByRole('button', { name: 'Export' }) as HTMLButtonElement;

  it('says what goes in, once it is read, and exports it under another name', async () => {
    const onExport = vi.fn();
    const runs = [{ where: 'browser' }];
    const readRan = vi.fn(async (): Promise<WhatRan> => ({ runs, lines: ['A test in this browser, today at 09:12.', 'Version 3 in Rare variants, sent by Node A and Node C on 14 Dec.'], missing: ['Version 3, Node B: There are no keys in this browser.'] }));
    render(<ExportDialog open onOpenChange={() => undefined} parts={[one]} start={0} readRan={readRan} onExport={onExport} />);
    expect(readRan).not.toHaveBeenCalled();
    fireEvent.click(both());
    expect(send().disabled).toBe(true);
    await act(async () => undefined);
    expect(readRan).toHaveBeenCalledWith(['a', 'b']);
    const said = screen.getByRole('dialog').textContent!;
    for (const words of ['3 steps, each with its tool’s version and digest', '5 values set', 'A test in this browser, today at 09:12.', 'sent by Node A and Node C on 14 Dec.', 'There are no keys in this browser.', 'The file holds the workflow and what came out of each run. Anyone who opens it can read them.']) expect(said).toContain(words);
    expect((screen.getByLabelText('File name') as HTMLInputElement).value).toBe('allele-frequency-with-runs.json');
    fireEvent.click(send());
    expect(onExport).toHaveBeenLastCalledWith('allele-frequency-with-runs.json', false, ['a', 'b'], runs);
  });

  it('is not offered before anything ran, nor for all of them in one file', () => {
    const { rerender } = render(<ExportDialog open onOpenChange={() => undefined} parts={[{ ...one, ran: false }]} start={0} readRan={never} onExport={() => undefined} />);
    expect(both().disabled).toBe(true);
    expect(screen.getByText('Nothing of it ran yet. Test it here, or run it in a study.')).toBeTruthy();
    rerender(<ExportDialog open onOpenChange={() => undefined} parts={[one, { ...one, title: '2 workflows', members: null }]} start={1} readRan={never} onExport={() => undefined} />);
    expect(screen.queryByRole('radio', { name: /^The workflow and what ran/ })).toBeNull();
  });

  it('can be tried again when the study did not answer', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const readRan = vi.fn(async (): Promise<WhatRan> => ({ runs: [{}], lines: ['A test in this browser.'], missing: [] })).mockRejectedValueOnce(new Error('down'));
    render(<ExportDialog open onOpenChange={() => undefined} parts={[one]} start={0} readRan={readRan} onExport={() => undefined} />);
    fireEvent.click(both());
    await act(async () => undefined);
    expect(send().disabled).toBe(true);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Try again' })));
    expect(screen.getByText('A test in this browser.')).toBeTruthy();
    expect(send().disabled).toBe(false);
  });
});
