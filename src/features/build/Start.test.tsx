// @vitest-environment happy-dom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Start } from './Start';

afterEach(cleanup);

const start = (wanted: { name: string; types: string[] } | null) =>
  render(
    <Start view="examples" setView={() => undefined} phone={false} onFile={() => undefined} onType={() => undefined} onExample={() => undefined} examples={['TEXT', 'VCF', 'FASTA', 'POS']} wanted={wanted} onTemplates={() => undefined} onImport={() => undefined} onClose={() => undefined} closeLabel="Close" />,
  );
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
