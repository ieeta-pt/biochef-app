// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { components } from './api';

type S = components['schemas'];
// tsc fails here if one of the fields the editor uses leaves the coordinator's description.
type Has<T, K extends PropertyKey> = K extends keyof T ? true : never;
const fields: [Has<S['StudyDraft'], 'name'>, Has<S['StudyDraft'], 'starts_at'>, Has<S['TaskState'], 'step'>, Has<S['VersionDecision'], 'study_digest'>] = [true, true, true, true];

const SETTINGS = {
  registryUrl: 'https://registry.example.org',
  studiesUrl: 'https://studies.example.org',
  coordinatorUrl: 'https://coordinator.example.org',
  loginIssuer: 'https://login.example.org/',
  loginClientId: 'biochef-editor',
};
const fetchMock = vi.fn<(request: Request) => Promise<Response>>();

beforeEach(async () => {
  vi.resetModules();
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(SETTINGS))));
  const { loadSettings } = await import('../settings');
  await loadSettings('https://editor.example.org/settings.json');
  vi.stubGlobal('fetch', fetchMock);
  sessionStorage.setItem('biochef.login.session', JSON.stringify({ person: { issuer: 'i', sub: 's' }, idToken: 'id-token', expiresAt: Date.now() + 3_600_000 }));
});

afterEach(() => {
  vi.unstubAllGlobals();
  fetchMock.mockReset();
  sessionStorage.clear();
});

describe('the coordinator', () => {
  it('has in its description every field the editor reads', () => {
    expect(fields).toEqual([true, true, true, true]);
    const text = readFileSync('src/services/coordinator/api.d.ts', 'utf8');
    const schema = (name: string) => text.slice(text.indexOf(`        ${name}: {`), text.indexOf('\n        };', text.indexOf(`        ${name}: {`)));
    expect(schema('StudyDraft')).toMatch(/\bname\?/);
    expect(schema('StudyDraft')).toMatch(/\bstarts_at\?/);
    expect(schema('TaskState')).toMatch(/\bstep\?/);
    expect(schema('VersionDecision')).toMatch(/\bstudy_digest\?/);
  });

  it('is asked with the ID token, at the address of the settings', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify([{ node: 'node-a', status: 'online', last_poll_at: null, queue_length: 0 }]), { headers: { 'Content-Type': 'application/json' } }));
    const { coordinator } = await import('.');
    const { data } = await coordinator().GET('/api/v1/sites');
    expect(data?.[0].node).toBe('node-a');
    const request = fetchMock.mock.calls[0][0];
    expect(request.url).toBe('https://coordinator.example.org/api/v1/sites');
    expect(request.headers.get('Authorization')).toBe('Bearer id-token');
  });

  it('turns a problem into a phrase', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ title: 'Conflict', status: 409, detail: 'another job has this request_id' }), { status: 409 }));
    const { coordinator } = await import('.');
    await expect(coordinator().POST('/api/v1/studies/{study_id}/jobs', { params: { path: { study_id: 'sha256:x' } }, body: { request_id: 'r', tasks: [] } })).rejects.toThrow('Another job has this request_id.');
  });
});

describe('the studies registry', () => {
  it('sends a join request with or without the secret of the invitation', async () => {
    fetchMock.mockImplementation(async () => new Response(JSON.stringify({ digest: 'sha256:d' })));
    const { studies } = await import('../studies');
    await studies.join('sha256:a/b', { role: 'runs_jobs' } as never, 'secret');
    await studies.join('sha256:a/b', { role: 'runs_jobs' } as never);
    const [first, second] = fetchMock.mock.calls.map(([request]) => request);
    expect(first.url).toBe('https://studies.example.org/api/v1/studies/sha256%3Aa%2Fb/join-requests');
    expect(await first.json()).toEqual({ join_request: { role: 'runs_jobs' }, secret: 'secret' });
    expect(await second.json()).toEqual({ join_request: { role: 'runs_jobs' } });
  });

  it('sends an acceptance with no sealed tokens, and reads a 204 as nothing', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
    const { studies } = await import('../studies');
    expect(await studies.accept('s', 1, { member: 'm-02' } as never)).toBeUndefined();
    const request = fetchMock.mock.calls[0][0];
    expect(request.url).toBe('https://studies.example.org/api/v1/studies/s/versions/1/acceptances');
    expect(await request.json()).toEqual({ acceptance: { member: 'm-02' }, sealed_tokens: {} });
  });

  it('says studies are off when the settings have none', async () => {
    vi.resetModules();
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ registryUrl: 'https://registry.example.org' }))));
    const { loadSettings } = await import('../settings');
    await loadSettings('https://editor.example.org/settings.json');
    const { studies } = await import('../studies');
    await expect(studies.list()).rejects.toThrow('Studies are not set up in this BioChef.');
  });
});
