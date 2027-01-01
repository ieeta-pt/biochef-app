import { describe, expect, it } from 'vitest';
import { counted, goingWords, needsOf, overWords, ringOf, runningOf } from './needs';
import type { NeedsStudy } from './needs';
import type { Job, RefusalCheck, Task } from './runs';
import { accessSaid } from './runs';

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
  confirmed: 1,
  invitationsOpen: 0,
  joining: [],
  versionCells: [{ node: 'Node A', state: 'approved', at: '2027-01-03T10:00:00Z' }],
  held: new Map(),
  workflows: [{ digest: 'w', name: 'Counts', version: 1, withdrawn: false, cells: [{ node: 'Node A', state: 'pending', at: null }] }],
  names: new Map([['w', 'Counts, version 1']]),
  jobs: [],
  access: accessSaid(change.jobs ?? [], ['w']),
  checks: new Map<string, RefusalCheck>(),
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
    expect(need).toMatchObject({ kind: 'invitation', title: 'You have an invitation', text: 'Researcher A invites you to Rare variants. Open the link in your email, until 17 January.', ways: [{ label: 'See your studies', to: '/studies' }], acts: true });
  });

  it('says who accepted and waits to be confirmed, and leads to the people of the study', () => {
    const need = one(study({ role: 'proposer', version: null, versionCells: [], workflows: [], asking: [{ name: 'Researcher B', at: '2027-01-08T09:00:00Z', digest: 'sha256:j' }] }));
    expect(need).toMatchObject({ kind: 'confirm', title: 'Researcher B accepted your invitation', ways: [{ to: '/studies/s1' }], acts: true, confirm: { digest: 'sha256:j' }, at: '2027-01-08T09:00:00Z' });
    // Once the study has a version, its people are with its versions.
    expect(one(study({ role: 'proposer', asking: [{ name: 'Researcher B', at: '2027-01-08T09:00:00Z', digest: 'sha256:j' }], joining: [{ name: 'Researcher C' }] })).ways).toEqual([{ label: 'Open the study', to: '/studies/s1/members' }]);
  });

  it('asks whoever created the study to sign the next version for who was confirmed since, once nobody waits to be confirmed', () => {
    const need = one(study({ role: 'proposer', joining: [{ name: 'Researcher C' }] }));
    expect(need).toMatchObject({ kind: 'sign', id: 'next s1 2 Researcher C', title: 'Researcher C goes in with version 2', text: 'You confirmed them. Every member signs version 2, and each node approves it again.', ways: [{ label: 'Read and sign it', to: '/studies/s1/members' }], acts: true });
    expect(one(study({ role: 'proposer', joining: [{ name: 'Researcher C' }, { name: 'Researcher D', again: true }] })).title).toBe('Researcher C and Researcher D go in with version 2');
    expect(kinds(study({ role: 'proposer', joining: [{ name: 'Researcher C' }], ended: true }))).toEqual([]);
    // Someone in it already, with new keys.
    expect(one(study({ role: 'proposer', joining: [{ name: 'Researcher B', again: true }] })).title).toBe('The new keys of Researcher B go in with version 2');
    expect(one(study({ role: 'proposer', asking: [{ name: 'Researcher B', at: '2027-01-08T09:00:00Z', digest: 'sha256:j', again: true }] }))).toMatchObject({
      title: 'Researcher B has new keys',
      text: 'Compare their key code, and confirm them. If you refuse, they are no longer in the study, and go out with version 2.',
    });
  });

  it('asks to sign a version until it is signed, and not once the study ended', () => {
    expect(one(study({ signedByMe: false }))).toMatchObject({ kind: 'sign', title: 'Sign version 1 of Rare variants', ways: [{ label: 'Read and sign it', to: '/studies/s1' }], acts: true });
    expect(one(study({ signedByMe: false, version: 2 })).text).toBe('No node accepts it before every member signs it. Until then each one goes on with the version it has.');
    expect(kinds(study({ signedByMe: false, ended: true }))).toEqual([]);
  });

  it('asks whoever created the study to sign version 1 once nobody is waited for', () => {
    const before = (change: Partial<NeedsStudy>) => study({ role: 'proposer', version: null, versionAt: null, versionCells: [], workflows: [], ...change });
    expect(one(before({}))).toMatchObject({ kind: 'sign', title: 'Sign version 1 of Rare variants', ways: [{ label: 'Read and sign it', to: '/studies/s1' }], acts: true });
    expect(kinds(before({ invitationsOpen: 1 }))).toEqual([]);
    expect(kinds(before({ asking: [{ name: 'Researcher B', at: '2027-01-08T09:00:00Z', digest: 'sha256:j' }] }))).toEqual(['confirm']);
    expect(kinds(before({ ended: true }))).toEqual([]);
    expect(kinds(before({ role: 'member' }))).toEqual([]);
    // With nobody else in yet, more may still be invited.
    expect(kinds(before({ confirmed: 0 }))).toEqual([]);
  });

  it('says a refusal or an approval taken back that checks, and not one that does not', () => {
    expect(one(study({ versionCells: [{ node: 'Node B', state: 'refused', at: '2027-01-04T10:00:00Z' }] })).title).toBe('Node B refused version 1 of Rare variants');
    expect(one(study({ versionCells: [{ node: 'Node B', state: 'withdrawn', at: '2027-01-04T10:00:00Z' }] })).title).toBe('Node B took back its approval of version 1');
    expect(kinds(study({ versionCells: [{ node: 'Node B', state: 'not verified', at: null }] }))).toEqual([]);
    const w = one(study({ workflows: [{ digest: 'w', name: 'Counts', version: 2, withdrawn: false, cells: [{ node: 'Node B', state: 'refused', at: '2027-01-05T10:00:00Z' }] }] }));
    expect(w).toMatchObject({ kind: 'refused', title: 'Node B refused Counts, version 2', ways: [{ label: 'See what it said', to: '/studies/s1', state: { cell: { digest: 'w', node: 'Node B' } } }], acts: false });
    // Once the study ended nothing runs, whatever they said.
    expect(kinds(study({ ended: true, versionCells: [{ node: 'Node B', state: 'refused', at: '2027-01-04T10:00:00Z' }], workflows: [{ digest: 'w', name: 'Counts', version: 2, withdrawn: false, cells: [{ node: 'Node B', state: 'refused', at: null }] }] }))).toEqual([]);
  });

  const nodes = ['Node A', 'Node B', 'Node C'];
  const versionCells = nodes.map((node) => ({ node, state: 'approved', at: '2027-01-03T10:00:00Z' }));
  const decided = (states: string[]) => [{ digest: 'w', name: 'Counts', version: 1, withdrawn: false, cells: states.map((state, i) => ({ node: nodes[i], state, at: state === 'pending' ? null : `2027-01-0${i + 4}T10:00:00Z` })) }];

  it('says once, when no node is left to decide, that a workflow can run, and leads to running it', () => {
    expect(kinds(study({ versionCells, workflows: decided(['approved', 'pending', 'pending']) }))).toEqual([]);
    expect(kinds(study({ versionCells, workflows: decided(['approved', 'approved', 'pending']) }))).toEqual([]);
    const all = study({ versionCells, workflows: decided(['approved', 'approved', 'approved']) });
    const need = one(all);
    expect(need).toMatchObject({ kind: 'approved', title: 'Node C approved Counts, version 1', text: 'Node A, Node B and Node C approved it, so it can run now.', ways: [{ label: 'Run it', to: '/studies/s1/run/w' }], acts: false });
    // The same notice at each read, so that once it is seen it stays seen.
    expect(one(all).id).toBe(need.id);
    // Once the study ended it does not run, so it is not said.
    expect(kinds({ ...all, ended: true })).toEqual([]);
    // Each version of the study has its own approvals, so in the next one it is said again.
    expect(one({ ...all, version: 2 }).id).not.toBe(need.id);
  });

  it('does not say that it can run where it still runs with the version before, and says what goes on there', () => {
    const held = new Map([['Node C', 1]]);
    const half = decided(['approved', 'approved', 'approved']);
    half[0].cells[2] = { ...half[0].cells[2], on: 1 } as never;
    const waits = versionCells.map((c) => (c.node === 'Node C' ? { ...c, state: 'pending', at: null } : c));
    expect(kinds(study({ version: 2, held, versionCells: waits, workflows: half }))).toEqual([]);
    const refused = needsOf([study({ version: 2, held, versionCells: waits.map((c) => (c.node === 'Node C' ? { ...c, state: 'refused', at: '2027-01-09T10:00:00Z' } : c)), workflows: half })], [], new Set(), NOW);
    expect(refused.map((x) => [x.title, x.text])).toEqual([['Node C refused version 2 of Rare variants', 'Version 1 goes on there.']]);
    // A run that failed there can be sent again.
    const failed = job([{ node: 'Node C', state: 'failed', reason: 'system_error' }]);
    const again = needsOf([study({ version: 2, held, versionCells: waits, workflows: half, jobs: [failed] })], [], new Set(), NOW);
    expect(again[0].ways[0]).toMatchObject({ label: 'Run again in Node C', state: { only: 'Node C' } });
  });

  it('says where it can run when a node refused it, or did not approve the study', () => {
    const some = needsOf([study({ versionCells, workflows: decided(['approved', 'refused', 'approved']) })], [], new Set(), NOW);
    expect(some.map((x) => x.kind).sort()).toEqual(['approved', 'refused']);
    expect(some.find((x) => x.kind === 'approved')!.text).toBe('Node A and Node C approved it, so it can run there now.');
    const outside = versionCells.map((c) => (c.node === 'Node C' ? { ...c, state: 'withdrawn' } : c));
    expect(needsOf([study({ versionCells: outside, workflows: decided(['approved', 'approved', 'approved']) })], [], new Set(), NOW).find((x) => x.kind === 'approved')!.text).toBe('Node A and Node B approved it, so it can run there now.');
  });

  it('stops saying that a workflow can run once it ran, and says it again when a node approves it after that', () => {
    const cells = study({ versionCells, workflows: decided(['approved', 'approved', 'approved']) });
    expect(kinds({ ...cells, jobs: [job([{ node: 'Node A', state: 'running' }], '2027-01-07T10:00:00Z')] })).toEqual([]);
    expect(kinds({ ...cells, jobs: [job([{ node: 'Node A', state: 'running' }], '2027-01-05T12:00:00Z')] })).toEqual(['approved']);
  });

  it('does not say an approval of a workflow taken back, or one not sent to a node', () => {
    const cells = [{ node: 'Node A', state: 'approved', at: '2027-01-04T10:00:00Z' }];
    expect(kinds(study({ workflows: [{ digest: 'w', name: 'Counts', version: 1, withdrawn: true, cells }] }))).toEqual([]);
    expect(kinds(study({ workflows: [{ digest: 'w', name: 'Counts', version: 1, withdrawn: false, cells: [...cells, { node: 'Node B', state: 'not sent', at: null }] }] }))).toEqual(['approved']);
  });

  const approvedIn = (node: string) => ({ versionCells: [{ node, state: 'approved', at: null }], workflows: [{ digest: 'w', name: 'Counts', version: 1, withdrawn: false, cells: [{ node, state: 'approved', at: '2027-01-04T10:00:00Z' }] }] });
  const see = { label: 'See the run', to: '/studies/s1', state: { cell: { digest: 'w', node: 'Node C' } } };

  it('says a run that failed, why, and offers to run it again in that node only where it can help', () => {
    const ran = (task: Partial<Task>, change: Partial<NeedsStudy> = {}) => one(study({ ...approvedIn('Node C'), jobs: [job([{ node: 'Node C', state: 'failed', ...task }])], ...change }));
    const failed = ran({ reason: 'system_error', step: { number: 1, of: 2, since: '2027-01-09T10:05:00Z' } });
    expect(failed).toMatchObject({ kind: 'failed', title: 'Counts, version 1 failed in Node C', text: 'At step 1 of 2. Node C had a problem and stopped the run.', at: '2027-01-09T10:00:00Z', sent: true });
    expect(failed.ways).toEqual([{ label: 'Run again in Node C', to: '/studies/s1/run/w', state: { only: 'Node C' } }, see]);
    // A step with an error fails again.
    expect(ran({ reason: 'executor_error' }).ways).toEqual([see]);
    // Nothing runs there while the node does not approve it, or once the study ended.
    expect(ran({ reason: 'system_error' }, { versionCells: [] }).ways).toEqual([see]);
    expect(ran({ reason: 'system_error' }, { ended: true }).ways).toEqual([see]);
    expect(ran({}).text).toBe('It stopped with an error.');
  });

  it('says a run a node refused, only as the node signed it', () => {
    const refused = job([{ node: 'Node C', state: 'refused', refusal: { decision: { reason: 'expired' }, signature: 's' } }]);
    const said = (check?: RefusalCheck) => one(study({ ...approvedIn('Node C'), jobs: [refused], checks: new Map(check ? [[`${refused.job_id}/Node C`, check]] : []) }));
    expect(said('signed')).toMatchObject({ title: 'Node C refused to run Counts, version 1', text: 'It reached Node C too late.' });
    expect(said('not signed').text).toBe('Refused, but the answer is not signed by Node C.');
    expect(said('not checked').text).toBe('Not checked, because the list of nodes is past its date.');
  });

  it('names a run of an older version of a workflow, and does not offer to run it again', () => {
    const old = job([{ node: 'Node C', state: 'failed', reason: 'system_error' }], '2027-01-09T10:00:00Z', 'v0');
    const need = needsOf([study({ ...approvedIn('Node C'), names: new Map([['w', 'Counts, version 2'], ['v0', 'Counts, version 1']]), jobs: [old] })], [], new Set(), NOW).find((x) => x.kind === 'failed')!;
    expect(need.title).toBe('Counts, version 1 failed in Node C');
    expect(need.ways.map((way) => way.label)).toEqual(['See the run']);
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
    expect(need).toMatchObject({ kind: 'ready', title: 'Results are ready', text: 'Of Counts, version 1, from Node A and Node B.', ways: [{ label: 'See the results', to: '/studies/s1/results', state: { result: 'w' } }], acts: false });
    expect(kinds(study({ jobs: [done] }), new Set([done.job_id]))).toEqual([]);
    expect(kinds(study({ jobs: [job([{ node: 'Node A', state: 'partial_delivered' }, { node: 'Node B', state: 'running' }])] }))).toEqual([]);
  });

  it('says only the results the page shows, those of the last run in each node', () => {
    const first = job([{ node: 'Node A', state: 'partial_delivered' }, { node: 'Node B', state: 'partial_delivered' }], '2027-01-07T10:00:00Z');
    const second = job([{ node: 'Node A', state: 'partial_delivered' }], '2027-01-08T10:00:00Z');
    expect(needsOf([study({ jobs: [first, second] })], [], new Set(), NOW).map((x) => x.text)).toEqual(['Of Counts, version 1, from Node A.', 'Of Counts, version 1, from Node B.']);
    const both = job([{ node: 'Node A', state: 'partial_delivered' }, { node: 'Node B', state: 'partial_delivered' }], '2027-01-09T10:00:00Z');
    expect(needsOf([study({ jobs: [first, second, both] })], [], new Set(), NOW)).toHaveLength(1);
  });

  it('says a result held back, and leads to the results', () => {
    const held = job([{ node: 'Node A', state: 'partial_delivered' }, { node: 'Node B', state: 'withheld' }]);
    expect(kinds(study({ jobs: [held] }))).toEqual(['held', 'ready']);
    expect(needsOf([study({ jobs: [held] })], [], new Set(), NOW)[1].text).toBe('Of Counts, version 1, from Node A.');
    expect(needsOf([study({ jobs: [held] })], [], new Set(), NOW).find((x) => x.kind === 'held')).toMatchObject({ title: 'Node B held back a result', ways: [{ label: 'See why', to: '/studies/s1/results', state: { result: 'w' } }] });
    // What comes after the study ended is said too.
    expect(kinds(study({ ended: true, jobs: [held] }))).toEqual(['held', 'ready']);
  });

  it('says once for each node that access to its data was refused, only when the node signed it, until a run goes through', () => {
    const refusal = (reason: string) => ({ decision: { reason }, signature: 's' });
    const no = (reason: string, at = '2027-01-08T10:00:00Z', digest = 'w') => job([{ node: 'Node B', state: 'refused', refusal: refusal(reason) }], at, digest);
    const signed = (...jobs: Job[]) => new Map<string, RefusalCheck>(jobs.map((j) => [`${j.job_id}/Node B`, 'signed']));
    const names = new Map([['w', 'Counts, version 1'], ['x', 'Depths, version 1']]);
    const of = (jobs: Job[], change: Partial<NeedsStudy> = {}) => study({ jobs, names, access: accessSaid(jobs, ['w', 'x']), checks: signed(...jobs), ...change });
    const visa = no('visa_missing');
    expect(one(of([visa]))).toMatchObject({ kind: 'access', title: 'Your access is not approved in Node B yet', ways: [{ label: 'See your access', to: '/studies/s1' }] });
    expect(one(of([no('access_revoked')])).title).toBe('Your access was taken back in Node B');
    // Two workflows refused for the same access are one notice, of the last.
    expect(one(of([visa, no('visa_missing', '2027-01-09T10:00:00Z', 'x')])).text).toBe('Node B refused Depths, version 1, because your access to its data is not approved yet.');
    // Not signed: it is a refusal like any other. Signed, for another reason: also.
    expect(kinds(of([visa], { checks: new Map() }))).toEqual(['failed']);
    expect(kinds(of([no('expired')]))).toEqual(['failed']);
    // One that goes through with another workflow says the access is there.
    expect(kinds(of([visa, job([{ node: 'Node B', state: 'running' }], '2027-01-09T10:00:00Z', 'x')]))).toEqual([]);
    expect(kinds(of([visa], { ended: true }))).toEqual([]);
  });

  it('says three weeks before that the study ends, only to whoever created it', () => {
    const soon = { endsAt: '2027-01-25T23:59:59Z' };
    expect(one(study({ ...soon, role: 'proposer' }))).toMatchObject({ kind: 'ends', title: 'Rare variants ends on 25 January', ways: [{ to: '/studies/s1/members' }] });
    expect(kinds(study(soon))).toEqual([]);
    expect(kinds(study({ role: 'proposer', endsAt: '2027-02-25T23:59:59Z' }))).toEqual([]);
  });

  it('has what waits for the person first, and then the newest', () => {
    const older = job([{ node: 'Node A', state: 'failed' }], '2027-01-05T10:00:00Z');
    const newer = job([{ node: 'Node B', state: 'failed' }], '2027-01-08T10:00:00Z');
    const all = needsOf([study({ signedByMe: false, jobs: [older, newer], role: 'proposer', endsAt: '2027-01-25T23:59:59Z' })], [{ name: 'Allele study', invited_by: null, expires_at: '2027-01-17T10:00:00Z' }], new Set(), NOW);
    expect(all.map((x) => [x.kind, x.at])).toEqual([['invitation', null], ['sign', '2027-01-02T10:00:00Z'], ['ends', null], ['failed', '2027-01-08T10:00:00Z'], ['failed', '2027-01-05T10:00:00Z']]);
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
    expect(runs[0].nodes.map(goingWords)).toEqual(['Sent its result', 'At step 2 of 3', 'Has not taken it yet']);
    // It leads to a node that still runs it.
    expect(runs[0].way).toEqual({ label: 'See the run', to: '/studies/s1', state: { cell: { digest: 'w', node: 'Node B' } } });
    expect(ringOf(runs)).toEqual({ done: 1, of: 3, label: 'Running, 1 of 3 finished' });
    expect(ringOf([])).toEqual({ done: 0, of: 0, label: 'Running, 0 of 0 finished' });
  });

  it('has the newest run first, across studies', () => {
    const old = job([{ node: 'Node A', state: 'barrier_1' }], '2027-01-02T10:00:00Z');
    const fresh = job([{ node: 'Node A', state: 'queued' }], '2027-01-10T11:00:00Z');
    const runs = runningOf([study({ jobs: [old] }), study({ id: 's2', jobs: [fresh] })]);
    expect(runs.map((r) => r.jobId)).toEqual([fresh.job_id, old.job_id]);
  });

  it('says once what came of a run that ended, and nothing of one the person stopped or that is not here', () => {
    const over = (...states: string[]) => {
      const run = job(states.map((state, i) => ({ node: ['Node A', 'Node B'][i], state })));
      return overWords(study({ jobs: [run] }), run.job_id);
    };
    expect(over('partial_delivered', 'failed')).toEqual({ title: 'Results are ready', body: 'Of Counts, version 1, from Node A, in Rare variants.', sent: true, way: { label: 'See the results', to: '/studies/s1/results', state: { result: 'w' } } });
    expect(over('canceled', 'failed')).toEqual({ title: 'Counts, version 1 ended without results', body: 'In Rare variants.', sent: false, way: { label: 'See why', to: '/studies/s1', state: { cell: { digest: 'w', node: 'Node B' } } } });
    expect(over('canceled', 'canceled')).toBeNull();
    expect(over('partial_delivered', 'running')).toBeNull();
    expect(overWords(undefined, 'j')).toBeNull();
    expect(overWords(study(), 'j')).toBeNull();
  });
});
