import * as oauth from 'oauth4webapi';
import { draftSaved } from '../drafts';
import { settings } from '../settings';

export const LOGIN_NONCE_PREFIX = 'biochef.login.';

export const PHRASES = {
  ended: 'Your session ended. Sign in again to go on.',
  notAnswering: 'LS Login is not answering. Try again in a moment.',
  closed: 'You closed the sign in before it finished.',
  notChecked: 'The answer from LS Login did not pass the checks, so you are not signed in. Try again.',
  tookTooLong: 'The sign in took too long. Sign in again.',
  noStorage: 'This browser blocks storage for this page, and signing in needs it.',
  keepUpToDate: 'Sign in again to keep this page up to date.',
};

const PENDING = 'biochef.login.pending.';
const SESSION = 'biochef.login.session';
// A silent request left this tab, and no login has worked since. Until one does, the tab does not ask
// again by itself, whatever came back, or nothing. If it did, the page could leave over and over.
const SILENT_ASKED = 'biochef.login.silent-asked';
// Only that this browser has signed in before, so a new tab may try a silent request.
const SIGNED_IN_BEFORE = 'biochef.signed-in-before';
const PENDING_FOR = 10 * 60_000;
const RENEW_BEFORE = 5 * 60_000;
const USABLE_FOR = 60_000;
const REST = 60_000;
// The editor is not drawn until the way back from LS Login ends, so it does not wait for ever.
const patience = { signal: () => AbortSignal.timeout(10_000) };
// LS Login answers a silent request with one of these when it would have to ask the person something.
const SILENT_REFUSALS = new Set(['login_required', 'consent_required', 'interaction_required', 'account_selection_required']);

export interface Person {
  issuer: string;
  sub: string;
  name?: string;
  email?: string;
}

export interface Session {
  person: Person;
  idToken: string;
  expiresAt: number;
}

// What a page wanted to do before it left for LS Login, so it can go on when it comes back.
export type Then = { kind: string } & Record<string, unknown>;

export interface Return {
  then: Then;
  idToken?: string;
  accessToken?: string;
  // When the access token stops working, in ms.
  accessEnds?: number;
  // Only in memory, for whoever must revoke it.
  refreshToken?: string;
  error?: string;
}

export interface StartOptions {
  returnTo?: string;
  silent?: boolean;
  nonce?: string;
  scope?: string;
  then?: Then;
  // Nobody asked for this request, or the page that did says by itself what went wrong.
  quiet?: boolean;
}

interface Pending {
  verifier: string;
  nonce: string;
  returnTo: string;
  silent: boolean;
  quiet: boolean;
  then?: Then;
  at: number;
}

export class NeedsLogin extends Error {
  constructor() {
    super(PHRASES.ended);
  }
}

export class LoginError extends Error {}

// Leaving the page is a function of its own, so the tests can see where it goes.
export const browser = {
  leave(url: string) {
    window.location.assign(url);
  },
};

const returns = new Map<string, Return>();
let notice: string | undefined;
// Just back from LS Login, a page does not leave again by itself. What came back lives only in memory,
// and with a token that lasts little, or a computer with the wrong time, it could leave over and over.
let cameBack = -Infinity;
const justCameBack = () => performance.now() - cameBack < REST;

function login() {
  const studies = settings().studies;
  if (!studies) throw new LoginError('This server has no studies, so there is nothing to sign in to.');
  return { issuer: new URL(studies.loginIssuer), client: { client_id: studies.loginClientId } };
}

async function authorizationServer(): Promise<oauth.AuthorizationServer> {
  const { issuer } = login();
  return oauth.processDiscoveryResponse(issuer, await oauth.discoveryRequest(issuer, { algorithm: 'oidc', ...patience }));
}

// The keys LS Login publishes now, read each time, for checking a token someone else got.
export async function loginTrust(): Promise<{ issuer: string; audience: string; keys: JsonWebKey[] }> {
  const { client } = login();
  try {
    const as = await authorizationServer();
    if (!as.jwks_uri) throw new LoginError(PHRASES.notAnswering);
    const response = await fetch(as.jwks_uri, { signal: patience.signal(), headers: { accept: 'application/json' } });
    const body = (await response.json()) as { keys?: unknown };
    if (!response.ok || !Array.isArray(body.keys)) throw new LoginError(PHRASES.notAnswering);
    return { issuer: as.issuer, audience: client.client_id, keys: body.keys as JsonWebKey[] };
  } catch (cause) {
    if (!(cause instanceof LoginError)) console.warn(cause);
    throw new LoginError(PHRASES.notAnswering);
  }
}

const redirectUri = () => `${window.location.origin}/`;
const place = () => window.location.hash.slice(1) || '/';

function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function loginNonce(): string {
  return LOGIN_NONCE_PREFIX + base64url(crypto.getRandomValues(new Uint8Array(32)));
}

export async function startLogin({ returnTo = place(), silent = false, nonce = loginNonce(), scope = 'openid profile email', then, quiet = false }: StartOptions = {}): Promise<void> {
  const { client } = login();
  let as: oauth.AuthorizationServer;
  try {
    as = await authorizationServer();
  } catch {
    throw new LoginError(PHRASES.notAnswering);
  }
  if (!as.authorization_endpoint) throw new LoginError(PHRASES.notAnswering);
  const verifier = oauth.generateRandomCodeVerifier();
  const state = oauth.generateRandomState();
  const pending: Pending = { verifier, nonce, returnTo, silent, quiet, then, at: Date.now() };
  const url = new URL(as.authorization_endpoint);
  url.searchParams.set('client_id', client.client_id);
  url.searchParams.set('redirect_uri', redirectUri());
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', scope);
  url.searchParams.set('state', state);
  url.searchParams.set('nonce', nonce);
  url.searchParams.set('code_challenge', await oauth.calculatePKCECodeChallenge(verifier));
  url.searchParams.set('code_challenge_method', 'S256');
  // The first login never forces the consent screen, so the person can ask LS Login to remember it.
  if (silent) url.searchParams.set('prompt', 'none');
  try {
    sessionStorage.setItem(PENDING + state, JSON.stringify(pending));
    if (silent) sessionStorage.setItem(SILENT_ASKED, '1');
  } catch (cause) {
    throw new LoginError(PHRASES.noStorage, { cause });
  }
  await draftSaved();
  browser.leave(url.href);
}

// The page that asked hears that it did not work, and so does the person. A quiet request leaves the
// words to that page, and one that nobody asked for says nothing about a session.
function failed(pending: Pending, phrase: string) {
  if (pending.then) returns.set(pending.then.kind, { then: pending.then, error: phrase });
  if (!pending.quiet || (!pending.then && phrase !== PHRASES.ended)) notice = phrase;
}

function phraseFor(pending: Pending, error: string): string {
  if (pending.silent && SILENT_REFUSALS.has(error)) return PHRASES.ended;
  return error === 'access_denied' ? PHRASES.closed : PHRASES.notAnswering;
}

function readPending(state: string): Pending | null {
  const key = PENDING + state;
  const text = sessionStorage.getItem(key);
  sessionStorage.removeItem(key);
  return text ? (JSON.parse(text) as Pending) : null;
}

const answered = (params: URLSearchParams) => params.has('state') && (params.has('code') || params.has('error'));

export const comesFromLogin = () => answered(new URLSearchParams(window.location.search));

// Runs before the page is drawn when LS Login has just sent the person back here.
export async function finishLogin(): Promise<void> {
  const params = new URLSearchParams(window.location.search);
  if (!answered(params)) return;
  const state = params.get('state')!;
  // The code must not stay in the address, in the history or in a bookmark.
  window.history.replaceState(null, '', window.location.pathname);

  const pending = readPending(state);
  if (!pending) {
    console.warn('LS Login sent back an answer this tab did not ask for. It was ignored.');
    return;
  }
  window.history.replaceState(null, '', `${window.location.pathname}#${pending.returnTo}`);
  cameBack = performance.now();
  if (Date.now() - pending.at > PENDING_FOR) return failed(pending, PHRASES.tookTooLong);

  const error = params.get('error');
  if (error) return failed(pending, phraseFor(pending, error));

  const { client } = login();
  let as: oauth.AuthorizationServer;
  try {
    as = await authorizationServer();
  } catch (cause) {
    console.warn(cause);
    return failed(pending, PHRASES.notAnswering);
  }
  try {
    const callback = oauth.validateAuthResponse(as, client, params, state);
    const response = await oauth
      .authorizationCodeGrantRequest(as, client, oauth.None(), callback, redirectUri(), pending.verifier, patience)
      .catch((cause: unknown) => {
        throw new LoginError(PHRASES.notAnswering, { cause });
      });
    if (response.status >= 500) throw new LoginError(PHRASES.notAnswering);
    const result = await oauth.processAuthorizationCodeResponse(as, client, response, {
      expectedNonce: pending.nonce,
      requireIdToken: true,
    });
    // It must be the same Response, which still has the token in it.
    await oauth.validateApplicationLevelSignature(as, response, patience);
    const claims = oauth.getValidatedIdTokenClaims(result)!;
    const idToken = result.id_token!;
    sessionStorage.removeItem(SILENT_ASKED);
    if (pending.then) {
      const accessEnds = typeof result.expires_in === 'number' ? Date.now() + result.expires_in * 1000 : undefined;
      returns.set(pending.then.kind, { then: pending.then, idToken, accessToken: result.access_token, accessEnds, refreshToken: result.refresh_token });
    }
    if (!pending.nonce.startsWith(LOGIN_NONCE_PREFIX)) return;
    const person: Person = {
      issuer: claims.iss,
      sub: claims.sub,
      name: typeof claims.name === 'string' ? claims.name : undefined,
      email: typeof claims.email === 'string' ? claims.email : undefined,
    };
    const session: Session = { person, idToken, expiresAt: claims.exp * 1000 };
    sessionStorage.setItem(SESSION, JSON.stringify(session));
    localStorage.setItem(SIGNED_IN_BEFORE, '1');
  } catch (cause) {
    console.warn(cause);
    failed(pending, cause instanceof LoginError ? cause.message : PHRASES.notChecked);
  }
}

export function session(): Session | null {
  try {
    const text = sessionStorage.getItem(SESSION);
    return text ? (JSON.parse(text) as Session) : null;
  } catch {
    // A browser that blocks storage has no session. The rest of the editor still works.
    return null;
  }
}

export function idToken(): string {
  const current = session();
  if (!current || current.expiresAt - Date.now() < USABLE_FOR) throw new NeedsLogin();
  return current.idToken;
}

// Ends a refresh token at LS Login. It ends the access tokens of that login too.
export async function revokeToken(token: string): Promise<void> {
  const response = await oauth.revocationRequest(await authorizationServer(), login().client, oauth.None(), token, patience);
  await oauth.processRevocationResponse(response);
}

// What finishLogin left for a page, once.
export function takeReturn(kind: string): Return | null {
  const value = returns.get(kind) ?? null;
  returns.delete(kind);
  return value;
}

// What went wrong on the way back from LS Login, once.
export function takeNotice(): string | undefined {
  const value = notice;
  notice = undefined;
  return value;
}

const listeners = new Set<() => void>();

// What shows a person, or what only a person can see, listens here, so nothing of it stays after Sign out.
export function whenSignedOut(tell: () => void): () => void {
  listeners.add(tell);
  return () => void listeners.delete(tell);
}

function forget() {
  sessionStorage.removeItem(SESSION);
  listeners.forEach((tell) => tell());
}

export function signOut(): void {
  localStorage.removeItem(SIGNED_IN_BEFORE);
  forget();
}

// Signing out in one tab signs out of them all. The others hear the mark go from localStorage.
window.addEventListener('storage', ({ key, newValue }) => {
  if (key === null || (key === SIGNED_IN_BEFORE && newValue === null)) forget();
});

const silentAsked = () => sessionStorage.getItem(SILENT_ASKED) !== null;

// A page that needs an account asks this when it opens. It may leave the page for a silent
// request, at most once a tab, and only when it will be needed soon.
export async function openAccountPage(): Promise<'in' | 'out' | 'leaving'> {
  const current = session();
  const left = current ? current.expiresAt - Date.now() : 0;
  if (justCameBack() || silentAsked()) return left > USABLE_FOR ? 'in' : 'out';
  if (current && left > RENEW_BEFORE) return 'in';
  if (!current && localStorage.getItem(SIGNED_IN_BEFORE) === null) return 'out';
  try {
    await startLogin({ silent: true, quiet: !current });
    return 'leaving';
  } catch {
    // LS Login is not there. The button of the page says so when it is pressed.
    return left > USABLE_FOR ? 'in' : 'out';
  }
}

// An action the person asked for, which needs the ID token. Without a usable one it leaves the page
// for a silent request, once a tab, and resolves to null. After that it throws NeedsLogin.
export async function tokenForAction(then: Then): Promise<string | null> {
  try {
    return idToken();
  } catch (error) {
    if (justCameBack() || silentAsked() || !session()) throw error;
  }
  await startLogin({ silent: true, then });
  return null;
}
