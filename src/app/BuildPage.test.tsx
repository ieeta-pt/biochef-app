// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { StrictMode } from 'react';
import { MemoryRouter, Route, Routes, useLocation, useNavigate, type NavigateFunction } from 'react-router-dom';
import { afterEach, onTestFinished, beforeEach, describe, expect, it, vi } from 'vitest';
import { typesOfData } from '../core/workflow/connections';
import type { WorkflowFile } from '../core/workflow/file';
import type { InputNode } from '../core/workflow/types';
import type { Tool } from '../services/registry/types';
import { loadSettings } from '../services/settings';
import { workflowRules } from '../services/workflowRules';
import BuildPage from './BuildPage';

const sort = { id: 'sort', name: 'Sort', repo: 'sort', io: { inputs: [{ name: 'in', types: ['TEXT'] }], outputs: [{ name: 'out', types: ['TEXT'] }] }, parameters: [] } as unknown as Tool;
vi.mock('../services/registry/catalog', () => ({
  loadTool: async () => true,
  loadToolIndex: async () => true,
  getTool: (name: string) => (name === sort.name ? sort : undefined),
  getAllTools: () => [sort],
  catalogueTools: () => [{ name: sort.name, repo: sort.repo }],
  toolReferenceOf: (tool: Tool) => tool.repo,
}));
const drafts = vi.hoisted(() => ({ saved: [] as WorkflowFile[], open: null as WorkflowFile | null }));
vi.mock('../services/drafts', () => ({
  // Both openings of a page mounted twice start before either ends.
  loadDraft: async () => (drafts.open ? { canvas: structuredClone(drafts.open) } : null),
  saveDraft: (canvas: WorkflowFile) => drafts.saved.push(canvas),
  savedText: () => null,
  draftSaved: async () => undefined,
}));
vi.mock('../services/library', () => ({ library: { all: async () => [], put: async () => undefined, remove: async () => undefined } }));
const template = { file: 'read-mapping.json', name: 'Read mapping', sentence: 'Maps reads.', takes: ['FASTQ'], group: 'Reads' };
vi.mock('../services/templates', () => ({
  loadTemplates: async () => [template],
  loadTemplate: async () => ({ nodes: [], edges: [] }),
  templatesUsing: async () => [template],
}));
const toasts = vi.hoisted(() => [] as string[]);
vi.mock('../ui/Toasts', () => ({ toast: (notice: { title: string }) => toasts.push(notice.title), closeToast: () => undefined }));

let where = '';
let entry: unknown = null;
function Where() {
  const location = useLocation();
  where = location.pathname + location.search;
  entry = location.state;
  return null;
}

async function openAt(address: string | { pathname: string; state: unknown }) {
  render(
    <StrictMode>
      <MemoryRouter initialEntries={[address]}>
        <Routes>
          <Route path="/build" element={<BuildPage />} />
        </Routes>
        <Where />
        <Go />
      </MemoryRouter>
    </StrictMode>,
  );
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 300));
  });
}

beforeEach(async () => {
  vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ registryUrl: 'https://registry.test' })));
  await loadSettings();
  vi.unstubAllGlobals();
  drafts.saved.length = 0;
  drafts.open = null;
  toasts.length = 0;
});
afterEach(cleanup);

describe('a tool sent from Explore, with the page mounted twice', () => {
  it('joins the canvas once', async () => {
    await openAt('/build?tool=sort');
    const last = drafts.saved.at(-1);
    expect(last?.nodes.map((node) => node.data.label)).toEqual(['Sort']);
  });

  it('joins once with its example data when it is sent to try', async () => {
    await openAt('/build?tool=sort&try=1');
    const last = drafts.saved.at(-1);
    expect(last?.nodes.filter((node) => node.data.label === 'Sort')).toHaveLength(1);
    expect(last?.nodes).toHaveLength(2);
  });

  it('says once that a tool is not in the catalogue', async () => {
    await openAt('/build?tool=nowhere');
    expect(toasts.filter((title) => title.includes('nowhere'))).toEqual(['There is no tool called "nowhere" in the catalogue.']);
  });
});

describe('a dataset sent from Explore', () => {
  const from = (type: string) => ({ pathname: '/build', state: { startFrom: { type, title: 'Exome variants, adults', node: 'Node A' } } });

  it('starts one workflow with its name and example data of its type, and asks nothing', async () => {
    await openAt(from('VCF'));
    const last = drafts.saved.at(-1)!;
    expect(last.nodes.map((node) => [node.data.label, (node.data as { readAs?: string }).readAs])).toEqual([['Example VCF', 'VCF']]);
    expect(Object.values(last.names!)).toEqual(['Exome variants, adults']);
    expect(toasts).toEqual(['Started from Exome variants, adults']);
    expect(screen.queryByRole('dialog', { name: 'What do you start from?' })).toBeNull();
  });

  it('leaves nothing in the entry of the history, so that a reload does not start another', async () => {
    await openAt(from('VCF'));
    expect(entry).toBeNull();
    expect(where).toBe('/build');
    expect(drafts.saved.at(-1)!.nodes).toHaveLength(1);
  });

  it('waits for a file when there is no example of its type, and is still of that type', async () => {
    await openAt(from('BAM'));
    const [block] = drafts.saved.at(-1)!.nodes;
    expect(block.data).toMatchObject({ label: 'Input', outputs: {}, readAs: 'BAM' });
    expect(typesOfData(block as InputNode, workflowRules)).toEqual(['BAM']);
  });

  it('stands beside what is on the canvas, with a number when its name is taken', async () => {
    drafts.open = { nodes: [{ id: 'input-1', type: 'inputWorkflowNode', position: { x: 0, y: 0 }, data: { label: 'Input', outputs: { out: { kind: 'text', data: 'a' } } } }], edges: [], names: { 'input-1': 'Exome variants, adults' } };
    await openAt(from('VCF'));
    const last = drafts.saved.at(-1)!;
    expect(last.nodes).toHaveLength(2);
    expect(Object.values(last.names!).sort()).toEqual(['Exome variants, adults', 'Exome variants, adults 2']);
  });
});

describe('a template sent from Explore', () => {
  it('opens chosen in the templates, puts nothing on the canvas, and leaves the address', async () => {
    await openAt('/build?template=read-mapping.json');
    expect(where).toBe('/build');
    expect(screen.getByRole('heading', { name: 'Read mapping' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Put it on the canvas' })).toBeTruthy();
    expect(drafts.saved.every((canvas) => canvas.nodes.length === 0)).toBe(true);
  });
});

describe('the builder on a server', () => {
  it('has no Share without studies, and has it with them', async () => {
    await openAt('/build');
    expect(screen.queryByRole('button', { name: 'Share' })).toBeNull();
    cleanup();
    const studies = { studiesUrl: 'https://studies.test', coordinatorUrl: 'https://coordinator.test', loginIssuer: 'https://login.test/', loginClientId: 'biochef-editor' };
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ registryUrl: 'https://registry.test', ...studies })));
    await loadSettings();
    vi.unstubAllGlobals();
    await openAt('/build');
    expect(screen.getAllByRole('button', { name: 'Share' }).length).toBeGreaterThan(0);
  });
});

describe('the name of React Flow', () => {
  it('is at the top right of the canvas on a computer', async () => {
    await openAt('/build');
    const name = document.querySelector('.react-flow__attribution')!;
    expect(name.className).toContain('top');
    expect(name.className).toContain('right');
  });
});

describe('the bar over the canvas', () => {
  it('has one button to clear it', async () => {
    await openAt('/build');
    expect(screen.getAllByRole('button', { name: 'Clear' })).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Start over' })).toBeNull();
  });
});

describe('the notices in the builder', () => {
  it('stand to the right of the list of steps on a computer, and where they were once the builder is gone', async () => {
    const before = window.matchMedia;
    window.matchMedia = ((query: string) => ({ matches: true, media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
    onTestFinished(() => void (window.matchMedia = before));
    await openAt('/build');
    expect(screen.getByRole('complementary', { name: 'Blocks' })).toBeTruthy();
    expect(document.documentElement.style.getPropertyValue('--list-width')).toBe('280px');
    cleanup();
    expect(document.documentElement.style.getPropertyValue('--list-width')).toBe('');
  });
});

describe('the keyboard on the canvas', () => {
  const block = () => document.querySelector<HTMLElement>('.react-flow__node[data-id]');
  const wait = (ms: number) => act(async () => void (await new Promise((resolve) => setTimeout(resolve, ms))));

  it('has the focus on a step that just joined, and Delete takes it away', async () => {
    await openAt('/build?tool=sort');
    await wait(300);
    expect(block()?.textContent).toContain('Sort');
    expect(document.activeElement).toBe(block());
    act(() => void fireEvent.click(block()!));
    act(() => void fireEvent.keyDown(document.activeElement!, { key: 'Delete', code: 'Delete' }));
    await wait(50);
    expect(block()).toBeNull();
  });

  it('takes no block away with Delete or Backspace from a field', async () => {
    const before = window.matchMedia;
    window.matchMedia = ((query: string) => ({ matches: true, media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
    onTestFinished(() => void (window.matchMedia = before));
    await openAt('/build?tool=sort');
    await wait(300);
    act(() => void fireEvent.click(block()!));
    const field = screen.getByPlaceholderText('Find a step');
    field.focus();
    act(() => void fireEvent.keyDown(field, { key: 'Delete', code: 'Delete' }));
    act(() => void fireEvent.keyDown(field, { key: 'Backspace', code: 'Backspace' }));
    await wait(50);
    expect(block()).not.toBeNull();
  });
});

describe('the key that undoes', () => {
  const block = () => document.querySelector('.react-flow__node[data-id]');
  const wait = (ms: number) => act(async () => void (await new Promise((resolve) => setTimeout(resolve, ms))));

  it('puts back a cleared canvas with the focus in the start that opened over it, and does nothing from a field', async () => {
    const before = window.matchMedia;
    window.matchMedia = ((query: string) => ({ matches: true, media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
    onTestFinished(() => void (window.matchMedia = before));
    await openAt('/build?tool=sort');
    await wait(300);
    act(() => void fireEvent.click(screen.getByRole('button', { name: 'Clear' })));
    act(() => void fireEvent.click(screen.getByRole('button', { name: 'Clear the canvas' })));
    await wait(300);
    expect(block()).toBeNull();
    expect(screen.getByRole('dialog', { name: 'What do you start from?' }).contains(document.activeElement)).toBe(true);
    act(() => void fireEvent.keyDown(screen.getByPlaceholderText('Find a step'), { key: 'z', ctrlKey: true }));
    await wait(50);
    expect(block()).toBeNull();
    act(() => void fireEvent.keyDown(document.activeElement!, { key: 'z', ctrlKey: true }));
    await wait(100);
    expect(block()?.textContent).toContain('Sort');
    expect(screen.queryByRole('dialog', { name: 'What do you start from?' })).toBeNull();
  });
});

// Goes to another address of the page, with the builder open.
let go: NavigateFunction;
function Go() {
  go = useNavigate();
  return null;
}

describe('the start, open over an empty canvas', () => {
  const start = () => screen.queryByRole('dialog', { name: 'What do you start from?' });
  const wait = () => new Promise((resolve) => setTimeout(resolve, 300));
  const importOf = async (chosen: string | File) => {
    const click = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function (this: HTMLInputElement) {
      Object.defineProperty(this, 'files', { value: [typeof chosen === 'string' ? new File([chosen], 'mine.json') : chosen] });
      this.dispatchEvent(new Event('change'));
    });
    onTestFinished(() => click.mockRestore());
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Import' }));
      await wait();
    });
  };

  it('does not stay over a tool that comes while it is open', async () => {
    await openAt('/build');
    expect(start()).not.toBeNull();
    await act(async () => {
      go('/build?tool=sort&try=1');
      await wait();
    });
    expect(drafts.saved.at(-1)!.nodes).toHaveLength(2);
    expect(start()).toBeNull();
  });

  it('does not stay over a workflow imported from the top of the page, and stays when nothing came', async () => {
    await openAt('/build');
    await importOf('{"nodes":[],"edges":[]}');
    expect(start()).not.toBeNull();
    await importOf(JSON.stringify({ nodes: [{ id: 'sort-1', type: 'workflowNode', position: { x: 0, y: 0 }, data: { label: 'Sort', repo: 'sort', paramValues: {} } }], edges: [] }));
    expect(drafts.saved.at(-1)!.nodes).toHaveLength(1);
    expect(start()).toBeNull();
  });

  it('says that a workflow file is too big, and does not read it', async () => {
    const text = vi.fn(async () => '{}');
    await openAt('/build');
    await importOf({ name: 'mine.json', size: 2_100_000_000, text } as unknown as File);
    expect(toasts).toEqual(['mine.json is too big for this browser. It has 2.1 GB, and a file here can have 500 MB.']);
    expect(text).not.toHaveBeenCalled();
    expect(start()).not.toBeNull();
  });
});

// Every width asked about is too much for it.
const onAPhone = () => {
  const before = window.matchMedia;
  window.matchMedia = ((query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  onTestFinished(() => void (window.matchMedia = before));
};

describe('clearing the canvas on a phone', () => {
  it('says that a workflow can be opened again, and nothing of the kind of a tool being tried', async () => {
    onAPhone();
    const asked = async () => {
      act(() => void fireEvent.click(screen.getByRole('button', { name: 'More' })));
      await act(async () => void fireEvent.click(await screen.findByRole('menuitem', { name: 'Clear the canvas' })));
      return (await screen.findByRole('dialog', { name: 'Clear the canvas?' })).textContent;
    };
    await openAt('/build?tool=sort');
    expect(await asked()).toContain('You can open each workflow again from Your workflows.');
    cleanup();
    drafts.open = null;
    await openAt('/build?tool=sort&try=1');
    expect(await asked()).not.toContain('Your workflows');
  });
});

describe('the focus on a phone', () => {
  it('does not go behind the panel that covers the screen', async () => {
    onAPhone();
    await openAt('/build?tool=sort&try=1');
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 300))));
    const panel = document.querySelector('aside[aria-label="Panel"]');
    const block = document.querySelector('.react-flow__node-workflowNode');
    expect(panel).not.toBeNull();
    expect(block).not.toBeNull();
    expect(document.activeElement).not.toBe(block);
  });
});

describe('a tool sent from Explore to a canvas with work on it', () => {
  const genes = { id: 'input-1', type: 'inputWorkflowNode', position: { x: 0, y: 0 }, data: { label: 'Input', fileName: 'genes.txt', outputs: { out: { kind: 'text', data: 'b\na\n' } } } };
  const sorted = { id: 'sort-1', type: 'workflowNode', position: { x: 0, y: 140 }, data: { label: 'Sort', repo: 'sort', paramValues: {} } };
  const line = { id: 'l1', source: 'input-1', sourceHandle: 'out', target: 'sort-1', targetHandle: 'in' };
  const wait = (ms: number) => act(async () => void (await new Promise((resolve) => setTimeout(resolve, ms))));
  const last = () => drafts.saved.at(-1)!;
  const question = () => screen.queryByRole('dialog', { name: 'Where does Sort go?' });

  beforeEach(() => {
    drafts.open = { nodes: [genes, sorted], edges: [line] } as unknown as WorkflowFile;
  });

  it('asks where it goes, with a new workflow first and focused, and puts nothing on the canvas yet', async () => {
    await openAt('/build?tool=sort');
    const choices = [...question()!.querySelectorAll('button')].map((button) => button.textContent);
    expect(choices).toEqual(['Start a new workflow', 'After Sort, in New workflow', 'After genes.txt, in New workflow', 'Cancel']);
    expect(document.activeElement?.textContent).toBe('Start a new workflow');
    expect(last().nodes).toHaveLength(2);
  });

  it('goes after the block chosen, joined to it, chosen, and with the focus', async () => {
    await openAt('/build?tool=sort');
    act(() => void fireEvent.click(screen.getByRole('button', { name: 'After Sort, in New workflow' })));
    // The block is drawn when the first act ends, and the focus goes to it later.
    await wait(50);
    await wait(300);
    // Sort was already on the canvas, and goes in once more.
    expect(last().nodes.filter((node) => node.data.label === 'Sort')).toHaveLength(2);
    const added = last().nodes.find((node) => !['input-1', 'sort-1'].includes(node.id))!;
    expect(last().edges.map((edge) => `${edge.source} ${edge.target}`)).toContain(`sort-1 ${added.id}`);
    expect(added.position.y).toBeGreaterThan(sorted.position.y);
    expect(question()).toBeNull();
    expect(document.activeElement).toBe(document.querySelector(`.react-flow__node[data-id="${added.id}"]`));
  });

  it('starts a workflow of its own, joined to nothing, even with a block chosen', async () => {
    drafts.open = { nodes: [genes, { ...sorted, selected: true }], edges: [line] } as unknown as WorkflowFile;
    await openAt('/build?tool=sort');
    act(() => void fireEvent.click(screen.getByRole('button', { name: 'Start a new workflow' })));
    await wait(300);
    const added = last().nodes.find((node) => !['input-1', 'sort-1'].includes(node.id))!;
    expect(added).toBeTruthy();
    expect(last().edges.filter((edge) => edge.source === added.id || edge.target === added.id)).toEqual([]);
  });

  it('puts nothing on the canvas with Cancel or with Escape', async () => {
    await openAt('/build?tool=sort');
    act(() => void fireEvent.click(screen.getByRole('button', { name: 'Cancel' })));
    await wait(300);
    expect(question()).toBeNull();
    expect(last().nodes).toHaveLength(2);
    cleanup();
    await openAt('/build?tool=sort');
    act(() => void fireEvent.keyDown(document.activeElement!, { key: 'Escape' }));
    await wait(300);
    expect(question()).toBeNull();
    expect(last().nodes).toHaveLength(2);
  });

  it('draws the block of the choice under the focus with an outline', async () => {
    await openAt('/build?tool=sort');
    act(() => screen.getByRole('button', { name: 'After genes.txt, in New workflow' }).focus());
    expect(document.querySelector('[data-outline]')?.getAttribute('data-outline')).toBe('input-1');
    act(() => screen.getByRole('button', { name: 'Start a new workflow' }).focus());
    expect(document.querySelector('[data-outline]')).toBeNull();
  });

  it('asks on a canvas with only data, and goes in once', async () => {
    drafts.open = { nodes: [genes], edges: [] } as unknown as WorkflowFile;
    await openAt('/build?tool=sort');
    expect(screen.getByRole('button', { name: 'After genes.txt, in New workflow' })).toBeTruthy();
    act(() => void fireEvent.click(screen.getByRole('button', { name: 'After genes.txt, in New workflow' })));
    await wait(300);
    expect(last().nodes.filter((node) => node.data.label === 'Sort')).toHaveLength(1);
    expect(last().edges).toHaveLength(1);
  });
});

describe('a tool tried apart', () => {
  const genes = { id: 'input-1', type: 'inputWorkflowNode', position: { x: 0, y: 0 }, data: { label: 'Input', fileName: 'genes.txt', outputs: { out: { kind: 'text', data: 'b\na\n' } } } };
  const wait = (ms: number) => act(async () => void (await new Promise((resolve) => setTimeout(resolve, ms))));
  const last = () => drafts.saved.at(-1)!;

  it('joins nothing, and can go after a block of another workflow, without its examples', async () => {
    drafts.open = { nodes: [genes], edges: [] } as unknown as WorkflowFile;
    await openAt('/build?tool=sort&try=1');
    await wait(300);
    const step = last().nodes.find((node) => node.data.label === 'Sort')!;
    expect(last().edges.map((edge) => edge.source)).not.toContain('input-1');
    act(() => void fireEvent.click(screen.getByRole('button', { name: 'Add to workflow' })));
    const question = screen.getByRole('dialog', { name: 'Where does Sort go?' });
    expect([...question.querySelectorAll('button')].map((button) => button.textContent)).toEqual(['After genes.txt, in New workflow', 'Cancel']);
    act(() => void fireEvent.click(screen.getByRole('button', { name: 'After genes.txt, in New workflow' })));
    await wait(300);
    expect(last().nodes.map((node) => node.id).sort()).toEqual(['input-1', step.id].sort());
    expect(last().edges.map((edge) => `${edge.source} ${edge.target}`)).toEqual([`input-1 ${step.id}`]);
    expect(screen.queryByRole('button', { name: 'Add to workflow' })).toBeNull();
  });

  it('has no Add to workflow with nowhere else to go', async () => {
    await openAt('/build?tool=sort&try=1');
    await wait(300);
    expect(screen.queryByRole('button', { name: 'Add to workflow' })).toBeNull();
  });
});
