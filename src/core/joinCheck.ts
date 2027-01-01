import { fromBase64, keysNonce, studyId, tokenClaims, verifyMember } from './signed';
import type { MemberKey, MemberSignature } from './signed';

// What LS Login publishes at the moment of the check, and who the editor is there.
export type Trust = { issuer: string; audience: string; keys: JsonWebKey[] };

export type Keys = { ls_aai_id: string; signing_key: MemberKey; result_key: string; binding_token: string };
export type SignedRequest = Keys & { schema: string; study_id: string; role: string; at: string; signature: MemberSignature };
export type SignedDraft = { proposer: Keys; signature: MemberSignature };

// What someone signs to join a study, with an invitation, or again with new keys.
export const joinBody = ({ id, role, sub, keys, at }: { id: string; role: string; sub: string; keys: { signingKey: MemberKey; resultKey: string; bindingToken: string }; at: Date }) => ({
  schema: 'biochef.join-request.v1',
  study_id: id,
  role,
  ls_aai_id: sub,
  signing_key: keys.signingKey,
  result_key: keys.resultKey,
  binding_token: keys.bindingToken,
  at: at.toISOString().replace(/\.\d+Z$/, 'Z'),
});

export const CHECK = {
  signature: 'The request is not signed with the key it carries.',
  study: 'The request is for another study.',
  digest: 'The registry gave this request the digest of another one.',
  tokenSignature: 'LS Login did not sign the token that ties the keys to the person.',
  issuer: 'The token that ties the keys to the person comes from another login than LS Login.',
  audience: 'The token that ties the keys to the person was given to another service than this editor.',
  nonce: 'The token that ties the keys to the person is for other keys.',
  sub: 'The token that ties the keys to the person is about someone else.',
  draftId: 'The study in the link is not the draft the registry sent.',
  draftSignature: 'The draft is not signed by the person it names as its author.',
};

type Algorithm = { name: string; hash: string; namedCurve?: string; saltLength?: number };
const sha = (bits: string) => `SHA-${bits}`;
function algorithm(alg: unknown): Algorithm | null {
  const found = typeof alg === 'string' ? /^(RS|PS|ES)(256|384|512)$/.exec(alg) : null;
  if (!found) return null;
  const [, kind, bits] = found;
  if (kind === 'RS') return { name: 'RSASSA-PKCS1-v1_5', hash: sha(bits) };
  if (kind === 'PS') return { name: 'RSA-PSS', hash: sha(bits), saltLength: Number(bits) / 8 };
  return { name: 'ECDSA', hash: sha(bits), namedCurve: bits === '512' ? 'P-521' : `P-${bits}` };
}

async function verifies(jwk: JsonWebKey, alg: Algorithm, signature: Uint8Array<ArrayBuffer>, data: Uint8Array<ArrayBuffer>): Promise<boolean> {
  try {
    const key = await crypto.subtle.importKey('jwk', jwk, alg, false, ['verify']);
    return await crypto.subtle.verify(alg, key, signature, data);
  } catch {
    return false;
  }
}

// Signed with a key LS Login publishes now. The token's own end does not count: a binding token
// holds while the key that signed it is still published.
export async function tokenSigned(token: string, keys: JsonWebKey[]): Promise<boolean> {
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  let header: { alg?: unknown; kid?: unknown };
  try {
    header = JSON.parse(new TextDecoder().decode(fromBase64(parts[0])));
  } catch {
    return false;
  }
  const alg = algorithm(header?.alg);
  if (!alg) return false;
  const data = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
  let signature: Uint8Array<ArrayBuffer>;
  try {
    signature = fromBase64(parts[2]);
  } catch {
    return false;
  }
  const candidates = keys.filter((key) => (header.kid === undefined || (key as { kid?: unknown }).kid === header.kid) && (!key.alg || key.alg === header.alg));
  for (const key of candidates) {
    if (await verifies(key, alg, signature, new Uint8Array(data))) return true;
  }
  return false;
}

// The same checks as the registry, each with its own sentence, the first that fails.
export async function bindingProblem(keys: Keys, trust: Trust): Promise<string | null> {
  const token = keys.binding_token;
  if (!(await tokenSigned(token, trust.keys))) return CHECK.tokenSignature;
  const claims = tokenClaims(token);
  if (claims.iss !== trust.issuer) return CHECK.issuer;
  const aud = claims.aud;
  const audiences = Array.isArray(aud) ? aud : [aud];
  if (!audiences.includes(trust.audience)) return CHECK.audience;
  if (('azp' in claims || audiences.length > 1) && claims.azp !== trust.audience) return CHECK.audience;
  if (claims.nonce !== (await keysNonce(keys.signing_key, keys.result_key))) return CHECK.nonce;
  if (claims.sub !== keys.ls_aai_id) return CHECK.sub;
  return null;
}

export async function joinRequestProblem(request: SignedRequest, id: string, trust: Trust): Promise<string | null> {
  if (!(await verifyMember(request.signing_key, request))) return CHECK.signature;
  if (request.study_id !== id) return CHECK.study;
  return bindingProblem(request, trust);
}

// Whoever opens an invitation checks that the study is the draft and that its author signed it.
export async function draftProblem(draft: SignedDraft, id: string, trust: Trust): Promise<string | null> {
  if ((await studyId(draft)) !== id) return CHECK.draftId;
  if (!(await verifyMember(draft.proposer.signing_key, draft))) return CHECK.draftSignature;
  return bindingProblem(draft.proposer, trust);
}
