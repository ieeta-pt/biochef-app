// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { digest } from '../../core/signed';
import V from '../../core/signed/vectors.json';
import { fromFile, type WorkflowFile } from '../../core/workflow/file';
import { drawingOf, formOf, oneWorkflow, type StudyWorkflow } from '../../core/workflow/studyForm';
import type { InputNode, ToolShape } from '../../core/workflow/types';
import { ApiError, NeedsLogin, NotFound } from '../../services/http';
import type { SiteList } from '../../services/siteList';
import type { StudySummary, StudyView } from '../../services/studies';
import { ALREADY, DRAWING_DID_NOT_MATCH, NOT_ITS_DIGEST, OTHER_KEPT, SHARE, sharedCanvas, shareTargets, shareWith, TAKEN_BACK, TOO_LARGE, typesNeeded, versionNow, type Target } from '../../services/share';
import { ShareDialog } from './ShareDialog';

const VIEW = `sha256:${'b'.repeat(64)}`;
const QUERY = `sha256:${'d'.repeat(64)}`;
const TOOLS: Record<string, ToolShape> = {
  'View (BCFtools)': {
    io: { inputs: [{ name: 'in', types: ['VCF'] }], outputs: [{ name: 'out', types: ['VCF'] }] },
    parameters: [{ name: 'command', type: 'string' }, { name: 'include', type: 'string' }, { name: 'threads', type: 'integer' }, { name: 'drop_genotypes', type: 'flag' }, { name: 'samples', type: 'string' }],
  },
  'Query (BCFtools)': {
    io: { inputs: [{ name: 'in', types: ['VCF'] }], outputs: [{ name: 'out', types: ['TEXT'] }] },
    parameters: [{ name: 'command', type: 'string' }, { name: 'format', type: 'string' }, { name: 'regions', type: 'string' }, { name: 'print_header', type: 'flag' }],
  },
};
const rules = { toolOf: (name: string) => TOOLS[name], detectTypes: () => ['VCF'], isBinaryType: () => false };

const svc = vi.hoisted(() => ({
  list: [] as unknown[],
  views: new Map<string, unknown>(),
  nodes: null as unknown,
  added: [] as { id: string; body: Record<string, unknown> }[],
  answer: null as null | ((body: Record<string, unknown>) => Promise<{ digest: string }>),
  signedIn: true,
  token: 'in' as 'in' | 'ended' | 'leaving',
  left: [] as unknown[],
  opened: [] as unknown[],
  notLoaded: [] as string[],
  its: undefined as string | undefined,
  keys: 'same' as 'same' | 'waiting' | 'other',
}));
vi.mock('../../services/login/login', async (original) => ({
  ...(await original<typeof import('../../services/login/login')>()),
  session: () => (svc.signedIn ? { person: { issuer: 'https://login.test/', sub: 'b@example.org' } } : null),
  tokenForAction: async (then: unknown) => {
    if (svc.token === 'ended') throw new NeedsLogin();
    if (svc.token === 'leaving') svc.left.push(then);
    return svc.token === 'leaving' ? null : 'x';
  },
  startLogin: async (options: unknown) => void svc.left.push(options),
}));
vi.mock('../../services/siteList', async (original) => ({ ...(await original<typeof import('../../services/siteList')>()), readSiteList: async () => svc.nodes }));
vi.mock('../../services/studies', () => ({
  studies: {
    list: async () => svc.list,
    view: async (id: string) => {
      const found = svc.views.get(id);
      if (found instanceof Error) throw found;
      return found;
    },
    addWorkflow: async (id: string, body: Record<string, unknown>) => {
      svc.added.push({ id, body });
      return svc.answer ? svc.answer(body) : { digest: await digest(body.workflow) };
    },
  },
}));
vi.mock('../../services/newKeys', () => ({ keysIn: async () => svc.keys }));
vi.mock('../../services/registry/catalog', () => ({
  getTool: (name: string) => TOOLS[name],
  loadTool: async () => true,
  getAllTools: () => [],
  catalogueTools: () => [
    { name: 'View (BCFtools)', repo: 'biochef-plugins-bcftools.view', digest: VIEW },
    { name: 'Query (BCFtools)', repo: 'biochef-plugins-bcftools.query', digest: QUERY },
  ],
}));
vi.mock('../../services/openWorkflow', () => ({ openWorkflow: async (canvas: unknown) => (svc.opened.push(canvas), svc.notLoaded.length ? { notLoaded: svc.notLoaded } : { canvas, notices: [] }) }));
const toasts = vi.hoisted(() => [] as { title: string; body?: string }[]);
vi.mock('../../ui/Toasts', () => ({ toast: (t: { title: string; body?: string }) => (toasts.push(t), '') }));

const ID = V.study_id;
const summary = (change: Partial<StudySummary> = {}): StudySummary => ({
  study_id: ID, goal: 'Allele frequencies', role: 'member', name: 'Rare variants', starts_at: null, nodes: ['node-a'], proposer_name: 'Researcher A', latest_version: 1, ends_at: '2099-01-01T00:00:00Z', ...change,
});
const view = (workflows: StudyView['workflows'] = []): StudyView => ({
  study_id: ID, role: 'member', draft: V.draft as unknown as StudyView['draft'], end: null, statement: null, workflows,
  versions: [{ version: 1, digest: V.version_digest, stored_at: '2026-12-23T10:10:00Z', study_version: V.version as unknown as StudyView['versions'][0]['study_version'], acceptances: [], nodes: [] }],
});
const listWith = (dataType?: string): { list: SiteList; expired: boolean } => {
  const list = JSON.parse(V.site_list.raw) as SiteList;
  list.nodes[0].datasets = list.nodes[0].datasets.map((d) => ({ ...d, ...(dataType ? { data_type: dataType } : {}) }));
  return { list, expired: false };
};
const canvasFromFile = (): WorkflowFile => {
  const read = fromFile(JSON.stringify(V.canvas_file));
  if ('error' in read) throw new Error(read.error);
  return read.canvas;
};
// As it goes to a study, with its blocks counted as if nothing else was on the canvas.
const alone = (canvas: WorkflowFile) => formOf(oneWorkflow(canvas, canvas.nodes.map((node) => node.id)), rules);
// Every data block holds a file for each of three nodes.
const withFiles = (): WorkflowFile => {
  const canvas = canvasFromFile();
  return {
    ...canvas,
    names: { 'input-1766432000000': 'Allele frequency' },
    nodes: canvas.nodes.map((node) =>
      node.type === 'inputWorkflowNode'
        ? ({ ...node, data: { label: 'Input', fileName: 'person_01.vcf', outputs: { out: { kind: 'text', data: 'chr1\t101\tline_of_a\n' } }, moreFiles: [{ fileName: 'person_02.vcf', out: { kind: 'text', data: 'chr1\t102\tline_of_b\n' } }, { fileName: 'person_03.vcf', out: { kind: 'text', data: 'chr1\t103\tline_of_c\n' } }] } } as InputNode)
        : node,
    ),
  };
};
const target = (shared: Target['shared'] = []): Target => ({ id: ID, name: 'Rare variants', about: '', why: null, version: 1, members: [], lets: ['TEXT'], shared });

beforeEach(() => {
  svc.list = [summary()];
  svc.views = new Map([[ID, view()]]);
  svc.nodes = listWith();
  svc.added = [];
  svc.answer = null;
  svc.signedIn = true;
  svc.token = 'in';
  svc.left = [];
  svc.opened = [];
  svc.notLoaded = [];
  svc.its = undefined;
  toasts.length = 0;
});
afterEach(cleanup);

describe('the studies a workflow can go to', () => {
  it('are those with version 1 signed and not ended, with the members but whoever shares', async () => {
    svc.list = [summary(), summary({ study_id: 'pending', role: 'pending' }), summary({ study_id: 'draft', latest_version: null }), summary({ study_id: 'ended', ends_at: '2020-01-01T00:00:00Z' })];
    const found = await shareTargets(['VCF'], rules);
    expect(found.map((t) => t.id)).toEqual([ID]);
    expect(found[0]).toMatchObject({ name: 'Rare variants', about: 'Researcher A created it. node-a. Ends 1 Jan 2099.', version: 1, why: null, members: [{ name: 'Researcher A', role: 'Created it, runs workflows' }] });
  });

  it('do not fit when every dataset says a type and none is one the steps take', async () => {
    svc.nodes = listWith('FASTQ');
    expect((await shareTargets(['VCF'], rules))[0].why).toBe('Its nodes have no VCF, so it can’t run this.');
    expect((await shareTargets(['VCF', 'GVCF', 'BCF', 'VCF_GZ', 'GVCF_GZ'], rules))[0].why).toBe('Its nodes have no VCF, GVCF, BCF or another type it reads, so it can’t run this.');
    svc.nodes = listWith('VCF');
    expect((await shareTargets(['VCF'], rules))[0].why).toBeNull();
    svc.nodes = listWith();
    expect((await shareTargets(['VCF'], rules))[0].why).toBeNull();
  });

  it('do not take one from whoever only gets results in it', async () => {
    const only = view();
    const signed = structuredClone(only.versions[0].study_version) as { members: unknown[] };
    signed.members = signed.members.map((m) => ((m as { ls_aai_id: string }).ls_aai_id === 'b@example.org' ? { member: 'm-02', result_key: V.people.b.result_key } : m));
    svc.views.set(ID, { ...only, versions: [{ ...only.versions[0], study_version: signed }] });
    expect((await shareTargets(['VCF'], rules))[0]).toMatchObject({ why: 'You only get results in this study.', members: [{ name: 'Researcher A' }, { name: 'm-02', role: 'Gets results' }] });
  });

  it('do not take one from someone in no version yet, and say which one they go in with', async () => {
    const only = view();
    const signed = structuredClone(only.versions[0].study_version) as { members: { ls_aai_id: string }[] };
    signed.members = signed.members.filter((m) => m.ls_aai_id !== 'b@example.org');
    svc.views.set(ID, { ...only, versions: [{ ...only.versions[0], study_version: signed }] });
    expect((await shareTargets(['VCF'], rules))[0].why).toBe('You go in with version 2, that Researcher A signs.');
    // With new keys that wait for the next version it is the same. With others the study does not know,
    // it is still shared: only a run is signed with them.
    svc.views.set(ID, view());
    svc.keys = 'waiting';
    expect((await shareTargets(['VCF'], rules))[0].why).toBe('Your new keys go in with version 2, that Researcher A signs.');
    svc.keys = 'other';
    expect((await shareTargets(['VCF'], rules))[0].why).toBeNull();
    svc.keys = 'same';
  });

  it('show the others when one could not be read, and leave out one the person is no longer in', async () => {
    svc.list = [summary({ study_id: 'slow', name: 'Slow' }), summary({ study_id: 'left', name: 'Left' }), summary()];
    svc.views.set('slow', new ApiError('The studies registry is not answering.', 503));
    svc.views.set('left', new NotFound('The studies registry does not have it.', 404));
    expect((await shareTargets(['VCF'], rules)).map((t) => [t.name, t.why])).toEqual([['Rare variants', null], ['Slow', 'It could not be read now.']]);
    svc.views.set('slow', new NeedsLogin());
    await expect(shareTargets(['VCF'], rules)).rejects.toBeInstanceOf(NeedsLogin);
  });

  it('take from the data blocks the types of the steps they feed', () => {
    expect(typesNeeded(canvasFromFile(), rules)).toEqual(['VCF']);
  });
});

describe('sharing', () => {
  const workflow = () => formOf(canvasFromFile(), rules);

  it('sends the workflow with its name and drawing, and asks no node', async () => {
    // A block can be anywhere on the canvas, and not only at whole numbers.
    const canvas = { nodes: [{ position: { x: 0.5, y: -12.25 } }] };
    const sent = await shareWith(target(), workflow(), { name: 'Allele frequency', canvas });
    expect(sent).toBe(V.canvas_workflow_digest);
    expect(svc.added[0].body).toEqual({ study_version: 1, workflow: V.canvas_workflow, about: { name: 'Allele frequency', canvas }, ask: false });
  });

  it('says when the version is there already, or was taken back', async () => {
    await expect(shareWith(target([{ digest: V.canvas_workflow_digest, withdrawn: false, name: null, here: true }]), workflow(), { name: 'a', canvas: {} })).rejects.toThrow(ALREADY);
    await expect(shareWith(target([{ digest: V.canvas_workflow_digest, withdrawn: true, name: null, here: true }]), workflow(), { name: 'a', canvas: {} })).rejects.toThrow(TAKEN_BACK);
    expect(svc.added).toHaveLength(0);
    svc.answer = async () => {
      throw new ApiError('a withdrawn workflow is not accepted again', 409);
    };
    svc.views.set(ID, view([{ digest: V.canvas_workflow_digest, withdrawn: true, study_version: 1 } as StudyView['workflows'][0]]));
    await expect(shareWith(target(), workflow(), { name: 'a', canvas: {} })).rejects.toThrow(TAKEN_BACK);
    // One taken back in a version of the study that is over can be shared in the next.
    svc.answer = async (body) => ({ digest: await digest((body as { workflow: unknown }).workflow) });
    await shareWith(target([{ digest: V.canvas_workflow_digest, withdrawn: true, name: null, here: false }]), workflow(), { name: 'a', canvas: {} });
    expect(svc.added).toHaveLength(2);
  });

  it('says when the study has a new version since the page read it', async () => {
    svc.answer = async () => {
      throw new ApiError('the latest version is 2', 409);
    };
    const one = view();
    svc.views.set(ID, { ...one, versions: [...one.versions, { ...one.versions[0], version: 2 }] });
    await expect(shareWith(target(), workflow(), { name: 'a', canvas: {} })).rejects.toThrow('The study has a version 2 since you opened this. Close it, open it again, and share it with that one.');
  });

  it('says when the drawing is larger than the registry keeps', async () => {
    await expect(shareWith(target(), workflow(), { name: 'a', canvas: { script: 'x'.repeat(256 * 1024) } })).rejects.toThrow(TOO_LARGE);
    expect(svc.added).toHaveLength(0);
  });

  it('counts the versions by the name it goes with', () => {
    const shared = [{ digest: 'a', withdrawn: false, name: 'Allele frequency', here: true }, { digest: 'b', withdrawn: true, name: 'Allele frequency', here: false }, { digest: 'c', withdrawn: false, name: null, here: true }];
    expect(versionNow(target(shared), ' Allele frequency ')).toBe(3);
    expect(versionNow(target(shared), 'Reads')).toBe(1);
  });

  it('stops when the registry keeps another workflow', async () => {
    svc.answer = async () => ({ digest: `sha256:${'0'.repeat(64)}` });
    await expect(shareWith(target(), workflow(), { name: 'a', canvas: {} })).rejects.toThrow(OTHER_KEPT);
  });
});

describe('the Share dialog', () => {
  const named: [string[], string][] = [];
  beforeEach(() => void (named.length = 0));
  const show = (canvas: WorkflowFile, phone = false, block: string | null = null) =>
    render(
      <MemoryRouter>
        <ShareDialog open onClose={() => undefined} canvas={canvas} phone={phone} onExport={() => undefined} block={block} studyOf={() => svc.its} onShared={(ids, name) => named.push([ids, name])} />
      </MemoryRouter>,
    );

  it('sends no file name and no line of the data, with three files in the data block', async () => {
    show(withFiles());
    expect(screen.getByRole('dialog', { name: 'Share “Allele frequency”' })).toBeTruthy();
    const button = await screen.findByRole('button', { name: 'Share with Rare variants' });
    expect(screen.getByText('Researcher A')).toBeTruthy();
    expect(screen.getByText('Sharing doesn’t send it to the nodes. It only runs there when someone presses Run.')).toBeTruthy();
    await act(async () => fireEvent.click(button));
    await waitFor(() => expect(svc.added).toHaveLength(1));
    const request = JSON.stringify(svc.added[0].body);
    expect(request).not.toMatch(/person_0|line_of_|chr1/);
    expect(svc.added[0].body.workflow).toEqual(alone(canvasFromFile()));
    await waitFor(() => expect(toasts[0]).toMatchObject({ title: 'Shared with Rare variants', body: 'Researcher A sees it in the study now. It runs in the nodes only when someone presses Run.' }));
  });

  it('shows a study whose nodes cannot run it, and does not let it be chosen', async () => {
    svc.nodes = listWith('FASTQ');
    show(withFiles());
    expect(await screen.findByText('Its nodes have no VCF, so it can’t run this.')).toBeTruthy();
    expect((screen.getByRole('radio', { name: /Rare variants/ }) as HTMLInputElement).disabled).toBe(true);
    expect(screen.queryByRole('button', { name: /Share with/ })).toBeNull();
  });

  it('says what keeps the nodes from approving it, and sends nothing', () => {
    const canvas = withFiles();
    show({ ...canvas, nodes: canvas.nodes.map((n) => (n.type === 'workflowNode' && n.data.label === 'View (BCFtools)' ? { ...n, data: { ...n.data, repo: 'biochef-plugins-bcftools.view' } } : n)) });
    expect(screen.getByRole('alert').textContent).toContain('View (BCFtools) has no digest, so the nodes cannot approve it.');
    expect(screen.queryByRole('button', { name: /Share with/ })).toBeNull();
  });

  it('asks for a name when the builder gave it one, and keeps it on the canvas', async () => {
    show({ ...withFiles(), names: { 'input-1766432000000': 'New workflow' } });
    expect(screen.getByRole('dialog', { name: 'Share this workflow' })).toBeTruthy();
    const name = screen.getByLabelText('Name') as HTMLInputElement;
    expect(name.value).toBe('');
    const button = await screen.findByRole('button', { name: 'Share with Rare variants' });
    await act(async () => fireEvent.click(button));
    expect(screen.getByText('Give it a name, so the others know what it is.')).toBeTruthy();
    expect(svc.added).toHaveLength(0);
    fireEvent.change(name, { target: { value: '  Counts\u202e by region ' } });
    await act(async () => fireEvent.click(button));
    await waitFor(() => expect(svc.added).toHaveLength(1));
    expect((svc.added[0].body.about as { name: string }).name).toBe('Counts by region');
    // The name comes back once the registry answers, after the digest it gives is checked.
    await waitFor(() => expect(named).toEqual([[['input-1766432000000', 'bcftools.view-1766432100000', 'bcftools.query-1766432150000'], 'Counts by region']]));
  });

  it('says which version it becomes when the study has the name already', async () => {
    svc.views.set(ID, view([{ digest: 'sha256:other', study_version: 1, withdrawn: false, about: { name: 'Allele frequency', canvas: {} } } as unknown as StudyView['workflows'][0]]));
    show(withFiles());
    expect(await screen.findByText('The study has “Allele frequency” already, so this becomes version 2 of it.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Counts' } });
    expect(screen.getByText('The others see it with this name.')).toBeTruthy();
  });

  it('shows three studies, finds the others by name, and keeps the chosen one in view', async () => {
    svc.list = ['One', 'Two', 'Three', 'Four', 'Five'].map((name) => summary({ study_id: name, name }));
    for (const name of ['One', 'Two', 'Three', 'Four', 'Five']) svc.views.set(name, view());
    show(withFiles());
    await screen.findByRole('button', { name: 'Share with One' });
    const studies = () => within(screen.getByRole('group', { name: 'Study' })).getAllByRole('radio').map((r) => r.closest('label')!.querySelector('b')!.textContent);
    expect(studies()).toEqual(['One', 'Two', 'Three']);
    expect(screen.getByText('2 more. Search to find them.')).toBeTruthy();
    const find = screen.getByLabelText('Find a study');
    fireEvent.change(find, { target: { value: 'fi' } });
    expect(studies()).toEqual(['Five']);
    fireEvent.click(screen.getByRole('radio', { name: /^Five/ }));
    fireEvent.change(find, { target: { value: '' } });
    expect(studies()).toEqual(['Five', 'One', 'Two']);
    fireEvent.change(find, { target: { value: 'nothing' } });
    expect(screen.getByText('None of your studies is called “nothing”.')).toBeTruthy();
  });

  it('warns when the study would let nothing of it leave', async () => {
    const signed = view();
    signed.versions[0].study_version = { ...signed.versions[0].study_version, output_rules: { ...signed.versions[0].study_version.output_rules, types: ['NUM'] } };
    svc.views.set(ID, signed);
    show(withFiles());
    expect(await screen.findByText('Query (BCFtools) can give TEXT, and this study only lets NUM leave. Its nodes would send nothing back.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Share with Rare variants' })).toBeTruthy();
  });

  it('says there is no workflow when the canvas has only data', () => {
    const canvas = withFiles();
    show({ ...canvas, nodes: canvas.nodes.filter((n) => n.type === 'inputWorkflowNode'), edges: [] });
    expect(screen.getByText(/^There is no workflow on the canvas to share yet/)).toBeTruthy();
    expect(screen.getByRole('dialog', { name: 'Share this workflow' })).toBeTruthy();
  });

  it('signs in again when the session ended, and comes back to share', async () => {
    svc.token = 'ended';
    show(withFiles());
    fireEvent.click(await screen.findByRole('button', { name: 'Sign in again' }));
    expect(screen.getByText('Your session ended. Sign in again to go on.')).toBeTruthy();
    expect(svc.left).toEqual([{ then: { kind: SHARE, block: 'input-1766432000000' } }]);
    cleanup();
    svc.token = 'leaving';
    show(withFiles());
    await act(async () => undefined);
    expect(svc.left).toEqual([{ then: { kind: SHARE, block: 'input-1766432000000' } }, { kind: SHARE, block: 'input-1766432000000' }]);
    expect(screen.getByText('Loading your studies')).toBeTruthy();
  });

  it('asks to sign in, or to export, without an account', () => {
    svc.signedIn = false;
    show(withFiles());
    expect(screen.getByText(/^Sign in to share it\./)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sign in with LS Login' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Export a JSON file' })).toBeTruthy();
  });

  it('asks which workflow when the canvas has more than one', async () => {
    const canvas = withFiles();
    const grep = { id: 'grep-1', type: 'workflowNode', position: { x: 900, y: 0 }, data: { label: 'Grep', paramValues: {} } } as WorkflowFile['nodes'][0];
    show({ ...canvas, nodes: [...canvas.nodes, grep], names: { ...canvas.names, 'grep-1': 'Find lines' } });
    expect(screen.getByRole('group', { name: 'Which workflow' })).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: /Find lines/ }));
    expect(screen.getByRole('dialog', { name: 'Share “Find lines”' })).toBeTruthy();
  });

  it('has the study the workflow is in already chosen, unless it cannot take it', async () => {
    svc.list = [summary({ study_id: 'first', name: 'Another study' }), summary()];
    svc.views.set('first', { ...view(), study_id: 'first' });
    show(withFiles());
    expect(await screen.findByRole('button', { name: 'Share with Another study' })).toBeTruthy();
    cleanup();
    svc.its = ID;
    show(withFiles());
    expect(await screen.findByRole('button', { name: 'Share with Rare variants' })).toBeTruthy();
    cleanup();
    svc.its = 'one-that-ended';
    show(withFiles());
    expect(await screen.findByRole('button', { name: 'Share with Another study' })).toBeTruthy();
  });

  it('opens with the workflow of the block it is given', () => {
    const canvas = withFiles();
    const grep = { id: 'grep-1', type: 'workflowNode', position: { x: 900, y: 0 }, data: { label: 'Grep', paramValues: {} } } as WorkflowFile['nodes'][0];
    show({ ...canvas, nodes: [...canvas.nodes, grep], names: { ...canvas.names, 'grep-1': 'Find lines' } }, false, 'grep-1');
    expect(screen.getByRole('dialog', { name: 'Share “Find lines”' })).toBeTruthy();
    expect((screen.getByRole('radio', { name: /Find lines/ }) as HTMLInputElement).checked).toBe(true);
  });

  it('goes to LS Login with the workflow it opened with, and not first with another', async () => {
    svc.token = 'leaving';
    const canvas = withFiles();
    const grep = { id: 'grep-1', type: 'workflowNode', position: { x: 900, y: 0 }, data: { label: 'Grep', paramValues: {} } } as WorkflowFile['nodes'][0];
    show({ ...canvas, nodes: [...canvas.nodes, grep] }, false, 'grep-1');
    await act(async () => undefined);
    expect(svc.left).toEqual([{ kind: SHARE, block: 'grep-1' }]);
  });

  it('takes the whole screen on a phone, with the button at the bottom and Escape to close', async () => {
    const closed = vi.fn();
    render(
      <MemoryRouter>
        <ShareDialog open onClose={closed} canvas={withFiles()} phone onExport={() => undefined} block={null} studyOf={() => undefined} onShared={() => undefined} />
      </MemoryRouter>,
    );
    const sheet = screen.getByRole('dialog', { name: 'Share “Allele frequency”' });
    expect(sheet.className).toContain('fixed inset-0');
    expect(await screen.findByRole('button', { name: 'Share with Rare variants' })).toBeTruthy();
    fireEvent.keyDown(sheet, { key: 'Escape' });
    expect(closed).toHaveBeenCalled();
  });
});

describe('opening a workflow of a study', () => {
  const item = async (drawing: unknown, workflow: StudyWorkflow = V.canvas_workflow as StudyWorkflow) => ({ name: 'Allele frequency', drawing, workflow, digest: await digest(workflow) });

  it('opens the drawing when its form gives the digest, without the names it carries', async () => {
    const drawing = { ...(drawingOf(withFiles(), rules) as object), names: { 'input-1766432000000': 'Another name' } };
    const opened = await sharedCanvas(await item(drawing), rules);
    expect('canvas' in opened && opened.notice).toBeUndefined();
    expect('canvas' in opened && opened.canvas.names).toBeUndefined();
    expect('canvas' in opened && opened.canvas.nodes.find((n) => n.id === 'bcftools.view-1766432100000')?.position).toEqual({ x: 0, y: 240 });
  });

  it('draws the workflow the nodes see when the drawing is of another workflow, or there is none', async () => {
    const other = drawingOf({ ...withFiles(), nodes: withFiles().nodes.map((n) => (n.type === 'workflowNode' ? { ...n, data: { ...n.data, paramValues: {} } } : n)) }, rules);
    for (const drawing of [other, null]) {
      const opened = await sharedCanvas(await item(drawing), rules);
      expect('canvas' in opened && opened.notice).toBe(DRAWING_DID_NOT_MATCH);
      expect('canvas' in opened && opened.canvas.nodes.map((n) => n.id).sort()).toEqual(['bcftools.query-1766432150000', 'bcftools.view-1766432100000', 'input-1766432000000']);
    }
  });

  it('opens nothing when a tool did not load, because its drawing could not be checked', async () => {
    svc.notLoaded = ['View (BCFtools)'];
    expect(await sharedCanvas(await item(drawingOf(withFiles(), rules)), rules)).toEqual({ error: 'View (BCFtools) did not load, so the workflow was not opened. Open it again from the study.' });
  });

  it('opens nothing when the workflow does not give its digest', async () => {
    expect(await sharedCanvas({ ...(await item(null)), digest: `sha256:${'0'.repeat(64)}` }, rules)).toEqual({ error: NOT_ITS_DIGEST });
  });
});
