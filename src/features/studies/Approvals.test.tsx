// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { workflowCells } from '../../core/approvals';
import type { VersionCell } from '../../core/approvals';
import type { AtNode } from '../../core/decisions';
import { digest, versionDigest } from '../../core/signed';
import { takeForBuilder } from '../../services/forBuilder';
import { ApiError, NeedsLogin } from '../../services/http';
import type { ReadList } from '../../services/siteList';
import type { StoredWorkflow } from '../../services/studies';
import { AccessCard, ASK, CellPanel, NOT_SENT, StudyWorkflows, TAKEN_BACK } from './Approvals';
import type { Chosen } from './Approvals';
import { at, nodeKeys, summary, V, version, view } from './fixtures';
import { settle } from './settle';
import type { Study } from './study';
import { NOT_ITS_DIGEST, useWorkflowActions } from './workflowActions';

const VIEW = `sha256:${'b'.repeat(64)}`;
const svc = vi.hoisted(() => ({ asked: [] as string[], withdrawn: [] as string[], fails: null as Error | null, release: null as null | (() => void), index: true, viewGives: ['VCF'], reloads: 0, me: 'b@example.org' }));
vi.mock('../../services/login/login', async (original) => ({
  ...(await original<typeof import('../../services/login/login')>()),
  session: () => ({ person: { issuer: 'https://login.test/', sub: svc.me } }),
}));
vi.mock('../../services/studies', () => ({
  studies: {
    askWorkflow: async (_id: string, own: string) => {
      if (svc.fails) throw svc.fails;
      svc.asked.push(own);
      if (svc.release) await new Promise<void>((done) => (svc.release = done));
    },
    withdrawWorkflow: async (_id: string, own: string) => {
      if (svc.fails) throw svc.fails;
      svc.withdrawn.push(own);
    },
  },
}));
vi.mock('../../services/registry/catalog', () => {
  const tool = (name: string, types: () => string[]) => ({ name, io: { inputs: [{ name: 'in', types: ['VCF'] }], outputs: [{ name: 'out', types: types() }] }, parameters: [] });
  return {
    getTool: (name: string) => (name === 'View (BCFtools)' ? tool(name, () => svc.viewGives) : name === 'Query (BCFtools)' ? tool(name, () => ['TEXT']) : undefined),
    getAllTools: () => [],
    loadTool: async () => true,
    loadToolIndex: async () => svc.index,
    catalogueTools: () => [
      { name: 'View (BCFtools)', repo: 'biochef-plugins-bcftools.view', digest: `sha256:${'b'.repeat(64)}`, version: '1.24-bc.1' },
      { name: 'Query (BCFtools)', repo: 'biochef-plugins-bcftools.query', digest: `sha256:${'e'.repeat(64)}`, version: '1.25-bc.1' },
    ],
  };
});

const NODES = ['node-a', 'node-b', 'node-c', 'node-d', 'node-e', 'node-f'];
const studyVersion = (names: string[], types?: string[]) => ({
  ...V.version,
  nodes: names.map((node) => ({ ...V.version.nodes[0], node, datasets: [`${node}-reads`] })),
  ...(types ? { output_rules: { ...V.version.output_rules, types } } : {}),
});

// Workflows that differ by one parameter, so each has its own digest.
const flow = (n: number) => ({
  ...V.workflow,
  nodes: V.workflow.nodes.map((b) => (b.type === 'workflowNode' ? { ...b, data: { ...b.data, paramValues: { run: { enabled: true, value: String(n) } } } } : b)),
});

interface Making {
  names?: string[];
  workflows?: number;
  perName?: number;
  types?: string[];
  role?: 'member' | 'proposer';
  change?: (w: StoredWorkflow, index: number) => Partial<StoredWorkflow>;
  decide?: (sign: Awaited<ReturnType<typeof nodeKeys>>['sign'], own: string, studyDigest: string) => Promise<AtNode[]>;
}

async function make({ names = ['node-a', 'node-b'], workflows = 1, perName = 1, types, role = 'member', change = () => ({}), decide }: Making = {}) {
  const keys = await nodeKeys(names);
  const sv = studyVersion(names, types);
  const stored = version([], { study_version: sv as never });
  const studyDigest = await versionDigest(sv as never);
  const list: ReadList = { ...keys.list, list: { ...keys.list.list, nodes: keys.list.list.nodes.map((n) => ({ ...n, datasets: [{ id: `${n.node}-reads`, title: `Reads of ${n.node}` }] })) } };
  const approvals = await Promise.all(
    Array.from({ length: workflows }, async (_, i) => {
      const workflow = flow(i);
      const own = await digest(workflow);
      const plain: StoredWorkflow = {
        digest: own,
        study_version: 1,
        withdrawn: false,
        workflow: workflow as never,
        about: { name: `Workflow ${Math.floor(i / perName) + 1}`, canvas: null },
        added_by: 'm-01',
        added_at: new Date(Date.UTC(2026, 11, 1, 0, i)).toISOString(),
        asked_at: '2026-12-24T10:00:00Z',
        nodes: decide ? await decide(keys.sign, own, studyDigest) : [],
      };
      const w = { ...plain, ...change(plain, i) };
      return { stored: w, ...(await workflowCells(w, stored, { nodes: list.list.nodes, expired: false })) };
    }),
  );
  const study = {
    summary: summary({ role }),
    view: view([stored], { workflows: approvals.map((a) => a.stored) }),
    draft: V.draft,
    nodes: names.map((node): VersionCell => ({ node, state: 'approved', at: null, comment: null })),
    facts: { endsAt: '2027-06-30T23:59:59Z' },
    approvals,
  } as unknown as Study;
  return { study, stored, list, keys };
}
type Made = Awaited<ReturnType<typeof make>>;

function Page({ made, narrow }: { made: Made; narrow: boolean }) {
  const [chosen, setChosen] = useState<Chosen | null>(null);
  const actions = useWorkflowActions(made.study, made.stored, () => void (svc.reloads += 1));
  return (
    <>
      <StudyWorkflows study={made.study} version={made.stored} list={made.list} picked={chosen} onPick={setChosen} narrow={narrow} actions={actions} />
      {chosen && <CellPanel study={made.study} list={made.list} pick={chosen} onClose={() => setChosen(null)} phone={narrow} actions={actions} />}
      {actions.dialogs}
    </>
  );
}
const show = (made: Made, narrow = false) =>
  render(
    <MemoryRouter initialEntries={['/studies/x']}>
      <Routes>
        <Route path="/studies/x" element={<Page made={made} narrow={narrow} />} />
        <Route path="/build" element={<p>The builder</p>} />
        <Route path="/studies/:id/run/:digest" element={<p>The run page</p>} />
      </Routes>
    </MemoryRouter>,
  );
const inMenu = async (more: RegExp | string, item: string) => {
  fireEvent.click(screen.getByRole('button', { name: more }));
  await act(async () => fireEvent.click(await screen.findByRole('menuitem', { name: item })));
};

beforeEach(() => Object.assign(svc, { asked: [], withdrawn: [], fails: null, release: null, index: true, viewGives: ['VCF'], reloads: 0, me: 'b@example.org' }));
afterEach(() => {
  cleanup();
  sessionStorage.clear();
});

describe('the workflows in each node', () => {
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
    show(made);
    const table = screen.getByRole('table', { name: 'Workflows in each node' });
    expect(within(table).getByText('Approved on 3 Jan 2027')).toBeTruthy();
    expect(within(table).getByText('version 1, shared by Researcher A on 1 Dec 2026')).toBeTruthy();
    const refused = within(table).getByRole('button', { name: /node-b: Refused/ });
    fireEvent.click(refused);
    const panel = screen.getByRole('region', { name: /Refused/ });
    expect(panel.textContent).toContain('“<b>Only</b> for cancer research”');
    expect(panel.querySelector('b b, p b')).toBeNull();
    expect(refused.getAttribute('aria-pressed')).toBe('true');
    fireEvent.keyDown(panel, { key: 'Escape' });
    expect(screen.queryByRole('region', { name: /Refused/ })).toBeNull();
    // Only one that was refused has something to change.
    fireEvent.click(within(table).getByRole('button', { name: /node-a: Approved/ }));
    expect(screen.queryByRole('button', { name: 'Change the workflow' })).toBeNull();
    fireEvent.click(refused);
    fireEvent.click(screen.getByRole('button', { name: 'Change the workflow' }));
    expect(screen.getByText('The builder')).toBeTruthy();
  });

  it('shows a decision that does not check as not verified, without its day or comment', async () => {
    const made = await make({
      decide: async (sign, own, studyDigest) => {
        const good = await sign('node-a', { ...V.decisions[1].decision, node: 'node-a', subject_hash: own, study_digest: studyDigest, comment: 'Secret note' });
        const other = await sign('node-b', { ...V.decisions[1].decision, node: 'node-b' });
        return [at('node-a', 'approved', [{ ...good, signature: other.signature }])];
      },
    });
    show(made);
    fireEvent.click(screen.getByRole('button', { name: /node-a: Not verified/ }));
    expect(screen.getByRole('region', { name: /Not verified/ }).textContent).not.toContain('Secret note');
    expect(screen.queryByText(/Approved/)).toBeNull();
  });

  it('with thirty workflows and six nodes, shows the newest version of each name, and the others on a click', async () => {
    show(await make({ names: NODES, workflows: 30, perName: 3 }));
    const table = screen.getByRole('table');
    expect(within(table).getAllByRole('columnheader')).toHaveLength(7);
    expect(within(table).getAllByRole('row')).toHaveLength(11);
    expect(within(table).getAllByText(/^version 3,/)).toHaveLength(10);
    fireEvent.click(within(table).getAllByRole('button', { name: '2 other versions' })[0]);
    expect(within(table).getAllByRole('row')).toHaveLength(13);
    expect(within(table).getAllByRole('cell')).toHaveLength(12 * 6);
  });

  it('on a phone is a card for each workflow, a line for each node, and what is known takes the whole screen', async () => {
    show(await make({ names: NODES, workflows: 30, perName: 3 }), true);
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

  it('has the way to the builder when there is none', async () => {
    show(await make({ workflows: 0 }));
    expect(screen.getByRole('link', { name: 'builder' }).getAttribute('href')).toBe('/build');
    expect(screen.queryByText('Click a box to see what is known')).toBeNull();
  });

  it('says one was taken back, and keeps the number of the others', async () => {
    show(await make({ workflows: 2, perName: 2, change: (_w, i) => (i === 1 ? { withdrawn: true, added_by: null, asked_at: null } : {}) }));
    expect(screen.getByText('version 1, shared by Researcher A on 1 Dec 2026')).toBeTruthy();
    expect(screen.queryByText(TAKEN_BACK)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '1 other version' }));
    expect(screen.getByText('version 2, shared by someone who left the study on 1 Dec 2026')).toBeTruthy();
    expect(screen.getByText(TAKEN_BACK)).toBeTruthy();
    expect(screen.queryByRole('button', { name: ASK })).toBeNull();
  });
});

describe('what a person does with a workflow', () => {
  const notAsked: Making = { change: () => ({ asked_at: null, workflow: V.canvas_workflow as never, digest: V.canvas_workflow_digest }) };
  const openAsk = async (making: Making = notAsked) => {
    show(await make(making));
    expect(screen.getByText(NOT_SENT)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: ASK }));
    const dialog = await screen.findByRole('dialog');
    await settle();
    return dialog;
  };
  const press = async (dialog: HTMLElement) => {
    fireEvent.click(within(dialog).getByRole('button', { name: 'Ask the nodes' }));
    await settle();
  };

  it('asks the nodes to approve it, after saying what each manager reads, with the digest made here', async () => {
    svc.release = () => undefined;
    const dialog = await openAsk();
    expect(dialog.textContent).toContain('The manager of each node reads this and decides.');
    // The build of the first is the one in the catalogue, and the second has another there now.
    const [first, second] = within(dialog).getAllByRole('listitem').map((li) => li.textContent);
    expect(first).toContain(`View (BCFtools), 1.24-bc.1bcftools.view, ${VIEW.slice(0, 19)}…`);
    expect(second).toContain('Query (BCFtools)bcftools.query, ');
    expect(second).toContain('format = %CHROM');
    expect(dialog.textContent).toContain('What comes back from each node: Query (BCFtools), TEXT.');
    const button = within(dialog).getByRole('button', { name: 'Ask the nodes' });
    // Twice before the page is drawn again.
    act(() => {
      button.click();
      button.click();
    });
    await settle();
    expect(svc.asked).toEqual([V.canvas_workflow_digest]);
    await act(async () => svc.release?.());
    expect(svc.reloads).toBe(1);
  });

  it('warns before asking when the nodes would keep what it gives, or have not accepted the study yet', async () => {
    const dialog = await openAsk({ ...notAsked, types: ['NUM'] });
    expect(dialog.textContent).toContain('Query (BCFtools) can give TEXT, and this study only lets NUM leave. Its nodes would send nothing back.');
    cleanup();
    const made = await make(notAsked);
    made.study.nodes = [made.study.nodes[0], { ...made.study.nodes[1], state: 'pending' }];
    show(made);
    fireEvent.click(screen.getByRole('button', { name: ASK }));
    expect((await screen.findByRole('dialog')).textContent).toContain('node-b decides about version 1 of the study first.');
  });

  it('says the same without the catalogue, by the packages', async () => {
    svc.index = false;
    const dialog = await openAsk();
    expect(within(dialog).getAllByRole('listitem')[0].textContent).toContain('bcftools.viewbcftools.view, sha256:');
    expect(dialog.textContent).toContain('What comes back from each node: bcftools.query, out.');
  });

  it('does not ask when the registry gives the workflow the digest of another', async () => {
    const dialog = await openAsk({ change: () => ({ asked_at: null, workflow: V.canvas_workflow as never, digest: V.workflow_digest }) });
    await press(dialog);
    expect(svc.asked).toEqual([]);
    expect(within(dialog).getByRole('alert').textContent).toBe(NOT_ITS_DIGEST);
  });

  it('says why it did not go, keeps the dialog to try again, and signs in again when the session ended', async () => {
    svc.fails = new ApiError('You are offline.');
    const dialog = await openAsk();
    await press(dialog);
    expect(within(dialog).getByRole('alert').textContent).toBe('You are offline.');
    expect(within(dialog).queryByRole('button', { name: 'Sign in again' })).toBeNull();
    svc.fails = new NeedsLogin();
    await press(dialog);
    expect(within(dialog).getByRole('button', { name: 'Sign in again' })).toBeTruthy();
    expect(svc.reloads).toBe(0);
  });

  it('offers to ask only for one not asked yet, only to whoever is in the version, and only until the study ends', async () => {
    show(await make());
    expect(screen.queryByRole('button', { name: ASK })).toBeNull();
    cleanup();
    svc.me = 'c@example.org';
    show(await make(notAsked));
    expect(screen.getByText(NOT_SENT)).toBeTruthy();
    expect(screen.queryByRole('button', { name: ASK })).toBeNull();
    cleanup();
    svc.me = 'b@example.org';
    const made = await make(notAsked);
    made.study.facts = { ...made.study.facts, endsAt: '2026-12-02T00:00:00Z' };
    show(made);
    expect(screen.getByText(NOT_SENT)).toBeTruthy();
    expect(screen.queryByRole('button', { name: ASK })).toBeNull();
  });

  it('runs one that a node approved from its page, in the table and on a phone, and not after the study ends', async () => {
    const approving = (who: string[]) => ({
      decide: async (sign: Made['keys']['sign'], own: string, studyDigest: string) => {
        const base = { ...V.decisions[1].decision, subject_hash: own, study_digest: studyDigest };
        return Promise.all(who.map(async (node) => at(node, 'approved', [await sign(node, { ...base, node })])));
      },
    });
    show(await make(approving([])));
    expect(screen.queryByRole('link', { name: /^Run / })).toBeNull();
    cleanup();
    const made = await make(approving(['node-b']));
    show(made, true);
    const link = screen.getByRole('link', { name: 'Run Workflow 1, version 1' });
    expect(link.getAttribute('href')).toBe(`/studies/${encodeURIComponent(made.study.summary.study_id)}/run/${encodeURIComponent(made.study.approvals![0].stored.digest)}`);
    cleanup();
    show(made);
    fireEvent.click(screen.getByRole('link', { name: 'Run Workflow 1, version 1' }));
    expect(screen.getByText('The run page')).toBeTruthy();
    cleanup();
    made.study.facts = { ...made.study.facts, endsAt: '2026-12-02T00:00:00Z' };
    show(made);
    expect(screen.queryByRole('link', { name: /^Run / })).toBeNull();
  });

  it('opens it in the builder with its drawing and the workflow the nodes see', async () => {
    show(await make({ change: () => ({ about: { name: 'Allele frequency', canvas: V.canvas_file }, workflow: V.canvas_workflow as never, digest: 'sha256:a' }) }));
    await inMenu('More for Allele frequency, version 1', 'Open in the builder');
    expect(screen.getByText('The builder')).toBeTruthy();
    expect(takeForBuilder()).toEqual({ name: 'Allele frequency', drawing: V.canvas_file, workflow: V.canvas_workflow, digest: 'sha256:a' });
  });

  it('takes it back only when they shared it or created the study, after a question', async () => {
    show(await make());
    fireEvent.click(screen.getByRole('button', { name: /^More for/ }));
    await screen.findByRole('menuitem', { name: 'Open in the builder' });
    expect(screen.queryByRole('menuitem', { name: 'Take it back' })).toBeNull();
    cleanup();
    for (const making of [{ role: 'proposer' }, { change: () => ({ added_by: 'm-02' }) }] as Making[]) {
      Object.assign(svc, { withdrawn: [], reloads: 0 });
      show(await make(making));
      await inMenu(/^More for/, 'Take it back');
      const dialog = await screen.findByRole('dialog', { name: 'Take back “Workflow 1”?' });
      expect(dialog.textContent).toContain('You can’t undo it.');
      expect(svc.withdrawn).toEqual([]);
      await act(async () => fireEvent.click(within(dialog).getByRole('button', { name: 'Take it back' })));
      expect(svc.withdrawn).toHaveLength(1);
      expect(svc.reloads).toBe(1);
      cleanup();
    }
  });
});

describe('access to data', () => {
  it('says for each dataset where the request stands, and to whoever did not create the study that theirs may still wait', async () => {
    const made = await make();
    const nodes = [{ node: 'node-a', state: 'approved' as const, at: null, comment: null }, { node: 'node-b', state: 'pending' as const, at: null, comment: null }];
    const study = { ...made.study, nodes };
    const { rerender } = render(<AccessCard study={study} version={made.stored} list={made.list} />);
    expect(screen.getByText('Reads of node-a').parentElement?.textContent).toContain('Approved until 30 Jun 2027node-a approved the study. Your own access may still be waiting.');
    expect(screen.getByText('Reads of node-b').parentElement?.textContent).toContain('Asked on 23 Dec 2026');
    rerender(<AccessCard study={{ ...study, summary: summary({ role: 'proposer' }) }} version={made.stored} list={made.list} />);
    expect(screen.queryByText(/Your own access/)).toBeNull();
  });
});
