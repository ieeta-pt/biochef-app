import { describe, expect, it } from 'vitest';
import { nextBody, versionChanges } from './nextVersion';
import type { MemberKey } from './signed';
import V from './signed/vectors.json';
import type { Keys } from './studyVersion';
import { VersionProblem } from './studyVersion';
import { UnreadField } from './studyWords';
import type { VersionDoc } from './studyWords';

const before = V.version as unknown as VersionDoc;
const [a, b] = before.members as (Keys & { member: string })[];
const f: Keys = { ls_aai_id: 'f@example.org', signing_key: { ...a.signing_key, x: 'f' } as MemberKey, result_key: 'age1f', binding_token: 'f' };
const keys = { 'node-a': before.nodes[0].encryption_key, 'node-b': `sha256:${'b'.repeat(64)}` };
const same = { before, digest: V.version_digest, used: ['m-01', 'm-02'], people: [], out: [], endsAt: before.ends_at, data: before.nodes, keys };
const nameOf = (m: { member: string; ls_aai_id?: string }) => m.ls_aai_id?.split('@')[0].toUpperCase() ?? m.member;
const said = (after: VersionDoc, from = before) => versionChanges(from, after, nameOf, (_node, id) => (id === 'node-a-reads' ? 'Reads of node A' : undefined)).map((c) => `${c.title}. ${c.text}`);

describe('the next version of a study', () => {
  it('is the one before with its number and digest, and nothing else, when nothing changes', () => {
    const { signature: _signature, ...rest } = before;
    const next = nextBody(same);
    expect(next).toEqual({ ...rest, version: 2, previous_digest: V.version_digest });
    expect(versionChanges(before, next, nameOf)).toEqual([]);
  });

  it('gives whoever joins a name nobody had, and keeps the names of the others', () => {
    // m-03 was in a version before the last one, and went out.
    const next = nextBody({ ...same, used: ['m-01', 'm-02', 'm-03'], people: [f], endsAt: '2027-09-30T23:59:59Z' });
    expect(next.members.map((m) => [m.member, m.ls_aai_id])).toEqual([['m-01', a.ls_aai_id], ['m-02', b.ls_aai_id], ['m-04', f.ls_aai_id]]);
    expect(said(next)).toEqual(['F joins. Runs workflows', 'The study ends on 30 Sep 2027. Before, on 30 Jun 2027']);
  });

  it('takes out who goes, and never whoever created it', () => {
    const next = nextBody({ ...same, out: ['m-02'] });
    expect(next.members.map((m) => m.member)).toEqual(['m-01']);
    expect(said(next)).toEqual(['B goes out. A node that has version 2 takes nothing more from them, and sends them no result.']);
    expect(() => nextBody({ ...same, out: ['m-01'] })).toThrow(VersionProblem);
  });

  it('puts new keys under the name the person had', () => {
    const next = nextBody({ ...same, people: [{ ...f, ls_aai_id: b.ls_aai_id }] });
    expect(next.members[1]).toEqual({ ...f, ls_aai_id: b.ls_aai_id, member: 'm-02' });
    expect(said(next)).toEqual(['B has new keys. The nodes take what they sign with these, and nothing signed with the ones before.']);
    // The same keys again change nothing.
    expect(nextBody({ ...same, people: [{ ...b, binding_token: 'later' }] }).members[1]).toEqual(b);
  });

  it('names each node by the key it has today, and stops without one', () => {
    const next = nextBody({ ...same, data: [{ node: 'node-a', datasets: ['node-a-variants'] }, { node: 'node-b', datasets: ['node-b-reads'] }], keys: { ...keys, 'node-a': `sha256:${'a'.repeat(64)}` } });
    expect(next.nodes.map((n) => n.encryption_key)).toEqual([`sha256:${'a'.repeat(64)}`, keys['node-b']]);
    expect(said(next)).toEqual([
      'The data of node-a changes. Added node-a-variants. Taken out Reads of node A.',
      'node-a has a new key. What you send there is closed with the one it has in the list of nodes.',
      'node-b is asked to take part. With node-b-reads',
    ]);
    expect(() => nextBody({ ...same, keys: {} })).toThrow('node-a is not in the list of nodes, so version 2 cannot have it.');
    expect(() => nextBody({ ...same, data: [] })).toThrow('A study needs at least one node with data.');
    expect(said(nextBody({ ...same, data: [{ node: 'node-b', datasets: ['node-b-reads'] }] }))).toContain('node-a is not in it any more. Nothing new goes there from the editor. What it approved before holds there until it ends.');
  });
});

describe('what a version changes', () => {
  it('says each field that is not the same', () => {
    const next = nextBody(same);
    expect(said({ ...next, name: 'Rare variants', goal: 'Count variants', starts_at: '2027-01-01T00:00:00Z', result_recipients: 'all_members', output_rules: { ...next.output_rules, min_count: 20 } })).toEqual([
      'The study starts on 1 Jan 2027. Before, with no day',
      `The study is called “Rare variants”. Before, “${before.goal}”`,
      `It is for “Count variants”. Before, “${before.goal}”`,
      expect.stringMatching(/^What may leave each node changes\. .*from at least 20 people.* Before: .*from at least 10 people/),
      'Who gets the results changes. Everyone in it gets the results. Before: Results go only to whoever sent the run.',
    ]);
  });

  it('says a role that changes, and keys tied again', () => {
    const next = nextBody(same);
    const only = { member: 'm-02', result_key: b.result_key };
    expect(said({ ...next, members: [a, only] })).toEqual(['B only gets results now. Before: runs workflows']);
    expect(said({ ...next, members: [a, b] }, { ...before, members: [a, only] })).toEqual(['B runs workflows now. Before: gets results']);
    expect(said({ ...next, members: [a, { ...b, binding_token: 'another' }] })).toEqual(['B signed in again for the same keys. LS Login says again that the keys are theirs.']);
  });

  it('says both when somebody else has the name of who went out', () => {
    expect(said({ ...nextBody(same), members: [a, { ...f, member: 'm-02' }] })).toEqual([
      'F joins. Runs workflows',
      'B goes out. A node that has version 2 takes nothing more from them, and sends them no result.',
    ]);
  });

  it('says both when somebody else has the name and the result key of who went out', () => {
    expect(said({ ...nextBody(same), members: [a, { ...f, member: 'm-02', result_key: b.result_key }] })).toEqual([
      'F joins. Runs workflows',
      'B goes out. A node that has version 2 takes nothing more from them, and sends them no result.',
    ]);
  });

  it('stops at what it does not know how to say', () => {
    const next = nextBody(same);
    expect(() => said({ ...next, extra: 1 } as VersionDoc)).toThrow(UnreadField);
    expect(() => said(next, { ...before, extra: 1 } as VersionDoc)).toThrow('extra');
    expect(() => said({ ...next, members: [a, { ...b, extra: 1 } as never] })).toThrow('something else about B');
    expect(() => said({ ...next, nodes: [{ ...next.nodes[0], extra: 1 } as never] })).toThrow('something else about node-a');
    expect(() => said(next, { ...before, nodes: [{ ...before.nodes[0], extra: 1 } as never] })).toThrow('something else about node-a');
    expect(() => said({ ...next, proposer: 'm-02' })).toThrow('someone else created the study');
    expect(() => said({ ...next, study_id: 'sha256:0' })).toThrow('different studies');
  });
});
