import { describe, expect, it } from 'vitest';
import { verifySha256Digest } from './artifactIntegrity';

// printf 'ACGT\n' | sha256sum
const bytes = new TextEncoder().encode('ACGT\n').buffer;
const digest = 'sha256:a4b0723993d3751f3d530e3c20da4c24ccdd32e65820fba897cc5f119e85ca55';

describe('verifySha256Digest', () => {
  it('accepts the bytes the digest was made from', async () => {
    await expect(verifySha256Digest(bytes, digest)).resolves.toBe(digest);
  });

  it('refuses bytes that changed, and names the file', async () => {
    const changed = new TextEncoder().encode('ACGA\n').buffer;
    await expect(verifySha256Digest(changed, digest, 'tool.wasm')).rejects.toThrow('tool.wasm digest mismatch');
  });

  it.each([undefined, '', 'sha256:abc', `md5:${'0'.repeat(32)}`])('refuses %s as a digest', async (wrong) => {
    await expect(verifySha256Digest(bytes, wrong)).rejects.toThrow();
  });
});
