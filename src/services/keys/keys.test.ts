import { Encrypter } from 'age-encryption';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { keysNonce, verifyMember } from '../../core/signed';
import { ApiError } from '../http';
import type { StoredKeys } from './store';

// Locking and opening a copy takes about a second each time, on purpose, so a busy machine can
// need more than the five seconds a test has.
vi.setConfig({ testTimeout: 30_000 });

const state = vi.hoisted(() => ({
  person: { issuer: 'https://login.example.org/oidc/', sub: 'a@example.org' } as { issuer: string; sub: string },
  db: new Map<string, unknown>(),
  failWrites: false,
  failPuts: false,
  returns: new Map<string, unknown>(),
  started: [] as unknown[],
}));

vi.mock('./store', () => ({
  keyStore: {
    get: async (person: string) => state.db.get(person) ?? null,
    put: async (keys: StoredKeys) => {
      if (state.failWrites || state.failPuts) throw new DOMException('quota', 'QuotaExceededError');
      state.db.set(keys.person, keys);
    },
    remove: async (person: string) => void state.db.delete(person),
    probe: async () => {
      if (state.failWrites) throw new DOMException('private window', 'InvalidStateError');
    },
  },
}));

vi.mock('../login/login', () => ({
  PHRASES: { ended: 'Your session ended. Sign in again to go on.' },
  session: () => ({ person: state.person, idToken: 'x', expiresAt: Date.now() + 3600_000 }),
  startLogin: async (options: unknown) => void state.started.push(options),
  takeReturn: (kind: string) => {
    const value = state.returns.get(kind) ?? null;
    state.returns.delete(kind);
    return value;
  },
}));

const keys = await import('./index');
const { KEY_PHRASES } = keys;

const A = { issuer: 'https://login.example.org/oidc/', sub: 'a@example.org' };
const PASSWORD = 'a long phrase for the copy';
const blob = (bytes: Uint8Array) => new Blob([new Uint8Array(bytes)]);
const storedA = () => state.db.get(`${A.issuer}#${A.sub}`) as StoredKeys;

// The other browser: the same person, another IndexedDB.
function anotherBrowser() {
  state.db = new Map();
}

const token = (claims: Record<string, unknown>) => `e30.${btoa(JSON.stringify(claims)).replace(/=+$/, '')}.sig`;

beforeEach(() => {
  state.person = { ...A };
  state.db = new Map();
  state.failWrites = false;
  state.failPuts = false;
  state.returns.clear();
  state.started = [];
});

describe('making keys', () => {
  it('keeps two private keys that the browser will not export, in jwk or in pkcs8', async () => {
    await keys.createKeys();
    const { signing, result } = storedA();
    for (const key of [signing, result]) {
      expect(key.extractable).toBe(false);
      for (const format of ['jwk', 'pkcs8'] as const) await expect(crypto.subtle.exportKey(format, key)).rejects.toThrow();
    }
  });

  it('gives the recipient, the nonce of both keys and the key code', async () => {
    await keys.createKeys();
    const current = (await keys.currentKeys())!;
    expect(current.resultKey).toMatch(/^age1[02-9ac-hj-np-z]{58}$/);
    expect(current.nonce).toBe(await keysNonce(current.signingKey, current.resultKey));
    expect(current.code).toBe(current.nonce.slice(0, 16).match(/.{4}/g)!.join(' '));
    expect(current.copySavedAt).toBeNull();
    expect(current.bindingToken).toBeNull();
  });

  it('names the copy by the day and says on the keys that a copy was saved', async () => {
    const { copy } = await keys.createKeys({ copyPassword: PASSWORD });
    expect(copy!.name).toMatch(/^biochef-keys-\d{4}-\d{2}-\d{2}\.age$/);
    expect((await keys.currentKeys())!.copySavedAt).not.toBeNull();
  });

  it('refuses a password of 11 characters, and two that are not the same', async () => {
    expect(keys.passwordProblem('12345678901', '12345678901')).toBe(KEY_PHRASES.short);
    expect(keys.passwordProblem('123456789012', '123456789013')).toBe(KEY_PHRASES.different);
    expect(keys.passwordProblem('123456789012', '123456789012')).toBeNull();
    await expect(keys.createKeys({ copyPassword: '12345678901' })).rejects.toThrow(KEY_PHRASES.short);
    expect(state.db.size).toBe(0);
  });

  it('gives no copy and says so when the browser does not keep the keys, without the keys in the log', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    state.failPuts = true;
    await expect(keys.createKeys({ copyPassword: PASSWORD })).rejects.toThrow(KEY_PHRASES.notKept);
    expect(state.db.size).toBe(0);
    expect(JSON.stringify(warn.mock.calls)).not.toMatch(/"d"|"kty"|AGE-SECRET/);
    expect(warn.mock.calls.flat().every((part) => typeof part === 'string' && part.length < 120)).toBe(true);
    warn.mockRestore();
  });

  it('says what is missing in a browser that cannot make them or keep them', async () => {
    state.failWrites = true;
    await expect(keys.createKeys()).rejects.toThrow(keys.SUPPORT_PHRASES['no-storage']);
    const generate = vi.spyOn(crypto.subtle, 'generateKey').mockRejectedValue(new DOMException('Unrecognized name.', 'NotSupportedError'));
    await expect(keys.createKeys()).rejects.toThrow(keys.SUPPORT_PHRASES['no-x25519']);
    generate.mockRestore();
  });
});

describe('the copy', () => {
  async function madeWithCopy() {
    const { copy } = await keys.createKeys({ copyPassword: PASSWORD });
    const before = (await keys.currentKeys())!;
    const signed = await keys.sign({ schema: 'test', n: 1 });
    const encrypter = new Encrypter();
    encrypter.addRecipient(before.resultKey);
    const result = await encrypter.encrypt('a result sent before');
    return { copy: copy!, before, signed, result };
  }

  it('opened in another browser gives the same keys: recipient, nonce, signature and old results', async () => {
    const { copy, before, signed, result } = await madeWithCopy();
    anotherBrowser();
    await keys.restoreKeys(blob(copy.bytes), PASSWORD);
    const after = (await keys.currentKeys())!;
    expect(after.resultKey).toBe(before.resultKey);
    expect(after.nonce).toBe(before.nonce);
    expect(after.broughtAt).not.toBeNull();
    expect(await verifyMember(after.signingKey, signed)).toBe(true);
    expect(await verifyMember(after.signingKey, await keys.sign({ schema: 'test', n: 2 }))).toBe(true);
    expect(new TextDecoder().decode(await keys.openResult(result))).toBe('a result sent before');
    for (const key of [storedA().signing, storedA().result]) await expect(crypto.subtle.exportKey('jwk', key)).rejects.toThrow();
  });

  it('says when the password is wrong', async () => {
    const { copy } = await madeWithCopy();
    anotherBrowser();
    await expect(keys.restoreKeys(blob(copy.bytes), 'another long phrase')).rejects.toThrow(KEY_PHRASES.wrongPassword);
    expect(state.db.size).toBe(0);
  });

  it('says a file cut in half, or a file that is not ours, is not a copy', async () => {
    const { copy } = await madeWithCopy();
    const forSomeone = new Encrypter();
    forSomeone.addRecipient((await keys.currentKeys())!.resultKey);
    const notACopy = new Encrypter();
    notACopy.setPassphrase(PASSWORD);
    const files = [
      copy.bytes.slice(0, Math.floor(copy.bytes.length / 2)),
      copy.bytes.slice(0, 40),
      new TextEncoder().encode('just some text'),
      await forSomeone.encrypt('{}'),
      await notACopy.encrypt('{"v": "something else"}'),
    ];
    anotherBrowser();
    for (const file of files) await expect(keys.restoreKeys(blob(file), PASSWORD)).rejects.toThrow(KEY_PHRASES.notACopy);
    expect(state.db.size).toBe(0);
  });

  it('does not read a file that is too large to be a copy', async () => {
    const huge = { size: 2 ** 31, arrayBuffer: vi.fn() } as unknown as Blob;
    await expect(keys.restoreKeys(huge, PASSWORD)).rejects.toThrow(KEY_PHRASES.notACopy);
    expect(huge.arrayBuffer).not.toHaveBeenCalled();
  });

  it('refuses the copy of another person, and keeps the keys that were here', async () => {
    const { copy } = await madeWithCopy();
    state.person = { ...A, sub: 'b@example.org' };
    await keys.createKeys();
    const mineBefore = (await keys.currentKeys())!.nonce;
    await expect(keys.restoreKeys(blob(copy.bytes), PASSWORD)).rejects.toThrow(KEY_PHRASES.otherAccount);
    expect((await keys.currentKeys())!.nonce).toBe(mineBefore);
  });

  it('keeps the keys that were here when the browser cannot write the ones from the copy', async () => {
    const { copy, before } = await madeWithCopy();
    state.failWrites = true;
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await expect(keys.restoreKeys(blob(copy.bytes), PASSWORD)).rejects.toThrow(KEY_PHRASES.notKept);
    expect((await keys.currentKeys())!.nonce).toBe(before.nonce);
  });
});

describe('the binding token', () => {
  async function returnWith(claims: Record<string, unknown>) {
    await keys.createKeys();
    const { nonce } = (await keys.currentKeys())!;
    state.returns.set('bind-keys', { then: { kind: 'bind-keys', silent: true, note: 'New keys made' }, idToken: token({ iss: A.issuer, sub: A.sub, nonce, ...claims }) });
    return nonce;
  }

  it('asks LS Login in silence, with the nonce of the keys and openid profile', async () => {
    await keys.createKeys();
    await keys.bindKeys('New keys made');
    const { nonce } = (await keys.currentKeys())!;
    expect(state.started).toEqual([{ silent: true, quiet: true, nonce, scope: 'openid profile', then: { kind: 'bind-keys', silent: true, note: 'New keys made' } }]);
  });

  it('is kept when its nonce is the one of the keys and its sub the one of the session', async () => {
    await returnWith({});
    expect(await keys.finishBinding()).toEqual({ problem: null, note: 'New keys made' });
    expect((await keys.currentKeys())!.bindingToken).toMatch(/^e30\./);
  });

  it.each([
    ['another nonce', { nonce: 'biochef.login.abc' }],
    ['another person', { sub: 'b@example.org' }],
    ['another issuer', { iss: 'https://elsewhere.example.org/' }],
  ])('is not kept with %s', async (_name, claims) => {
    await returnWith(claims);
    expect((await keys.finishBinding())!.problem).toBe(KEY_PHRASES.notBound);
    expect((await keys.currentKeys())!.bindingToken).toBeNull();
  });

  it('asks again, in the open, when the silent request does not give a token', async () => {
    await keys.createKeys();
    state.returns.set('bind-keys', { then: { kind: 'bind-keys', silent: true, note: 'Keys brought' }, error: 'Your session ended. Sign in again to go on.' });
    expect(await keys.finishBinding()).toBeNull();
    expect(state.started).toEqual([expect.objectContaining({ silent: false, then: { kind: 'bind-keys', silent: false, note: 'Keys brought' } })]);
  });

  it('says what went wrong when the open request fails too', async () => {
    await keys.createKeys();
    state.returns.set('bind-keys', { then: { kind: 'bind-keys', silent: false }, error: 'You closed the sign in before it finished.' });
    expect(await keys.finishBinding()).toEqual({ problem: 'You closed the sign in before it finished.', note: '' });
    expect(state.started).toEqual([]);
  });
});

describe('a token the registry cannot read any more', () => {
  const refusal = (detail: string, status = 422) => new ApiError('Refused.', status, { detail });
  const madeAgo = async (minutes: number) => {
    await keys.createKeys();
    storedA().bindingToken = token({ iat: Date.now() / 1000 - minutes * 60 });
  };

  it('is made again, for the same keys', async () => {
    await madeAgo(60);
    const { nonce } = (await keys.currentKeys())!;
    expect(await keys.tieAgain(refusal('binding_token: not signed by its issuer'), 'new-study')).toBe(true);
    expect(state.started).toEqual([expect.objectContaining({ silent: true, nonce, then: { kind: 'bind-keys', silent: true, note: 'new-study' } })]);
  });

  it('is not made again when it was made just now, or when something else was refused', async () => {
    await madeAgo(1);
    expect(await keys.tieAgain(refusal('binding_token: not signed by its issuer'), '')).toBe(false);
    await madeAgo(60);
    expect(await keys.tieAgain(refusal('name: too long'), '')).toBe(false);
    expect(await keys.tieAgain(refusal('binding_token: x', 409), '')).toBe(false);
    expect(await keys.tieAgain(new Error('no network'), '')).toBe(false);
    expect(state.started).toEqual([]);
  });
});

describe('this browser', () => {
  it('can keep keys, or says it cannot write them', async () => {
    expect(await keys.keysSupport()).toBe('ok');
    state.failWrites = true;
    expect(await keys.keysSupport()).toBe('no-storage');
  });

  it('asks the browser not to delete the keys, and does not mind a no', async () => {
    let asked = 0;
    // Not a mock of vitest, which would hide a rejection that nobody handles.
    const persist = async () => {
      asked += 1;
      throw new Error('no');
    };
    vi.stubGlobal('navigator', { storage: { persist } });
    await keys.createKeys();
    expect(asked).toBe(1);
    vi.unstubAllGlobals();
  });

  it('warns that WebKit deletes the keys, except on the home screen', () => {
    const inWindow = (standalone: boolean, more: object) => vi.stubGlobal('window', { matchMedia: () => ({ matches: standalone }), ...more });
    inWindow(false, {});
    expect(keys.keysWarning()).toBeNull();
    inWindow(false, { GestureEvent: class {} });
    expect(keys.keysWarning()).toBe(KEY_PHRASES.shortLived);
    inWindow(true, { GestureEvent: class {} });
    expect(keys.keysWarning()).toBeNull();
    vi.unstubAllGlobals();
  });

  it('says when WebCrypto has no X25519', async () => {
    const generate = vi.spyOn(crypto.subtle, 'generateKey').mockRejectedValueOnce(new DOMException('no', 'NotSupportedError'));
    expect(await keys.keysSupport()).toBe('no-x25519');
    generate.mockRestore();
  });

  it('forgets the keys of this person when asked', async () => {
    await keys.createKeys();
    await keys.removeKeys();
    expect(await keys.currentKeys()).toBeNull();
    await expect(keys.sign({})).rejects.toThrow(KEY_PHRASES.none);
  });
});
