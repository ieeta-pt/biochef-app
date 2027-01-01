// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation, useParams } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AtNode } from '../../core/decisions';
import { digest, keysNonce, versionDigest } from '../../core/signed';
import { fromFile } from '../../core/workflow/file';
import type { WorkflowFile } from '../../core/workflow/file';
import type { KeptWorkflow } from '../../core/workflow/library';
import { formOf, oneWorkflow } from '../../core/workflow/studyForm';
import { NeedsLogin } from '../../services/http';
import type { ReadList } from '../../services/siteList';
import { workflowRules } from '../../services/workflowRules';
import type { StoredWorkflow, StudySummary, StudyView } from '../../services/studies';
import { at, nodeKeys, summary, twoVersions, V, version, view } from './fixtures';
import RunPage from './RunPage';
import { settle } from './settle';

const BCF = { view: `sha256:${'b'.repeat(64)}`, query: `sha256:${'d'.repeat(64)}` };
const svc = vi.hoisted(() => ({
  summary: null as unknown as StudySummary,
  others: [] as StudySummary[],
  kept: [] as KeptWorkflow[],
  view: null as unknown as StudyView,
  list: null as unknown as ReadList,
  sites: [] as { node: string; status: string }[] | null,
  nonce: '' as string | null,
  viewFails: null as Error | null,
  added: [] as { ask?: boolean; about?: { name: string } }[],
  draft: null as WorkflowFile | null,
  gives: ['TEXT'],
  // What LS Login brings back to the page.
  back: null as { then: { kind: string; block?: string | null } } | null,
  // The study of the run that comes back from being sent.
  sentTo: 'a-study',
  plans: [] as unknown[],
  unsent: [] as { key: string; nodes: string[]; digest: string }[],
  agained: [] as string[],
  release: null as null | (() => void),
  hang: false,
  last: null as Record<string, Record<string, string>> | null,
}));
vi.mock('../../services/submitJob', () => ({
  comeBack: async () => null,
  lastInputs: async () => svc.last,
  unsentOf: async () => svc.unsent,
  forgetUnsent: async (u: { key: string }) => void (svc.unsent = svc.unsent.filter((x) => x.key !== u.key)),
  sendAgain: async (u: { key: string; nodes: string[] }) => {
    svc.agained.push(u.key);
    svc.unsent = [];
    return { jobId: 'job-1', studyId: svc.sentTo, nodes: u.nodes };
  },
  startSend: (plan: { nodes: { node: string }[] }) => {
    svc.plans.push(plan);
    return new Promise((resolve) => {
      svc.release = () => resolve({ jobId: 'job-1', studyId: svc.sentTo, nodes: plan.nodes.map((n) => n.node) });
    });
  },
}));
vi.mock('../../services/login/login', async (original) => ({
  ...(await original<typeof import('../../services/login/login')>()),
  session: () => ({ person: { issuer: 'https://login.test/', sub: 'b@example.org' } }),
  tokenForAction: async () => 'token',
  startLogin: async () => undefined,
  takeReturn: () => {
    const back = svc.back;
    svc.back = null;
    return back;
  },
}));
vi.mock('../../services/studies', () => ({
  studies: {
    list: async () => [svc.summary, ...svc.others],
    view: async () => {
      if (svc.viewFails) throw svc.viewFails;
      return svc.view;
    },
    joinRequests: async () => [],
    invitations: async () => [],
    myInvitations: async () => [],
    askWorkflow: async () => undefined,
    addWorkflow: async (_id: string, body: { workflow: unknown; ask?: boolean; about?: { name: string } }) => {
      svc.added.push(body);
      const { digest: own } = await import('../../core/signed');
      return { digest: await own(body.workflow) };
    },
  },
}));
vi.mock('../../services/siteList', async (original) => ({
  ...(await original<typeof import('../../services/siteList')>()),
  readSiteList: async () => svc.list,
}));
vi.mock('../../services/keys', async (original) => ({
  ...(await original<typeof import('../../services/keys')>()),
  currentKeys: async () => (svc.nonce === null ? null : { nonce: svc.nonce }),
}));
vi.mock('../../services/coordinator', () => ({
  coordinator: () => ({ GET: async () => (svc.sites ? { data: svc.sites } : Promise.reject(new Error('down'))) }),
}));
vi.mock('../../services/library', () => ({
  library: { all: async () => svc.kept, put: async (each: KeptWorkflow) => void (svc.kept = [...svc.kept.filter((kept) => kept.id !== each.id), each]) },
}));
vi.mock('../../services/drafts', () => ({ loadDraft: async () => (svc.draft ? { canvas: svc.draft } : null) }));
vi.mock('../../services/registry/catalog', () => {
  // The parameters of the tests of the form, so the canvas of the vectors gives its digest.
  const VIEW = [{ name: 'command', type: 'string' }, { name: 'include', type: 'string' }, { name: 'threads', type: 'integer' }, { name: 'drop_genotypes', type: 'flag' }];
  const QUERY = [{ name: 'command', type: 'string' }, { name: 'format', type: 'string', required: true }];
  const tool = (name: string, gives: () => string[], parameters: object[]) => ({ name, io: { inputs: [{ name: 'in', types: ['VCF'] }], outputs: [{ name: 'out', types: gives() }] }, parameters });
  const tools = [
    { name: 'View (BCFtools)', repo: 'biochef-plugins-bcftools.view', digest: `sha256:${'b'.repeat(64)}`, version: '1.24' },
    { name: 'Query (BCFtools)', repo: 'biochef-plugins-bcftools.query', digest: `sha256:${'d'.repeat(64)}`, version: '1.24' },
  ];
  return {
    getTool: (name: string) =>
      name === 'View (BCFtools)' ? tool(name, () => ['VCF'], VIEW) : name === 'Query (BCFtools)' ? tool(name, () => svc.gives, QUERY) : undefined,
    getToolParameters: () => ({}),
    getAllTools: () => tools,
    loadTool: () => (svc.hang ? new Promise<boolean>(() => undefined) : Promise.resolve(true)),
    loadToolIndex: async () => true,
    catalogueTools: () => tools,
  };
});

const NODES = ['node-a', 'node-b', 'node-c'];
const canvasOf = () => {
  const read = fromFile(JSON.stringify(V.canvas_file));
  if ('error' in read) throw new Error(read.error);
  return read.canvas;
};
// The workflow of that canvas as the builder shares it.
const shared = () => {
  const canvas = canvasOf();
  return formOf(oneWorkflow(canvas, canvas.nodes.map((node) => node.id)), workflowRules);
};
type Decide = (node: string) => { version?: AtNode['state'] | 'swapped'; workflow?: AtNode['state'] | 'swapped' };

async function make({ decide = () => ({ version: 'approved', workflow: 'approved' }), datasets = {}, asked = true, withdrawn = false, inStudy = true, expired = false }: {
  decide?: Decide;
  datasets?: Record<string, { id: string; title: string; data_type?: string; references?: string[] }[]>;
  asked?: boolean;
  withdrawn?: boolean;
  inStudy?: boolean;
  expired?: boolean;
} = {}) {
  const keys = await nodeKeys(NODES);
  const listed = (node: string) => datasets[node] ?? [{ id: `${node}-variants`, title: `Variants of ${node}`, data_type: 'VCF', references: ['GRCh38'] }];
  const sv = { ...V.version, nodes: NODES.map((node) => ({ ...V.version.nodes[0], node, datasets: listed(node).map((d) => d.id) })) };
  const studyDigest = await versionDigest(sv as never);
  const workflow = shared();
  const own = await digest(workflow);
  const sign = async (node: string, subject: string, state: AtNode['state'] | 'swapped', extra: Record<string, unknown> = {}) => {
    const action = state === 'refused' ? 'refuse' : state === 'withdrawn' ? 'withdraw' : 'approve';
    const decision = await keys.sign(node, { node, subject_hash: subject, action, ...extra });
    if (state === 'swapped') decision.signature = decision.signature.replace(/^./, (c) => (c === 'A' ? 'B' : 'A'));
    return at(node, state === 'swapped' ? 'approved' : state, [decision]);
  };
  const versionNodes = await Promise.all(NODES.map((node) => sign(node, studyDigest, decide(node).version ?? 'pending')));
  const workflowNodes = await Promise.all(NODES.flatMap((node) => (decide(node).workflow ? [sign(node, own, decide(node).workflow!, { ...V.decisions[1].decision, node, subject_hash: own, study_digest: studyDigest, action: decide(node).workflow === 'refused' ? 'refuse' : decide(node).workflow === 'withdrawn' ? 'withdraw' : 'approve' })] : [])));
  const stored: StoredWorkflow = {
    digest: own,
    study_version: 1,
    withdrawn,
    workflow: workflow as never,
    about: { name: 'Allele frequency', canvas: null },
    added_by: 'm-01',
    added_at: '2026-12-20T10:00:00Z',
    asked_at: asked ? '2026-12-24T10:00:00Z' : null,
    nodes: workflowNodes,
  };
  svc.summary = summary({ nodes: NODES });
  svc.view = view([version(versionNodes, { study_version: sv as never })], { workflows: inStudy ? [stored] : [] });
  svc.list = { ...keys.list, expired, list: { ...keys.list.list, nodes: keys.list.list.nodes.map((n) => ({ ...n, member_token: 'none' as const, datasets: listed(n.node) })) } };
  const me = V.version.members.find((m) => m.member === 'm-02')!;
  svc.nonce = await keysNonce(me.signing_key as never, me.result_key);
  return { own };
}

function Where() {
  const { pathname, state } = useLocation();
  return <p>The builder {pathname} {JSON.stringify(state)}</p>;
}
function Study() {
  return <p>The study {useParams().id}</p>;
}
const show = (path: string, state?: unknown) =>
  render(
    <MemoryRouter initialEntries={[{ pathname: path, state }]}>
      <Routes>
        <Route path="/build/run" element={<RunPage />} />
        <Route path="/studies/:id/run/:digest" element={<RunPage />} />
        <Route path="/build" element={<Where />} />
        <Route path="/studies/:id" element={<Study />} />
        <Route path="/account" element={<p>The account</p>} />
      </Routes>
    </MemoryRouter>,
  );
const open = async (own: string) => {
  show(`/studies/${encodeURIComponent(V.study_id)}/run/${encodeURIComponent(own)}`);
  await settle();
};
const row = (node: string) => screen.getByRole('checkbox', { name: `Run in ${node}` }).closest('li') as HTMLElement;
// What is read out of each line: the marks are drawn, and say nothing.
const said = (element: HTMLElement) => {
  const copy = element.cloneNode(true) as HTMLElement;
  copy.querySelectorAll('[aria-hidden="true"]').forEach((hidden) => hidden.remove());
  return copy.textContent;
};
const lines = () => within(screen.getByRole('region', { name: 'Before it runs' })).getAllByRole('listitem').map(said);

beforeEach(() => Object.assign(svc, { sites: [], viewFails: null, added: [], draft: null, gives: ['TEXT'], plans: [], unsent: [], agained: [], release: null, hang: false, last: null, others: [], kept: [] }));
afterEach(() => {
  cleanup();
  sessionStorage.clear();
});

describe('choosing where it runs', () => {
  it('lets each node that approved the version and the workflow be chosen, and says why the others cannot', async () => {
    const { own } = await make({
      decide: (node) => ({ 'node-a': { version: 'approved' as const, workflow: 'approved' as const }, 'node-b': { version: 'approved' as const }, 'node-c': { version: 'approved' as const, workflow: 'approved' as const } })[node]!,
    });
    await open(own);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Run Allele frequency');
    expect(screen.getByText('Version 1, approved by node-a and node-c in Rare variants. node-b hasn’t approved it yet.')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Nodes of Rare variants' })).toBeTruthy();
    expect(screen.getByText('Untick a node to leave it out of this run')).toBeTruthy();
    expect(within(row('node-b')).getByText('Needs approval')).toBeTruthy();
    expect((screen.getByRole('checkbox', { name: 'Run in node-b' }) as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByRole('button', { name: 'Send to 2 nodes' })).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Run in node-c' }));
    expect(screen.getByRole('button', { name: 'Send to node-a' })).toBeTruthy();
  });

  it('says Refused, Approval taken back, and Not verified for a signature that does not check', async () => {
    const { own } = await make({
      decide: (node) => ({ 'node-a': { version: 'approved' as const, workflow: 'refused' as const }, 'node-b': { version: 'approved' as const, workflow: 'withdrawn' as const }, 'node-c': { version: 'approved' as const, workflow: 'swapped' as const } })[node]!,
    });
    await open(own);
    expect(within(row('node-a')).getByText('Refused')).toBeTruthy();
    expect(within(row('node-b')).getByText('Approval taken back')).toBeTruthy();
    expect(within(row('node-c')).getByText('Not verified')).toBeTruthy();
    // Nobody is said to be still deciding, and there is no button that does nothing.
    expect(screen.getByText('Version 1, in Rare variants.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Send/ })).toBeNull();
    expect(screen.getByText('No node of the study runs it now. The page of the study says what each one decided.')).toBeTruthy();
    expect(screen.queryByText(/Each node decides first/)).toBeNull();
  });

  it('says that each node decides first while one has not', async () => {
    const { own } = await make({ decide: (node) => ({ version: 'approved', workflow: node === 'node-a' ? 'refused' : undefined }) });
    await open(own);
    expect(screen.queryByRole('button', { name: /^Send/ })).toBeNull();
    expect(screen.getByText('Each node decides first. You can leave this page, and run it from the study once they approve it.')).toBeTruthy();
  });

  it('checks nothing with a list of nodes past its date', async () => {
    const { own } = await make({ expired: true });
    await open(own);
    for (const node of NODES) expect(within(row(node)).getByText('Not verified')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Send/ })).toBeNull();
  });

  it('shows the button once a node approves, with the page open', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval'], now: new Date('2027-01-10T12:00:00Z') });
    const { own } = await make({ decide: () => ({ version: 'approved' }) });
    await open(own);
    expect(screen.queryByRole('button', { name: /^Send/ })).toBeNull();
    await make({ decide: (node) => (node === 'node-a' ? { version: 'approved', workflow: 'approved' } : { version: 'approved' }) });
    await act(async () => void vi.advanceTimersByTime(30_000));
    await settle();
    expect(screen.getByRole('button', { name: 'Send to node-a' })).toBeTruthy();
  });

  it('lets an offline node be chosen, and says until when the request waits for it', async () => {
    svc.sites = [{ node: 'node-a', status: 'online' }, { node: 'node-b', status: 'offline' }, { node: 'node-c', status: 'online' }];
    const { own } = await make();
    await open(own);
    expect(within(row('node-b')).getByText('Offline. The request waits for it until 13 Jan 2027.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Send to 3 nodes' })).toBeTruthy();
  });

  it('says it does not know who is online when the coordinator does not answer, and goes on', async () => {
    svc.sites = null;
    const { own } = await make();
    await open(own);
    expect(screen.getByText(/does not know which nodes are online/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Send to 3 nodes' })).toBeTruthy();
  });
});

describe('the data of each input', () => {
  it('chooses the only dataset of a node, and asks which one of two, with those of the right type first', async () => {
    const { own } = await make({
      datasets: { 'node-b': [{ id: 'b-bam', title: 'Alignments', data_type: 'BAM' }, { id: 'b-vcf', title: 'Exome variants', data_type: 'VCF', references: ['GRCh38'] }] },
    });
    await open(own);
    const select = within(row('node-b')).getByRole('combobox', { name: 'Data of node-b for Input' }) as HTMLSelectElement;
    expect([...select.options].map((o) => o.textContent)).toEqual(['Choose the data', 'Exome variants, VCF', 'Alignments, BAM']);
    expect(within(row('node-a')).queryByRole('combobox')).toBeNull();
    expect(lines()).toContain('Stops the run: Choose which data of node-b goes to Input.');
    expect((screen.getByRole('button', { name: 'Send to 3 nodes' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(select, { target: { value: 'b-vcf' } });
    expect((screen.getByRole('button', { name: 'Send to 3 nodes' }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.change(select, { target: { value: 'b-bam' } });
    expect(lines()).toContain('Warning: Alignments in node-b is BAM, and Input takes VCF.');
  });
});

describe('before it runs', () => {
  it('passes the tools, what leaves, the type, the date and the keys, and leaves the counts to each node', async () => {
    const { own } = await make();
    await open(own);
    expect(lines()).toEqual([
      'Passed: View (BCFtools) and Query (BCFtools) are in the signed catalogue.',
      'Passed: What it gives may leave each node, as the study’s rules allow.',
      'Passed: The data of each node is of a type its input takes.',
      'Passed: The study is open until 30 Jun 2027.',
      'Passed: The keys in this browser are the ones the study has for you.',
      'Not checked here: Not checked yet. Each count must come from at least 10 people. Each node checks this when it runs, because it needs the data.',
    ]);
  });

  it('stops when nothing may leave, and when the keys of this browser are others, with a way to the account', async () => {
    svc.gives = ['BAM'];
    const { own } = await make();
    svc.nonce = 'other';
    await open(own);
    expect(lines()[1]).toBe('Stops the run: Query (BCFtools) can give BAM, and this study only lets TEXT, NUM, LIST and JSON leave. Its nodes would send nothing back.');
    expect(lines()[4]).toMatch(/^Stops the run: The keys in this browser are not the ones version 1 has for you/);
    expect((screen.getByRole('button', { name: 'Send to 3 nodes' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('link', { name: 'Open your account' }));
    expect(screen.getByText('The account')).toBeTruthy();
  });
});

describe('a workflow the study does not run yet', () => {
  it('asks the nodes when no one did, and says when it was taken back', async () => {
    const first = await make({ asked: false, decide: () => ({ version: 'approved' }) });
    await open(first.own);
    expect(screen.getByRole('button', { name: 'Ask the nodes to approve it' })).toBeTruthy();
    cleanup();
    const second = await make({ withdrawn: true });
    await open(second.own);
    expect(screen.getByText(/This workflow was taken back, so it does not run again/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Send|^Ask/ })).toBeNull();
  });

  it('shares the workflow of the canvas and asks for approval in one request, from the builder', async () => {
    await make({ inStudy: false, decide: () => ({ version: 'approved' }) });
    const read = fromFile(JSON.stringify(V.canvas_file));
    svc.draft = 'canvas' in read ? read.canvas : null;
    show('/build/run');
    await settle();
    expect(screen.getByRole('radio', { name: /This browser/ })).toBeTruthy();
    expect((screen.getByRole('radio', { name: /The study Rare variants/ }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Share it and ask for approval' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Name' }), { target: { value: 'Allele frequency' } });
    await act(async () => fireEvent.click(within(dialog).getByRole('button', { name: 'Share and ask' })));
    await settle();
    expect(svc.added).toHaveLength(1);
    expect(svc.added[0]).toMatchObject({ ask: true, about: { name: 'Allele frequency' } });
  });

  it('keeps with the workflow of this browser the name and the study it was shared with', async () => {
    await make({ inStudy: false, decide: () => ({ version: 'approved' }) });
    svc.draft = { ...canvasOf(), names: { 'input-1766432000000': 'New workflow' }, links: { 'input-1766432000000': 'mine' } };
    svc.kept = [{ id: 'mine', name: null, steps: [], savedAt: '2026-12-30T10:00:00Z', file: '', files: [] }];
    show('/build/run');
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Share it and ask for approval' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Name' }), { target: { value: 'Allele frequency' } });
    await act(async () => fireEvent.click(within(dialog).getByRole('button', { name: 'Share and ask' })));
    await settle();
    expect(svc.kept).toEqual([expect.objectContaining({ id: 'mine', name: 'Allele frequency', savedAt: '2026-12-30T10:00:00Z', study: expect.objectContaining({ id: V.study_id, name: 'Rare variants', version: 1, next: 2, approved: [], digest: await digest(shared()) }) })]);
  });

  it('comes with the study the workflow is in already chosen', async () => {
    await make({ inStudy: false });
    svc.others = [{ ...svc.summary, study_id: 'another', name: 'Another study' }];
    const draft = { ...canvasOf(), names: { 'input-1766432000000': 'Counts' }, links: { 'input-1766432000000': 'mine' } };
    svc.draft = draft;
    svc.kept = [{ id: 'mine', name: 'Counts', steps: [], savedAt: '2026-12-30T10:00:00Z', file: '', files: [], study: { id: 'another', name: 'Another study', workflow: shared(), digest: 'sha256:w', version: 1, next: 2, approved: [], same: true } }];
    show('/build/run', { block: 'input-1766432000000' });
    await settle();
    expect((screen.getByRole('radio', { name: /The study Another study/ }) as HTMLInputElement).checked).toBe(true);
    // What the person chooses here stays.
    fireEvent.click(screen.getByRole('radio', { name: /The study Rare variants/ }));
    await settle();
    expect((screen.getByRole('radio', { name: /The study Rare variants/ }) as HTMLInputElement).checked).toBe(true);
  });

  it('goes back to the builder to run it in this browser', async () => {
    await make({ inStudy: false });
    const read = fromFile(JSON.stringify(V.canvas_file));
    svc.draft = 'canvas' in read ? read.canvas : null;
    show('/build/run');
    await settle();
    fireEvent.click(screen.getByRole('radio', { name: /This browser/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Run in this browser' }));
    expect(screen.getByText(/The builder \/build \{"runHere":\[/)).toBeTruthy();
  });
});

describe('more than this browser has room for', () => {
  it('is said before it runs here, and it can still run', async () => {
    await make({ inStudy: false });
    const canvas = canvasOf();
    const holding = (length: number): WorkflowFile => ({ ...canvas, nodes: canvas.nodes.map((node) => (node.type === 'inputWorkflowNode' ? ({ ...node, data: { ...node.data, outputs: { out: { kind: 'text', data: 'A'.repeat(length) } } } } as typeof node) : node)) });
    svc.draft = holding(1000);
    show('/build/run');
    await settle();
    fireEvent.click(screen.getByRole('radio', { name: /This browser/ }));
    expect(screen.queryByText(/goes in, and a test here/)).toBeNull();
    cleanup();
    svc.draft = holding(210_000_000);
    show('/build/run');
    await settle();
    fireEvent.click(screen.getByRole('radio', { name: /This browser/ }));
    expect(screen.getByText(/210\.0 MB goes in, and a test here has room for about 200 MB, so it may stop halfway\./)).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Run in this browser' }) as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('the two addresses', () => {
  it('give the same page for the same workflow, from the builder and from the study', async () => {
    const { own } = await make({ decide: (node) => (node === 'node-b' ? { version: 'approved' } : { version: 'approved', workflow: 'approved' }) });
    svc.draft = canvasOf();
    show('/build/run');
    await settle();
    const fromBuilder = { lines: lines(), rows: NODES.map((node) => said(row(node))), button: screen.getByRole('button', { name: /^Send/ }).textContent };
    cleanup();
    await open(own);
    expect({ lines: lines(), rows: NODES.map((node) => said(row(node))), button: screen.getByRole('button', { name: /^Send/ }).textContent }).toEqual(fromBuilder);
    expect(fromBuilder.button).toBe('Send to 2 nodes');
  });

  const VIEW_STEP = 'bcftools.view-1766432100000';
  const copy = (id: string) => `${id}-2`;
  // Two workflows, one a copy of the other, and a block of data on its own.
  const twoWorkflows = (): WorkflowFile => {
    const canvas = canvasOf()!;
    const second = canvas.nodes.filter((n) => n.type !== 'outputWorkflowNode').map((n) => ({ ...n, id: copy(n.id) }));
    const edges = canvas.edges.filter((e) => second.some((n) => n.id === copy(e.source)) && second.some((n) => n.id === copy(e.target))).map((e) => ({ ...e, id: undefined, source: copy(e.source), target: copy(e.target) }));
    const onlyData = { ...canvas.nodes.find((n) => n.type === 'inputWorkflowNode')!, id: 'input-alone' };
    return { ...canvas, nodes: [...canvas.nodes, ...second, onlyData], edges: [...canvas.edges, ...edges] };
  };
  const which = () => screen.getByRole('combobox', { name: 'Which workflow' }) as HTMLSelectElement;

  it('asks which workflow when the canvas has two, and leaves out one with only data', async () => {
    await make({ inStudy: false });
    svc.draft = twoWorkflows();
    show('/build/run', { block: copy(VIEW_STEP) });
    await settle();
    expect(which().options).toHaveLength(2);
    // The one of the block chosen in the builder comes chosen.
    expect(which().value).toBe('1');
  });

  it('takes the workflow of the block chosen in the builder over one chosen here before, and keeps what is changed after', async () => {
    await make({ inStudy: false });
    svc.draft = twoWorkflows();
    show('/build/run', { block: VIEW_STEP });
    await settle();
    fireEvent.click(screen.getByRole('radio', { name: /This browser/ }));
    cleanup();
    show('/build/run', { block: copy(VIEW_STEP) });
    await settle();
    expect(which().value).toBe('1');
    // The button in the builder said to run it in a study.
    expect((screen.getByRole('radio', { name: /The study Rare variants/ }) as HTMLInputElement).checked).toBe(true);
    // Changed here, and there again after signing in, which opens the page with nothing from the builder.
    fireEvent.change(which(), { target: { value: '0' } });
    cleanup();
    show('/build/run');
    await settle();
    expect(which().value).toBe('0');
    cleanup();
    // With no block chosen on the canvas, the one chosen here stays.
    show('/build/run', { block: null });
    await settle();
    expect(which().value).toBe('0');
    fireEvent.change(which(), { target: { value: '1' } });
    cleanup();
    show('/build/run', { block: null });
    await settle();
    expect(which().value).toBe('1');
  });

  it('takes the workflow of the block chosen in the builder before signing in', async () => {
    await make({ inStudy: false });
    svc.draft = twoWorkflows();
    svc.back = { then: { kind: 'run', block: copy(VIEW_STEP) } };
    show('/build/run');
    await settle();
    expect(which().value).toBe('1');
    // After it, what is chosen here stands.
    fireEvent.change(which(), { target: { value: '0' } });
    expect(which().value).toBe('0');
    cleanup();
  });

  it('goes to a study after a sign-in from this page, with the workflow chosen here', async () => {
    await make({ inStudy: false });
    svc.draft = twoWorkflows();
    show('/build/run', { block: copy(VIEW_STEP) });
    await settle();
    fireEvent.click(screen.getByRole('radio', { name: /This browser/ }));
    cleanup();
    svc.back = { then: { kind: 'run' } };
    show('/build/run');
    await settle();
    expect(which().value).toBe('1');
    expect((screen.getByRole('radio', { name: /The study Rare variants/ }) as HTMLInputElement).checked).toBe(true);
  });

  it('goes to a study that takes the workflow when the one chosen before no longer does', async () => {
    await make();
    svc.draft = canvasOf();
    sessionStorage.setItem('biochef.run.build', JSON.stringify({ unticked: [], datasets: {}, where: 'a-study-that-ended' }));
    show('/build/run');
    await settle();
    expect((screen.getByRole('radio', { name: /The study Rare variants/ }) as HTMLInputElement).checked).toBe(true);
    expect(screen.getByRole('button', { name: 'Send to 3 nodes' })).toBeTruthy();
  });

  it('keeps what was unticked in a workflow of the builder, whose digest comes after the page', async () => {
    await make();
    svc.draft = canvasOf();
    show('/build/run');
    await settle();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Run in node-b' }));
    expect(screen.getByRole('button', { name: 'Send to 2 nodes' })).toBeTruthy();
    cleanup();
    show('/build/run');
    await settle();
    expect((screen.getByRole('checkbox', { name: 'Run in node-b' }) as HTMLInputElement).checked).toBe(false);
    expect(screen.getByRole('button', { name: 'Send to 2 nodes' })).toBeTruthy();
  });
});

describe('when the session ends', () => {
  it('keeps what was chosen on the page, and offers to sign in again', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval'], now: new Date('2027-01-10T12:00:00Z') });
    const { own } = await make();
    await open(own);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Run in node-c' }));
    svc.viewFails = new NeedsLogin();
    await act(async () => void vi.advanceTimersByTime(30_000));
    await settle();
    expect(screen.getByRole('button', { name: 'Sign in again' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Send to 2 nodes' })).toBeTruthy();
    // Back from LS Login, the page has the same nodes chosen.
    cleanup();
    svc.viewFails = null;
    await open(own);
    expect((screen.getByRole('checkbox', { name: 'Run in node-c' }) as HTMLInputElement).checked).toBe(false);
  });
});

describe('sending it', () => {
  it('does not send before the page knows which data goes to each input', async () => {
    svc.hang = true;
    const { own } = await make();
    await open(own);
    expect((screen.getByRole('button', { name: 'Send to 3 nodes' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('It does not go until the page has read which data each input takes.')).toBeTruthy();
    // The steps have the names of their tools, also before the drawing is there.
    expect(within(screen.getByRole('region', { name: 'What runs' })).getByText('View (BCFtools)')).toBeTruthy();
    expect(screen.queryByText(/biochef-plugins/)).toBeNull();
  });

  it('sends what was chosen once for two presses, and opens the study with the nodes it went to', async () => {
    const { own } = await make();
    await open(own);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Run in node-b' }));
    const send = screen.getByRole('button', { name: 'Send to 2 nodes' });
    await act(async () => {
      fireEvent.click(send);
      fireEvent.click(send);
    });
    expect(svc.plans).toEqual([{ studyId: V.study_id, version: 1, digest: own, nodes: [{ node: 'node-a', inputs: { 'input-1': 'node-a-variants' } }, { node: 'node-c', inputs: { 'input-1': 'node-c-variants' } }] }]);
    await act(async () => svc.release!());
    await settle();
    // The study of the run, whatever study the page had.
    expect(screen.getByText('The study a-study')).toBeTruthy();
  });

  it('shows a run that was not sent, to send again or forget', async () => {
    const { own } = await make();
    svc.unsent = [{ key: 'k-1', nodes: ['node-a', 'node-b'], digest: own }];
    await open(own);
    expect(screen.getByText('A run to node-a and node-b was not sent, or its answer did not come back. Send it again to send the same request.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Forget it' }));
    await settle();
    expect(screen.queryByText(/was not sent, or its answer/)).toBeNull();

    svc.unsent = [{ key: 'k-2', nodes: ['node-a'], digest: own }];
    cleanup();
    await open(own);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Send again' })));
    await settle();
    expect(svc.agained).toEqual(['k-2']);
    // The study of the run, whatever study the page had.
    expect(screen.getByText('The study a-study')).toBeTruthy();
  });
});

describe('while the nodes change to a new version of the study', () => {
  // The canvas of the vectors, so what each input takes is known.
  const changing = async (by: Parameters<typeof twoVersions>[0], more: Parameters<typeof twoVersions>[1] = {}) => {
    const made = await twoVersions(by, { workflow: shared(), change: { ends_at: '2027-09-30T23:59:59Z' }, ...more });
    svc.summary = summary({ nodes: Object.keys(by), latest_version: 2 });
    svc.view = made.view;
    svc.list = { ...made.list, list: { ...made.list.list, nodes: made.list.list.nodes.map((n) => ({ ...n, member_token: 'none' as const })) } };
    const me = V.version.members.find((m) => m.member === 'm-02')!;
    svc.nonce = await keysNonce(me.signing_key as never, me.result_key);
    return made;
  };
  const press = async (name: string) => {
    fireEvent.click(screen.getByRole('button', { name }));
    await settle();
  };

  it('sends to the nodes on the same version, the most of them first, and can go with the other instead', async () => {
    const { own } = await changing({ 'node-a': { two: 'approved', inTwo: 'approved' }, 'node-b': {}, 'node-c': {} });
    await open(own);
    expect(screen.getByText('This run goes with version 1 of the study. node-a runs with version 2, and one run goes only to nodes on the same version.')).toBeTruthy();
    expect(within(row('node-a')).getByText('Runs with version 2')).toBeTruthy();
    expect((screen.getByRole('checkbox', { name: 'Run in node-a' }) as HTMLInputElement).disabled).toBe(true);
    expect(lines()).toContainEqual(expect.stringContaining('The study is open until 30 Jun 2027.'));
    await press('Run with version 2 instead');
    expect(screen.getByText('This run goes with version 2 of the study. node-b and node-c run with version 1, and one run goes only to nodes on the same version.')).toBeTruthy();
    expect(within(row('node-c')).getByText('Runs with version 1')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Send to node-a' })).toBeTruthy();
    expect(lines()).toContainEqual(expect.stringContaining('The study is open until 30 Sep 2027.'));
    await press('Run with version 1 instead');
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Send to 2 nodes' })));
    expect(svc.plans).toMatchObject([{ version: 1, digest: own, nodes: [{ node: 'node-b' }, { node: 'node-c' }] }]);
  });

  it('says nothing of versions once every node is on the same, and which node has not decided', async () => {
    const { own } = await changing({ 'node-a': { two: 'approved', inTwo: 'approved' }, 'node-b': { two: 'approved', inTwo: 'approved' }, 'node-c': { one: 'pending' } });
    await open(own);
    expect(screen.queryByText(/This run goes with version/)).toBeNull();
    expect(within(row('node-c')).getByText('Needs approval')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Send to 2 nodes' })).toBeTruthy();
  });

  it('runs again in one node with the version that node is on', async () => {
    const { own } = await changing({ 'node-a': { two: 'approved', inTwo: 'approved' }, 'node-b': {}, 'node-c': {} });
    show(`/studies/${encodeURIComponent(V.study_id)}/run/${encodeURIComponent(own)}`, { only: 'node-a' });
    await settle();
    expect((screen.getByRole('checkbox', { name: 'Run in node-a' }) as HTMLInputElement).checked).toBe(true);
    expect(screen.getByRole('button', { name: 'Send to node-a' })).toBeTruthy();
  });

  it('does not run with the version before for someone who came in with the new one', async () => {
    const [a, b] = V.version.members;
    const { own } = await changing({ 'node-a': {}, 'node-b': {} }, { change: { members: [a, { ...b, result_key: V.people.a.result_key }] } });
    await open(own);
    expect(within(row('node-a')).getByText('Needs approval')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Send/ })).toBeNull();
  });
});

describe('running it again in one node', () => {
  const two = { 'node-b': [{ id: 'node-b-old', title: 'Old variants', data_type: 'VCF' }, { id: 'node-b-new', title: 'New variants', data_type: 'VCF' }] };
  const again = (own: string) => show(`/studies/${encodeURIComponent(V.study_id)}/run/${encodeURIComponent(own)}`, { only: 'node-b' });

  it('ticks only that node, with the data of the last time when it was sent from this browser', async () => {
    const { own } = await make({ datasets: two });
    svc.last = { 'node-b': { 'input-1': 'node-b-old' } };
    again(own);
    await settle();
    expect((screen.getByRole('checkbox', { name: 'Run in node-a' }) as HTMLInputElement).checked).toBe(false);
    expect((screen.getByRole('checkbox', { name: 'Run in node-b' }) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole('combobox', { name: /Data of node-b/ }) as HTMLSelectElement).value).toBe('node-b-old');
    expect(screen.getByRole('button', { name: 'Send to node-b' })).toBeTruthy();
  });

  it('in another browser, where nobody knows which data went, asks which one', async () => {
    const { own } = await make({ datasets: two });
    again(own);
    await settle();
    expect((screen.getByRole('checkbox', { name: 'Run in node-c' }) as HTMLInputElement).checked).toBe(false);
    expect((screen.getByRole('button', { name: 'Send to node-b' }) as HTMLButtonElement).disabled).toBe(true);
    expect(lines().some((line) => line?.includes('Choose which data of node-b'))).toBe(true);
  });
});
