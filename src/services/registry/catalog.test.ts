import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { sha256Hex } from './artifactIntegrity';

const REGISTRY = 'https://registry.test';
const INDEX = 'biochef-plugins-index';
const REPO = 'biochef-plugins-seq.reverse';
const fake = (digit: string) => `sha256:${digit.repeat(64)}`;
type Bytes = Uint8Array<ArrayBuffer>;
const encode = (value: unknown): Bytes => new Uint8Array(new TextEncoder().encode(JSON.stringify(value)));
const digestOf = async (bytes: Bytes) => `sha256:${await sha256Hex(bytes)}`;

const wasm = { wasm_digest: fake('c'), js_digest: fake('d') };
const bundle = {
  id: 'seq.reverse',
  name: 'Reverse',
  version: '1.0-bc.1',
  description: 'Reverses each sequence.',
  category: 'Sequence Analysis',
  bin: 'reverse',
  io: { inputs: [{ name: 'in', types: ['FASTA'], mode: 'stdin' }], outputs: [{ name: 'out', types: ['FASTA'], mode: 'stdout' }] },
  parameters: [{ name: 'threads', type: 'integer', flag: '-t', default: 1 }],
  runtime: { modes: ['wasm'], wasm },
};

let pair: CryptoKeyPair;
let routes: Map<string, Bytes>;
let served: Record<string, string>;

beforeAll(async () => {
  pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
});

beforeEach(async () => {
  routes = new Map();
  const kept = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
  });
  vi.stubGlobal('fetch', async (url: string) => {
    const body = routes.get(url);
    return body ? new Response(body) : new Response('not found', { status: 404 });
  });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  served = {
    registryUrl: REGISTRY,
    catalogPublicJwk: JSON.stringify({ ...(await crypto.subtle.exportKey('jwk', pair.publicKey)), alg: 'ES256', kid: 'test' }),
  };
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.resetModules();
});

// The page reads settings.json before it draws anything, so the catalogue comes after it.
async function loadCatalog() {
  routes.set('settings.json', encode(served));
  await (await import('../settings')).loadSettings();
  return import('./catalog');
}

const layer = (mediaType: string, title: string, digest: string) => ({
  mediaType,
  digest,
  annotations: { 'org.opencontainers.image.title': title },
});

// Serves a signed catalogue with one tool, whose bundle.json is `served`. The
// options serve other bytes under a digest, or change the tool's entry.
async function serveSigned(
  served: object = bundle,
  { manifestBytes, swappedBundle, entry }: { manifestBytes?: Bytes; swappedBundle?: Bytes; entry?: object } = {},
) {
  const bundleBytes = encode(served);
  const bundleDigest = await digestOf(bundleBytes);
  const toolManifest = encode({ layers: [layer('application/vnd.biochef.bundle+json', 'bundle.json', bundleDigest)] });
  const toolManifestDigest = await digestOf(toolManifest);
  routes.set(`${REGISTRY}/v2/${REPO}/manifests/${toolManifestDigest}`, manifestBytes ?? toolManifest);
  routes.set(`${REGISTRY}/v2/${REPO}/blobs/${bundleDigest}`, swappedBundle ?? bundleBytes);

  const catalogBytes = encode({
    schema: 'biochef.verified-catalog.v1',
    channel: 'latest',
    version: '1',
    sequence: 1,
    registry: 'registry.test',
    package_prefix: 'biochef-plugins-',
    packages: {
      'seq.reverse': {
        id: bundle.id,
        name: bundle.name,
        description: bundle.description,
        category: bundle.category,
        inputTypes: ['FASTA'],
        outputTypes: ['FASTA'],
        package: REPO,
        version: bundle.version,
        digest_reference: `registry.test/${REPO}@${toolManifestDigest}`,
        manifest_digest: toolManifestDigest,
        runtime: { modes: ['wasm'], wasm },
        evidence: { bundle_json: bundleDigest },
        verification: { status: 'passed', cosign_signature: 'passed', cyclonedx_attestation: 'passed', slsa_provenance: 'passed' },
        ...entry,
      },
    },
  });
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pair.privateKey, catalogBytes);
  const signatureBytes = encode({
    schema: 'biochef.catalog-signature.v1',
    alg: 'ES256',
    keyid: 'test',
    signed_media_type: 'application/vnd.biochef.verified-catalog+json',
    signed_digest: await digestOf(catalogBytes),
    signature: Buffer.from(signature).toString('base64url'),
  });
  const catalogDigest = await digestOf(catalogBytes);
  const signatureDigest = await digestOf(signatureBytes);
  routes.set(`${REGISTRY}/v2/${INDEX}/blobs/${catalogDigest}`, catalogBytes);
  routes.set(`${REGISTRY}/v2/${INDEX}/blobs/${signatureDigest}`, signatureBytes);
  routes.set(`${REGISTRY}/v2/${INDEX}/manifests/latest`, encode({
    layers: [
      layer('application/vnd.biochef.verified-catalog+json', 'index.json', catalogDigest),
      layer('application/vnd.biochef.catalog-signature+json', 'index.sig.json', signatureDigest),
    ],
  }));
}

describe('the signed catalogue', () => {
  it('opens, and lists its tool', async () => {
    await serveSigned();
    const catalog = await loadCatalog();
    await expect(catalog.loadToolIndex()).resolves.toBe(true);
    expect(catalog.getAllTools().map((tool) => tool.name)).toEqual(['Reverse']);
    expect(catalog.getTool('Reverse')?.repo).toBe(REPO);
  });

  it('is refused whole when one of its tools was not verified', async () => {
    await serveSigned(bundle, { entry: { verification: { status: 'failed' } } });
    const catalog = await loadCatalog();
    await expect(catalog.loadToolIndex()).rejects.toThrow('not verified');
    expect(catalog.getAllTools()).toEqual([]);
  });

  it('keeps the catalogue it had when the registry is down', async () => {
    await serveSigned();
    const catalog = await loadCatalog();
    await catalog.loadToolIndex();
    vi.stubGlobal('fetch', async () => { throw new TypeError('fetch failed'); });
    await expect(catalog.loadToolIndex()).resolves.toBe(false);
    expect(catalog.getAllTools().map((tool) => tool.name)).toEqual(['Reverse']);
  });
});

describe('loadTool', () => {
  it('adds the parameters of bundle.json to the tool', async () => {
    await serveSigned();
    const catalog = await loadCatalog();
    await catalog.loadToolIndex();
    await expect(catalog.loadTool('Reverse')).resolves.toBe(true);
    expect(catalog.getToolParameters('Reverse')).toEqual({ threads: bundle.parameters[0] });
    expect(catalog.getTool('Reverse')?.catalogEntry?.id).toBe('seq.reverse');
  });

  it('refuses a manifest whose bytes are not the ones its digest names', async () => {
    await serveSigned(bundle, { manifestBytes: encode({ layers: [] }) });
    const catalog = await loadCatalog();
    await catalog.loadToolIndex();
    await expect(catalog.loadTool('Reverse')).resolves.toBe(false);
    expect(catalog.getTool('Reverse')?.parameters).toBeUndefined();
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('manifest digest mismatch'));
  });

  it('refuses a bundle.json whose bytes are not the ones the catalogue names', async () => {
    await serveSigned(bundle, { swappedBundle: encode({ ...bundle, parameters: [] }) });
    const catalog = await loadCatalog();
    await catalog.loadToolIndex();
    await expect(catalog.loadTool('Reverse')).rejects.toThrow('bundle.json digest mismatch');
    expect(catalog.getTool('Reverse')?.parameters).toBeUndefined();
  });

  it.each([
    ['id', { ...bundle, id: 'seq.other' }],
    ['name', { ...bundle, name: 'Other' }],
    ['version', { ...bundle, version: '2.0-bc.1' }],
    ['wasm_digest', { ...bundle, runtime: { modes: ['wasm'], wasm: { ...wasm, wasm_digest: fake('e') } } }],
    ['js_digest', { ...bundle, runtime: { modes: ['wasm'], wasm: { ...wasm, js_digest: fake('e') } } }],
    ['data_digest', { ...bundle, runtime: { modes: ['wasm'], wasm: { ...wasm, data_digest: fake('e') } } }],
  ])('refuses a bundle.json with another %s than the catalogue', async (_field, served) => {
    await serveSigned(served);
    const catalog = await loadCatalog();
    await catalog.loadToolIndex();
    await expect(catalog.loadTool('Reverse')).resolves.toBe(false);
    expect(catalog.getTool('Reverse')?.parameters).toBeUndefined();
  });
});

describe('the unsigned development catalogue', () => {
  const LOCAL = 'http://localhost:5000';
  const DEV_INDEX = 'biochef-dev-plugins-index';

  function serveUnsigned(registry: string, pkg: string) {
    const index = encode({ [REPO]: { name: 'Reverse', runtime: { modes: ['wasm'], wasm }, inputTypes: ['FASTA'], outputTypes: ['FASTA'] } });
    return digestOf(index).then((digest) => {
      routes.set(`${registry}/v2/${pkg}/blobs/${digest}`, index);
      routes.set(`${registry}/v2/${pkg}/manifests/index`, encode({
        annotations: { 'biochef.index.environment': 'development', 'biochef.index.signed': 'false' },
        layers: [layer('application/json', 'index.json', digest)],
      }));
    });
  }

  function settings(nodeEnv: string, registry: string, pkg: string) {
    vi.stubEnv('NODE_ENV', nodeEnv);
    vi.stubEnv('BIOCHEF_ALLOW_UNSIGNED_LOCAL_CATALOG', 'true');
    // settings.json cannot ask for it: only the build decides.
    served = { registryUrl: registry, catalogPackage: pkg, BIOCHEF_ALLOW_UNSIGNED_LOCAL_CATALOG: 'true' };
  }

  it('opens in development, from a local registry, with the development package', async () => {
    settings('development', LOCAL, DEV_INDEX);
    await serveUnsigned(LOCAL, DEV_INDEX);
    const catalog = await loadCatalog();
    await expect(catalog.loadToolIndex()).resolves.toBe(true);
    expect(catalog.getTool('Reverse')?.localDevelopment).toBe(true);
    // This entry has no id, as in an index published before they had one.
    expect(catalog.getTool('Reverse')?.id).toBe(REPO.replace('biochef-plugins-', ''));
  });

  it('is not even asked for in production, whatever settings.json says', async () => {
    settings('production', LOCAL, DEV_INDEX);
    await serveUnsigned(LOCAL, DEV_INDEX);
    const catalog = await loadCatalog();
    await expect(catalog.loadToolIndex()).resolves.toBe(false);
    expect(catalog.getAllTools()).toEqual([]);
  });

  it('is refused from a registry that is not local', async () => {
    settings('development', REGISTRY, DEV_INDEX);
    await serveUnsigned(REGISTRY, DEV_INDEX);
    const catalog = await loadCatalog();
    await expect(catalog.loadToolIndex()).rejects.toThrow('loopback registry');
    expect(catalog.getAllTools()).toEqual([]);
  });

  it('is refused under another package name', async () => {
    settings('development', LOCAL, INDEX);
    await serveUnsigned(LOCAL, INDEX);
    const catalog = await loadCatalog();
    await expect(catalog.loadToolIndex()).rejects.toThrow('dedicated development package');
    expect(catalog.getAllTools()).toEqual([]);
  });
});
