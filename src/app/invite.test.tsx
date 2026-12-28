// @vitest-environment happy-dom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadSettings } from '../services/settings';
import App from './App';

vi.mock('../features/studies/StudiesPage', () => ({ default: () => <p>The list of studies</p> }));

const STUDIES = { studiesUrl: 'https://studies.test', coordinatorUrl: 'https://coordinator.test', loginIssuer: 'https://login.test/', loginClientId: 'biochef-editor' };
const SECRET = 'a-secret-that-opens-the-study';

async function open(address: string) {
  window.location.hash = address;
  render(<App />);
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
}

beforeEach(async () => {
  localStorage.clear();
  sessionStorage.clear();
  vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ registryUrl: 'https://registry.test', ...STUDIES })));
  await loadSettings();
  vi.unstubAllGlobals();
});
afterEach(() => cleanup());

describe('the link of an invitation', () => {
  it('keeps the secret in this tab only, and takes it out of the address at once', async () => {
    const before = history.length;
    await open(`#/invite/sha256:${'a'.repeat(64)}/${SECRET}`);
    expect(window.location.hash).toBe('#/studies');
    expect(window.location.href).not.toContain(SECRET);
    expect(history.length).toBeLessThanOrEqual(before + 1);
    expect(JSON.parse(sessionStorage.getItem('biochef.invitation')!)).toEqual({ id: `sha256:${'a'.repeat(64)}`, secret: SECRET, signed: null });
    expect(JSON.stringify({ ...localStorage })).not.toContain(SECRET);
  });

  it('asks someone without a session to sign in to read it, and comes back here', async () => {
    await open(`#/invite/sha256:${'a'.repeat(64)}/${SECRET}`);
    expect(screen.getByRole('heading', { name: 'Someone invites you to a study on BioChef' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sign in to read it' })).toBeTruthy();
    expect(screen.getByText('LS Login brings you back here.')).toBeTruthy();
  });

  it('leaves the studies page as it was without an invitation', async () => {
    await open('#/studies');
    expect(screen.getByRole('button', { name: 'Sign in with LS Login' })).toBeTruthy();
  });
});
