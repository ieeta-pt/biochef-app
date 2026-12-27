import * as oauth from 'oauth4webapi';
import { draftSaved } from '../drafts';
import { settings } from '../settings';

export const LOGIN_NONCE_PREFIX = 'biochef.login.';

export const PHRASES = {
  ended: 'Your session ended. Sign in again to go on.',
  notAnswering: 'LS Login is not answering. Try again in a moment.',
  closed: 'You closed the sign in before it finished.',
  notChecked: 'The answer from LS Login did not pass the checks, so you are not signed in. Try again.',
  keepUpToDate: 'Sign in again to keep this page up to date.',
};

const PENDING = 'biochef.login.pending.';
const SESSION = 'biochef.login.session';
const SILENT_FAILED = 'biochef.login.silent-failed';
// Only that this browser has signed in before, so a new tab may try a silent request.
const SIGNED_IN_BEFORE = 'biochef.signed-in-before';
const PENDING_FOR = 10 * 60_000;
const RENEW_BEFORE = 5 * 60_000;
const USABLE_FOR = 60_000;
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
  error?: string;
}

export interface StartOptions {
  returnTo?: string;
  silent?: boolean;
  nonce?: string;
  scope?: string;
  then?: Then;
  // A silent request nobody asked for: when it fails, the page says nothing about a session.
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

function login() {
  const studies = settings().studies;
  if (!studies) throw new LoginError('This server has no studies, so there is nothing to sign in to.');
  return { issuer: new URL(studies.loginIssuer), client: { client_id: studies.loginClientId } };
}

async function authorizationServer(): Promise<oauth.AuthorizationServer> {
  const { issuer } = login();
  return oauth.processDiscoveryResponse(issuer, await oauth.discoveryRequest(issuer, { algorithm: 'oidc' }));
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
  sessionStorage.setItem(PENDING + state, JSON.stringify(pending));
  await draftSaved();
  browser.leave(url.href);
}

function failed(pending: Pending, error: string) {
  let phrase = PHRASES.notAnswering;
  if (pending.silent && SILENT_REFUSALS.has(error)) {
    sessionStorage.setItem(SILENT_FAILED, '1');
    phrase = PHRASES.ended;
  } else if (error === 'access_denied') {
    phrase = PHRASES.closed;
  }
  if (pending.then) returns.set(pending.then.kind, { then: pending.then, error: phrase });
  if (!pending.quiet) notice = phrase;
}

function readPending(state: string): Pending | null {
  const key = PENDING + state;
  const text = sessionStorage.getItem(key);
  sessionStorage.removeItem(key);
  if (!text) return null;
  const pending = JSON.parse(text) as Pending;
  return Date.now() - pending.at > PENDING_FOR ? null : pending;
}

// Runs before the page is drawn when LS Login has just sent the person back here.
export async function finishLogin(): Promise<void> {
  const params = new URLSearchParams(window.location.search);
  const state = params.get('state');
  if (!state || !(params.has('code') || params.has('error'))) return;
  // The code must not stay in the address, in the history or in a bookmark.
  window.history.replaceState(null, '', window.location.pathname);

  const pending = readPending(state);
  if (!pending) {
    console.warn('LS Login sent back an answer this tab did not ask for, or asked for too long ago. It was ignored.');
    return;
  }
  window.history.replaceState(null, '', `${window.location.pathname}#${pending.returnTo}`);

  const error = params.get('error');
  if (error) return failed(pending, error);

  const { client } = login();
  let as: oauth.AuthorizationServer;
  let response: Response;
  try {
    as = await authorizationServer();
    const callback = oauth.validateAuthResponse(as, client, params, state);
    response = await oauth.authorizationCodeGrantRequest(as, client, oauth.None(), callback, redirectUri(), pending.verifier);
  } catch (cause) {
    console.warn(cause);
    notice = PHRASES.notAnswering;
    return;
  }
  try {
    const result = await oauth.processAuthorizationCodeResponse(as, client, response, {
      expectedNonce: pending.nonce,
      requireIdToken: true,
    });
    // It must be the same Response, which still has the token in it.
    await oauth.validateApplicationLevelSignature(as, response);
    const claims = oauth.getValidatedIdTokenClaims(result)!;
    const idToken = result.id_token!;
    if (pending.then) returns.set(pending.then.kind, { then: pending.then, idToken, accessToken: result.access_token });
    if (!pending.nonce.startsWith(LOGIN_NONCE_PREFIX)) return;
    const person: Person = {
      issuer: claims.iss,
      sub: claims.sub,
      name: typeof claims.name === 'string' ? claims.name : undefined,
      email: typeof claims.email === 'string' ? claims.email : undefined,
    };
    const session: Session = { person, idToken, expiresAt: claims.exp * 1000 };
    sessionStorage.setItem(SESSION, JSON.stringify(session));
    sessionStorage.removeItem(SILENT_FAILED);
    localStorage.setItem(SIGNED_IN_BEFORE, '1');
  } catch (cause) {
    console.warn(cause);
    notice = PHRASES.notChecked;
  }
}

export function session(): Session | null {
  const text = sessionStorage.getItem(SESSION);
  return text ? (JSON.parse(text) as Session) : null;
}

export function idToken(): string {
  const current = session();
  if (!current || current.expiresAt - Date.now() < USABLE_FOR) throw new NeedsLogin();
  return current.idToken;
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

export function signOut(): void {
  sessionStorage.removeItem(SESSION);
  localStorage.removeItem(SIGNED_IN_BEFORE);
}

const silentFailed = () => sessionStorage.getItem(SILENT_FAILED) !== null;

// A page that needs an account asks this when it opens. It may leave the page for a silent
// request, at most once a tab, and only when it will be needed soon.
export async function openAccountPage(): Promise<'in' | 'out' | 'leaving'> {
  const current = session();
  const left = current ? current.expiresAt - Date.now() : 0;
  if (silentFailed()) return left > USABLE_FOR ? 'in' : 'out';
  if (current && left > RENEW_BEFORE) return 'in';
  if (!current && localStorage.getItem(SIGNED_IN_BEFORE) === null) return 'out';
  try {
    await startLogin({ silent: true, quiet: !current });
    return 'leaving';
  } catch (cause) {
    notice = cause instanceof Error ? cause.message : PHRASES.notAnswering;
    return left > USABLE_FOR ? 'in' : 'out';
  }
}

// An action the person asked for, which needs the ID token. Without a usable one it leaves the page
// for a silent request, once a tab, and resolves to null. After that it throws NeedsLogin.
export async function tokenForAction(then: Then): Promise<string | null> {
  try {
    return idToken();
  } catch (error) {
    if (silentFailed() || !session()) throw error;
  }
  await startLogin({ silent: true, then });
  return null;
}
