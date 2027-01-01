// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Cell } from '../../core/approvals';
import { takeForBuilder } from '../../services/forBuilder';
import type { StoredWorkflow } from '../../services/studies';
import { realList, summary, V, version, view } from './fixtures';
import { settle } from './settle';
import type { Study } from './study';
import { WorkflowVersions } from './WorkflowVersions';

vi.mock('../../services/login/login', async (original) => ({
  ...(await original<typeof import('../../services/login/login')>()),
  session: () => ({ person: { issuer: 'https://login.test/', sub: 'b@example.org' } }),
}));
vi.mock('../../services/registry/catalog', () => {
  const tool = (name: string) => ({ name, io: { inputs: [{ name: 'in', types: ['VCF'] }], outputs: [{ name: 'out', types: ['VCF'] }] }, parameters: [] });
  const tools = [{ name: 'View (BCFtools)', repo: 'biochef-plugins-bcftools.view', digest: `sha256:${'c'.repeat(64)}`, version: '1.24-bc.1' }];
  return { getTool: (name: string) => tool(name), getAllTools: () => [], loadTool: async () => true, loadToolIndex: async () => true, catalogueTools: () => tools };
});

const NODES = ['Node A', 'Node B', 'Node C'];
const list = () => ({ ...realList(), list: { ...realList().list, nodes: NODES.map((node) => ({ ...realList().list.nodes[0], node })) } });
const flow = (include: string, built: string) => ({
  nodes: [
    { id: 'input-1', type: 'inputWorkflowNode' },
    { id: 'output-view-1-out', type: 'outputWorkflowNode' },
    { id: 'view-1', type: 'workflowNode', data: { repo: `biochef-plugins-bcftools.view@sha256:${built.repeat(64)}`, paramValues: { include: { enabled: true, value: include } } } },
  ],
  edges: [{ source: 'input-1', sourceHandle: 'out', target: 'view-1', targetHandle: 'in' }, { source: 'view-1', sourceHandle: 'out', target: 'output-view-1-out' }],
});
const drawing = (built: string, number: string) => ({ nodes: [{ id: 'view-1', data: { repo: `biochef-plugins-bcftools.view@sha256:${built.repeat(64)}`, version: number } }] });
const stored = (digest: string, day: number, change: Partial<StoredWorkflow> = {}): StoredWorkflow =>
  ({ digest, study_version: 1, withdrawn: false, workflow: flow('A', 'b'), about: { name: 'Counts', canvas: null }, added_by: 'm-01', added_at: `2026-12-${day}T10:00:00Z`, asked_at: '2026-12-24T10:00:00Z', nodes: [], ...change }) as unknown as StoredWorkflow;
const at = (...states: Cell['state'][]): Cell[] => states.map((state, i) => ({ node: NODES[i], state, at: null, comment: null }));

function show(workflows: [StoredWorkflow, Cell[] | null][], change: Partial<Study> = {}) {
  const study = {
    summary: summary(),
    view: view([version([])], { workflows: workflows.map(([w]) => w) }),
    draft: V.draft,
    nodes: NODES.map((node) => ({ node, state: 'approved', at: null, comment: null })),
    held: new Map(),
    mineHeld: new Map(),
    facts: { endsAt: '2027-06-30T23:59:59Z' },
    approvals: workflows.flatMap(([w, cells]) => (cells ? [{ stored: w, digest: w.digest, cells }] : [])),
    ...change,
  } as unknown as Study;
  return render(
    <MemoryRouter initialEntries={['/studies/x/members']}>
      <Routes>
        <Route path="/studies/:id/*" element={<WorkflowVersions study={study} version={version([])} list={list()} reload={() => undefined} />} />
        <Route path="/build" element={<p>The builder</p>} />
        <Route path="/studies/:id/run/:digest" element={<p>The run page</p>} />
      </Routes>
    </MemoryRouter>,
  );
}
const rows = () => within(screen.getByRole('list', { name: /^Versions of/ })).getAllByRole('listitem').map((li) => li.querySelector('div > span')!.textContent);
const tick = (n: number) => screen.getByRole('checkbox', { name: `Compare version ${n}` }) as HTMLInputElement;
const table = () => within(screen.getByRole('table')).getAllByRole('row').map((r) => [...r.children].map((c) => c.textContent));

afterEach(() => {
  cleanup();
  sessionStorage.clear();
});

describe('the versions of each workflow', () => {
  const three = (): [StoredWorkflow, Cell[] | null][] => [
    [stored('sha256:1', 1, { withdrawn: true }), null],
    [stored('sha256:2', 11, { about: { name: 'Counts', canvas: drawing('b', '1.10-bc.2') } }), at('approved', 'approved', 'approved')],
    [stored('sha256:3', 17, { workflow: flow('B', 'c') as never }), at('approved', 'pending', 'refused')],
  ];

  it('say where each is approved, and the one that runs in the most nodes has the button that runs it', async () => {
    show(three());
    await settle();
    expect(rows()).toEqual(['ACNode B hasn’t approved it yet. Node C refused it'.replace('AC', 'A'), 'ABCStill approved, so it runs without asking again', 'Taken back']);
    expect(screen.getByRole('link', { name: 'Run version 2' }).getAttribute('href')).toBe(`/studies/${encodeURIComponent(V.study_id)}/run/sha256%3A2`);
    expect(screen.getAllByRole('button', { name: /^Open version/ }).map((b) => b.getAttribute('aria-label'))).toEqual(['Open version 3 in the builder', 'Open version 1 in the builder']);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Open version 3 in the builder' })));
    expect(takeForBuilder()).toMatchObject({ name: 'Counts', digest: 'sha256:3', study: { version: 3, next: 4 } });
  });

  it('compare the two newest, with the versions of the tools and the values that changed', async () => {
    show(three());
    await settle();
    expect([tick(3).checked, tick(2).checked, tick(1).checked]).toEqual([true, true, false]);
    expect(screen.getByRole('heading', { name: 'What changed from 2 to 3' })).toBeTruthy();
    expect(table()).toEqual([
      ['Part', 'Version 2', 'Version 3'],
      ['View (BCFtools), tool version', '1.10-bc.2', '1.24-bc.1'],
      ['View (BCFtools), include', 'A', 'B'],
      ['Blocks and connections', '2 blocks, 1 connection', 'The same'],
    ]);
  });

  it('compare any two: a third takes the place of the one ticked first, and with one there is nothing to compare', async () => {
    show(three());
    await settle();
    fireEvent.click(tick(1));
    await settle();
    expect([tick(3).checked, tick(2).checked, tick(1).checked]).toEqual([false, true, true]);
    expect(screen.getByRole('heading', { name: 'What changed from 1 to 2' })).toBeTruthy();
    fireEvent.click(tick(1));
    await settle();
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.getByText('Tick two versions to see what changed between them.')).toBeTruthy();
    cleanup();
    show([[stored('sha256:1', 1), at('pending', 'pending', 'pending')]]);
    await settle();
    expect(screen.getByText('It has one version so far, so there is nothing to compare')).toBeTruthy();
    expect(tick(1).disabled).toBe(true);
    expect(screen.queryByRole('link', { name: /^Run/ })).toBeNull();
  });

  it('are of the workflow chosen, in buttons while they fit and in a list when they do not', async () => {
    const other = (i: number, name: string): [StoredWorkflow, Cell[]] => [stored(`sha256:x${i}`, 2 + i, { about: { name, canvas: null }, asked_at: null }), at('not sent', 'not sent', 'not sent')];
    show([...three(), other(1, 'Reads')]);
    await settle();
    await act(async () => fireEvent.click(screen.getByRole('radio', { name: 'Reads' })));
    expect(rows()).toEqual(['Not sent to the nodes yet']);
    cleanup();
    show([...three(), ...Array.from({ length: 5 }, (_, i) => other(i, `Another workflow ${i}`))]);
    await settle();
    fireEvent.change(screen.getByRole('combobox', { name: 'Which workflow' }), { target: { value: 'Another workflow 3' } });
    await settle();
    expect(screen.getByRole('list', { name: 'Versions of Another workflow 3' })).toBeTruthy();
  });

  it('open on a workflow that has something to compare, and say which nodes were not asked again', async () => {
    const alone = stored('sha256:9', 23, { about: { name: 'Reads', canvas: null } });
    show([[alone, at('pending', 'pending', 'pending')], [stored('sha256:1', 1), at('approved', 'not sent', 'approved')], [stored('sha256:2', 2), at('approved', 'approved', 'approved')]]);
    await settle();
    expect(screen.getAllByRole('radio').map((r) => [r.textContent, r.getAttribute('aria-checked')])).toEqual([['Reads', 'false'], ['Counts', 'true']]);
    expect(rows()).toEqual(['ABCApproved in every node', 'ACNode B was not asked again']);
  });

  it('say that one not asked about again was replaced, and show nothing for a study without workflows', async () => {
    show([[stored('sha256:1', 1, { asked_at: null }), at('not sent', 'not sent', 'not sent')], [stored('sha256:2', 2), at('approved', 'approved', 'withdrawn')]]);
    await settle();
    expect(rows()).toEqual(['ABNode C took back its approval', 'Replaced by version 2']);
    cleanup();
    show([[stored('sha256:1', 1), at('approved', 'approved', 'superseded')], [stored('sha256:2', 2), at('approved', 'approved', 'approved')]]);
    await settle();
    expect(rows()).toEqual(['ABCApproved in every node', 'ABNode C approved a newer version instead']);
    cleanup();
    show([]);
    await settle();
    expect(screen.queryByRole('heading', { name: 'Versions of each workflow' })).toBeNull();
  });
});
