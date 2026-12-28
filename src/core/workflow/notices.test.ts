import { describe, expect, it } from 'vitest';
import type { CutEdge } from './connections';
import type { Match } from './file';
import { listed, openingNotices } from './notices';

const missing = (tool: string, step = `${tool}-1`): Match => ({ step, tool, state: 'missing' });
const other = (tool: string, was?: string, now?: string): Match => ({ step: `${tool}-1`, tool, state: 'other version', was, now });
const cut: CutEdge = { from: 'Input', to: 'Sort', tool: 'Sort', side: 'input' };
const texts = (matches: Match[], edges: CutEdge[] = []) => openingNotices(matches, edges).map((notice) => notice.text);

describe('a list of names', () => {
  it.each([
    [['A'], 'A'],
    [['A', 'B'], 'A and B'],
    [['A', 'B', 'C'], 'A, B and C'],
    [['A', 'B', 'C', 'D', 'E'], 'A, B, C and 2 more'],
  ])('reads as a person says it, %j', (names, text) => {
    expect(listed(names)).toBe(text);
  });
});

describe('what the person is told when a workflow opens', () => {
  it('is nothing when it is as it was saved', () => {
    expect(openingNotices([{ step: 's', tool: 'Sort', state: 'same' }], [])).toEqual([]);
  });

  it('names the tool that is not in the catalogue, and counts its steps', () => {
    expect(texts([missing('Sort')])).toEqual(['Sort is not in the catalogue, so its step was left out.']);
    expect(texts([missing('Sort'), missing('Sort', 'Sort-2')])).toEqual(['Sort is not in the catalogue, so its steps were left out.']);
    expect(texts([missing('Sort'), missing('Cut')])).toEqual(['Sort and Cut are not in the catalogue, so their steps were left out.']);
  });

  it('says both versions of one tool, and that another build runs when the file names no version', () => {
    expect(texts([other('bcftools view', '1.21-bc.1', '1.24-bc.1')])).toEqual([
      'bcftools view was 1.21-bc.1 when this workflow was saved. The catalogue now has 1.24-bc.1, which is what will run.',
    ]);
    expect(texts([other('bcftools view', undefined, '1.24-bc.1')])[0]).toContain('was another build when');
  });

  it('gives one notice for forty tools that changed at once', () => {
    const tools = Array.from({ length: 40 }, (_, i) => other(`T${i}`, '1', '2'));
    expect(texts(tools)).toEqual(['T0, T1, T2 and 37 more changed since this workflow was saved. The versions the catalogue has now are what will run.']);
  });

  it('says which connection was left out, or how many', () => {
    expect(texts([], [cut])).toEqual(['The connection from Input to Sort was left out, because Sort does not have that input now.']);
    expect(texts([], [cut, cut])).toEqual(['2 connections were left out, because their tools do not have those inputs or outputs now.']);
  });

  it('warns of what was left out, and only informs of another version', () => {
    expect(openingNotices([missing('A'), other('B', '1', '2')], [cut]).map((notice) => notice.severity)).toEqual(['warning', 'warning', 'info']);
  });
});
