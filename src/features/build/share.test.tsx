// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { digest } from '../../core/signed';
import V from '../../core/signed/vectors.json';
import { fromFile, type WorkflowFile } from '../../core/workflow/file';
import { drawingOf, formOf, type StudyWorkflow } from '../../core/workflow/studyForm';
import type { InputNode, ToolShape } from '../../core/workflow/types';
import { ApiError } from '../../services/http';
import type { SiteList } from '../../services/siteList';
import type { StudySummary, StudyView } from '../../services/studies';
import { ALREADY, DRAWING_DID_NOT_MATCH, NOT_ITS_DIGEST, OTHER_KEPT, sharedCanvas, shareTargets, shareWith, TAKEN_BACK, typesNeeded, type Target } from './share';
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
  opened: [] as unknown[],
}));
vi.mock('../../services/login/login', async (original) => ({
  ...(await original<typeof import('../../services/login/login')>()),
  session: () => (svc.signedIn ? { person: { issuer: 'https://login.test/', sub: 'b@example.org' } } : null),
}));
vi.mock('../../services/siteList', async (original) => ({ ...(await original<typeof import('../../services/siteList')>()), readSiteList: async () => svc.nodes }));
vi.mock('../../services/studies', () => ({
  studies: {
    list: async () => svc.list,
    view: async (id: string) => svc.views.get(id),
    addWorkflow: async (id: string, body: Record<string, unknown>) => {
      svc.added.push({ id, body });
      return svc.answer ? svc.answer(body) : { digest: await digest(body.workflow) };
    },
  },
}));
vi.mock('../../services/registry/catalog', () => ({
  getTool: (name: string) => TOOLS[name],
  loadTool: async () => true,
  getAllTools: () => [],
  catalogueTools: () => [
    { name: 'View (BCFtools)', repo: 'biochef-plugins-bcftools.view', digest: VIEW },
    { name: 'Query (BCFtools)', repo: 'biochef-plugins-bcftools.query', digest: QUERY },
  ],
}));
vi.mock('../../services/openWorkflow', () => ({ openWorkflow: async (canvas: unknown) => (svc.opened.push(canvas), { canvas, notices: [] }) }));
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
const target = (shared: Target['shared'] = []): Target => ({ id: ID, name: 'Rare variants', about: '', fits: true, version: 1, members: [], shared });

beforeEach(() => {
  svc.list = [summary()];
  svc.views = new Map([[ID, view()]]);
  svc.nodes = listWith();
  svc.added = [];
  svc.answer = null;
  svc.signedIn = true;
  svc.opened = [];
  toasts.length = 0;
});
afterEach(cleanup);

describe('the studies a workflow can go to', () => {
  it('are those with version 1 signed and not ended, with the members but whoever shares', async () => {
    svc.list = [summary(), summary({ study_id: 'pending', role: 'pending' }), summary({ study_id: 'draft', latest_version: null }), summary({ study_id: 'ended', ends_at: '2020-01-01T00:00:00Z' })];
    const found = await shareTargets(['VCF'], rules);
    expect(found.map((t) => t.id)).toEqual([ID]);
    expect(found[0]).toMatchObject({ name: 'Rare variants', about: 'Researcher A created it. Node node-a.', version: 1, fits: true, members: [{ name: 'Researcher A', role: 'Created it, runs workflows' }] });
  });

  it('do not fit when every dataset says a type and none is one the steps take', async () => {
    svc.nodes = listWith('FASTQ');
    expect((await shareTargets(['VCF'], rules))[0].fits).toBe(false);
    svc.nodes = listWith('VCF');
    expect((await shareTargets(['VCF'], rules))[0].fits).toBe(true);
    svc.nodes = listWith();
    expect((await shareTargets(['VCF'], rules))[0].fits).toBe(true);
  });

  it('take from the data blocks the types of the steps they feed', () => {
    expect(typesNeeded(canvasFromFile(), rules)).toEqual(['VCF']);
  });
});

describe('sharing', () => {
  const workflow = () => formOf(canvasFromFile(), rules);

  it('sends the workflow with its name and drawing, and asks no node', async () => {
    const sent = await shareWith(target(), workflow(), { name: 'Allele frequency', canvas: {} });
    expect(sent).toBe(V.canvas_workflow_digest);
    expect(svc.added[0].body).toEqual({ study_version: 1, workflow: V.canvas_workflow, about: { name: 'Allele frequency', canvas: {} }, ask: false });
  });

  it('says when the version is there already, or was taken back', async () => {
    await expect(shareWith(target([{ digest: V.canvas_workflow_digest, withdrawn: false }]), workflow(), { name: 'a', canvas: {} })).rejects.toThrow(ALREADY);
    await expect(shareWith(target([{ digest: V.canvas_workflow_digest, withdrawn: true }]), workflow(), { name: 'a', canvas: {} })).rejects.toThrow(TAKEN_BACK);
    expect(svc.added).toHaveLength(0);
    svc.answer = async () => {
      throw new ApiError('a withdrawn workflow is not accepted again', 409);
    };
    svc.views.set(ID, view([{ digest: V.canvas_workflow_digest, withdrawn: true } as StudyView['workflows'][0]]));
    await expect(shareWith(target(), workflow(), { name: 'a', canvas: {} })).rejects.toThrow(TAKEN_BACK);
  });

  it('stops when the registry keeps another workflow', async () => {
    svc.answer = async () => ({ digest: `sha256:${'0'.repeat(64)}` });
    await expect(shareWith(target(), workflow(), { name: 'a', canvas: {} })).rejects.toThrow(OTHER_KEPT);
  });
});

describe('the Share dialog', () => {
  const show = (canvas: WorkflowFile, phone = false) =>
    render(
      <MemoryRouter>
        <ShareDialog open onClose={() => undefined} canvas={canvas} phone={phone} onExport={() => undefined} />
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
    expect(svc.added[0].body.workflow).toEqual(V.canvas_workflow);
    await waitFor(() => expect(toasts[0]).toMatchObject({ title: 'Shared with Rare variants', body: 'Researcher A sees it in the study now. It runs in the nodes only when someone presses Run.' }));
  });

  it('shows a study whose nodes cannot run it, and does not let it be chosen', async () => {
    svc.nodes = listWith('FASTQ');
    show(withFiles());
    expect(await screen.findByText('Its nodes have no VCF, so it can’t run this.')).toBeTruthy();
    expect((screen.getByRole('radio', { name: /Rare variants/ }) as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByText('None of your studies has VCF in its nodes.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Share with/ })).toBeNull();
  });

  it('says what keeps the nodes from approving it, and sends nothing', () => {
    const canvas = withFiles();
    show({ ...canvas, nodes: canvas.nodes.map((n) => (n.type === 'workflowNode' && n.data.label === 'View (BCFtools)' ? { ...n, data: { ...n.data, repo: 'biochef-plugins-bcftools.view' } } : n)) });
    expect(screen.getByRole('alert').textContent).toContain('View (BCFtools) has no digest, so the nodes cannot approve it.');
    expect(screen.queryByRole('button', { name: /Share with/ })).toBeNull();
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

  it('takes the whole screen on a phone, with the button at the bottom and Escape to close', async () => {
    const closed = vi.fn();
    render(
      <MemoryRouter>
        <ShareDialog open onClose={closed} canvas={withFiles()} phone onExport={() => undefined} />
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

  it('opens nothing when the workflow does not give its digest', async () => {
    expect(await sharedCanvas({ ...(await item(null)), digest: `sha256:${'0'.repeat(64)}` }, rules)).toEqual({ error: NOT_ITS_DIGEST });
  });
});
