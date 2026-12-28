import { describe, expect, it } from 'vitest';
import { accessSaid, bar, changing, checkRefusal, latestTasks, refusalReason, runText, started, why, whatHappened } from './runs';
import type { Job, Task } from './runs';
import { base64url, canonical } from './signed';

const job = (id: string, at: string, tasks: Task[], digest = 'sha256:w', state = 'running'): Job => ({
  job_id: id, request_id: `req-${id}`, state, study_id: 's', study_version: 1, submitted_at: at, submitted_by: 'a', workflow_digest: digest, tasks,
});
const task = (node: string, state: string, extra: Partial<Task> = {}): Task => ({ node, state, ...extra });

describe('the runs of a study', () => {
  it('gives the last task of each workflow in each node, so running it again in one node stays in the same row', () => {
    const jobs = [
      job('j3', '2027-01-03T00:00:00Z', [task('node-c', 'running')]),
      job('j1', '2027-01-01T00:00:00Z', [task('node-a', 'partial_delivered'), task('node-b', 'partial_delivered'), task('node-c', 'failed')]),
      job('j2', '2027-01-02T00:00:00Z', [task('node-a', 'canceled'), task('node-b', 'canceled')], 'sha256:w', 'canceled'),
      job('old', '2027-01-04T00:00:00Z', [task('node-a', 'running')], 'sha256:gone'),
    ];
    const latest = latestTasks(jobs, ['sha256:w']).get('sha256:w')!;
    expect([...latest].map(([node, l]) => `${node}:${l.job.job_id}:${l.task.state}`).sort()).toEqual(['node-a:j2:canceled', 'node-b:j2:canceled', 'node-c:j3:running']);
    expect(latestTasks(jobs, ['sha256:w']).has('sha256:gone')).toBe(false);
    expect(changing(jobs[0])).toBe(true);
    expect(changing(jobs[2])).toBe(false);
    // The run is still open while a node has not sent all of it, but nothing in these tasks changes any more.
    expect(changing(job('x', '2027-01-05T00:00:00Z', [task('node-a', 'partial_delivered'), task('node-b', 'failed')]))).toBe(false);
  });

  it('says each state in the words of the screen, and one it does not know as it came', () => {
    const said = (state: string, extra: Partial<Task> = {}, offline = false) => runText(task('Node C', state, extra), offline);
    expect(said('queued')).toBe('Waiting for Node C');
    expect(said('queued', {}, true)).toBe('Waiting, Node C is offline');
    expect(said('leased')).toBe('Node C is checking it');
    expect(said('running', { step: { number: 2, of: 3, since: '2027-01-01T00:00:00Z' } })).toBe('Running, step 2 of 3');
    expect(said('running')).toBe('Running');
    expect(said('barrier_1')).toBe('Being checked before it leaves');
    expect(said('partial_delivered')).toBe('Results ready');
    expect(said('withheld')).toBe('Held back by Node C');
    expect(said('canceled')).toBe('Canceled');
    expect(said('refused')).toBe('Refused');
    expect(said('failed', { step: { number: 2, of: 3, since: '' } })).toBe('Failed at step 2');
    expect(said('failed')).toBe('Failed');
    expect(said('paused')).toBe('paused');
  });

  it('gives each reason its phrase and what to do, and whether running again helps', () => {
    const refused = (reason: string) => why(task('Node B', 'refused', { refusal: { decision: { reason }, signature: '' } }), reason);
    expect(refused('visa_missing')).toEqual({ text: 'Your access to this data is not approved yet.', todo: 'Wait for the data access committee', again: false });
    expect(refused('expired')).toEqual({ text: 'It reached Node B too late.', todo: 'Run it again', again: true });
    expect(refused('cannot_decrypt')?.text).toBe('Node B could not open it. Its key may have changed.');
    expect(refused('something_new')).toEqual({ text: 'Refused: something_new.', todo: '', again: true });
    const failed = (reason: string) => why(task('Node C', 'failed', { reason }), null);
    expect(failed('executor_error')).toEqual({ text: 'A step stopped with an error. Its log stays in Node C, where the manager can read it.', todo: "Write to the node's manager, or change the workflow", again: false });
    expect(failed('lost_by_node')).toEqual({ text: 'Node C lost the run.', todo: 'Run it again', again: true });
    expect(failed('result_too_large')?.again).toBe(false);
    expect(failed('odd')?.text).toBe('Failed: odd.');
    expect(why(task('Node C', 'running'), null)).toBeNull();
    expect(refusalReason(task('n', 'refused', { refusal: { decision: { reason: 'replay' }, signature: '' } }))).toBe('replay');
  });

  it('draws a piece for each step and one for the block that joins, and nothing made up without the step', () => {
    const at = (n: number, of: number) => ({ step: { number: n, of, since: '2027-01-01T00:00:00Z' } });
    expect(bar(task('n', 'running', at(1, 1)), 1, false)).toEqual(['now']);
    expect(bar(task('n', 'running', at(2, 3)), 3, false)).toEqual(['done', 'now', 'todo']);
    expect(bar(task('n', 'running', at(2, 3)), 3, true)).toEqual(['done', 'now', 'todo', 'todo']);
    expect(bar(task('n', 'failed', at(3, 3)), 3, true)).toEqual(['done', 'done', 'failed', 'todo']);
    expect(bar(task('n', 'partial_delivered'), 3, true)).toEqual(['done', 'done', 'done', 'todo']);
    expect(bar(task('n', 'partial_delivered'), 2, false)).toEqual(['done', 'done']);
    expect(bar(task('n', 'running'), 3, false)).toBeNull();
    expect(bar(task('n', 'refused'), 3, false)).toEqual(['failed', 'todo', 'todo']);
    expect(bar(task('n', 'queued'), 2, false)).toEqual(['todo', 'todo']);
    expect(bar(task('n', 'canceled'), 2, true)).toEqual(['todo', 'todo', 'todo']);
    // Cancelled on its second step: the first is done, and nothing looks as if it still ran.
    expect(bar(task('n', 'canceled', at(2, 3)), 3, false)).toEqual(['done', 'todo', 'todo']);
    // Being checked, the steps are all done, though the node did not say the last one.
    expect(bar(task('n', 'barrier_1'), 3, true)).toEqual(['done', 'done', 'done', 'todo']);
  });

  it('knows whether the node started it, from its step, its state or its reason', () => {
    for (const state of ['running', 'barrier_1', 'partial_delivered', 'withheld']) expect(started(task('n', state))).toBe(true);
    for (const reason of ['tool_unavailable', 'tool_verification_failed', 'executor_error', 'system_error', 'result_too_large']) expect(started(task('n', 'failed', { reason }))).toBe(true);
    for (const reason of ['expired', 'not_delivered', 'not_on_site_list', 'lost_by_node']) expect(started(task('n', 'failed', { reason }))).toBe(false);
    for (const state of ['queued', 'leased', 'refused', 'canceled']) expect(started(task('n', state))).toBe(false);
    expect(started(task('n', 'canceled', { step: { number: 1, of: 2, since: '2027-01-01T00:00:00Z' } }))).toBe(true);
  });

  it('takes what a node says of access from the last run that got to that check', () => {
    const refused = (reason: string) => task('node-b', 'refused', { refusal: { decision: { reason }, signature: '' } });
    const runs = (...tasks: Task[]) => tasks.map((t, i) => job(`j${i}`, `2027-01-0${i + 1}T00:00:00Z`, [t]));
    const said = (...tasks: Task[]) => accessSaid(runs(...tasks), ['sha256:w']).get('node-b')?.job.job_id;
    expect(said(refused('visa_missing'))).toBe('j0');
    // Waiting, being checked, or stopped before the check: the refusal still stands.
    for (const next of [task('node-b', 'queued'), task('node-b', 'leased'), task('node-b', 'canceled'), task('node-b', 'failed', { reason: 'expired' }), refused('token_invalid')]) expect(said(refused('visa_missing'), next)).toBe('j0');
    // Started, or refused for what is only looked at after it.
    for (const next of [task('node-b', 'running'), task('node-b', 'failed', { reason: 'executor_error' }), refused('dataset_not_bound'), refused('access_revoked')]) expect(said(refused('visa_missing'), next)).toBe('j1');
    expect(said(task('node-b', 'queued'))).toBeUndefined();
    expect(accessSaid(runs(refused('visa_missing')), ['sha256:other']).size).toBe(0);
  });

  it('counts a refusal only when the node signed it, about this request, and checks nothing with a list past its date', async () => {
    const pair = (await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify'])) as CryptoKeyPair;
    const spki = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.exportKey('spki', pair.publicKey))));
    const decision = { schema: 'biochef.node-decision.v1', node: 'node-b', action: 'refuse', subject_id: 'req-j1', subject_hash: null, reason: 'visa_missing', at: '2027-01-01T00:00:00Z' };
    const signature = base64url(new Uint8Array(await crypto.subtle.sign('Ed25519', pair.privateKey, canonical(decision))));
    const j = job('j1', '2027-01-01T00:00:00Z', []);
    const list = { nodes: [{ node: 'node-b', signing_key: spki }], expired: false };
    const t = (d: Record<string, unknown>, sig = signature) => task('node-b', 'refused', { refusal: { decision: d, signature: sig } });
    expect(await checkRefusal(j, t(decision), list)).toBe('signed');
    expect(await checkRefusal(j, t(decision, signature.replace(/^./, (c) => (c === 'A' ? 'B' : 'A'))), list)).toBe('not signed');
    expect(await checkRefusal(j, t({ ...decision, subject_id: 'req-other' }), list)).toBe('not signed');
    // Signed by the node, but about another request.
    const other = { ...decision, subject_id: 'req-other' };
    const otherSig = base64url(new Uint8Array(await crypto.subtle.sign('Ed25519', pair.privateKey, canonical(other))));
    expect(await checkRefusal(j, t(other, otherSig), list)).toBe('not signed');
    expect(await checkRefusal(j, t({ ...decision, reason: 'expired' }), list)).toBe('not signed');
    expect(await checkRefusal(j, t(decision), { ...list, expired: true })).toBe('not checked');
    expect(await checkRefusal(j, t(decision), { nodes: [], expired: false })).toBe('not signed');
  });

  it('puts the node, the run, the time, the step and the reason in what is copied', () => {
    const j = job('j1', '2027-01-01T10:00:00Z', []);
    expect(whatHappened(j, task('node-c', 'failed', { step: { number: 2, of: 3, since: '2027-01-01T10:05:00Z' } }), 'Failed at step 2', 'A step stopped with an error.')).toBe(
      'Node: node-c\nRun: j1 (request req-j1)\nSent: 2027-01-01T10:00:00Z\nState: Failed at step 2, step 2 of 3 since 2027-01-01T10:05:00Z\nReason: A step stopped with an error.',
    );
  });
});
