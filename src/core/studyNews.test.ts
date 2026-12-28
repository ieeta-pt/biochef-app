import { describe, expect, it } from 'vitest';
import { acceptedText, shortDay, studyNews } from './studyNews';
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
  });

  it('says in plain words how many nodes accepted it', () => {
    expect(acceptedText([{ node: 'node-a', state: 'approved' }])).toBe('accepted by its node');
    expect(acceptedText([{ node: 'node-a', state: 'pending' }])).toBe('not accepted yet');
    expect(studyNews(facts({ workflows: 1 }), NOW).text).toBe('Accepted by its node');
    const yes = (...names: string[]) => acceptedText(names.map((node) => ({ node, state: 'approved' as const })));
    expect([yes('node-a', 'node-b'), yes('node-a', 'node-b', 'node-c')]).toEqual(['accepted by both nodes', 'accepted by all 3 nodes']);
  });

  it('says what the nodes decided about a workflow, a problem before one that waits', () => {
    const workflow = (name: string, ...states: StudyFacts['nodes'][number]['state'][]) => ({ name, nodes: states.map((state, i) => ({ node: `node-${'abc'[i]}`, state })) });
    const said = (...asked: ReturnType<typeof workflow>[]) => studyNews(facts({ workflows: 4, asked }), NOW);
    const waiting = workflow('Counts', 'approved', 'pending');
    expect(said(waiting, workflow('Reads', 'approved', 'approved'))).toEqual({ text: 'Waiting for node-b to approve “Counts”', tone: 'waiting' });
    expect(said(waiting, workflow('Reads', 'pending', 'pending')).text).toBe('Waiting for the nodes to approve 2 workflows');
    expect(said(waiting, workflow('Reads', 'not verified', 'not verified'))).toEqual({ text: 'What node-a and node-b decided about “Reads” is not verified', tone: 'problem' });
    expect(said(waiting, workflow('Reads', 'not verified', 'withdrawn'))).toEqual({ text: 'node-b took back its approval of “Reads”', tone: 'problem' });
    expect(said(waiting, workflow('Reads', 'withdrawn', 'withdrawn')).text).toBe('node-a and node-b took back their approval of “Reads”');
    expect(said(waiting, workflow('Reads', 'withdrawn'), workflow('Variants', 'refused', 'refused'))).toEqual({ text: 'node-a and node-b refused “Variants”', tone: 'problem' });
    expect(said(workflow('Reads', 'approved'), workflow('Not asked'))).toEqual({ text: 'Accepted by its node', tone: 'good' });
  });

  it('says what the runs do, in the order of the table, and the first that is true wins', () => {
    const refused = { name: 'Counts', nodes: [{ node: 'Node B', state: 'refused' as const }] };
    const waiting = { name: 'Reads', nodes: [{ node: 'Node B', state: 'pending' as const }] };
    const ok = { name: 'Reads', nodes: [{ node: 'Node B', state: 'approved' as const }] };
    const said = (asked: StudyFacts['asked'], runs: StudyFacts['runs']) => studyNews(facts({ workflows: 2, asked, runs }), NOW);
    const none = { failed: [], running: [], unopened: false };
    expect(said([refused], { ...none, failed: ['Node C'], running: ['Node A'] })).toEqual({ text: 'Failed in Node C', tone: 'problem' });
    expect(said([refused], { ...none, running: ['Node A'] }).text).toBe('Node B refused “Counts”');
    expect(said([waiting], { ...none, running: ['Node A', 'Node B'], unopened: true })).toEqual({ text: 'Running in Node A and Node B', tone: 'waiting' });
    expect(said([waiting], { ...none, unopened: true }).text).toBe('Waiting for Node B to approve “Reads”');
    expect(said([ok], { ...none, unopened: true })).toEqual({ text: 'Results are ready', tone: 'good' });
    expect(said([ok], none).text).toBe('Accepted by its node');
  });

  it('says nothing of the workflows while a node has not accepted the version', () => {
    const asked = [{ name: 'Counts', nodes: [{ node: 'node-a', state: 'pending' as const }] }];
    expect(studyNews(facts({ nodes: [{ node: 'node-a', state: 'pending' }], workflows: 1, asked }), NOW).text).toBe('Waiting for node-a');
  });

  it('writes days the way the screens do', () => {
    expect(shortDay('2027-06-30T23:59:59Z')).toBe('30 Jun 2027');
  });
});
