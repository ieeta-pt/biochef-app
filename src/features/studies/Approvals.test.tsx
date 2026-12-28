// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { versionCells, workflowCells } from '../../core/approvals';
import type { AtNode } from '../../core/decisions';
import { digest, versionDigest } from '../../core/signed';
import type { ReadList } from '../../services/siteList';
import type { StoredWorkflow } from '../../services/studies';
import { AccessCard, CellPanel, WorkflowGrid } from './Approvals';
import type { Chosen } from './Approvals';
import { at, nodeKeys, summary, V, version, view } from './fixtures';
import type { Study } from './study';

vi.mock('../../services/login/login', async (original) => ({
  ...(await original<typeof import('../../services/login/login')>()),
  session: () => ({ person: { issuer: 'https://login.test/', sub: 'b@example.org' } }),
}));

const NODES = ['node-a', 'node-b', 'node-c', 'node-d', 'node-e', 'node-f'];
const studyVersion = (names: string[]) => ({ ...V.version, nodes: names.map((node) => ({ ...V.version.nodes[0], node, datasets: [`${node}-reads`] })) });

// Workflows that differ by one parameter, so each has its own digest.
const flow = (n: number) => ({
  ...V.workflow,
  nodes: V.workflow.nodes.map((b) => (b.type === 'workflowNode' ? { ...b, data: { ...b.data, paramValues: { run: { enabled: true, value: String(n) } } } } : b)),
});

async function make({ names = ['node-a', 'node-b'], workflows = 1, perName = 1, decide }: { names?: string[]; workflows?: number; perName?: number; decide?: (sign: Awaited<ReturnType<typeof nodeKeys>>['sign'], own: string, studyDigest: string) => Promise<AtNode[]> } = {}) {
  const keys = await nodeKeys(names);
  const sv = studyVersion(names);
  const stored = version([], { study_version: sv as never });
  const studyDigest = await versionDigest(sv as never);
  const list: ReadList = { ...keys.list, list: { ...keys.list.list, nodes: keys.list.list.nodes.map((n) => ({ ...n, datasets: [{ id: `${n.node}-reads`, title: `Reads of ${n.node}` }] })) } };
  const approvals = await Promise.all(
    Array.from({ length: workflows }, async (_, i) => {
      const workflow = flow(i);
      const own = await digest(workflow);
      const nodes = decide ? await decide(keys.sign, own, studyDigest) : [];
      const w: StoredWorkflow = {
        digest: own,
        study_version: 1,
        withdrawn: false,
        workflow: workflow as never,
        about: { name: `Workflow ${Math.floor(i / perName) + 1}`, canvas: null },
        added_by: 'm-01',
        added_at: new Date(Date.UTC(2026, 11, 1, 0, i)).toISOString(),
        asked_at: '2026-12-24T10:00:00Z',
        nodes,
      };
      return { stored: w, ...(await workflowCells(w, stored, { nodes: list.list.nodes, expired: false })) };
    }),
  );
  const study = {
    summary: summary({ role: 'member' }),
    view: view([stored], { workflows: approvals.map((a) => a.stored) }),
    draft: V.draft,
    nodes: [],
    facts: {},
    approvals,
    versionCells: await versionCells(stored, { nodes: list.list.nodes, expired: false }),
  } as unknown as Study;
  return { study, stored, list, approvals, keys };
}

function Grid({ made, narrow = false }: { made: Awaited<ReturnType<typeof make>>; narrow?: boolean }) {
  const [chosen, setChosen] = useState<Chosen | null>(null);
  return (
    <>
      <WorkflowGrid study={made.study} version={made.stored} list={made.list} picked={chosen} onPick={setChosen} narrow={narrow} />
      {chosen && <CellPanel study={made.study} list={made.list} pick={chosen} onClose={() => setChosen(null)} phone={narrow} />}
    </>
  );
}

afterEach(cleanup);

describe('the grid of workflows in each node', () => {
  it('shows what each node decided, and opens beside it what is known, with the comment as text', async () => {
    const made = await make({
      decide: async (sign, own, studyDigest) => {
        const base = { ...V.decisions[1].decision, subject_hash: own, study_digest: studyDigest };
        return [
          at('node-a', 'approved', [await sign('node-a', { ...base, node: 'node-a', at: '2027-01-03T09:00:00Z' })]),
          at('node-b', 'refused', [await sign('node-b', { ...base, node: 'node-b', action: 'refuse', comment: '<b>Only</b> for cancer research' })]),
        ];
      },
    });
    render(<Grid made={made} />);
    const table = screen.getByRole('table', { name: 'Workflows in each node' });
    expect(within(table).getByText('Approved on 3 January 2027')).toBeTruthy();
    const refused = within(table).getByRole('button', { name: /node-b: Refused/ });
    fireEvent.click(refused);
    const panel = screen.getByRole('region', { name: /Refused/ });
    expect(panel.textContent).toContain('“<b>Only</b> for cancer research”');
    expect(panel.querySelector('b b, p b')).toBeNull();
    expect(refused.getAttribute('aria-pressed')).toBe('true');
    fireEvent.keyDown(panel, { key: 'Escape' });
    expect(screen.queryByRole('region', { name: /Refused/ })).toBeNull();
  });

  it('shows a decision that does not check as not verified, without its day or comment', async () => {
    const made = await make({
      decide: async (sign, own, studyDigest) => {
        const good = await sign('node-a', { ...V.decisions[1].decision, node: 'node-a', subject_hash: own, study_digest: studyDigest, comment: 'Secret note' });
        const other = await sign('node-b', { ...V.decisions[1].decision, node: 'node-b' });
        return [at('node-a', 'approved', [{ ...good, signature: other.signature }])];
      },
    });
    render(<Grid made={made} />);
    fireEvent.click(screen.getByRole('button', { name: /node-a: Not verified/ }));
    expect(screen.getByRole('region', { name: /Not verified/ }).textContent).not.toContain('Secret note');
    expect(screen.queryByText(/Approved/)).toBeNull();
  });

  it('with thirty workflows and six nodes, shows the newest version of each name, and the others on a click', async () => {
    const made = await make({ names: NODES, workflows: 30, perName: 3 });
    render(<Grid made={made} />);
    const table = screen.getByRole('table');
    expect(within(table).getAllByRole('columnheader')).toHaveLength(7);
    expect(within(table).getAllByRole('row')).toHaveLength(11);
    expect(within(table).getAllByText('version 3')).toHaveLength(10);
    fireEvent.click(within(table).getAllByRole('button', { name: '2 older versions' })[0]);
    expect(within(table).getAllByRole('row')).toHaveLength(13);
    expect(within(table).getAllByRole('cell')).toHaveLength(12 * 6);
  });

  it('on a phone is a card for each workflow, a line for each node, and what is known takes the whole screen', async () => {
    const made = await make({ names: NODES, workflows: 30, perName: 3 });
    render(<Grid made={made} narrow />);
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.getAllByRole('heading', { level: 3 })).toHaveLength(10);
    const lines = screen.getAllByRole('button', { name: /node-.: Waiting for approval/ });
    expect(lines).toHaveLength(60);
    await act(async () => fireEvent.click(lines[0]));
    const sheet = screen.getByRole('dialog');
    expect(sheet.className).toContain('fixed inset-0');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Back to the study' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('access to data', () => {
  it('says for each dataset where the request stands, and to whoever did not create the study that theirs may still wait', async () => {
    const made = await make();
    const yes = await made.keys.sign('node-a', { subject_hash: await versionDigest(made.stored.study_version as never) });
    const stored = { ...made.stored, nodes: [at('node-a', 'approved', [yes]), at('node-b', 'pending')] };
    const study = { ...made.study, versionCells: await versionCells(stored, { nodes: made.list.list.nodes, expired: false }) } as Study;
    const { rerender } = render(<AccessCard study={study} version={stored} list={made.list} />);
    expect(screen.getByText('Reads of node-a').parentElement?.textContent).toContain('Approved until 30 June 2027node-a approved the study. Your own access may still be waiting.');
    expect(screen.getByText('Reads of node-b').parentElement?.textContent).toContain('Asked on 23 December 2026');
    rerender(<AccessCard study={{ ...study, summary: summary({ role: 'proposer' }) }} version={stored} list={made.list} />);
    expect(screen.queryByText(/Your own access/)).toBeNull();
  });
});
