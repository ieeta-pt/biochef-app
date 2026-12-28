import { describe, expect, it } from 'vitest';
import { canonical, digest, fromBase64, keyCode, keysNonce, NotCanonical, sha256, studyId, unsigned, verifyMember, verifyNode, versionDigest } from '.';
import type { MemberKey } from '.';
import V from './vectors.json';

const A = V.people.a;
const B = V.people.b;
const keyOf = (person: { signing_key: object }) => person.signing_key as MemberKey;
const node = JSON.parse(V.site_list.raw).nodes[0];

// Changes one character of the first text value it finds, deep in the document.
function tamper<T>(doc: T): T {
  const copy = structuredClone(doc) as Record<string, unknown>;
  for (const key of Object.keys(copy).filter((name) => name !== 'signature')) {
    const value = copy[key];
    if (typeof value === 'string' && value.length > 0) {
      copy[key] = (value[0] === 'x' ? 'y' : 'x') + value.slice(1);
      return copy as T;
    }
    if (typeof value === 'number') {
      copy[key] = value + 1;
      return copy as T;
    }
  }
  throw new Error('nothing to change');
}

describe('the vectors', () => {
  it('binds the two keys of a member in the nonce, and makes the code', async () => {
    const nonce = await keysNonce(keyOf(A), A.result_key);
    expect(nonce).toBe(A.binding_nonce);
    expect(keyCode(nonce)).toBe(A.key_code);
  });

  it('gives the nonce of the identity document', async () => {
    const key: MemberKey = { kty: 'EC', crv: 'P-256', x: 'AO1cfutKPq_Pj_qgqcxF6mw7pf0zvS0bOTf3G-GON1s', y: 'HjpzF_k9FmBSD7iiJq3QrtNRFM_uF0xVckpsACGAf38' };
    const nonce = await keysNonce(key, 'age1vpw3jerf7764tnxv0jvwg9umcmstqf2zxwvezp4xpeetjxwsgsdsesfryj');
    expect(nonce).toBe('ZU6yVFLLXiQ1WErqbRJRX9gXa47goE8iHMpLPnozw4A');
    expect(keyCode(nonce)).toBe('ZU6y VFLL XiQ1 WErq');
  });

  it('gives each digest', async () => {
    expect(await studyId(V.draft as Parameters<typeof studyId>[0])).toBe(V.study_id);
    expect(await versionDigest(V.version as Parameters<typeof versionDigest>[0])).toBe(V.version_digest);
    expect(await digest(V.workflow)).toBe(V.workflow_digest);
    expect(await digest(V.join_request)).toBe(V.join_request_digest);
  });

  it.each([
    ['the draft, by A', V.draft, A],
    ['the join request, by B', V.join_request, B],
    ['the version, by A', V.version, A],
    ['the acceptance, by B', V.acceptance, B],
    ['the end of the study, by A', V.study_end, A],
  ])('checks %s, and not with the other key or with one value changed', async (_name, doc, signer) => {
    const other = signer === A ? B : A;
    const signed = doc as Parameters<typeof verifyMember>[1];
    expect(await verifyMember(keyOf(signer), signed)).toBe(true);
    expect(await verifyMember(keyOf(other), signed)).toBe(false);
    expect(await verifyMember(keyOf(signer), tamper(signed))).toBe(false);
  });

  it('checks the site list over its bytes, and not with one byte changed', async () => {
    const bytes = new TextEncoder().encode(V.site_list.raw);
    expect(await verifyNode(V.site_list.public_key_spki, bytes, V.site_list.signature)).toBe(true);
    const changed = bytes.slice();
    changed[10] ^= 1;
    expect(await verifyNode(V.site_list.public_key_spki, changed, V.site_list.signature)).toBe(false);
  });

  it.each(V.decisions.map((d) => [d.decision.subject_type, d] as const))('checks the decision on the %s', async (_type, d) => {
    expect(await verifyNode(node.signing_key, d.decision, d.signature)).toBe(true);
    expect(await verifyNode(node.signing_key, tamper(d.decision), d.signature)).toBe(false);
    expect(await verifyNode(V.site_list.public_key_spki, d.decision, d.signature)).toBe(false);
  });

  it('checks what a node released, and the digest of its ciphertext', async () => {
    const p = V.partial_released;
    expect(await verifyNode(node.signing_key, p.statement, p.signature)).toBe(true);
    expect(await verifyNode(node.signing_key, tamper(p.statement), p.signature)).toBe(false);
    expect(await sha256(fromBase64(p.ciphertext))).toBe(p.statement.predicate.ciphertext_digest);
  });

  it('refuses a signature that is not well formed', async () => {
    expect(await verifyNode(node.signing_key, V.decisions[0].decision, 'not base64 !')).toBe(false);
    expect(await verifyMember(keyOf(A), { ...V.draft, signature: { alg: 'ES256', sig: 'AAAA' } })).toBe(false);
    expect(await verifyMember(keyOf(A), { ...V.draft, signature: { alg: 'none', sig: V.draft.signature.sig } } as never)).toBe(false);
  });
});

describe('the result key', () => {
  // bech32 data of an age1 recipient, as 32 bytes.
  function ageBytes(recipient: string): Uint8Array {
    const alphabet = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
    const values = [...recipient.slice(4, -6)].map((char) => alphabet.indexOf(char));
    const bytes: number[] = [];
    let buffer = 0;
    let bits = 0;
    for (const value of values) {
      buffer = (buffer << 5) | value;
      bits += 5;
      if (bits >= 8) {
        bits -= 8;
        bytes.push((buffer >> bits) & 0xff);
      }
    }
    return new Uint8Array(bytes);
  }

  it('is an X25519 key of WebCrypto, and its public half is the age recipient', async () => {
    const jwk = A.result_private_jwk;
    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'X25519' }, true, ['deriveBits']);
    expect(fromBase64(jwk.x)).toEqual(ageBytes(A.result_key));
    const other = await crypto.subtle.generateKey({ name: 'X25519' }, false, ['deriveBits']) as CryptoKeyPair;
    const shared = await crypto.subtle.deriveBits({ name: 'X25519', public: other.publicKey }, key, 256);
    expect(shared.byteLength).toBe(32);
  });
});

describe('canonical', () => {
  it('sorts the keys and keeps the text as it is', () => {
    expect(new TextDecoder().decode(canonical({ b: 'ação', a: [1, null, true] }))).toBe('{"a":[1,null,true],"b":"ação"}');
  });

  it.each([
    ['a number with decimals', { a: 0.05 }, 'the document.a has decimals. Send it as text.'],
    ['undefined', { a: undefined }, 'the document.a is undefined.'],
    ['NaN', { a: [Number.NaN] }, 'the document.a[0] is not a finite number.'],
    ['an infinite number', { a: Infinity }, 'the document.a is not a finite number.'],
  ])('refuses %s', (_name, doc, message) => {
    expect(() => canonical(doc)).toThrow(NotCanonical);
    expect(() => canonical(doc)).toThrow(message);
  });

  it('leaves out only the signature', () => {
    expect(unsigned({ a: 1, signature: { alg: 'ES256', sig: 'x' } })).toEqual({ a: 1 });
  });
});
