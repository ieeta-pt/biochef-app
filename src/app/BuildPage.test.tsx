// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react';
import { StrictMode } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
const toasts = vi.hoisted(() => [] as string[]);
vi.mock('../ui/Toasts', () => ({ toast: (notice: { title: string }) => toasts.push(notice.title), closeToast: () => undefined }));

async function openAt(address: string) {
  render(
    <StrictMode>
      <MemoryRouter initialEntries={[address]}>
        <Routes>
          <Route path="/build" element={<BuildPage />} />
        </Routes>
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
