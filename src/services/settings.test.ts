import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadSettings, parseSettings, settings, SettingsError } from './settings';

const STUDIES = {
  studiesUrl: 'https://studies.example.org',
  coordinatorUrl: 'https://coordinator.example.org',
  loginIssuer: 'https://login.example.org/oidc/',
  loginClientId: 'editor',
};
const json = (value: unknown) => JSON.stringify(value);

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('parseSettings', () => {
  it('reads every setting, with the studies together', () => {
    const parsed = parseSettings(json({
      registryUrl: 'https://tools.example.org',
      catalogPackage: 'catalogue',
      siteListRegistryUrl: 'https://sites.example.org',
      siteListPublicKey: 'MCowBQYDK2VwAyEA',
      ...STUDIES,
    }));
    expect(parsed).toEqual({
      registryUrl: 'https://tools.example.org',
      catalogPackage: 'catalogue',
      catalogPublicJwk: undefined,
      siteListRegistryUrl: 'https://sites.example.org',
      siteListPublicKey: 'MCowBQYDK2VwAyEA',
      studies: STUDIES,
    });
    expect(console.warn).not.toHaveBeenCalled();
  });

  it('runs with only the registry, and empty texts count as missing', () => {
    // This is what the image serves when only REGISTRY_URL is set.
    const parsed = parseSettings(json({
      registryUrl: 'https://tools.example.org',
      catalogPackage: '',
      siteListRegistryUrl: '',
      siteListPublicKey: '',
      studiesUrl: '', coordinatorUrl: '', loginIssuer: '', loginClientId: '',
    }));
    expect(parsed).toEqual({
      registryUrl: 'https://tools.example.org',
      catalogPackage: 'biochef-plugins-index',
      catalogPublicJwk: undefined,
      siteListRegistryUrl: 'https://tools.example.org',
      siteListPublicKey: undefined,
    });
    expect(console.warn).not.toHaveBeenCalled();
  });

  it('goes on without studies when one of the four is missing, and says which', () => {
    const parsed = parseSettings(json({ registryUrl: 'https://tools.example.org', ...STUDIES, loginClientId: '' }));
    expect(parsed.studies).toBeUndefined();
    expect(parsed.registryUrl).toBe('https://tools.example.org');
    expect(console.warn).toHaveBeenCalledWith('settings.json has no loginClientId, so studies are off.');
  });

  it.each([
    ['HTML, as a server that does not know the file answers', '<!doctype html><html><body>BioChef</body></html>', 'not JSON'],
    ['a list', '[]', 'not a JSON object'],
    ['no registry', json({ catalogPackage: 'catalogue' }), 'which registry'],
    ['an empty registry', json({ registryUrl: '' }), 'which registry'],
    ['a registry that is not text', json({ registryUrl: 5 }), 'registryUrl that is not text'],
  ])('refuses %s', (_case, body, message) => {
    expect(() => parseSettings(body)).toThrow(SettingsError);
    expect(() => parseSettings(body)).toThrow(message);
  });
});

describe('loadSettings', () => {
  it('keeps what the server sent for the rest of the page', async () => {
    vi.stubGlobal('fetch', async () => new Response(json({ registryUrl: 'https://tools.example.org' })));
    await loadSettings();
    expect(settings().registryUrl).toBe('https://tools.example.org');
  });

  it('says what the server answered when the file is not there', async () => {
    vi.stubGlobal('fetch', async () => new Response('not found', { status: 404 }));
    await expect(loadSettings()).rejects.toThrow('The server answered 404.');
  });

  it('says the server did not answer', async () => {
    vi.stubGlobal('fetch', async () => { throw new TypeError('fetch failed'); });
    await expect(loadSettings()).rejects.toThrow('The server did not answer.');
  });
});
