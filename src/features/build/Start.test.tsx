// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { KeptWorkflow } from '../../core/workflow/library';
import { Start } from './Start';

afterEach(cleanup);

const start = (wanted: { name: string; types: string[] } | null) =>
  render(
    <Start view="examples" setView={() => undefined} phone={false} onFile={() => undefined} onType={() => undefined} onExample={() => undefined} examples={['TEXT', 'VCF', 'FASTA', 'POS']} wanted={wanted} onTemplates={() => undefined} onImport={() => undefined} yours={[]} onYours={() => undefined} onRemove={() => undefined} signedIn={false} warning={null} onClose={() => undefined} closeLabel="Close" />,
  );
const mine = (count: number): KeptWorkflow[] => Array.from({ length: count }, (_, i) => ({ id: `${i}`, name: i === 1 ? null : `Mine ${i}`, steps: ['View (BCFtools)', 'Query (BCFtools)'], savedAt: new Date().toISOString(), file: '', files: [] }));
const withMine = (yours: KeptWorkflow[], warning: string | null = null, signedIn = false) => {
  const [opened, removed] = [vi.fn(), vi.fn()];
  render(
    <Start view="start" setView={() => undefined} phone={false} onFile={() => undefined} onType={() => undefined} onExample={() => undefined} examples={[]} wanted={null} onTemplates={() => undefined} onImport={() => undefined} yours={yours} onYours={opened} onRemove={removed} signedIn={signedIn} warning={warning} onClose={() => undefined} closeLabel="Close" />,
  );
  return { opened, removed };
};
const typesIn = (name: string) => within(screen.getByRole('region', { name })).getAllByRole('button').map((button) => button.textContent);

describe('the example types', () => {
  it('come in the order given, under All types, with the focus on the first', () => {
    start(null);
    expect(typesIn('All types')).toEqual(['TEXT', 'VCF', 'FASTA', 'POS']);
    expect(document.activeElement?.textContent).toBe('TEXT');
  });

  it('start with the ones the chosen step takes, under its name, and then all of them', () => {
    start({ name: 'Randbase (SEQTK)', types: ['FASTA'] });
    expect(screen.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent)).toEqual(['Randbase (SEQTK) takes these', 'All types']);
    expect(typesIn('Randbase (SEQTK) takes these')).toEqual(['FASTA']);
    expect(typesIn('All types')).toEqual(['TEXT', 'VCF', 'FASTA', 'POS']);
    expect(document.activeElement?.textContent).toBe('FASTA');
  });
});

describe('the workflows of this browser', () => {
  it('are not there while it keeps none', () => {
    withMine([]);
    expect(screen.queryByRole('heading', { name: 'Your workflows' })).toBeNull();
    expect(screen.getByRole('button', { name: 'A JSON file' })).toBeTruthy();
  });

  it('are by name or by steps, with when each was changed, and open or go with one press', () => {
    const { opened, removed } = withMine(mine(2));
    const list = within(screen.getByRole('region', { name: 'Your workflows' }));
    expect(list.queryByRole('searchbox')).toBeNull();
    fireEvent.click(list.getByRole('button', { name: /^View \(BCFtools\) and Query \(BCFtools\) *Today, \d\d:\d\d$/ }));
    expect(opened.mock.calls[0][0].id).toBe('1');
    fireEvent.click(list.getByRole('button', { name: 'Remove Mine 0 from your workflows' }));
    expect(removed.mock.calls[0][0].id).toBe('0');
    expect(list.getByText('Kept in this browser, without your files.')).toBeTruthy();
  });

  it('say which study each is in, and that one is in none only to who has an account', () => {
    const [first, second] = mine(2);
    const both = [{ ...first, study: { name: 'Rare variants', version: 4, same: true } as KeptWorkflow['study'] }, second];
    const said = () => within(screen.getByRole('region', { name: 'Your workflows' })).getAllByRole('listitem').map((row) => row.querySelector('span')!.textContent!.replace(/\d\d:\d\d/, 'now'));
    withMine(both, null, true);
    expect(said()).toEqual(['Today, now, version 4, in the study Rare variants', 'Today, now, only yours']);
    cleanup();
    withMine(both);
    expect(said()).toEqual(['Today, now, version 4, in the study Rare variants', 'Today, now']);
  });

  it('pass the focus to the next one when one goes, or to the one before', () => {
    let left = mine(3);
    const page = () => <Start view="start" setView={() => undefined} phone={false} onFile={() => undefined} onType={() => undefined} onExample={() => undefined} examples={[]} wanted={null} onTemplates={() => undefined} onImport={() => undefined} yours={left} onYours={() => undefined} onRemove={(gone) => void (left = left.filter((each) => each !== gone))} signedIn={false} warning={null} onClose={() => undefined} closeLabel="Close" />;
    const { rerender } = render(page());
    const take = (name: string) => {
      fireEvent.click(screen.getByRole('button', { name: `Remove ${name} from your workflows` }));
      rerender(page());
      return document.activeElement?.getAttribute('aria-label');
    };
    expect(take('Mine 0')).toBe('Remove View (BCFtools) and Query (BCFtools) from your workflows');
    expect(take('Mine 2')).toBe('Remove View (BCFtools) and Query (BCFtools) from your workflows');
    take('View (BCFtools) and Query (BCFtools)');
    expect(document.activeElement?.textContent).toMatch(/^A file of yours/);
  });

  it('pass the focus to the search when none of what it found is left', () => {
    let left = mine(5);
    const page = () => <Start view="start" setView={() => undefined} phone={false} onFile={() => undefined} onType={() => undefined} onExample={() => undefined} examples={[]} wanted={null} onTemplates={() => undefined} onImport={() => undefined} yours={left} onYours={() => undefined} onRemove={(gone) => void (left = left.filter((each) => each !== gone))} signedIn={false} warning={null} onClose={() => undefined} closeLabel="Close" />;
    const { rerender } = render(page());
    fireEvent.change(screen.getByRole('searchbox', { name: 'Find one of your workflows' }), { target: { value: 'mine 3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Remove Mine 3 from your workflows' }));
    rerender(page());
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Find one of your workflows');
  });

  it('show the three changed last, and a search finds the others', () => {
    withMine(mine(5), 'This browser deletes them.');
    const list = within(screen.getByRole('region', { name: 'Your workflows' }));
    expect(list.getAllByRole('listitem')).toHaveLength(3);
    expect(list.getByText('2 more. Search to find them.')).toBeTruthy();
    expect(list.getByText('This browser deletes them.')).toBeTruthy();
    fireEvent.change(list.getByRole('searchbox', { name: 'Find one of your workflows' }), { target: { value: 'mine 4' } });
    expect(list.getAllByRole('listitem').map((item) => item.textContent)).toEqual([expect.stringMatching(/^Mine 4/)]);
    fireEvent.change(list.getByRole('searchbox', { name: 'Find one of your workflows' }), { target: { value: 'nothing' } });
    expect(list.getByText('None of yours is called “nothing”.')).toBeTruthy();
  });
});
