import { describe, expect, it } from 'vitest';
import { counted, goingWords, needsOf, ringOf, runningOf } from './needs';
import type { NeedsStudy } from './needs';
import type { Job, Task } from './runs';

const NOW = new Date('2027-01-10T12:00:00Z');
const study = (change: Partial<NeedsStudy> = {}): NeedsStudy => ({
  id: 's1',
  name: 'Rare variants',
  role: 'member',
  endsAt: '2027-06-30T23:59:59Z',
  ended: false,
  version: 1,
  versionAt: '2027-01-02T10:00:00Z',
  signedByMe: true,
  asking: [],
  invitationsOpen: 0,
  versionCells: [{ node: 'Node A', state: 'approved', at: '2027-01-03T10:00:00Z' }],
  workflows: [{ digest: 'w', name: 'Counts', version: 1, withdrawn: false, cells: [{ node: 'Node A', state: 'pending', at: null }] }],
  jobs: [],
  signedRefusals: new Set(),
  ...change,
});
let n = 0;
const job = (tasks: Task[], at = '2027-01-09T10:00:00Z', digest = 'w'): Job => ({
  job_id: `j${++n}`, request_id: `r${n}`, state: 'running', study_id: 's1', study_version: 1, submitted_at: at, submitted_by: 'a', workflow_digest: digest, tasks,
});
const kinds = (s: NeedsStudy, opened = new Set<string>()) => needsOf([s], [], opened, NOW).map((x) => x.kind);
const one = (s: NeedsStudy, opened = new Set<string>()) => {
  const all = needsOf([s], [], opened, NOW);
  expect(all).toHaveLength(1);
  return all[0];
};

describe('what needs the person', () => {
  it('has nothing for a study where nothing waits', () => {
    expect(needsOf([study()], [], new Set(), NOW)).toEqual([]);
  });

  it('says an invitation, and leads to the studies', () => {
    const [need] = needsOf([], [{ name: 'Rare variants', invited_by: 'Researcher A', expires_at: '2027-01-17T10:00:00Z' }], new Set(), NOW);
    expect(need).toMatchObject({ kind: 'invitation', title: 'You have an invitation', text: 'Researcher A invites you to Rare variants. It can be answered until 17 January.', to: '/studies', acts: true });
  });

  it('says who accepted and waits to be confirmed, and leads to the people of the study', () => {
    const need = one(study({ role: 'proposer', version: null, versionCells: [], workflows: [], asking: [{ name: 'Researcher B', at: '2027-01-08T09:00:00Z', digest: 'sha256:j' }] }));
    expect(need).toMatchObject({ kind: 'confirm', title: 'Researcher B accepted your invitation', to: '/studies/s1', acts: true, confirm: { digest: 'sha256:j' }, at: '2027-01-08T09:00:00Z' });
  });

  it('asks to sign a version until it is signed, and not once the study ended', () => {
    expect(one(study({ signedByMe: false }))).toMatchObject({ kind: 'sign', title: 'Sign version 1 of Rare variants', to: '/studies/s1', acts: true });
    expect(kinds(study({ signedByMe: false, ended: true }))).toEqual([]);
  });

  it('asks whoever created the study to sign version 1 once nobody is waited for', () => {
    const before = (change: Partial<NeedsStudy>) => study({ role: 'proposer', version: null, versionAt: null, versionCells: [], workflows: [], ...change });
    expect(one(before({}))).toMatchObject({ kind: 'sign', title: 'Sign version 1 of Rare variants', to: '/studies/s1', acts: true });
    expect(kinds(before({ invitationsOpen: 1 }))).toEqual([]);
    expect(kinds(before({ asking: [{ name: 'Researcher B', at: '2027-01-08T09:00:00Z', digest: 'sha256:j' }] }))).toEqual(['confirm']);
    expect(kinds(before({ ended: true }))).toEqual([]);
    expect(kinds(before({ role: 'member' }))).toEqual([]);
  });

  it('says a refusal or an approval taken back that checks, and not one that does not', () => {
    expect(one(study({ versionCells: [{ node: 'Node B', state: 'refused', at: '2027-01-04T10:00:00Z' }] })).title).toBe('Node B refused version 1 of Rare variants');
    expect(one(study({ versionCells: [{ node: 'Node B', state: 'withdrawn', at: '2027-01-04T10:00:00Z' }] })).title).toBe('Node B took back its approval of version 1');
    expect(kinds(study({ versionCells: [{ node: 'Node B', state: 'not verified', at: null }] }))).toEqual([]);
    const w = one(study({ workflows: [{ digest: 'w', name: 'Counts', version: 2, withdrawn: false, cells: [{ node: 'Node B', state: 'refused', at: '2027-01-05T10:00:00Z' }] }] }));
    expect(w).toMatchObject({ kind: 'refused', title: 'Node B refused Counts, version 2', to: '/studies/s1', acts: false });
  });

  it('says once, at the last approval, that a workflow can run, and leads to running it', () => {
    const cells = [
      { node: 'Node A', state: 'pending', at: null },
      { node: 'Node B', state: 'pending', at: null },
      { node: 'Node C', state: 'pending', at: null },
    ];
    const round = (approved: number) => {
      const now = cells.map((c, i) => (i < approved ? { ...c, state: 'approved', at: `2027-01-0${i + 4}T10:00:00Z` } : c));
      return needsOf([study({ workflows: [{ digest: 'w', name: 'Counts', version: 1, withdrawn: false, cells: now }] })], [], new Set(), NOW);
    };
    expect(round(1)).toEqual([]);
    expect(round(2)).toEqual([]);
    const [need] = round(3);
    expect(need).toMatchObject({ kind: 'approved', title: 'Node C approved Counts, version 1', text: 'Node A, Node B and Node C approved it, so it can run now.', to: '/studies/s1/run/w', acts: false });
    // The same notice at each read, so that once it is seen it stays seen.
    expect(round(3)[0].id).toBe(need.id);
    // Once the study ended it does not run, so it is not said.
    const all = cells.map((c, i) => ({ ...c, state: 'approved', at: `2027-01-0${i + 4}T10:00:00Z` }));
    expect(kinds(study({ ended: true, workflows: [{ digest: 'w', name: 'Counts', version: 1, withdrawn: false, cells: all }] }))).toEqual([]);
  });

  it('does not say an approval of a workflow taken back, or one not sent to a node', () => {
    expect(kinds(study({ workflows: [{ digest: 'w', name: 'Counts', version: 1, withdrawn: true, cells: [{ node: 'Node A', state: 'approved', at: '2027-01-04T10:00:00Z' }] }] }))).toEqual([]);
    expect(kinds(study({ workflows: [{ digest: 'w', name: 'Counts', version: 1, withdrawn: false, cells: [{ node: 'Node A', state: 'approved', at: '2027-01-04T10:00:00Z' }, { node: 'Node B', state: 'not sent', at: null }] }] }))).toEqual(['approved']);
  });

  it('says a run that failed or was refused, with running it again in that node', () => {
    const failed = one(study({ jobs: [job([{ node: 'Node C', state: 'failed', step: { number: 1, of: 2, since: '2027-01-09T10:05:00Z' } }])] }));
    expect(failed).toMatchObject({ kind: 'failed', title: 'Counts, version 1 failed in Node C', text: 'It stopped at step 1 of 2.', again: { node: 'Node C', to: '/studies/s1/run/w' } });
    expect(one(study({ jobs: [job([{ node: 'Node C', state: 'refused' }])] })).text).toBe('Node C refused the run.');
    // Once the study ended, nothing runs again.
    expect(one(study({ ended: true, jobs: [job([{ node: 'Node C', state: 'failed' }])] })).again).toBeUndefined();
  });

  it('does not say a failure that ran again since in that node', () => {
    const first = job([{ node: 'Node C', state: 'failed' }], '2027-01-08T10:00:00Z');
    const again = job([{ node: 'Node C', state: 'running' }], '2027-01-09T10:00:00Z');
    expect(kinds(study({ jobs: [first, again] }))).toEqual([]);
    // A later run in another node does not hide it.
    const elsewhere = job([{ node: 'Node D', state: 'running' }], '2027-01-09T11:00:00Z');
    expect(kinds(study({ jobs: [first, elsewhere] }))).toEqual(['failed']);
  });

  it('says results are ready when every node chosen answered, until they are opened', () => {
    const done = job([{ node: 'Node A', state: 'partial_delivered' }, { node: 'Node B', state: 'partial_delivered' }]);
    const need = one(study({ jobs: [done] }));
    expect(need).toMatchObject({ kind: 'ready', title: 'Results are ready', text: 'Of Counts, version 1, from Node A and Node B.', to: '/studies/s1/results', acts: false });
    expect(kinds(study({ jobs: [done] }), new Set([done.job_id]))).toEqual([]);
    expect(kinds(study({ jobs: [job([{ node: 'Node A', state: 'partial_delivered' }, { node: 'Node B', state: 'running' }])] }))).toEqual([]);
  });

  it('says a result held back, and leads to the results', () => {
    const held = job([{ node: 'Node A', state: 'partial_delivered' }, { node: 'Node B', state: 'withheld' }]);
    expect(kinds(study({ jobs: [held] }))).toEqual(['held', 'ready']);
    expect(needsOf([study({ jobs: [held] })], [], new Set(), NOW).find((x) => x.kind === 'held')).toMatchObject({ title: 'Node B held back a result', to: '/studies/s1/results' });
  });

  it('says the access of the person was refused, only with a refusal the node signed', () => {
    const refusal = (reason: string) => ({ decision: { reason }, signature: 's' });
    const visa = job([{ node: 'Node B', state: 'refused', refusal: refusal('visa_missing') }]);
    expect(one(study({ jobs: [visa], signedRefusals: new Set([`${visa.job_id}/Node B`]) }))).toMatchObject({ kind: 'access', title: 'Your access was not approved in Node B', to: '/studies/s1' });
    const revoked = job([{ node: 'Node B', state: 'refused', refusal: refusal('access_revoked') }]);
    expect(one(study({ jobs: [revoked], signedRefusals: new Set([`${revoked.job_id}/Node B`]) })).title).toBe('Your access was taken back in Node B');
    // Not signed: it is a refusal like any other.
    expect(kinds(study({ jobs: [visa] }))).toEqual(['failed']);
    // Signed, for another reason: also a refusal like any other.
    const other = job([{ node: 'Node B', state: 'refused', refusal: refusal('outputs_not_allowed') }]);
    expect(kinds(study({ jobs: [other], signedRefusals: new Set([`${other.job_id}/Node B`]) }))).toEqual(['failed']);
  });

  it('says three weeks before that the study ends, only to whoever created it', () => {
    const soon = { endsAt: '2027-01-25T23:59:59Z' };
    expect(one(study({ ...soon, role: 'proposer' }))).toMatchObject({ kind: 'ends', title: 'Rare variants ends on 25 January', to: '/studies/s1/members' });
    expect(kinds(study(soon))).toEqual([]);
    expect(kinds(study({ role: 'proposer', endsAt: '2027-02-25T23:59:59Z' }))).toEqual([]);
  });

  it('has the newest first, and what has no time at the top', () => {
    const older = job([{ node: 'Node A', state: 'failed' }], '2027-01-05T10:00:00Z', 'w');
    const newer = job([{ node: 'Node B', state: 'failed' }], '2027-01-08T10:00:00Z', 'v');
    const all = needsOf([study({ jobs: [older, newer] })], [{ name: 'Allele study', invited_by: null, expires_at: '2027-01-17T10:00:00Z' }], new Set(), NOW);
    expect(all.map((x) => x.at)).toEqual([null, '2027-01-08T10:00:00Z', '2027-01-05T10:00:00Z']);
  });

  it('counts what waits for an action, and what only tells until it is seen', () => {
    const all = needsOf([study({ signedByMe: false, versionCells: [{ node: 'Node B', state: 'refused', at: '2027-01-04T10:00:00Z' }] })], [], new Set(), NOW);
    expect(counted(all, new Set())).toHaveLength(2);
    const refused = all.find((x) => x.kind === 'refused')!;
    const sign = all.find((x) => x.kind === 'sign')!;
    expect(counted(all, new Set([refused.id, sign.id])).map((x) => x.kind)).toEqual(['sign']);
  });
});

describe('what is running', () => {
  it('has the runs a node still has to do, with each node and its step, and a ring read as text', () => {
    const going = job([
      { node: 'Node A', state: 'partial_delivered' },
      { node: 'Node B', state: 'running', step: { number: 2, of: 3, since: '2027-01-10T11:00:00Z' } },
      { node: 'Node C', state: 'queued' },
    ]);
    const ended = job([{ node: 'Node A', state: 'partial_delivered' }]);
    const runs = runningOf([study({ jobs: [going, ended] })]);
    expect(runs.map((r) => r.jobId)).toEqual([going.job_id]);
    expect(runs[0]).toMatchObject({ study: 'Rare variants', workflow: 'Counts, version 1' });
    expect(runs[0].nodes.map(goingWords)).toEqual(['Sent its result', 'At step 2 of 3', 'Waiting for the node to take it']);
    expect(ringOf(runs)).toEqual({ done: 1, of: 3, label: 'Running, 1 of 3 finished' });
    expect(ringOf([])).toEqual({ done: 0, of: 0, label: 'Running, 0 of 0 finished' });
  });

  it('has the newest run first, across studies', () => {
    const old = job([{ node: 'Node A', state: 'barrier_1' }], '2027-01-02T10:00:00Z');
    const fresh = job([{ node: 'Node A', state: 'queued' }], '2027-01-10T11:00:00Z');
    const runs = runningOf([study({ jobs: [old] }), study({ id: 's2', jobs: [fresh] })]);
    expect(runs.map((r) => r.jobId)).toEqual([fresh.job_id, old.job_id]);
  });
});
