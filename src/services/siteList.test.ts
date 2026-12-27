// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import V from '../core/signed/vectors.json';

const REGISTRY = 'https://registry.example.org';
const bytes = (text: string) => new TextEncoder().encode(text);

async function digestOf(data: Uint8Array): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', data as Uint8Array<ArrayBuffer>));
  return 'sha256:' + [...hash].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// A registry that serves one site list, and counts how often it is asked.
async function serve(raw: string, signature: string) {
  const list = bytes(raw);
  const sig = bytes(signature);
  const blobs = new Map([[await digestOf(list), list], [await digestOf(sig), sig]]);
  const manifest = {
    schemaVersion: 2,
    layers: [
      { mediaType: 'application/vnd.biochef.site-list+json', digest: await digestOf(list), annotations: { 'org.opencontainers.image.title': 'site-list.json' } },
      { mediaType: 'application/vnd.biochef.site-list-signature', digest: await digestOf(sig), annotations: { 'org.opencontainers.image.title': 'site-list.sig' } },
    ],
  };
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.endsWith('/settings.json')) {
      return new Response(JSON.stringify({ registryUrl: REGISTRY, siteListPublicKey: V.site_list.public_key_spki }));
    }
    if (url === `${REGISTRY}/v2/biochef-site-list/manifests/latest`) return new Response(JSON.stringify(manifest));
    const blob = blobs.get(url.split('/blobs/')[1]);
    return blob ? new Response(blob as Uint8Array<ArrayBuffer>) : new Response('', { status: 404 });
  });
  vi.stubGlobal('fetch', fetchMock);
  const { loadSettings } = await import('./settings');
  await loadSettings('https://editor.example.org/settings.json');
  return fetchMock;
}

async function load() {
  return import('./siteList');
}

beforeEach(() => {
  vi.resetModules();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
  localStorage.clear();
});

const reversion = (version: number, expiresAt = '2036-12-31T00:00:00Z') =>
  JSON.stringify({ ...JSON.parse(V.site_list.raw), version, expires_at: expiresAt });

describe('the site list', () => {
  it('reads a list signed with the key of the settings, and keeps it five minutes', async () => {
    const fetchMock = await serve(V.site_list.raw, V.site_list.signature);
    const { readSiteList, currentSiteList } = await load();
    const { list, expired } = await readSiteList();
    expect(expired).toBe(false);
    expect(list.nodes[0].node).toBe('node-a');
    expect((await currentSiteList()).version).toBe(1766448000);
    expect(fetchMock.mock.calls.filter(([url]) => String(url).includes('/manifests/'))).toHaveLength(1);
    expect(localStorage.getItem('biochef.site-list.seen')).toBe('1766448000');
  });

  it('asks again after five minutes', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const fetchMock = await serve(V.site_list.raw, V.site_list.signature);
    const { readSiteList } = await load();
    await readSiteList();
    vi.setSystemTime(Date.now() + 5 * 60_000 + 1);
    await readSiteList();
    expect(fetchMock.mock.calls.filter(([url]) => String(url).includes('/manifests/'))).toHaveLength(2);
  });

  it('refuses a list with another signature', async () => {
    await serve(reversion(1766448001), V.site_list.signature);
    const { readSiteList } = await load();
    await expect(readSiteList()).rejects.toThrow('is not signed with the key of this BioChef');
  });

  it('says it could not be read when the registry has no list', async () => {
    const fetchMock = await serve(V.site_list.raw, V.site_list.signature);
    const answer = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (input) => (String(input).includes('/manifests/') ? new Response('', { status: 404 }) : answer(input)));
    const { readSiteList, SiteListError } = await load();
    const error = await readSiteList().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SiteListError);
    expect((error as Error).message).toBe('The list of nodes could not be read. Try again in a moment.');
  });

  it('says it could not be read when the registry does not answer', async () => {
    const fetchMock = await serve(V.site_list.raw, V.site_list.signature);
    fetchMock.mockImplementation(async () => {
      throw new TypeError('Failed to fetch');
    });
    const { readSiteList, SiteListError } = await load();
    const error = await readSiteList().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SiteListError);
    expect((error as Error).message).toBe('The list of nodes could not be read. Try again in a moment.');
  });

  it('refuses a list older than the last one this browser saw', async () => {
    localStorage.setItem('biochef.site-list.seen', '1766448001');
    await serve(V.site_list.raw, V.site_list.signature);
    const { readSiteList } = await load();
    await expect(readSiteList()).rejects.toThrow('older than one this browser has seen');
  });

  it('still reads the list in a browser that blocks storage', async () => {
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new DOMException('Blocked', 'SecurityError');
    });
    await serve(V.site_list.raw, V.site_list.signature);
    const { readSiteList } = await load();
    expect((await readSiteList()).list.nodes).toHaveLength(1);
    vi.restoreAllMocks();
  });

  it('shows a list past its date, but does not let it be used', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2037-01-01T00:00:00Z'));
    await serve(V.site_list.raw, V.site_list.signature);
    const { readSiteList, currentSiteList, SiteListExpired } = await load();
    expect((await readSiteList()).expired).toBe(true);
    await expect(currentSiteList()).rejects.toBeInstanceOf(SiteListExpired);
    await expect(currentSiteList()).rejects.toThrow('The list of nodes ended on 31 December 2036.');
  });

  it('refuses a layer whose bytes are not its digest', async () => {
    const fetchMock = await serve(V.site_list.raw, V.site_list.signature);
    const real = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (input) => {
      const response = await real(input);
      return String(input).includes('/blobs/') ? new Response(bytes(V.site_list.raw + ' ') as Uint8Array<ArrayBuffer>) : response;
    });
    const { readSiteList } = await load();
    await expect(readSiteList()).rejects.toThrow('could not be read');
  });

  it('says so when the settings have no key for the list', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ registryUrl: REGISTRY }))));
    const { loadSettings } = await import('./settings');
    await loadSettings('https://editor.example.org/settings.json');
    const { readSiteList } = await load();
    await expect(readSiteList()).rejects.toThrow('has no key for the list of nodes');
  });
});
