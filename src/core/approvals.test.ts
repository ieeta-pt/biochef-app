import { describe, expect, it } from 'vitest';
import { accessRows, byName, cellText, NOT_CHECKED, OWN_ACCESS, stepsInOrder, UNNAMED, whatManagersSee, workflowCells } from './approvals';
import type { ApprovedWorkflow, Cell } from './approvals';
import type { AtNode, Decision } from './decisions';
import { base64url, canonical, digest, versionDigest } from './signed';
import V from './signed/vectors.json';

const at = (node: string, state: AtNode['state'], decisions: Decision[] = []): AtNode => ({ node, state, decisions });
const version = (nodes: AtNode[], change: { study_version: never }) => ({ version: 1, digest: V.version_digest, nodes, ...change });

// A node key made for the test, so the test can sign any decision a node could make.
async function nodeKeys(names: string[]) {
  const pair = (await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify'])) as CryptoKeyPair;
  const spki = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.exportKey('spki', pair.publicKey))));
  const list = { list: { nodes: names.map((node) => ({ node, signing_key: spki })) } };
  const sign = async (node: string, change: Record<string, unknown> = {}): Promise<Decision> => {
    const decision = { ...V.decisions[0].decision, node, ...change };
    return { decision, signature: base64url(new Uint8Array(await crypto.subtle.sign('Ed25519', pair.privateKey, canonical(decision)))) };
  };
  return { list, sign };
}

const twoNodes = { ...V.version, nodes: [{ ...V.version.nodes[0], node: 'node-a' }, { ...V.version.nodes[0], node: 'node-b', datasets: ['node-b-exomes'] }] };
const stored = (nodes: AtNode[]) => version(nodes, { study_version: twoNodes as never });
const otherWorkflow = { ...V.workflow, edges: [...V.workflow.edges].reverse().slice(1) };

async function setup() {
  const keys = await nodeKeys(['node-a', 'node-b']);
  const studyDigest = await versionDigest(twoNodes as never);
  const own = await digest(V.workflow);
  const onWorkflow = (node: string, change: Record<string, unknown> = {}) =>
    keys.sign(node, { ...V.decisions[1].decision, node, subject_hash: own, study_digest: studyDigest, ...change });
  const list = { nodes: keys.list.list.nodes, expired: false };
  const cells = (nodes: AtNode[], asked: string | null = '2026-12-24T10:00:00Z', workflow: unknown = V.workflow, of = stored([])) =>
    workflowCells({ workflow, nodes, asked_at: asked }, of, list);
  return { keys, list, own, studyDigest, onWorkflow, cells };
}

describe('what each node decided about a workflow', () => {
  it('says waiting, approved with the day, refused with the comment, and taken back', async () => {
    const { cells, onWorkflow } = await setup();
    const yes = await onWorkflow('node-a', { at: '2027-01-03T09:00:00Z', comment: 'Fine by us' });
    const no = await onWorkflow('node-b', { action: 'refuse', comment: 'Only for cancer research' });
    const { cells: decided } = await cells([at('node-a', 'approved', [yes]), at('node-b', 'refused', [no])]);
    expect(decided.map(cellText)).toEqual(['Approved on 3 Jan 2027', 'Refused']);
    expect(decided.map((c) => c.comment)).toEqual(['Fine by us', 'Only for cancer research']);

    const back = await onWorkflow('node-a', { action: 'withdraw', at: '2027-01-04T09:00:00Z' });
    const { cells: later } = await cells([at('node-a', 'withdrawn', [yes, back]), at('node-b', 'pending')]);
    expect(later.map(cellText)).toEqual(['Approval taken back', 'Waiting for approval']);
  });

  it('says a workflow nobody asked for is not with the nodes yet', async () => {
    const { cells } = await setup();
    expect((await cells([], null)).cells.map(cellText)).toEqual(['Not sent to the nodes yet', 'Not sent to the nodes yet']);
  });

  it('never counts a decision with the signature swapped, and then shows no day and no comment', async () => {
    const { cells, onWorkflow } = await setup();
    const yes = await onWorkflow('node-a', { comment: 'Fine by us' });
    const other = await onWorkflow('node-b');
    const swapped = { ...yes, signature: other.signature };
    const { cells: shown } = await cells([at('node-a', 'approved', [swapped])]);
    expect(shown[0]).toEqual({ node: 'node-a', state: 'not verified', at: null, comment: null });
    expect(cellText(shown[0])).toBe('Not verified');
  });

  it('never counts the decision on the same workflow in another study', async () => {
    const { cells, onWorkflow } = await setup();
    const elsewhere = await onWorkflow('node-a', { study_digest: V.version_digest });
    expect((await cells([at('node-a', 'approved', [elsewhere])])).cells[0].state).toBe('not verified');
  });

  it('uses the digest of the workflow it shows, never the one the registry says', async () => {
    const { cells, onWorkflow, own } = await setup();
    // The registry keeps one workflow, and the approval of another under it.
    const forOther = await onWorkflow('node-a', { subject_hash: await digest(otherWorkflow) });
    const shown = await cells([at('node-a', 'approved', [forOther])]);
    expect(shown.digest).toBe(own);
    expect(shown.cells[0].state).toBe('not verified');
  });

  it('uses the digest of the version it shows, never the one the registry says', async () => {
    const { cells, onWorkflow } = await setup();
    const yes = await onWorkflow('node-a');
    const lying = stored([]);
    lying.digest = V.workflow_digest;
    expect((await cells([at('node-a', 'approved', [yes])], 'x', V.workflow, lying)).cells[0].state).toBe('approved');
  });

  it('checks nothing with a list of nodes past its date, and says so', async () => {
    const { keys, own, onWorkflow } = await setup();
    const yes = await onWorkflow('node-a');
    const { cells } = await workflowCells({ workflow: V.workflow, nodes: [at('node-a', 'approved', [yes])], asked_at: 'x' }, stored([]), { nodes: keys.list.list.nodes, expired: true });
    // The one that has not decided has nothing to check.
    expect(cells.map(cellText)).toEqual([NOT_CHECKED, 'Waiting for approval']);
    expect(own).toBe(V.workflow_digest);
  });

  it('says a node that left the list of nodes, and counts nothing for a workflow that cannot be signed', async () => {
    const { list, onWorkflow } = await setup();
    const yes = await onWorkflow('node-a');
    const onlyB = { nodes: list.nodes.filter((n) => n.node === 'node-b'), expired: false };
    const { cells } = await workflowCells({ workflow: V.workflow, nodes: [at('node-a', 'approved', [yes])], asked_at: 'x' }, stored([]), onlyB);
    expect(cellText(cells[0])).toBe('Not in the list of nodes');
    const broken = await workflowCells({ workflow: { value: 0.5 }, nodes: [], asked_at: 'x' }, stored([]), list);
    expect(broken).toEqual({ digest: null, cells: [expect.objectContaining({ state: 'not verified' }), expect.objectContaining({ state: 'not verified' })] });
  });
});

describe('access to data', () => {
  const list = { nodes: [{ node: 'node-a', datasets: [{ id: 'node-a-reads', title: 'Synthetic reads of node A' }] }, { node: 'node-b', datasets: [] }] };
  const cell = (node: string, state: Cell['state'], comment: string | null = null): Cell => ({ node, state, at: null, comment });
  const rows = (nodes: Cell[], change: Partial<Parameters<typeof accessRows>[0]> = {}) =>
    accessRows({ version: { version: 1, study_version: twoNodes }, nodes, endsAt: '2027-06-30T23:59:59Z', list, acceptedAt: '2027-01-03T10:00:00Z', proposer: true, ...change });

  it('says asked on the day the person accepted, approved until the end, and refused with the comment', () => {
    expect(rows([cell('node-a', 'pending'), cell('node-b', 'approved')]).map((r) => [r.title, r.state, r.note])).toEqual([
      ['Synthetic reads of node A', 'Asked on 3 Jan 2027', null],
      ['node-b-exomes', 'Approved until 30 Jun 2027', null],
    ]);
    const refused = rows([cell('node-a', 'refused', 'Only for cancer research'), cell('node-b', 'pending')], { acceptedAt: null });
    expect(refused.map((r) => [r.state, r.comment])).toEqual([
      ['Refused', 'Only for cancer research'],
      ['Not asked yet. node-b asks when you sign version 1.', null],
    ]);
  });

  it('says that no node was asked for someone in no version yet, whatever the nodes decided for the others', () => {
    expect(rows([cell('node-a', 'approved'), cell('node-b', 'pending')], { acceptedAt: null, goesIn: 2 }).map((r) => r.state)).toEqual([
      'Not asked yet. node-a asks when you sign version 2.',
      'Not asked yet. node-b asks when you sign version 2.',
    ]);
  });

  it('says until when the version before gives it, where that one still holds', () => {
    const held = new Map([['node-a', { version: 1, until: '2027-06-30T23:59:59Z', datasets: ['node-a-reads'] }], ['node-b', { version: 1, until: '2027-06-30T23:59:59Z', datasets: [] }]]);
    const two = { version: 2, study_version: twoNodes };
    const said = (state: Cell['state'], change = {}) => rows([cell('node-a', state), cell('node-b', 'pending')], { version: two, held, endsAt: '2027-09-30T23:59:59Z', ...change }).map((r) => [r.state, r.tone, r.note]);
    expect(said('pending')).toEqual([
      ['Approved until 30 Jun 2027', 'ok', 'With version 1. Asked on 3 Jan 2027 with version 2.'],
      // A dataset the version before did not have is only asked for.
      ['Asked on 3 Jan 2027', 'wait', null],
    ]);
    expect(said('pending', { acceptedAt: null, proposer: false })[0][2]).toBe(`${OWN_ACCESS('node-a')} With version 1. node-a asks again when you sign version 2.`);
    expect(said('refused')[0][2]).toBe('With version 1. node-a refused version 2.');
    expect(said('approved')[0]).toEqual(['Approved until 30 Sep 2027', 'ok', null]);
  });

  it('says what a refused run said about access, before what the node decided', () => {
    const refusals = [{ node: 'node-a', datasets: ['node-a-reads'], reason: 'visa_missing' as const }, { node: 'node-b', datasets: ['node-b-exomes'], reason: 'access_revoked' as const }];
    expect(rows([cell('node-a', 'approved'), cell('node-b', 'approved')], { refusals }).map((r) => r.state)).toEqual(['Your access is not approved yet', 'Your access was taken back']);
  });

  it('tells whoever did not create the study that their own access may still be waiting', () => {
    const [row] = rows([cell('node-a', 'approved')], { proposer: false });
    expect(row.state).toBe('Approved until 30 Jun 2027');
    expect(row.note).toBe(OWN_ACCESS('node-a'));
    expect(rows([cell('node-a', 'not checked')])[0].state).toBe(NOT_CHECKED);
  });

  it('ends when the study ends, also when it was ended before its date', () => {
    expect(rows([cell('node-a', 'approved')], { endsAt: '2027-02-01T00:00:00Z' })[0].state).toBe('Approved until 1 Feb 2027');
  });
});

describe('the workflows with the same name', () => {
  const item = (digest: string, day: number, name: string | null = 'Counts', withdrawn = false) => ({ stored: { digest, about: name === null ? null : { name }, added_at: `2026-12-0${day}T10:00:00Z`, withdrawn } });

  it('keep the number they had when an older one did not go to the next version of the study', () => {
    const [counts] = byName([item('b', 3), item('d', 4)], [item('a', 1, 'Counts', true), item('b', 3), item('d', 4)].map((i) => i.stored));
    expect([counts.main, ...counts.others].map((i) => [i.stored.digest, counts.versionOf(i)])).toEqual([['d', 3], ['b', 2]]);
  });

  it('are versions of one, with the newest in front, and the newest names first', () => {
    const [counts, reads] = byName([item('a', 1), item('b', 3), item('c', 2, 'Reads'), item('d', 2)]);
    expect([counts.name, reads.name]).toEqual(['Counts', 'Reads']);
    expect(counts.main.stored.digest).toBe('b');
    expect(counts.others.map((o) => [o.stored.digest, counts.versionOf(o)])).toEqual([['d', 2], ['a', 1]]);
    expect(counts.versionOf(counts.main)).toBe(3);
  });

  it('keep their numbers when one is taken back, and the newest that was not stands for them', () => {
    const [counts] = byName([item('a', 1), item('b', 2), item('c', 3, 'Counts', true)]);
    expect([counts.main.stored.digest, counts.versionOf(counts.main)]).toEqual(['b', 2]);
    expect(counts.others.map((o) => [o.stored.digest, counts.versionOf(o)])).toEqual([['c', 3], ['a', 1]]);
  });

  it('go to the end when all were taken back, and have a name of their own without one', () => {
    const named = byName([item('a', 5, 'Gone', true), item('b', 1), item('c', 2, null)]);
    expect(named.map((n) => n.name)).toEqual([UNNAMED, 'Counts', 'Gone']);
    expect(named[2].main.stored.digest).toBe('a');
  });
});

describe('what the managers read', () => {
  it('orders the steps as the nodes count them, comparing ids with <', () => {
    const step = (id: string) => ({ id, type: 'workflowNode' });
    const flow = { nodes: [step('samtools.stats-3'), step('bcftools.query-2'), step('bcftools.view-1')], edges: [{ source: 'bcftools.view-1', target: 'bcftools.query-2' }] };
    expect(stepsInOrder(flow).map((s) => s.id)).toEqual(['bcftools.view-1', 'bcftools.query-2', 'samtools.stats-3']);
    expect(stepsInOrder({ nodes: [step('a-step'), step('Z-step'), step('é-step')], edges: [] }).map((s) => s.id)).toEqual(['Z-step', 'a-step', 'é-step']);
    const fed = { nodes: [step('a'), step('b')], edges: [{ source: 'b', target: 'a' }] };
    expect(stepsInOrder(fed).map((s) => s.id)).toEqual(['b', 'a']);
  });

  it('says each tool, its build, the values of its parameters and what comes back', () => {
    const { steps, returns } = whatManagersSee(V.canvas_workflow as unknown as ApprovedWorkflow);
    expect(steps.map((s) => s.tool)).toEqual(['bcftools.view', 'bcftools.query']);
    expect(steps[0].digest).toMatch(/^sha256:b{64}$/);
    expect(steps[1].parameters).toContain('format = %CHROM\\t%POS\\t%AF\\n');
    expect(returns).toEqual([{ step: 'bcftools.query-1766432150000', output: 'out' }]);
    const flag = whatManagersSee({ nodes: [{ id: 's', type: 'workflowNode', data: { repo: 'biochef-plugins-x@sha256:1', paramValues: { quiet: { enabled: true, value: '' }, regions: { enabled: false, value: 'chr22' }, threads: { value: 2 } } } }], edges: [] });
    // A value that is not on is not used, whatever it is.
    expect(flag.steps[0].parameters).toEqual(['quiet, on', 'regions, off', 'threads, off']);
  });
});
