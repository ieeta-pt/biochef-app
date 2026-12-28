import { describe, expect, it } from 'vitest';
import { acceptedText, names, shortDay, studyNews } from './studyNews';
import type { StudyFacts } from './studyNews';

const NOW = new Date('2027-01-10T12:00:00Z');
const facts = (change: Partial<StudyFacts> = {}): StudyFacts => ({
  role: 'member',
  proposerName: 'Researcher A',
  endsAt: '2027-06-30T23:59:59Z',
  version: 1,
  signedByMe: true,
  nodes: [{ node: 'node-a', state: 'approved' }],
  workflows: 0,
  ...change,
});

describe('studyNews', () => {
  it('puts the end before anything else', () => {
    expect(studyNews(facts({ endsAt: '2027-01-01T00:00:00Z', signedByMe: false, nodes: [{ node: 'node-b', state: 'refused' }] }), NOW).text).toBe('Ended on 1 January 2027');
  });

  it('puts a refusal before a node that is not verified, and that before waiting', () => {
    const nodes: StudyFacts['nodes'] = [
      { node: 'node-a', state: 'pending' },
      { node: 'node-b', state: 'not verified' },
      { node: 'node-c', state: 'refused' },
    ];
    expect(studyNews(facts({ nodes }), NOW).text).toBe('node-c refused it');
    expect(studyNews(facts({ nodes: nodes.slice(0, 2) }), NOW).text).toBe("Not verified. node-b's signature does not match the list of nodes.");
    expect(studyNews(facts({ nodes: nodes.slice(0, 1) }), NOW).text).toBe('Waiting for node-a');
  });

  it('never calls a node that is not verified accepted', () => {
    const news = studyNews(facts({ nodes: [{ node: 'node-a', state: 'not verified' }], workflows: 2 }), NOW);
    expect(news.tone).toBe('problem');
    expect(acceptedText([{ node: 'node-a', state: 'approved' }, { node: 'node-b', state: 'not verified' }])).toBe('accepted by 1 of 2 nodes');
    expect(acceptedText([{ node: 'node-a', state: 'approved' }])).toBe('accepted by all 1 node');
  });

  it('writes names and days the way the screens do', () => {
    expect(names(['A'])).toBe('A');
    expect(names(['A', 'B'])).toBe('A and B');
    expect(names(['A', 'B', 'C'])).toBe('A, B and C');
    expect(shortDay('2027-06-30T23:59:59Z')).toBe('30 Jun 2027');
  });
});
