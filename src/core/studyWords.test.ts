import { describe, expect, it } from 'vitest';
import V from './signed/vectors.json';
import { draftWords, planWords, UnreadField, versionWords } from './studyWords';
import type { DraftDoc, VersionDoc, Words } from './studyWords';

const text = (words: Words) => [words.title, ...words.points.map((p) => p.text)].join('\n');
const read = (words: Words) => new Set([...words.titleFields, ...words.points.flatMap((p) => p.fields)]);

// Every field of the document is read by some point, and its values are in the words.
function everyFieldShown(doc: object, words: Words) {
  for (const key of Object.keys(doc).filter((k) => k !== 'signature')) expect(read(words), key).toContain(key);
}

const fullDraft: DraftDoc = { ...(V.draft as unknown as DraftDoc), name: 'Read counts', starts_at: '2027-01-01T00:00:00Z' };
const smallDraft = { schema: 'biochef.study-draft.v1', goal: 'Count reads.', nodes: [{ node: 'node-a', datasets: ['node-a-reads'] }], created_at: '2026-12-28T10:00:00Z' } as DraftDoc;

describe('the words of a draft', () => {
  it('show every field of a draft with everything', () => {
    const words = draftWords(fullDraft, (node, id) => (node === 'node-a' && id === 'node-a-reads' ? 'Synthetic reads of node A' : undefined));
    everyFieldShown(fullDraft, words);
    const all = text(words);
    expect(words.title).toBe('The draft of Read counts.');
    expect(all).toContain(fullDraft.goal);
    expect(all).toContain('You ask node-a to take part, with 1 dataset: Synthetic reads of node A (node-a-reads) from node-a.');
    expect(all).toContain('It starts on 1 January 2027.');
    expect(all).toContain('Signed by Researcher A (a@example.org) on 23 December 2026');
    expect(words.points).toHaveLength(6);
  });

  it('show every field of a draft with the least, and the id of a dataset without its title', () => {
    const words = draftWords(smallDraft);
    everyFieldShown(smallDraft, words);
    expect(words.title).toBe('The draft of a study without a name.');
    expect(text(words)).toContain('with 1 dataset: node-a-reads from node-a.');
    expect(text(words)).toContain('Signed by you on 28 December 2026, with the key kept in this browser.');
    expect(text(words)).not.toContain('It starts on');
  });

  it('stop at a field they do not show', () => {
    expect(() => draftWords({ ...smallDraft, purpose: 'cancer' } as DraftDoc)).toThrow(UnreadField);
    expect(() => draftWords({ ...smallDraft, purpose: 'cancer' } as DraftDoc)).toThrow('This document has purpose, which BioChef does not know how to show');
  });

  it('say so when no node is asked yet', () => {
    expect(text(draftWords({ ...smallDraft, nodes: [] }))).toContain('You do not ask any node to take part yet.');
  });
});

describe('the words of a version', () => {
  const version = V.version as unknown as VersionDoc;

  it('show every field of a version', () => {
    const words = versionWords(version);
    everyFieldShown(version, words);
    const all = text(words);
    expect(all).toContain(version.goal);
    expect(all).toContain(`the study ${version.study_id}`);
    expect(all).toContain('It is the first version');
    expect(all).toContain('Results go only to whoever sent the run.');
    expect(all).toContain('until the end of');
  });

  it('show a version with a name, a start and files of other types', () => {
    const full = { ...version, name: 'Read counts', starts_at: '2027-01-01T00:00:00Z', previous_digest: `sha256:${'1'.repeat(64)}`, output_rules: { aggregates_only: false, min_count: 10, types: ['VCF'], max_bytes: 10485760 } };
    const words = versionWords(full);
    everyFieldShown(full, words);
    expect(words.title).toBe('Version 1 of Read counts.');
    expect(text(words)).toContain('Files of these types can leave a node: VCF, up to 10 MB.');
    expect(text(words)).toContain(`It comes after the version sha256:${'1'.repeat(64)}`);
    expect(text(words)).toContain('It runs from 1 January 2027 until the end of');
  });

  it('stop at a field they do not show', () => {
    expect(() => versionWords({ ...version, extra: 1 } as VersionDoc)).toThrow(UnreadField);
  });
});

describe('what version 1 adds', () => {
  it('is the end, what may leave and the people', () => {
    const rules = { aggregates_only: true, min_count: 10, types: ['TEXT', 'NUM', 'LIST', 'JSON'], max_bytes: 10485760 };
    expect(planWords({ ends_at: '2027-06-30T23:59:59Z', output_rules: rules, emails: [] })).toEqual([
      'It ends at the end of 30 June 2027, in UTC.',
      'Only counts and summaries, each from at least 10 people, can leave a node, as TEXT, NUM, LIST and JSON, up to 10 MB. Single records never leave.',
      'Only you so far. The people you invite go in once you confirm them.',
    ]);
    expect(planWords({ ends_at: '2027-06-30T23:59:59Z', output_rules: { ...rules, aggregates_only: false, types: [] }, emails: [] })[1]).toBe(
      'Files of these types can leave a node: none chosen yet, up to 10 MB. Each count in them comes from at least 10 people.',
    );
    expect(planWords({ ends_at: '2027-06-30T23:59:59Z', output_rules: rules, emails: ['b@lab.example', 'c@lab.example'] })[2]).toBe('You invite b@lab.example and c@lab.example. They go in once they accept and you confirm them.');
  });
});
