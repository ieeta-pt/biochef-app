import { Decrypter, Encrypter, generateX25519Identity, identityToRecipient } from 'age-encryption';
import { readFileSync } from 'node:fs';
import { createTar } from 'nanotar';
import { describe, expect, it } from 'vitest';
import vectors from './signed/vectors.json';
import { CHANGED, checkPartial, fromBase64InPieces, gone, LOCKED, notFrom, PAST_DATE, withheldWords } from './partial';
import type { Partial } from './partial';
import { base64url, canonical, sha256 } from './signed';

const V = vectors as unknown as {
  site_list: { raw: string };
  people: { a: { result_private_jwk: JsonWebKey } };
  partial_released: Partial;
  partial_withheld: Partial;
  partial_file: { name: string; text: string };
};
const list = { nodes: (JSON.parse(V.site_list.raw) as { nodes: { node: string; signing_key: string }[] }).nodes, expired: false };
const run = { request_id: 'run-0001', study_digest: V.partial_released.statement.predicate.study_digest, workflow_digest: V.partial_released.statement.predicate.workflow_digest };
const openWithA = async (bytes: Uint8Array) => {
  const key = await crypto.subtle.importKey('jwk', V.people.a.result_private_jwk, { name: 'X25519' }, false, ['deriveBits']);
  const d = new Decrypter();
  d.addIdentity(key);
  return d.decrypt(bytes);
};
const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const b64 = (bytes: Uint8Array) => btoa(Array.from(bytes, (c) => String.fromCharCode(c)).join(''));

// A node of the test's own, which can sign any partial, and a key of this browser to open it.
async function made(files: { name: string; data: string }[], change: { tar?: Uint8Array; subject?: { name: string; digest: { sha256: string } }[]; predicate?: Record<string, unknown>; statement?: Record<string, unknown>; ciphertext?: (c: Uint8Array) => Uint8Array; digest?: string } = {}) {
  const pair = (await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify'])) as CryptoKeyPair;
  const spki = new Uint8Array(await crypto.subtle.exportKey('spki', pair.publicKey));
  const identity = await generateX25519Identity();
  const e = new Encrypter();
  e.addRecipient(await identityToRecipient(identity));
  const tar = change.tar ?? createTar(files.map((f) => ({ name: f.name, data: f.data })));
  const sealed = await e.encrypt(tar);
  const ciphertext = change.ciphertext ? change.ciphertext(sealed) : sealed;
  const subject = change.subject ?? (await Promise.all(files.map(async (f) => ({ name: f.name, digest: { sha256: (await sha256(new TextEncoder().encode(f.data))).slice(7) } }))));
  const statement = { ...V.partial_released.statement, subject, predicate: { ...V.partial_released.statement.predicate, node: 'node-x', ciphertext_digest: change.digest ?? (await sha256(sealed as Uint8Array<ArrayBuffer>)), ...change.predicate }, ...change.statement };
  const signature = base64url(new Uint8Array(await crypto.subtle.sign('Ed25519', pair.privateKey, canonical(statement))));
  const partial = { node: 'node-x', attempt: 1, statement, signature, ciphertext: b64(ciphertext) } as Partial;
  const nodes = { nodes: [{ node: 'node-x', signing_key: btoa(String.fromCharCode(...spki)) }], expired: false };
  const open = async (bytes: Uint8Array) => {
    const d = new Decrypter();
    d.addIdentity(identity);
    return d.decrypt(bytes);
  };
  return { partial, nodes, open };
}

describe('opening what a node sent', () => {
  it('takes only what a node signs for a result, and nothing else it signs with the same key', async () => {
    const good = [{ name: 'step-1-out', data: 'Total reads : 40\n' }];
    for (const statement of [{ predicateType: 'https://biochef.app/other/v1' }, { _type: 'https://in-toto.io/Statement/v0.1' }, { predicateType: null, predicate: null }]) {
      const one = await made(good, { statement });
      expect(await checkPartial(one.partial, run, one.nodes, one.open)).toEqual({ problem: notFrom('node-x') });
    }
  });

  it('opens the one of the vectors and gives the text the node sent', async () => {
    const checked = await checkPartial(V.partial_released, run, list, openWithA);
    expect('files' in checked && checked.files.map((f) => [f.name, text(f.bytes)])).toEqual([[V.partial_file.name, V.partial_file.text]]);
  });

  it('stops at the first check that fails, with its words, and gives none of the data', async () => {
    const good = [{ name: 'step-1-out', data: 'Total reads : 40\n' }];
    // 1. The signature is not the node's.
    const one = await made(good);
    expect(await checkPartial({ ...one.partial, signature: one.partial.signature.replace(/^./, (c) => (c === 'A' ? 'B' : 'A')) }, run, one.nodes, one.open)).toEqual({ problem: notFrom('node-x') });
    // 2. Signed by the node, about another run.
    const two = await made(good, { predicate: { request_id: 'run-other' } });
    expect(await checkPartial(two.partial, run, two.nodes, two.open)).toEqual({ problem: notFrom('node-x') });
    // 3. The ciphertext is not the one the node named.
    const three = await made(good, { ciphertext: (c) => Uint8Array.from(c, (b, i) => (i === c.length - 1 ? b ^ 1 : b)) });
    expect(await checkPartial(three.partial, run, three.nodes, three.open)).toEqual({ problem: CHANGED });
    // 4. This browser's key does not open it.
    const four = await made(good);
    const other = await made(good);
    expect(await checkPartial(four.partial, run, four.nodes, other.open)).toEqual({ problem: LOCKED });
    // 5. A file whose digest is not the one the node named.
    const five = await made(good, { subject: [{ name: 'step-1-out', digest: { sha256: 'a'.repeat(64) } }] });
    expect(await checkPartial(five.partial, run, five.nodes, five.open)).toEqual({ problem: CHANGED });
  });

  it('takes as not from the node one signed by it about another study version, workflow or node', async () => {
    const good = [{ name: 'step-1-out', data: 'a\n' }];
    for (const predicate of [{ study_digest: `sha256:${'1'.repeat(64)}` }, { workflow_digest: `sha256:${'2'.repeat(64)}` }, { node: 'node-y' }]) {
      const one = await made(good, { predicate });
      expect(await checkPartial(one.partial, run, one.nodes, one.open)).toEqual({ problem: notFrom('node-x') });
    }
  });

  it('refuses a tar without a file the statement names', async () => {
    const digest = async (text: string) => (await sha256(new TextEncoder().encode(text))).slice(7);
    const fewer = await made([{ name: 'step-1-out', data: 'a\n' }], { subject: [{ name: 'step-1-out', digest: { sha256: await digest('a\n') } }, { name: 'step-2-out', digest: { sha256: await digest('b\n') } }] });
    expect(await checkPartial(fewer.partial, run, fewer.nodes, fewer.open)).toEqual({ problem: CHANGED });
  });

  it('refuses a file named .. on its own', async () => {
    // The tar reads it as a file without a name, and that is refused too.
    const up = await made([{ name: '..', data: 'a\n' }]);
    expect(await checkPartial(up.partial, run, up.nodes, up.open)).toEqual({ problem: CHANGED });
  });

  it('takes a good result of another run as not from the node, signature and all', async () => {
    const checked = await checkPartial(V.partial_released, { ...run, request_id: 'run-0002' }, list, openWithA);
    expect(checked).toEqual({ problem: notFrom('node-a') });
  });

  it('checks nothing with a list past its date, nor for a node that left it', async () => {
    expect(await checkPartial(V.partial_released, run, { ...list, expired: true }, openWithA)).toEqual({ problem: PAST_DATE });
    expect(await checkPartial(V.partial_released, run, { nodes: [], expired: false }, openWithA)).toEqual({ problem: gone('node-a') });
  });

  it('refuses a file in the tar the statement does not name, and a name with a folder in it', async () => {
    const extra = await made([{ name: 'step-1-out', data: 'a\n' }, { name: 'more', data: 'b\n' }], { subject: [{ name: 'step-1-out', digest: { sha256: (await sha256(new TextEncoder().encode('a\n'))).slice(7) } }] });
    expect(await checkPartial(extra.partial, run, extra.nodes, extra.open)).toEqual({ problem: CHANGED });
    const climbs = await made([{ name: '../out', data: 'a\n' }]);
    expect(await checkPartial(climbs.partial, run, climbs.nodes, climbs.open)).toEqual({ problem: CHANGED });
    const folder = await made([{ name: 'dir/out', data: 'a\n' }]);
    expect(await checkPartial(folder.partial, run, folder.nodes, folder.open)).toEqual({ problem: CHANGED });
  });

  it('opens names longer than a hundred characters and with accents, from bytes that are part of a larger buffer', async () => {
    // Written as a node writes it, with the long name in an extended header.
    const long = `${'passo-'.repeat(20)}ação-out`;
    const tar = new Uint8Array(readFileSync(new URL('./testdata/results/long-name.tar', import.meta.url)));
    const ok = await made([{ name: long, data: 'Total reads : 25\n' }], { tar });
    const opened = await checkPartial(ok.partial, run, ok.nodes, async (bytes) => {
      const plain = await ok.open(bytes);
      const bigger = new Uint8Array(plain.length + 7);
      bigger.set(plain, 7);
      return bigger.subarray(7);
    });
    expect('files' in opened && opened.files.map((f) => [f.name, text(f.bytes)])).toEqual([[long, 'Total reads : 25\n']]);
  });

  it('says why a node held a result back, with and without a reason', async () => {
    expect(await checkPartial(V.partial_withheld, run, list, openWithA)).toEqual({ withheld: null });
    expect(withheldWords(null, 'node-a').text).toBe('node-a did not say why.');
    const held = await made([], { predicate: { decision: 'withheld', withheld_because: 'manager', ciphertext_digest: null } });
    expect(await checkPartial({ ...held.partial, ciphertext: null }, run, held.nodes, held.open)).toEqual({ withheld: 'manager' });
    expect(withheldWords('manager', 'node-x')).toEqual({ text: "The node's manager did not let it leave.", todo: 'Write to the manager', action: 'write' });
    expect(withheldWords('output_rules', 'node-x').action).toBe('change');
  });

  it('opens 30 MB, letting the page draw between its pieces', async () => {
    const big = 'x'.repeat(30 * 1024 * 1024);
    const ok = await made([{ name: 'step-1-out', data: big }]);
    let ticks = 0;
    const timer = setInterval(() => ticks++, 0);
    const opened = await checkPartial(ok.partial, run, ok.nodes, ok.open);
    clearInterval(timer);
    expect('files' in opened && opened.files[0].bytes.length).toBe(big.length);
    expect(ticks).toBeGreaterThan(0);
  }, 60_000);

  it('lets the page draw between the megabytes of base64 it reads', async () => {
    const bytes = new Uint8Array(4 * (1 << 20));
    const text = b64(bytes);
    let ticks = 0;
    const timer = setInterval(() => ticks++, 0);
    await fromBase64InPieces(text);
    clearInterval(timer);
    expect(ticks).toBeGreaterThan(0);
  }, 30_000);

  it('reads base64 in pieces as atob does whole', async () => {
    const bytes = Uint8Array.from({ length: 3 * (1 << 20) + 2 }, (_, i) => i % 251);
    expect(await fromBase64InPieces(b64(bytes))).toEqual(bytes);
  }, 30_000);
});
