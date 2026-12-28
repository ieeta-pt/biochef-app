import { Decrypter, Encrypter, identityToRecipient } from 'age-encryption';
import { base64url, canonical, keyCode, keysNonce, tokenClaims, unsigned } from '../../core/signed';
import type { MemberKey, MemberSignature } from '../../core/signed';
import { ApiError } from '../http';
import { PHRASES, session, startLogin, takeReturn } from '../login/login';
import type { Person } from '../login/login';
import { keyStore } from './store';
import type { StoredKeys } from './store';

export const MIN_PASSWORD = 12;
const COPY = 'biochef.key-copy.v1';
// A copy has less than 1 KB. A larger file is not one, and is not read.
const COPY_LIMIT = 64 * 1024;
const BIND = 'bind-keys';
const ECDSA = { name: 'ECDSA', namedCurve: 'P-256' } as const;
const X25519 = { name: 'X25519' } as const;

export const KEY_PHRASES = {
  wrongPassword: 'This password does not open the file.',
  otherAccount: 'These keys belong to another account.',
  notACopy: 'This file is not a copy of BioChef keys.',
  short: `The password needs ${MIN_PASSWORD} characters or more.`,
  different: 'The two passwords are not the same.',
  notKept: 'This browser did not keep the keys, so nothing changed. Try again.',
  none: 'There are no keys in this browser.',
  shortLived: 'This browser deletes your keys after seven days without opening BioChef, so save a copy.',
  notBound: 'LS Login answered for other keys or another person, so the keys are not tied to you yet. Try again.',
};

export class KeysError extends Error {}

export type Support = 'ok' | 'no-x25519' | 'no-storage';
export const SUPPORT_PHRASES: Record<Exclude<Support, 'ok'>, string> = {
  'no-x25519': 'This browser can’t make your keys, because its WebCrypto has no X25519. Open BioChef in a recent Chrome, Firefox or Safari.',
  'no-storage': 'This browser doesn’t let BioChef keep your keys, as happens in a private window. Open BioChef in a normal window.',
};

export interface CurrentKeys {
  signingKey: MemberKey;
  resultKey: string;
  nonce: string;
  code: string;
  bindingToken: string | null;
  madeAt: string;
  copySavedAt: string | null;
  broughtAt: string | null;
}

interface CopyFile {
  v: typeof COPY;
  person: { issuer: string; sub: string };
  made_at: string;
  signing: JsonWebKey;
  result: JsonWebKey;
}

const personId = (person: Pick<Person, 'issuer' | 'sub'>) => `${person.issuer}#${person.sub}`;

function me(): Person {
  const current = session();
  if (!current) throw new KeysError(PHRASES.ended);
  return current.person;
}

const today = (at: Date) =>
  `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`;

export function passwordProblem(password: string, again: string): string | null {
  if (password.length < MIN_PASSWORD) return KEY_PHRASES.short;
  if (password !== again) return KEY_PHRASES.different;
  return null;
}

export async function keysSupport(): Promise<Support> {
  try {
    await crypto.subtle.generateKey(X25519, false, ['deriveBits']);
  } catch {
    return 'no-x25519';
  }
  try {
    await keyStore.probe();
  } catch {
    return 'no-storage';
  }
  return 'ok';
}

// Safari, and every browser on an iPhone or an iPad, deletes what a site keeps after seven days of use
// without opening it. Only WebKit has gesture events, and a site on the home screen is left alone.
export function keysWarning(): string | null {
  const webkit = 'GestureEvent' in window;
  return webkit && !window.matchMedia?.('(display-mode: standalone)').matches ? KEY_PHRASES.shortLived : null;
}

const publicOf = (jwk: JsonWebKey): MemberKey => ({ kty: 'EC', crv: 'P-256', x: jwk.x!, y: jwk.y! });

// Imported again with extractable false: from here on the browser will not hand them out.
async function keep(signing: JsonWebKey, result: JsonWebKey, person: string, madeAt: string, extra: Pick<StoredKeys, 'copySavedAt' | 'broughtAt'>): Promise<StoredKeys> {
  const signingKey = publicOf(signing);
  const stored: StoredKeys = {
    person,
    signing: await crypto.subtle.importKey('jwk', signing, ECDSA, false, ['sign']),
    result: await crypto.subtle.importKey('jwk', result, X25519, false, ['deriveBits']),
    signingKey,
    resultKey: '',
    nonce: '',
    madeAt,
    bindingToken: null,
    ...extra,
  };
  stored.resultKey = await identityToRecipient(stored.result);
  stored.nonce = await keysNonce(signingKey, stored.resultKey);
  try {
    await keyStore.put(stored);
  } catch (cause) {
    console.warn('The keys could not be written to IndexedDB:', cause instanceof Error ? cause.name : 'unknown error');
    throw new KeysError(KEY_PHRASES.notKept);
  }
  // Asks the browser not to delete them when it needs room. It may say no, and nothing else changes.
  void navigator.storage?.persist?.().catch(() => undefined);
  return stored;
}

// The copy is made while the keys can still be exported, and handed back only once the
// browser has kept them, so there is never a copy of keys that are not here.
export async function createKeys({ copyPassword }: { copyPassword?: string } = {}): Promise<{ copy: { name: string; bytes: Uint8Array } | null }> {
  const person = me();
  if (copyPassword !== undefined && copyPassword.length < MIN_PASSWORD) throw new KeysError(KEY_PHRASES.short);
  const support = await keysSupport();
  if (support !== 'ok') throw new KeysError(SUPPORT_PHRASES[support]);
  const signingPair = await crypto.subtle.generateKey(ECDSA, true, ['sign', 'verify']);
  const resultPair = (await crypto.subtle.generateKey(X25519, true, ['deriveBits'])) as CryptoKeyPair;
  const signing = await crypto.subtle.exportKey('jwk', signingPair.privateKey);
  const result = await crypto.subtle.exportKey('jwk', resultPair.privateKey);
  const now = new Date();
  const madeAt = now.toISOString();
  let copy: { name: string; bytes: Uint8Array } | null = null;
  if (copyPassword !== undefined) {
    const file: CopyFile = { v: COPY, person: { issuer: person.issuer, sub: person.sub }, made_at: madeAt, signing, result };
    const encrypter = new Encrypter();
    encrypter.setPassphrase(copyPassword);
    copy = { name: `biochef-keys-${today(now)}.age`, bytes: await encrypter.encrypt(JSON.stringify(file)) };
  }
  await keep(signing, result, personId(person), madeAt, { copySavedAt: copy ? madeAt : null, broughtAt: null });
  return { copy };
}

async function readCopy(bytes: Uint8Array, password: string): Promise<CopyFile> {
  // A copy is locked with a password, and age writes that as a scrypt line in the header.
  const header = new TextDecoder('latin1').decode(bytes.subarray(0, 1024));
  if (!header.startsWith('age-encryption.org/v1\n') || !/^-> scrypt /m.test(header)) throw new KeysError(KEY_PHRASES.notACopy);
  const decrypter = new Decrypter();
  decrypter.addPassphrase(password);
  let text: string;
  try {
    text = await decrypter.decrypt(bytes, 'text');
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : '';
    // age says so when the header is fine but the password does not unlock it.
    if (/no identity matched/i.test(message)) throw new KeysError(KEY_PHRASES.wrongPassword);
    throw new KeysError(KEY_PHRASES.notACopy);
  }
  let file: CopyFile;
  try {
    file = JSON.parse(text) as CopyFile;
  } catch {
    throw new KeysError(KEY_PHRASES.notACopy);
  }
  if (file?.v !== COPY || !file.person?.issuer || !file.person?.sub || !file.signing?.d || !file.result?.d) throw new KeysError(KEY_PHRASES.notACopy);
  return file;
}

export async function restoreKeys(file: Blob, password: string): Promise<void> {
  const person = me();
  if (file.size > COPY_LIMIT) throw new KeysError(KEY_PHRASES.notACopy);
  const copy = await readCopy(new Uint8Array(await file.arrayBuffer()), password);
  if (personId(copy.person) !== personId(person)) throw new KeysError(KEY_PHRASES.otherAccount);
  try {
    // The copy must hold keys that work, before they replace the ones here.
    await crypto.subtle.importKey('jwk', copy.signing, ECDSA, false, ['sign']);
    await crypto.subtle.importKey('jwk', copy.result, X25519, false, ['deriveBits']);
  } catch {
    throw new KeysError(KEY_PHRASES.notACopy);
  }
  await keep(copy.signing, copy.result, personId(person), copy.made_at, { copySavedAt: copy.made_at, broughtAt: new Date().toISOString() });
}

async function stored(): Promise<StoredKeys | null> {
  return keyStore.get(personId(me()));
}

export async function currentKeys(): Promise<CurrentKeys | null> {
  const keys = await stored();
  if (!keys) return null;
  const { signingKey, resultKey, nonce, bindingToken, madeAt, copySavedAt, broughtAt } = keys;
  return { signingKey, resultKey, nonce, code: keyCode(nonce), bindingToken, madeAt, copySavedAt, broughtAt };
}

async function mine(): Promise<StoredKeys> {
  const keys = await stored();
  if (!keys) throw new KeysError(KEY_PHRASES.none);
  return keys;
}

export async function sign<T extends object>(doc: T): Promise<T & { signature: MemberSignature }> {
  const keys = await mine();
  const bytes = canonical(unsigned(doc as T & { signature?: unknown }));
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, keys.signing, bytes));
  return { ...doc, signature: { alg: 'ES256', sig: base64url(sig) } };
}

export async function openResult(bytes: Uint8Array): Promise<Uint8Array> {
  const keys = await mine();
  const decrypter = new Decrypter();
  decrypter.addIdentity(keys.result);
  return decrypter.decrypt(bytes);
}

export async function removeKeys(): Promise<void> {
  await keyStore.remove(personId(me()));
}

// Leaves the page for LS Login, which signs a token with the hash of the keys as its nonce.
// finishBinding keeps it when the person comes back, and gives back the note.
export async function bindKeys(note = '', silent = true): Promise<void> {
  const keys = await mine();
  await startLogin({ silent, quiet: true, nonce: keys.nonce, scope: 'openid profile', then: { kind: BIND, silent, note } });
}

// The registry reads the token with the keys LS Login publishes now. When LS Login has changed them,
// an old token is refused and a new one for the same keys is not. A token made just now is not asked for again.
export async function tieAgain(error: unknown, note: string): Promise<boolean> {
  const detail = error instanceof ApiError && error.status === 422 ? (error.detail as { detail?: unknown } | null)?.detail : null;
  if (typeof detail !== 'string' || !detail.startsWith('binding_token')) return false;
  const madeAt = Number(tokenClaims((await mine()).bindingToken ?? '').iat) * 1000;
  if (!(Date.now() - madeAt > 10 * 60_000)) return false;
  await bindKeys(note);
  return true;
}

// After bindKeys: null when nothing was asked, or what went wrong and the note given to bindKeys.
export async function finishBinding(): Promise<{ problem: string | null; note: string } | null> {
  const back = takeReturn(BIND);
  if (!back) return null;
  const note = typeof back.then.note === 'string' ? back.then.note : '';
  if (back.error) {
    // The person pressed the button, so a silent request that fails becomes a normal one.
    if (back.then.silent) {
      await bindKeys(note, false);
      return null;
    }
    return { problem: back.error, note };
  }
  const keys = await mine();
  const person = me();
  const claims = tokenClaims(back.idToken ?? '');
  if (!back.idToken || claims.nonce !== keys.nonce || claims.sub !== person.sub || claims.iss !== person.issuer) return { problem: KEY_PHRASES.notBound, note };
  await keyStore.put({ ...keys, bindingToken: back.idToken });
  return { problem: null, note };
}
