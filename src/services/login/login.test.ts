// @vitest-environment happy-dom
// @vitest-environment-options {"url": "https://editor.test/"}
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkflowFile } from '../../core/workflow/file';

const writes = vi.hoisted(() => ({ release: () => {}, done: false }));
vi.mock('../blobStore', () => ({
  putBlob: () =>
    new Promise<void>((resolve) => {
      writes.release = () => {
        writes.done = true;
        resolve();
      };
    }),
  getBlob: async () => null,
  removeUnreferencedBlobs: async () => {},
}));

const { loadSettings } = await import('../settings');
const { saveDraft } = await import('../drafts');
const login = await import('./login');
const { PHRASES, browser, finishLogin, idToken, openAccountPage, session, signOut, startLogin, takeNotice, takeReturn, whenSignedOut } = login;

const ISSUER = 'https://login.test/oidc/';
const CLIENT = 'biochef-editor';

// An LS Login to pretend with: one RS256 key, its discovery document, and a token endpoint.
async function rsaKey() {
  return crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  );
}
const key = await rsaKey();
const otherKey = await rsaKey();
const jwk = { ...(await crypto.subtle.exportKey('jwk', key.publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };

const encode = (value: unknown) =>
  btoa(JSON.stringify(value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

async function sign(claims: Record<string, unknown>, with_ = key.privateKey) {
  const input = `${encode({ alg: 'RS256', kid: 'k1', typ: 'JWT' })}.${encode(claims)}`;
  const signature = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', with_, new TextEncoder().encode(input)));
  return `${input}.${btoa(String.fromCharCode(...signature)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`;
}

let change: (claims: Record<string, unknown>) => Record<string, unknown> = (claims) => claims;
let signer = key.privateKey;
let nonceAsked = '';
let tokens: 'answers' | 'does not answer' | 'is down' = 'answers';
const patient: boolean[] = [];
// The clock of the page, which does not follow the time of the computer.
let ticks = 0;
const aLittleLater = () => void (ticks += 2 * 60_000);

async function fakeFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = String(input instanceof Request ? input.url : input);
  patient.push(init?.signal instanceof AbortSignal);
  if (url === `${ISSUER}token` && tokens === 'does not answer') throw new TypeError('Failed to fetch');
  if (url === `${ISSUER}token` && tokens === 'is down') return new Response('Down', { status: 503 });
  const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
  if (url === `${ISSUER}.well-known/openid-configuration`) {
    return json({
      issuer: ISSUER,
      authorization_endpoint: `${ISSUER}authorize`,
      token_endpoint: `${ISSUER}token`,
      jwks_uri: `${ISSUER}jwk`,
      id_token_signing_alg_values_supported: ['RS256'],
    });
  }
  if (url === `${ISSUER}jwk`) return json({ keys: [jwk] });
  if (url === `${ISSUER}token`) {
    const body = new URLSearchParams(String(init?.body));
    if (body.get('code') !== 'the-code' || !body.get('code_verifier')) return new Response('{}', { status: 400 });
    const now = Math.floor(Date.now() / 1000);
    const claims = change({ iss: ISSUER, aud: CLIENT, sub: 'ana-sub', name: 'Ana Silva', email: 'ana@example.org', iat: now, exp: now + 600, nonce: nonceAsked });
    return json({ access_token: 'an-access-token', token_type: 'Bearer', expires_in: 600, id_token: await sign(claims, signer) });
  }
  return new Response('not here', { status: 404 });
}

const left: string[] = [];

// Asks to log in, and comes back as LS Login would, with a code or an error.
async function goAndComeBack(answer: Record<string, string> = { code: 'the-code' }, options: Parameters<typeof startLogin>[0] = {}) {
  await startLogin(options);
  const asked = new URL(left[left.length - 1]);
  nonceAsked = asked.searchParams.get('nonce')!;
  const back = new URLSearchParams({ state: asked.searchParams.get('state')!, ...answer });
  window.history.pushState(null, '', `/?${back}`);
  await finishLogin();
  return asked;
}

beforeEach(async () => {
  aLittleLater();
  vi.spyOn(performance, 'now').mockImplementation(() => ticks);
  localStorage.clear();
  sessionStorage.clear();
  left.length = 0;
  change = (claims) => claims;
  signer = key.privateKey;
  tokens = 'answers';
  patient.length = 0;
  writes.done = false;
  vi.spyOn(browser, 'leave').mockImplementation((url) => void left.push(url));
  vi.stubGlobal('fetch', async () =>
    new Response(JSON.stringify({ registryUrl: 'https://registry.test', studiesUrl: 'https://studies.test', coordinatorUrl: 'https://coordinator.test', loginIssuer: ISSUER, loginClientId: CLIENT })),
  );
  await loadSettings();
  vi.stubGlobal('fetch', fakeFetch);
  window.history.replaceState(null, '', '/#/build');
  takeNotice();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('signing in', () => {
  it('asks LS Login with PKCE and a login nonce, and never forces the consent screen', async () => {
    await startLogin();
    const asked = new URL(left[0]);
    expect(asked.origin + asked.pathname).toBe(`${ISSUER}authorize`);
    expect(asked.searchParams.get('redirect_uri')).toBe('https://editor.test/');
    expect(asked.searchParams.get('scope')).toBe('openid profile email');
    expect(asked.searchParams.get('code_challenge_method')).toBe('S256');
    expect(asked.searchParams.get('nonce')).toMatch(/^biochef\.login\.[A-Za-z0-9_-]{43}$/);
    expect(asked.searchParams.has('prompt')).toBe(false);
  });

  it('comes back to where it was, with a clean address and the code not in the history', async () => {
    window.history.replaceState(null, '', '/#/explore/tools');
    const length = window.history.length;
    await goAndComeBack({ code: 'the-code' }, { returnTo: '/build' });
    expect(window.location.search).toBe('');
    expect(window.location.hash).toBe('#/build');
    expect(window.history.length).toBe(length + 1);
    expect(window.location.href).not.toContain('the-code');
    expect(session()?.person).toEqual({ issuer: ISSUER, sub: 'ana-sub', name: 'Ana Silva', email: 'ana@example.org' });
    expect(idToken()).toBe(session()!.idToken);
  });

  it.each([
    ['another nonce', (claims: Record<string, unknown>) => ({ ...claims, nonce: 'biochef.login.someone-else' })],
    ['another audience', (claims: Record<string, unknown>) => ({ ...claims, aud: 'another-client' })],
    ['a token out of date', (claims: Record<string, unknown>) => ({ ...claims, iat: 1000, exp: 2000 })],
    ['another issuer', (claims: Record<string, unknown>) => ({ ...claims, iss: 'https://elsewhere.test/' })],
  ])('refuses %s', async (_, changed) => {
    change = changed;
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await goAndComeBack();
    expect(session()).toBeNull();
    expect(takeNotice()).toBe(PHRASES.notChecked);
  });

  it('refuses a signature of another key', async () => {
    signer = otherKey.privateKey;
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await goAndComeBack();
    expect(session()).toBeNull();
    expect(takeNotice()).toBe(PHRASES.notChecked);
  });

  it('ignores a state it does not know', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await startLogin();
    window.history.pushState(null, '', '/?code=the-code&state=not-mine');
    await finishLogin();
    expect(window.location.search).toBe('');
    expect(session()).toBeNull();
    expect(takeNotice()).toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('makes no session when it took more than ten minutes, goes back to where it was and says so', async () => {
    await startLogin({ returnTo: '/studies/s-1' });
    const asked = new URL(left[0]).searchParams;
    nonceAsked = asked.get('nonce')!;
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now + 11 * 60_000);
    window.history.pushState(null, '', `/?code=the-code&state=${asked.get('state')}`);
    await finishLogin();
    expect(session()).toBeNull();
    expect(window.location.hash).toBe('#/studies/s-1');
    expect(takeNotice()).toBe(PHRASES.tookTooLong);
  });

  it('waits for LS Login only so long, in every request', async () => {
    await goAndComeBack();
    expect(patient.length).toBeGreaterThanOrEqual(4);
    expect(patient).not.toContain(false);
  });

  it.each(['does not answer', 'is down'] as const)('tells the page that asked when LS Login %s for the token', async (how) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    tokens = how;
    await goAndComeBack({ code: 'the-code' }, { nonce: 'a-key-nonce', then: { kind: 'keys' } });
    expect(takeReturn('keys')).toEqual({ then: { kind: 'keys' }, error: PHRASES.notAnswering });
    expect(takeNotice()).toBe(PHRASES.notAnswering);
  });

  it('leaves the words to the page that asked, when the request is quiet', async () => {
    await goAndComeBack({ error: 'access_denied' }, { quiet: true, nonce: 'a-key-nonce', then: { kind: 'keys' } });
    expect(takeReturn('keys')).toEqual({ then: { kind: 'keys' }, error: PHRASES.closed });
    expect(takeNotice()).toBeUndefined();
  });

  it('has no session in a browser that blocks storage, and says why when it is asked to sign in', async () => {
    vi.spyOn(window, 'sessionStorage', 'get').mockImplementation(() => {
      throw new DOMException('Blocked', 'SecurityError');
    });
    expect(session()).toBeNull();
    await expect(startLogin()).rejects.toThrow(PHRASES.noStorage);
    expect(left).toHaveLength(0);
  });

  it('makes no session from a token whose nonce binds keys, and gives it to who asked, once', async () => {
    await goAndComeBack({ code: 'the-code' }, { nonce: 'ZU6yVFLLXiQ1WErqbRJRX9gXa47goE8iHMpLPnozw4A', scope: 'openid profile', then: { kind: 'keys' } });
    expect(session()).toBeNull();
    const back = takeReturn('keys');
    expect(back?.then).toEqual({ kind: 'keys' });
    expect(back?.idToken).toMatch(/^ey/);
    expect(back?.accessToken).toBe('an-access-token');
    expect(takeReturn('keys')).toBeNull();
  });

  it('says the person closed it, on ?error=access_denied', async () => {
    await goAndComeBack({ error: 'access_denied' });
    expect(session()).toBeNull();
    expect(takeNotice()).toBe(PHRASES.closed);
  });

  it('says LS Login is not answering when it is not there', async () => {
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('Failed to fetch');
    });
    await expect(startLogin()).rejects.toThrow(PHRASES.notAnswering);
    expect(left).toEqual([]);
  });

  it('keeps nothing of the person or the token in localStorage', async () => {
    await goAndComeBack();
    const everything = JSON.stringify({ ...localStorage });
    expect(everything).not.toContain(session()!.idToken);
    expect(everything).not.toContain('Ana');
    expect(everything).not.toContain('ana@example.org');
    expect(everything).not.toContain('an-access-token');
  });

  it('leaves only once a large file of the draft is written to IndexedDB', async () => {
    const canvas: WorkflowFile = {
      nodes: [{ id: 'in', type: 'inputWorkflowNode', position: { x: 0, y: 0 }, data: { label: 'Reads', outputs: { out: { kind: 'binary', data: new Uint8Array(20) } } } }],
      edges: [],
      viewport: { x: 0, y: 0, zoom: 1 },
    };
    saveDraft(canvas);
    const leaving = startLogin();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(left).toEqual([]);
    writes.release();
    await leaving;
    expect(writes.done).toBe(true);
    expect(left).toHaveLength(1);
  });
});

describe('renewing without bother', () => {
  async function signedInEndingIn(milliseconds: number) {
    await goAndComeBack();
    const current = session()!;
    sessionStorage.setItem('biochef.login.session', JSON.stringify({ ...current, expiresAt: Date.now() + milliseconds }));
    left.length = 0;
    aLittleLater();
  }

  it('does nothing on a page that needs an account while the login has time left', async () => {
    await signedInEndingIn(30 * 60_000);
    expect(await openAccountPage()).toBe('in');
    expect(left).toEqual([]);
  });

  it.each(['login_required', 'consent_required', 'interaction_required', 'account_selection_required'])(
    'on %s, comes back to the same place, says the session ended, and does not try again',
    async (error) => {
      await signedInEndingIn(2 * 60_000);
      window.history.replaceState(null, '', '/#/studies/s-1');
      expect(await openAccountPage()).toBe('leaving');
      const asked = new URL(left[0]);
      expect(asked.searchParams.get('prompt')).toBe('none');
      window.history.pushState(null, '', `/?${new URLSearchParams({ state: asked.searchParams.get('state')!, error })}`);
      await finishLogin();
      expect(window.location.hash).toBe('#/studies/s-1');
      expect(takeNotice()).toBe(PHRASES.ended);

      aLittleLater();
      expect(await openAccountPage()).toBe('in');
      expect(left).toHaveLength(1);
    },
  );

  it('tries once, quietly, in a new tab of a browser that signed in before', async () => {
    await goAndComeBack();
    sessionStorage.clear();
    left.length = 0;
    aLittleLater();
    expect(await openAccountPage()).toBe('leaving');
    const asked = new URL(left[0]);
    window.history.pushState(null, '', `/?${new URLSearchParams({ state: asked.searchParams.get('state')!, error: 'login_required' })}`);
    await finishLogin();
    expect(takeNotice()).toBeUndefined();
    aLittleLater();
    expect(await openAccountPage()).toBe('out');
    expect(left).toHaveLength(1);
  });

  it('does not leave again in the first minute, whatever the token or the time of the computer say', async () => {
    change = (claims) => ({ ...claims, exp: Math.floor(Date.now() / 1000) + 120 });
    await goAndComeBack();
    expect(await openAccountPage()).toBe('in');
    vi.spyOn(Date, 'now').mockReturnValue(session()!.expiresAt - 30_000);
    expect(await openAccountPage()).toBe('out');
    await expect(login.tokenForAction({ kind: 'send' })).rejects.toThrow(login.NeedsLogin);
    expect(left).toHaveLength(1);
    aLittleLater();
    expect(await openAccountPage()).toBe('leaving');
  });

  it.each([
    ['another error', { error: 'server_error' }, () => {}],
    ['a code whose token does not come', { code: 'the-code' }, () => void (tokens = 'does not answer')],
    ['a token that does not pass the checks', { code: 'the-code' }, () => void (signer = otherKey.privateKey)],
    ['the back button, with no answer at all', null, () => {}],
  ])('leaves only once, whatever comes back, with %s', async (_, answer, spoil) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    localStorage.setItem('biochef.signed-in-before', '1');
    spoil();
    expect(await openAccountPage()).toBe('leaving');
    const asked = new URL(left[0]).searchParams;
    nonceAsked = asked.get('nonce')!;
    window.history.pushState(null, '', answer ? `/?${new URLSearchParams({ state: asked.get('state')!, ...answer })}` : '/#/studies');
    await finishLogin();
    aLittleLater();
    expect(await openAccountPage()).toBe('out');
    expect(left).toHaveLength(1);

    // Signing in by hand works again, and with it the silent request.
    signer = key.privateKey;
    tokens = 'answers';
    await goAndComeBack();
    aLittleLater();
    expect(await openAccountPage()).toBe('in');
    sessionStorage.removeItem('biochef.login.session');
    expect(await openAccountPage()).toBe('leaving');
  });

  it('signs out of the other tabs too', async () => {
    await goAndComeBack();
    const told = vi.fn();
    const stop = whenSignedOut(told);
    window.dispatchEvent(new StorageEvent('storage', { key: 'biochef.bar', newValue: null }));
    window.dispatchEvent(new StorageEvent('storage', { key: 'biochef.signed-in-before', newValue: '1' }));
    expect(session()).not.toBeNull();
    window.dispatchEvent(new StorageEvent('storage', { key: 'biochef.signed-in-before', newValue: null }));
    expect(session()).toBeNull();
    expect(told).toHaveBeenCalledTimes(1);
    stop();
  });

  it('does not sign in by itself after Sign out', async () => {
    await goAndComeBack();
    signOut();
    left.length = 0;
    aLittleLater();
    expect(session()).toBeNull();
    expect(await openAccountPage()).toBe('out');
    expect(left).toEqual([]);
  });

  it('asks for a new token when an action needs it, once, and then says the person must sign in', async () => {
    await signedInEndingIn(30_000);
    expect(await login.tokenForAction({ kind: 'send' })).toBeNull();
    const asked = new URL(left[0]);
    expect(asked.searchParams.get('prompt')).toBe('none');
    window.history.pushState(null, '', `/?${new URLSearchParams({ state: asked.searchParams.get('state')!, error: 'consent_required' })}`);
    await finishLogin();
    expect(takeReturn('send')?.error).toBe(PHRASES.ended);
    aLittleLater();
    await expect(login.tokenForAction({ kind: 'send' })).rejects.toThrow(login.NeedsLogin);
    expect(left).toHaveLength(1);
  });
});

describe('the keys LS Login publishes', () => {
  it('are read from its discovery document each time, with who the editor is there', async () => {
    const trust = await login.loginTrust();
    expect(trust).toEqual({ issuer: ISSUER, audience: CLIENT, keys: [jwk] });
  });

  it('say that LS Login is not answering when they do not come', async () => {
    vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
      const url = String(input instanceof Request ? input.url : input);
      return url.endsWith('/jwk') ? new Response('down', { status: 503 }) : fakeFetch(input);
    });
    await expect(login.loginTrust()).rejects.toThrow(PHRASES.notAnswering);
  });
});
