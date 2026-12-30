// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ExportDialog, type ExportPart } from './ExportDialog';

afterEach(cleanup);

const parts: ExportPart[] = [
  { title: 'New workflow', fileName: 'new-workflow', blocks: 2, withText: 1, members: ['a', 'b'] },
  { title: 'Workflow 2', fileName: 'workflow-2', blocks: 3, withText: 0, members: ['c', 'd', 'e'] },
  { title: '2 workflows', fileName: '2-workflows', blocks: 5, withText: 1, members: null },
];

it('asks which workflow when there is more than one, opens with the chosen one, and exports only it', () => {
  const onExport = vi.fn();
  render(<ExportDialog open onOpenChange={() => undefined} parts={parts} start={1} onExport={onExport} />);
  expect(screen.getByRole('heading', { name: 'Export “Workflow 2”' })).toBeTruthy();
  const radios = screen.getAllByRole('radio', { name: /blocks?$/ });
  expect(radios.map((radio) => radio.closest('label')?.textContent)).toEqual(['New workflow2 blocks', 'Workflow 23 blocks', 'All of them, in one file5 blocks']);
  expect((radios[1] as HTMLInputElement).checked).toBe(true);
  act(() => fireEvent.click(screen.getByRole('button', { name: 'Export' })));
  expect(onExport).toHaveBeenLastCalledWith('workflow-2.json', false, ['c', 'd', 'e']);
  act(() => fireEvent.click(radios[2]));
  expect(screen.getByRole('heading', { name: 'Export “2 workflows”' })).toBeTruthy();
  act(() => fireEvent.click(screen.getByRole('button', { name: 'Export' })));
  expect(onExport).toHaveBeenLastCalledWith('2-workflows.json', false, null);
});

it('does not ask when the canvas has one workflow', () => {
  render(<ExportDialog open onOpenChange={() => undefined} parts={[parts[2]]} start={0} onExport={() => undefined} />);
  expect(screen.queryByText('Which workflow')).toBeNull();
});

it.each([
  [1, 'with its block, its parameters and the version of each tool.'],
  [3, 'with its 3 blocks, their parameters and the version of each tool.'],
])('says what goes in the file of a workflow with %i blocks', (blocks, words) => {
  render(<ExportDialog open onOpenChange={() => undefined} parts={[{ ...parts[1], blocks }]} start={0} onExport={() => undefined} />);
  expect(screen.getByRole('dialog').textContent).toContain(words);
});
