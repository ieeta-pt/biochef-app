// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { takeForBuilder } from '../../services/forBuilder';
import type { StoredWorkflow } from '../../services/studies';
import { summary, V, version, view } from './fixtures';
import { NOT_ITS_DIGEST, NOT_SENT, SharedWorkflows, TAKEN_BACK } from './SharedWorkflows';
import type { Study } from './study';

const svc = vi.hoisted(() => ({ withdrawn: [] as string[], asked: [] as string[], offline: false, release: null as null | (() => void) }));
vi.mock('../../services/login/login', async (original) => ({
  ...(await original<typeof import('../../services/login/login')>()),
  session: () => ({ person: { issuer: 'https://login.test/', sub: 'b@example.org' } }),
}));
vi.mock('../../services/studies', async () => {
  const { ApiError } = await import('../../services/http');
  return {
    studies: {
      withdrawWorkflow: async (_id: string, digest: string) => void svc.withdrawn.push(digest),
      askWorkflow: async (_id: string, digest: string) => {
        if (svc.offline) throw new ApiError('You are offline.');
        svc.asked.push(digest);
        await new Promise<void>((resolve) => (svc.release = resolve));
      },
    },
  };
});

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
  svc.asked = [];
  svc.offline = false;
  svc.release = null;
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

  it('opens one in the builder with its drawing and the workflow the nodes see', () => {
    show([shared('sha256:a')]);
    fireEvent.click(screen.getByRole('button', { name: 'Open in the builder' }));
    expect(screen.getByText('The builder')).toBeTruthy();
    expect(takeForBuilder()).toEqual({ name: 'Allele frequency', drawing: V.canvas_file, workflow: V.canvas_workflow, digest: 'sha256:a' });
    expect(takeForBuilder()).toBeNull();
  });

  it('asks the nodes to approve it, after saying what each manager reads, with the digest made here', async () => {
    const reload = show([shared(V.canvas_workflow_digest)]);
    fireEvent.click(screen.getByRole('button', { name: 'Ask the nodes to approve it' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('The manager of node-a reads this, and decides.');
    expect(dialog.textContent).toContain('bcftools.view');
    expect(dialog.textContent).toContain('format = %CHROM');
    expect(dialog.textContent).toMatch(/What comes back from each node: .* of bcftools\./);
    const button = within(dialog).getByRole('button', { name: 'Ask the nodes' });
    await act(async () => {
      fireEvent.click(button);
      fireEvent.click(button);
    });
    await vi.waitFor(() => expect(svc.asked).toEqual([V.canvas_workflow_digest]));
    await act(async () => svc.release?.());
    expect(reload).toHaveBeenCalled();
    expect(svc.asked).toEqual([V.canvas_workflow_digest]);
  });

  it('does not ask when the registry gives the workflow the digest of another', async () => {
    show([shared(V.workflow_digest)]);
    fireEvent.click(screen.getByRole('button', { name: 'Ask the nodes to approve it' }));
    const dialog = await screen.findByRole('dialog');
    await act(async () => fireEvent.click(within(dialog).getByRole('button', { name: 'Ask the nodes' })));
    expect(svc.asked).toEqual([]);
    expect((await within(dialog).findByRole('alert')).textContent).toBe(NOT_ITS_DIGEST);
  });

  it('says so when there is no connection, and keeps the dialog to try again', async () => {
    svc.offline = true;
    const reload = show([shared(V.canvas_workflow_digest)]);
    fireEvent.click(screen.getByRole('button', { name: 'Ask the nodes to approve it' }));
    const dialog = await screen.findByRole('dialog');
    await act(async () => fireEvent.click(within(dialog).getByRole('button', { name: 'Ask the nodes' })));
    expect((await within(dialog).findByRole('alert')).textContent).toBe('You are offline.');
    expect(reload).not.toHaveBeenCalled();
    expect(within(dialog).getByRole('button', { name: 'Ask the nodes' }).hasAttribute('disabled')).toBe(false);
  });

  it('offers to ask only for one not asked yet, not taken back, and to a member of its version', () => {
    show([shared('sha256:a', { asked_at: '2026-12-24T11:00:00Z' }), shared('sha256:b', { withdrawn: true })]);
    expect(screen.queryByRole('button', { name: 'Ask the nodes to approve it' })).toBeNull();
    expect(screen.getByText('Sent to the nodes')).toBeTruthy();
  });
});
