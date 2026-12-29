// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { StrictMode } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, onTestFinished, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkflowFile } from '../core/workflow/file';
import type { Tool } from '../services/registry/types';
import { loadSettings } from '../services/settings';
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
const drafts = vi.hoisted(() => ({ saved: [] as WorkflowFile[] }));
vi.mock('../services/drafts', () => ({
  // Both openings of a page mounted twice start before either ends.
  loadDraft: async () => null,
  saveDraft: (canvas: WorkflowFile) => drafts.saved.push(canvas),
}));
const template = { file: 'read-mapping.json', name: 'Read mapping', sentence: 'Maps reads.', takes: ['FASTQ'], group: 'Reads' };
vi.mock('../services/templates', () => ({
  loadTemplates: async () => [template],
  loadTemplate: async () => ({ nodes: [], edges: [] }),
  templatesUsing: async () => [template],
}));
const toasts = vi.hoisted(() => [] as string[]);
vi.mock('../ui/Toasts', () => ({ toast: (notice: { title: string }) => toasts.push(notice.title), closeToast: () => undefined }));

let where = '';
function Where() {
  const location = useLocation();
  where = location.pathname + location.search;
  return null;
}

async function openAt(address: string) {
  render(
    <StrictMode>
      <MemoryRouter initialEntries={[address]}>
        <Routes>
          <Route path="/build" element={<BuildPage />} />
        </Routes>
        <Where />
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

describe('the focus on a phone', () => {
  it('does not go behind the panel that covers the screen', async () => {
    const before = window.matchMedia;
    window.matchMedia = ((query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
    onTestFinished(() => void (window.matchMedia = before));
    await openAt('/build?tool=sort&try=1');
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 300))));
    const panel = document.querySelector('aside[aria-label="Panel"]');
    const block = document.querySelector('.react-flow__node-workflowNode');
    expect(panel).not.toBeNull();
    expect(block).not.toBeNull();
    expect(document.activeElement).not.toBe(block);
  });
});
