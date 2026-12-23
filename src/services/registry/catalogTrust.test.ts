import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { sha256Hex } from './artifactIntegrity';
import { verifySignedCatalog } from './catalogTrust';

const REGISTRY = 'https://hub.example.org';
const sha = (digit: string) => `sha256:${digit.repeat(64)}`;

const catalogWith = (sequence: number, registry = 'hub.example.org') => ({
  schema: 'biochef.verified-catalog.v1',
  channel: 'stable',
  version: '1',
  sequence,
  registry,
  package_prefix: '',
  packages: {
    'samtools.view': {
      id: 'samtools.view',
      name: 'samtools view',
      package: 'samtools-view',
      version: '1.24-bc.1',
      digest_reference: `hub.example.org/samtools-view@${sha('a')}`,
      evidence: { bundle_json: sha('b') },
      runtime: { wasm: { wasm_digest: sha('c'), js_digest: sha('d') } },
      verification: { status: 'passed', cosign_signature: 'passed', cyclonedx_attestation: 'passed', slsa_provenance: 'passed' },
    },
  },
});

let pair: CryptoKeyPair;
let publicJwk: string;

beforeAll(async () => {
  pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  publicJwk = JSON.stringify({ ...(await crypto.subtle.exportKey('jwk', pair.publicKey)), alg: 'ES256', kid: 'test' });
});

afterEach(() => vi.unstubAllGlobals());

async function signed(catalog: object) {
  const bytes = new TextEncoder().encode(JSON.stringify(catalog)).buffer;
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pair.privateKey, bytes);
  return {
    bytes,
    document: {
      schema: 'biochef.catalog-signature.v1',
      alg: 'ES256',
      keyid: 'test',
      signed_media_type: 'application/vnd.biochef.verified-catalog+json',
      signed_digest: `sha256:${await sha256Hex(bytes)}`,
      signature: Buffer.from(signature).toString('base64url'),
    },
  };
}

describe('verifySignedCatalog', () => {
  it('opens a catalogue signed with the pinned key', async () => {
    const { bytes, document } = await signed(catalogWith(1));
    const catalog = await verifySignedCatalog(bytes, document, publicJwk, REGISTRY, '');
    expect(Object.keys(catalog.packages)).toEqual(['samtools.view']);
  });

  it('refuses a catalogue that changed after it was signed, even with its new digest', async () => {
    const { document } = await signed(catalogWith(1));
    const other = new TextEncoder().encode(JSON.stringify(catalogWith(2))).buffer;
    await expect(verifySignedCatalog(other, document, publicJwk, REGISTRY, '')).rejects.toThrow('do not match the signed digest');
    const relabelled = { ...document, signed_digest: `sha256:${await sha256Hex(other)}` };
    await expect(verifySignedCatalog(other, relabelled, publicJwk, REGISTRY, '')).rejects.toThrow('signature verification failed');
  });

  it('refuses a catalogue made for another registry', async () => {
    const { bytes, document } = await signed(catalogWith(1, 'other.example.org'));
    await expect(verifySignedCatalog(bytes, document, publicJwk, REGISTRY, '')).rejects.toThrow('does not match configured registry');
  });

  it('refuses an older catalogue than the last one this browser opened', async () => {
    const kept = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => void kept.set(key, value),
    });
    const newer = await signed(catalogWith(8));
    const older = await signed(catalogWith(7));
    await verifySignedCatalog(newer.bytes, newer.document, publicJwk, REGISTRY, '');
    await expect(verifySignedCatalog(older.bytes, older.document, publicJwk, REGISTRY, '')).rejects.toThrow('rollback');
  });
});
