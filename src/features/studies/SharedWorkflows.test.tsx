// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { takeForBuilder } from '../../services/forBuilder';
import { NeedsLogin } from '../../services/http';
import type { StoredWorkflow } from '../../services/studies';
import { summary, V, version, view } from './fixtures';
import { NOT_SENT, SharedWorkflows, TAKEN_BACK } from './SharedWorkflows';
import type { Study } from './study';

const svc = vi.hoisted(() => ({ withdrawn: [] as string[], fails: null as Error | null }));
vi.mock('../../services/login/login', async (original) => ({
  ...(await original<typeof import('../../services/login/login')>()),
  session: () => ({ person: { issuer: 'https://login.test/', sub: 'b@example.org' } }),
}));
vi.mock('../../services/studies', () => ({
  studies: {
    withdrawWorkflow: async (_id: string, digest: string) => {
      if (svc.fails) throw svc.fails;
      svc.withdrawn.push(digest);
    },
  },
}));

const shared = (digest: string, change: Partial<StoredWorkflow> = {}): StoredWorkflow => ({
  digest,
  study_version: 1,
  withdrawn: false,
  workflow: V.canvas_workflow as unknown as StoredWorkflow['workflow'],
  about: { name: 'Allele frequency', canvas: V.canvas_file },
  added_by: 'm-01',
  added_at: '2026-12-24T10:00:00Z',
  asked_at: null,
  nodes: [],
  ...change,
});

function show(workflows: StoredWorkflow[], role: 'member' | 'proposer' = 'member') {
  const stored = version([]);
  const study = { summary: summary({ role }), view: view([stored], { workflows }), draft: V.draft, nodes: [], facts: {} } as unknown as Study;
  const reload = vi.fn();
  render(
    <MemoryRouter initialEntries={['/studies/x']}>
      <Routes>
        <Route path="/studies/x" element={<SharedWorkflows study={study} version={stored} reload={reload} />} />
        <Route path="/build" element={<p>The builder</p>} />
      </Routes>
    </MemoryRouter>,
  );
  return reload;
}
const row = (text: RegExp) => screen.getByText(text).closest('li') as HTMLElement;

beforeEach(() => {
  svc.withdrawn = [];
  svc.fails = null;
  sessionStorage.clear();
});
afterEach(cleanup);

describe('the workflows of a study', () => {
  it('each with its name, version, who shared it and when, and that no node has it yet', () => {
    show([shared('sha256:a', { added_at: '2026-12-24T10:00:00Z' }), shared('sha256:b', { added_at: '2026-12-24T10:00:00Z', added_by: 'm-02' }), shared('sha256:c', { about: { name: 'Reads', canvas: {} }, added_by: null, withdrawn: true })]);
    const first = row(/^Shared by Researcher A/);
    expect(first.textContent).toContain('Allele frequency, version 1');
    expect(first.textContent).toContain('Shared by Researcher A on 24 Dec 2026');
    expect(first.textContent).toContain(NOT_SENT);
    expect(row(/^Shared by you/).textContent).toContain('Allele frequency, version 2');
    const gone = row(/^Shared by someone who left the study/);
    expect(gone.textContent).toContain(TAKEN_BACK);
    expect(within(gone).queryByRole('button', { name: 'Take it back' })).toBeNull();
  });

  it('lets only whoever shared it, or created the study, take it back', () => {
    show([shared('sha256:a'), shared('sha256:b', { added_by: 'm-02' })]);
    expect(within(row(/^Shared by Researcher A/)).queryByRole('button', { name: 'Take it back' })).toBeNull();
    expect(within(row(/^Shared by you/)).getByRole('button', { name: 'Take it back' })).toBeTruthy();
    cleanup();
    show([shared('sha256:a')], 'proposer');
    expect(screen.getByRole('button', { name: 'Take it back' })).toBeTruthy();
  });

  it('does not offer to take back one taken back already', () => {
    show([shared('sha256:b', { added_by: 'm-02', withdrawn: true })], 'proposer');
    expect(screen.getByText(TAKEN_BACK)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Take it back' })).toBeNull();
  });

  it('asks before taking it back, and says it cannot be undone', async () => {
    const reload = show([shared('sha256:b', { added_by: 'm-02' })]);
    fireEvent.click(screen.getByRole('button', { name: 'Take it back' }));
    const asked = await screen.findByRole('dialog');
    expect(asked.textContent).toContain('You can’t undo it.');
    fireEvent.click(within(asked).getByRole('button', { name: 'Keep it' }));
    expect(svc.withdrawn).toEqual([]);
    fireEvent.click(within(row(/^Shared by you/)).getByRole('button', { name: 'Take it back' }));
    const again = (await screen.findAllByRole('dialog')).at(-1) as HTMLElement;
    await act(async () => fireEvent.click(within(again).getByRole('button', { name: 'Take it back' })));
    expect(svc.withdrawn).toEqual(['sha256:b']);
    expect(reload).toHaveBeenCalled();
  });

  it('says why it could not take it back, with the sign in when the session ended', async () => {
    svc.fails = new NeedsLogin();
    const reload = show([shared('sha256:b', { added_by: 'm-02' })]);
    fireEvent.click(screen.getByRole('button', { name: 'Take it back' }));
    const dialog = await screen.findByRole('dialog');
    await act(async () => fireEvent.click(within(dialog).getByRole('button', { name: 'Take it back' })));
    expect(within(dialog).getByRole('alert').textContent).toBe('Your session ended. Sign in again to go on.');
    expect(within(dialog).getByRole('button', { name: 'Sign in again' })).toBeTruthy();
    expect(reload).not.toHaveBeenCalled();
  });

  it('opens one in the builder with its drawing and the workflow the nodes see', () => {
    show([shared('sha256:a')]);
    fireEvent.click(screen.getByRole('button', { name: 'Open in the builder' }));
    expect(screen.getByText('The builder')).toBeTruthy();
    expect(takeForBuilder()).toEqual({ name: 'Allele frequency', drawing: V.canvas_file, workflow: V.canvas_workflow, digest: 'sha256:a' });
    expect(takeForBuilder()).toBeNull();
  });
});
