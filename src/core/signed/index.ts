import canonicalize from 'canonicalize';

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type MemberKey = { kty: 'EC'; crv: 'P-256'; x: string; y: string };
export type MemberSignature = { alg: 'ES256'; sig: string };

const encoder = new TextEncoder();

export class NotCanonical extends Error {}

// The agent refuses floats in a signed document, so a value with decimals never reaches the bytes.
function check(value: unknown, path: string): void {
  if (value === undefined) throw new NotCanonical(`${path} is undefined.`);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new NotCanonical(`${path} is not a finite number.`);
    if (!Number.isInteger(value)) throw new NotCanonical(`${path} has decimals. Send it as text.`);
    return;
  }
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (Array.isArray(value)) return value.forEach((item, index) => check(item, `${path}[${index}]`));
  if (typeof value === 'object') {
    return Object.entries(value).forEach(([key, item]) => check(item, `${path}.${key}`));
  }
  throw new NotCanonical(`${path} is not JSON.`);
}

export function canonical(doc: unknown): Uint8Array<ArrayBuffer> {
  check(doc, 'the document');
  return new Uint8Array(encoder.encode(canonicalize(doc) as string));
}

const hex = (bytes: ArrayBuffer) => [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, '0')).join('');

export async function sha256(bytes: BufferSource): Promise<string> {
  return `sha256:${hex(await crypto.subtle.digest('SHA-256', bytes))}`;
}

export function digest(doc: unknown): Promise<string> {
  return sha256(canonical(doc));
}

export function unsigned<T extends { signature?: unknown }>(doc: T): Omit<T, 'signature'> {
  const { signature: _signature, ...rest } = doc;
  return rest;
}

export function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  const plain = text.replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(plain + '='.repeat(-plain.length & 3)), (char) => char.charCodeAt(0));
}

// What a token says, without checking it. Only for showing, never for trusting.
export function tokenClaims(token: string): Record<string, unknown> {
  try {
    const claims: unknown = JSON.parse(new TextDecoder().decode(fromBase64(token.split('.')[1])));
    return claims && typeof claims === 'object' ? (claims as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

// A signature that is not well formed does not check, the same as a wrong one.
async function checks(verify: () => Promise<boolean>): Promise<boolean> {
  try {
    return await verify();
  } catch {
    return false;
  }
}

export function verifyMember(jwk: MemberKey, doc: { signature?: MemberSignature }): Promise<boolean> {
  return checks(async () => {
    if (doc.signature?.alg !== 'ES256') return false;
    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    return crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, fromBase64(doc.signature.sig), canonical(unsigned(doc)));
  });
}

// A node signs the canonical form of the whole document, or, for the site list, the bytes as they came.
export function verifyNode(spki: string, doc: unknown, signature: string): Promise<boolean> {
  return checks(async () => {
    const key = await crypto.subtle.importKey('spki', fromBase64(spki), { name: 'Ed25519' }, false, ['verify']);
    const bytes = doc instanceof Uint8Array ? new Uint8Array(doc) : canonical(doc);
    return crypto.subtle.verify('Ed25519', key, fromBase64(signature), bytes);
  });
}

export function studyId(draft: { signature: MemberSignature }): Promise<string> {
  return digest(draft);
}

export function versionDigest(version: { signature?: MemberSignature }): Promise<string> {
  return digest(unsigned(version));
}

export async function keysNonce(signingKey: MemberKey, resultKey: string): Promise<string> {
  const object = { v: 'biochef.member-keys.v1', result_key: resultKey, signing_key: signingKey };
  return base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', canonical(object))));
}

export function keyCode(nonce: string): string {
  return nonce.slice(0, 16).match(/.{4}/g)!.join(' ');
}
