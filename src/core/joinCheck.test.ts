import { describe, expect, it } from 'vitest';
import { bindingProblem, CHECK, draftProblem, joinRequestProblem, tokenSigned } from './joinCheck';
import type { SignedDraft, SignedRequest, Trust } from './joinCheck';
import { base64url, canonical, keysNonce, unsigned } from './signed';
import type { MemberKey } from './signed';
import V from './signed/vectors.json';

const ISSUER = 'https://login.example.org/oidc/';
const AUDIENCE = 'the-editor';
const encode = (value: unknown) => base64url(new TextEncoder().encode(JSON.stringify(value)));

async function login() {
  const pair = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const jwk = { ...(await crypto.subtle.exportKey('jwk', pair.publicKey)), kid: 'k1', alg: 'RS256' };
  const token = async (claims: Record<string, unknown>, key = pair.privateKey) => {
    const head = `${encode({ alg: 'RS256', kid: 'k1', typ: 'JWT' })}.${encode(claims)}`;
    const sig = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(head)));
    return `${head}.${base64url(sig)}`;
  };
  return { trust: { issuer: ISSUER, audience: AUDIENCE, keys: [jwk] } as Trust, token };
}

async function person(sub = 'b@example.org') {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const { x, y } = await crypto.subtle.exportKey('jwk', pair.publicKey);
  const signingKey: MemberKey = { kty: 'EC', crv: 'P-256', x: x!, y: y! };
  const resultKey = 'age1euydylra469jp6j4jf6jck4l44v87pj0ns6z3t7ym2a2t2nvpfkqqxwzqs';
  const nonce = await keysNonce(signingKey, resultKey);
  const sign = async <T extends object>(doc: T) => {
    const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pair.privateKey, canonical(unsigned(doc as T & { signature?: unknown }))));
    return { ...doc, signature: { alg: 'ES256' as const, sig: base64url(sig) } };
  };
  return { sub, signingKey, resultKey, nonce, sign };
}

const claimsFor = (nonce: string, sub: string, change: Record<string, unknown> = {}) => ({ iss: ISSUER, aud: AUDIENCE, sub, nonce, iat: 1766448000, exp: 1766451600, name: 'Researcher B', ...change });

async function request(change: { claims?: Record<string, unknown>; body?: Record<string, unknown>; after?: Record<string, unknown> } = {}) {
  const { trust, token } = await login();
  const p = await person();
  const binding = await token(claimsFor(p.nonce, p.sub, change.claims));
  const doc = { schema: 'biochef.join-request.v1', study_id: V.study_id, role: 'runs_jobs', ls_aai_id: p.sub, signing_key: p.signingKey, result_key: p.resultKey, binding_token: binding, at: '2026-12-23T10:05:00Z', ...change.body };
  const signed = { ...(await p.sign(doc)), ...change.after } as SignedRequest;
  return { trust, signed, token, p };
}

describe('checking a join request', () => {
  it('passes the one the registry made, with the keys LS Login published', async () => {
    const trust = { issuer: V.issuer, audience: V.client_id, keys: V.jwks.keys as JsonWebKey[] };
    expect(await joinRequestProblem(V.join_request as SignedRequest, V.study_id, trust)).toBeNull();
  });

  it('passes one made here', async () => {
    const { trust, signed } = await request();
    expect(await joinRequestProblem(signed, V.study_id, trust)).toBeNull();
  });

  it('says when the request is not signed with the key it carries', async () => {
    const { trust, signed } = await request({ after: { role: 'receives_results' } });
    expect(await joinRequestProblem(signed, V.study_id, trust)).toBe(CHECK.signature);
  });

  it('says when it is for another study', async () => {
    const { trust, signed } = await request();
    expect(await joinRequestProblem(signed, 'sha256:' + '0'.repeat(64), trust)).toBe(CHECK.study);
  });

  it('says when LS Login did not sign the binding token', async () => {
    const other = await login();
    const p = await person();
    const { trust } = await login();
    const binding = await other.token(claimsFor(p.nonce, p.sub));
    const signed = (await p.sign({ schema: 'biochef.join-request.v1', study_id: V.study_id, role: 'runs_jobs', ls_aai_id: p.sub, signing_key: p.signingKey, result_key: p.resultKey, binding_token: binding, at: '2026-12-23T10:05:00Z' })) as SignedRequest;
    expect(await joinRequestProblem(signed, V.study_id, trust)).toBe(CHECK.tokenSignature);
  });

  it('says when the binding token comes from another issuer', async () => {
    const { trust, signed } = await request({ claims: { iss: 'https://elsewhere.example.org/' } });
    expect(await joinRequestProblem(signed, V.study_id, trust)).toBe(CHECK.issuer);
  });

  it('says when the binding token was given to another service', async () => {
    const { trust, signed } = await request({ claims: { aud: 'another-client' } });
    expect(await joinRequestProblem(signed, V.study_id, trust)).toBe(CHECK.audience);
    const two = await request({ claims: { aud: [AUDIENCE, 'another-client'] } });
    expect(await joinRequestProblem(two.signed, V.study_id, two.trust)).toBe(CHECK.audience);
  });

  it('says when the nonce is not the hash of the keys', async () => {
    const { trust, signed } = await request({ claims: { nonce: 'ZU6yVFLLXiQ1WErqAAAAAAAAAAAAAAAAAAAAAAAAAAA' } });
    expect(await joinRequestProblem(signed, V.study_id, trust)).toBe(CHECK.nonce);
  });

  it('says when the token is about someone else', async () => {
    const { trust, signed } = await request({ claims: { sub: 'c@example.org' } });
    expect(await joinRequestProblem(signed, V.study_id, trust)).toBe(CHECK.sub);
  });

  it('does not count when the token ended', async () => {
    const { trust, signed } = await request({ claims: { exp: 1 } });
    expect(await joinRequestProblem(signed, V.study_id, trust)).toBeNull();
  });

  it('does not take a token with no signature or an unknown algorithm', async () => {
    const { trust, signed } = await request();
    const [head, body] = signed.binding_token.split('.');
    expect(await tokenSigned(`${head}.${body}.`, trust.keys)).toBe(false);
    expect(await tokenSigned(`${encode({ alg: 'none' })}.${body}.`, trust.keys)).toBe(false);
    expect(await tokenSigned(`${head}.${body}.not base64`, trust.keys)).toBe(false);
    expect(await bindingProblem({ ...signed, binding_token: 'not a token' }, trust)).toBe(CHECK.tokenSignature);
  });
});

describe('checking the draft of an invitation', () => {
  const trust = { issuer: V.issuer, audience: V.client_id, keys: V.jwks.keys as JsonWebKey[] };

  it('passes when the study is the digest of the draft and its author signed it', async () => {
    expect(await draftProblem(V.draft as SignedDraft, V.study_id, trust)).toBeNull();
  });

  it('says when the draft does not give the ID of the link', async () => {
    expect(await draftProblem(V.draft as SignedDraft, 'sha256:' + '1'.repeat(64), trust)).toBe(CHECK.draftId);
  });

  it('says when the draft was changed after it was signed', async () => {
    const changed = { ...V.draft, goal: 'Something else' } as SignedDraft;
    const { studyId } = await import('./signed');
    expect(await draftProblem(changed, await studyId(changed), trust)).toBe(CHECK.draftSignature);
  });
});
