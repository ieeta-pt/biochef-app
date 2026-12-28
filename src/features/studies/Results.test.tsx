// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { Decrypter, Encrypter, generateX25519Identity, identityToRecipient } from 'age-encryption';
import { createTar } from 'nanotar';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Withheld } from '../../core/partial';
import type { Job, Task } from '../../core/runs';
import { base64url, canonical, sha256 } from '../../core/signed';
import type { ReadList } from '../../services/siteList';
import { realList } from './fixtures';
import { Results } from './Results';
import type { Study } from './study';

const svc = vi.hoisted(() => ({ partials: new Map<string, unknown[]>(), identity: '', builder: [] as unknown[] }));
vi.mock('../../services/results', () => ({ readPartials: async (id: string) => svc.partials.get(id) ?? [] }));
vi.mock('../../services/keys', () => ({
  openResult: async (bytes: Uint8Array) => {
    const d = new Decrypter();
    d.addIdentity(svc.identity);
    return d.decrypt(bytes);
  },
}));
vi.mock('../../services/login/login', async (original) => ({
  ...(await original<typeof import('../../services/login/login')>()),
  session: () => ({ person: { issuer: 'https://login.test/', sub: 'a@example.org' } }),
}));
vi.mock('../../services/forBuilder', () => ({ sendToBuilder: (what: unknown) => svc.builder.push(what) }));

const STUDY_DIGEST = 'sha256:5652c10aa78bcba7619895265a06b311408289265514eca0546ae62c0da3e087';
const reads = (n: number) => `Total reads          : ${n}\nMax read length      : 100\n`;
const step = (id: string, output = 'out') => `${id}-${output}`;

const workflow = (outputs = ['out']) => ({
  nodes: [
    { id: 'input-1', type: 'inputWorkflowNode', data: {} },
    { id: 'fastq-info-1', type: 'workflowNode', data: { repo: 'biochef-plugins-gto@sha256:1', paramValues: {} } },
    ...outputs.map((_, i) => ({ id: `output-${i + 1}`, type: 'outputWorkflowNode', data: {} })),
  ],
  edges: [
    { source: 'input-1', sourceHandle: 'out', target: 'fastq-info-1', targetHandle: 'in' },
    ...outputs.map((output, i) => ({ source: 'fastq-info-1', sourceHandle: output, target: `output-${i + 1}`, targetHandle: 'in' })),
  ],
});
const drawing = (join: boolean) => ({
  nodes: [{ id: 'fastq-info-1', type: 'workflowNode', data: { label: 'Fastq Info (GTO)' } }],
  edges: [],
  ...(join ? { combine: [{ id: 'join-1', kind: 'sum', position: { x: 0, y: 0 }, from: { node: 'fastq-info-1', output: 'out' } }] } : {}),
});

let pair: CryptoKeyPair;
let list: ReadList;
let ids = 0;

beforeAll(async () => {
  pair = (await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify'])) as CryptoKeyPair;
  const spki = new Uint8Array(await crypto.subtle.exportKey('spki', pair.publicKey));
  const base = realList().list;
  list = { list: { ...base, nodes: ['Node A', 'Node B', 'Node C'].map((node) => ({ ...base.nodes[0], node, signing_key: btoa(String.fromCharCode(...spki)) })) }, expired: false };
  svc.identity = await generateX25519Identity();
});
afterEach(() => {
  cleanup();
  localStorage.clear();
});

const task = (node: string, state: string, more: Partial<Task> = {}): Task => ({ node, state, attempt: 1, ...more });
function job(at: string, tasks: Task[], digest = 'sha256:w'): Job {
  ids += 1;
  return { job_id: `j${ids}`, request_id: `request-${ids}`, state: 'complete', study_id: 's1', study_version: 1, submitted_at: at, submitted_by: 'a', workflow_digest: digest, tasks };
}

const b64 = (bytes: Uint8Array) => btoa(Array.from(bytes, (c) => String.fromCharCode(c)).join(''));

// What a node sends: its files in a tar, for this browser's key, with a statement it signs.
async function send(from: Job, node: string, files: { name: string; data: string }[], change: { withheld?: Withheld | null; digest?: string } = {}) {
  const held = 'withheld' in change;
  const e = new Encrypter();
  e.addRecipient(await identityToRecipient(svc.identity));
  const sealed = held ? null : await e.encrypt(createTar(files));
  const subject = held ? [] : await Promise.all(files.map(async (f) => ({ name: f.name, digest: { sha256: (await sha256(new TextEncoder().encode(f.data))).slice(7) } })));
  const predicate = {
    request_id: from.request_id,
    attempt: 1,
    study_id: 's1',
    study_version: 1,
    study_digest: STUDY_DIGEST,
    workflow_digest: from.workflow_digest,
    node,
    decision: held ? 'withheld' : 'released',
    ciphertext_digest: sealed ? (change.digest ?? (await sha256(sealed as Uint8Array<ArrayBuffer>))) : null,
    ...(held && change.withheld ? { withheld_because: change.withheld } : {}),
  };
  const statement = { _type: 'https://in-toto.io/Statement/v1', subject, predicateType: 'https://biochef.app/partial/v1', predicate };
  const signature = base64url(new Uint8Array(await crypto.subtle.sign('Ed25519', pair.privateKey, canonical(statement))));
  svc.partials.set(from.job_id, [...(svc.partials.get(from.job_id) ?? []), { node, attempt: 1, statement, signature, ciphertext: sealed ? b64(sealed) : null }]);
}

function studyWith(jobs: Job[], { outputs = ['out'], join = true } = {}): Study {
  const stored = { digest: 'sha256:w', study_version: 1, withdrawn: false, workflow: workflow(outputs), about: { name: 'Count reads', canvas: drawing(join) }, added_by: 'a', added_at: '2026-12-01T00:00:00Z', asked_at: '2026-12-01T00:00:00Z', nodes: [] };
  return {
    summary: { study_id: 's1' },
    view: { versions: [{ version: 1, digest: STUDY_DIGEST }], workflows: [stored] },
    runs: { jobs, latest: new Map(), checks: new Map() },
    facts: { proposerName: 'Ana' },
  } as unknown as Study;
}

const show = (study: Study, narrow = false) =>
  render(
    <MemoryRouter>
      <Results study={study} list={list} narrow={narrow} />
    </MemoryRouter>,
  );

describe('the results of a study', () => {
  it('opens what two nodes sent, adds it up, says where it came from and until when it stays, and marks the run as seen', async () => {
    const run = job('2026-12-01T10:00:00Z', [task('Node A', 'partial_delivered'), task('Node B', 'partial_delivered')]);
    await send(run, 'Node A', [{ name: step('fastq-info-1'), data: reads(40) }]);
    await send(run, 'Node B', [{ name: step('fastq-info-1'), data: reads(25) }]);
    show(studyWith([run]));
    const joined = await screen.findByRole('region', { name: 'Fastq Info (GTO)' });
    expect(within(joined).getByRole('row', { name: /Total reads/ }).textContent).toBe('Total reads402565');
    // Each node's column, A and B as joining names them, has the colour of the node, as in its mark.
    expect(within(joined).getAllByRole('columnheader').map((h) => h.textContent?.trim())).toEqual(['Name', 'A', 'B', 'All']);
    expect(within(joined).getAllByRole('columnheader').find((h) => h.textContent?.trim() === 'A')!.querySelector('.bg-vcf-line')).toBeTruthy();
    expect(within(joined).getAllByRole('columnheader').find((h) => h.textContent?.trim() === 'B')!.querySelector('.bg-seq-line')).toBeTruthy();
    expect(within(joined).getAllByRole('columnheader').find((h) => h.textContent?.trim() === 'All')!.querySelector('[class*="-line"]')).toBeNull();
    expect(screen.getByText('Run on 1 Dec in Node A and Node B. Opened with your key in this browser.')).toBeTruthy();
    expect(screen.getByText('Each node sent its own table. Your editor added them up.')).toBeTruthy();
    expect(screen.getByText(/Node A and Node B's results stay here until 31 December/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Count reads, version 1/ }).textContent).toContain('Ready');
    expect(JSON.parse(localStorage.getItem('biochef.results.opened.a@example.org') ?? '[]')).toEqual([run.job_id]);
  });

  it('takes a node whose result comes after the page read the run, without breaking or saying it is gone', async () => {
    const one = job('2026-12-01T10:00:00Z', [task('Node A', 'partial_delivered'), task('Node B', 'barrier_1')]);
    await send(one, 'Node A', [{ name: step('fastq-info-1'), data: reads(40) }]);
    const view = show(studyWith([one]));
    expect(await screen.findByText('Node B has not answered.')).toBeTruthy();
    // The next read of the study: Node B released its result in the same run.
    await send(one, 'Node B', [{ name: step('fastq-info-1'), data: reads(25) }]);
    const both = { ...one, tasks: [task('Node A', 'partial_delivered'), task('Node B', 'partial_delivered')] };
    view.rerender(
      <MemoryRouter>
        <Results study={studyWith([both])} list={list} narrow={false} />
      </MemoryRouter>,
    );
    expect((await screen.findByRole('row', { name: /Total reads/ })).textContent).toBe('Total reads402565');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('takes a node that ran again on its own from that run, with the date of each', async () => {
    const first = job('2026-12-01T10:00:00Z', [task('Node A', 'partial_delivered'), task('Node B', 'partial_delivered'), task('Node C', 'failed', { step: { number: 1, of: 1, since: '' } })]);
    const again = job('2026-12-03T10:00:00Z', [task('Node C', 'partial_delivered')]);
    await send(first, 'Node A', [{ name: step('fastq-info-1'), data: reads(40) }]);
    await send(first, 'Node B', [{ name: step('fastq-info-1'), data: reads(25) }]);
    await send(again, 'Node C', [{ name: step('fastq-info-1'), data: reads(10) }]);
    show(studyWith([first, again]));
    expect(await screen.findByText('Node A on 1 Dec, Node B on 1 Dec, Node C on 3 Dec. Opened with your key in this browser.')).toBeTruthy();
    expect(screen.getByRole('row', { name: /Total reads/ }).textContent).toBe('Total reads40251075');
  });

  it('does not join without a node that failed until the person leaves it out, and says so in the file', async () => {
    const run = job('2026-12-01T10:00:00Z', [task('Node A', 'partial_delivered'), task('Node B', 'partial_delivered'), task('Node C', 'failed', { step: { number: 1, of: 1, since: '' } })]);
    await send(run, 'Node A', [{ name: step('fastq-info-1'), data: reads(40) }]);
    await send(run, 'Node B', [{ name: step('fastq-info-1'), data: reads(25) }]);
    show(studyWith([run]));
    expect(await screen.findByText('Node C failed at step 1.')).toBeTruthy();
    expect(screen.queryByRole('row', { name: /Total reads/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Add up A and B only' }));
    expect(screen.getByRole('row', { name: /Total reads/ }).textContent).toBe('Total reads402565');
    expect(screen.getByText('Node C failed at step 1.')).toBeTruthy();
    expect(screen.getByText('Node C was left out.')).toBeTruthy();
  });

  it('shows nothing of a result that changed on the way, and says which node it is from', async () => {
    const run = job('2026-12-01T10:00:00Z', [task('Node A', 'partial_delivered'), task('Node B', 'partial_delivered')]);
    await send(run, 'Node A', [{ name: step('fastq-info-1'), data: reads(40) }]);
    await send(run, 'Node B', [{ name: step('fastq-info-1'), data: reads(25) }], { digest: `sha256:${'0'.repeat(64)}` });
    show(studyWith([run]));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('Node B: This result changed on the way. It was not opened.');
    expect(screen.getByText("Node B's result was not opened.")).toBeTruthy();
    expect(document.body.textContent).not.toContain('25');
    expect(screen.getByText('Run on 1 Dec in Node A. Opened with your key in this browser.')).toBeTruthy();
  });

  it('says why a node held a result back, and what to do, with a reason and without one', async () => {
    const run = job('2026-12-01T10:00:00Z', [task('Node A', 'partial_delivered'), task('Node B', 'withheld')]);
    await send(run, 'Node A', [{ name: step('fastq-info-1'), data: reads(40) }]);
    await send(run, 'Node B', [], { withheld: 'manager' });
    show(studyWith([run]));
    expect(await screen.findByText('Held back by Node B')).toBeTruthy();
    expect(screen.getByText("The node's manager did not let it leave.")).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Copy what happened' })).toBeTruthy();
    cleanup();

    const silent = job('2026-12-02T10:00:00Z', [task('Node B', 'withheld')]);
    await send(silent, 'Node B', [], { withheld: null });
    show(studyWith([silent]));
    expect(await screen.findByText('Node B did not say why.')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Count reads, version 1/ }).textContent).toContain('Held back by Node B');
  });

  it('opens the workflow in the builder when the study does not let what it gives leave', async () => {
    const run = job('2026-12-01T10:00:00Z', [task('Node B', 'withheld')]);
    await send(run, 'Node B', [], { withheld: 'output_rules' });
    show(studyWith([run]));
    fireEvent.click(await screen.findByRole('button', { name: 'Change the workflow' }));
    expect(svc.builder).toEqual([expect.objectContaining({ name: 'Count reads', digest: 'sha256:w' })]);
  });

  it('offers to run again a node whose file changed, until the study ends', async () => {
    const run = job('2026-12-01T10:00:00Z', [task('Node B', 'withheld')]);
    await send(run, 'Node B', [], { withheld: 'unreadable' });
    show(studyWith([run]));
    expect(await screen.findByRole('link', { name: 'Run again in Node B' })).toBeTruthy();
    cleanup();
    const over = studyWith([run]);
    show({ ...over, facts: { ...over.facts, endsAt: '2026-12-02T00:00:00Z' } });
    expect(await screen.findByText('A file changed before it could leave.')).toBeTruthy();
    expect(screen.queryByRole('link', { name: /Run again/ })).toBeNull();
  });

  it('says when some of the results did not leave a node', async () => {
    const run = job('2026-12-01T10:00:00Z', [task('Node A', 'partial_delivered'), task('Node B', 'partial_delivered')]);
    await send(run, 'Node A', [{ name: step('fastq-info-1'), data: reads(40) }, { name: step('fastq-info-1', 'stats'), data: 'a\t1\n' }]);
    await send(run, 'Node B', [{ name: step('fastq-info-1'), data: reads(25) }]);
    show(studyWith([run], { outputs: ['out', 'stats'] }));
    expect(await screen.findByText('1 of 2 results did not leave Node B.')).toBeTruthy();
    expect(screen.getByText('Fastq Info (GTO), stats did not leave Node B.')).toBeTruthy();
  });

  it('keeps in this browser what the person chose under How it joins, for that result', async () => {
    const run = job('2026-12-01T10:00:00Z', [task('Node A', 'partial_delivered'), task('Node B', 'partial_delivered')]);
    await send(run, 'Node A', [{ name: step('fastq-info-1'), data: reads(40) }]);
    await send(run, 'Node B', [{ name: step('fastq-info-1'), data: reads(25) }]);
    show(studyWith([run]));
    fireEvent.click(await screen.findByRole('button', { name: 'How it joins' }));
    fireEvent.change(screen.getByRole('combobox', { name: 'Value' }), { target: { value: 'out' } });
    expect(JSON.parse(localStorage.getItem('biochef.results.join.sha256:w.fastq-info-1-out')!)).toEqual({ columns: { Value: 'out' } });
    expect(screen.getByText(/has no column of numbers to join/)).toBeTruthy();
  });

  it('sends the person to How it joins when the rows do not go together', async () => {
    const run = job('2026-12-01T10:00:00Z', [task('Node A', 'partial_delivered'), task('Node B', 'partial_delivered')]);
    await send(run, 'Node A', [{ name: step('fastq-info-1'), data: 'chr1\t10\nchr1\t20\n' }]);
    await send(run, 'Node B', [{ name: step('fastq-info-1'), data: 'chr1\t5\n' }]);
    show(studyWith([run]));
    expect(await screen.findByText(/Choose under How it joins what names the rows\.$/)).toBeTruthy();
  });

  it('shows each node in its own tab when the workflow has no block that joins', async () => {
    const run = job('2026-12-01T10:00:00Z', [task('Node A', 'partial_delivered'), task('Node B', 'partial_delivered')]);
    await send(run, 'Node A', [{ name: step('fastq-info-1'), data: reads(40) }]);
    await send(run, 'Node B', [{ name: step('fastq-info-1'), data: reads(25) }]);
    show(studyWith([run], { join: false }));
    expect(await screen.findByRole('tab', { name: 'Node A' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Node B' })).toBeTruthy();
    expect(screen.getByText('Each node sent its own result.')).toBeTruthy();
  });

  it('on a phone lists the results first, and opens one on the whole screen with a way back', async () => {
    const run = job('2026-12-01T10:00:00Z', [task('Node A', 'partial_delivered'), task('Node B', 'partial_delivered')]);
    await send(run, 'Node A', [{ name: step('fastq-info-1'), data: reads(40) }]);
    await send(run, 'Node B', [{ name: step('fastq-info-1'), data: reads(25) }]);
    show(studyWith([run]), true);
    expect(screen.queryByRole('region', { name: 'Count reads, version 1' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Count reads, version 1/ }));
    expect(await screen.findByRole('row', { name: /Total reads/ })).toBeTruthy();
    expect(screen.getByRole('radiogroup', { name: 'Show it as' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Back to the results' }));
    expect(screen.queryByRole('region', { name: 'Count reads, version 1' })).toBeNull();
  });

  it('says there is nothing yet, and that the runs did not come when the coordinator did not answer', () => {
    show(studyWith([]));
    expect(screen.getByText('No results yet. What the workflows send back from the nodes comes here.')).toBeTruthy();
    cleanup();
    show({ ...studyWith([]), runs: null });
    expect(screen.getByText(/The runs did not come/)).toBeTruthy();
  });
});
