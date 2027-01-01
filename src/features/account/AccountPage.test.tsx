// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NeedsLogin } from '../../services/http';
import type { CurrentKeys, Support } from '../../services/keys';
import AccountPage from './AccountPage';

const svc = vi.hoisted(() => ({
  support: 'ok' as string,
  keys: null as unknown,
  restore: vi.fn(async (_file: Blob, _password: string): Promise<void> => undefined),
  create: vi.fn(async (_o: { copyPassword?: string }) => ({ copy: null as null | { name: string; bytes: Uint8Array } })),
  bind: vi.fn(async (_note: string) => undefined),
  back: null as null | { problem: string | null; note: string },
  warning: null as string | null,
  toasts: [] as unknown[],
  downloads: [] as string[],
  studies: true,
  others: [] as { id: string; name: string; by: string | null; created: boolean }[] | Error,
  unread: [] as string[],
  send: vi.fn(async (_id: string) => true),
  logins: 0,
}));

vi.mock('../../services/keys', async (original) => ({
  SUPPORT_PHRASES: (await original<typeof import('../../services/keys')>()).SUPPORT_PHRASES,
  keysSupport: async () => svc.support,
  // Where the browser cannot keep keys, reading them fails as well.
  currentKeys: async () => {
    if (svc.support !== 'ok') throw new Error('The browser did not answer.');
    return svc.keys;
  },
  restoreKeys: (file: Blob, password: string) => svc.restore(file, password),
  createKeys: (o: { copyPassword?: string }) => svc.create(o),
  bindKeys: (note: string) => svc.bind(note),
  finishBinding: async () => svc.back,
  keysWarning: () => svc.warning,
  passwordProblem: (a: string, b: string) => (a.length < 12 ? 'The password needs 12 characters or more.' : a !== b ? 'The two passwords are not the same.' : null),
}));
vi.mock('../../services/login/login', async (original) => ({
  ...(await original<typeof import('../../services/login/login')>()),
  session: () => ({ person: { issuer: 'https://login.example.org/', sub: 'a', name: 'Researcher A', email: 'researcher.a@example.org' } }),
  startLogin: async () => void (svc.logins += 1),
}));
vi.mock('../../services/settings', () => ({ settings: () => ({ studies: svc.studies ? {} : undefined }) }));
vi.mock('../../services/newKeys', () => ({
  studiesWithOtherKeys: async () => {
    if (svc.others instanceof Error) throw svc.others;
    return { other: svc.others, unread: svc.unread };
  },
  sendNewKeys: (id: string) => svc.send(id),
}));
vi.mock('../../services/files', () => ({ download: (name: string) => void svc.downloads.push(name) }));
vi.mock('../../ui/Toasts', () => ({ toast: (t: unknown) => void svc.toasts.push(t) }));

const KEYS: CurrentKeys = {
  signingKey: { kty: 'EC', crv: 'P-256', x: 'x', y: 'y' },
  resultKey: 'age1test',
  nonce: 'abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG',
  code: 'abcd efgh ijkl mnop',
  bindingToken: 'e30.e30.sig',
  madeAt: '2026-09-29T10:43:00.000Z',
  copySavedAt: '2026-09-29T10:43:00.000Z',
  broughtAt: null,
};

async function open() {
  render(<MemoryRouter><AccountPage /></MemoryRouter>);
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
}
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

beforeEach(() => {
  svc.support = 'ok';
  svc.keys = null;
  svc.back = null;
  svc.warning = null;
  svc.toasts = [];
  svc.downloads = [];
  svc.studies = true;
  svc.others = [];
  svc.unread = [];
  svc.logins = 0;
  svc.send.mockReset().mockResolvedValue(true);
  svc.restore.mockReset().mockResolvedValue(undefined);
  svc.create.mockReset().mockResolvedValue({ copy: null });
  svc.bind.mockReset().mockResolvedValue(undefined);
});
afterEach(cleanup);

describe('the account page', () => {
  it('shows the profile, the keys, and the data the person can use, which the app gives it', async () => {
    render(<MemoryRouter><AccountPage data={<p>The data</p>} /></MemoryRouter>);
    expect(await screen.findByText(/There are no keys in this browser yet/)).toBeTruthy();
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(['Profile', 'Your keys', 'Data you can use']);
    expect(screen.getByText('The data')).toBeTruthy();
    expect(screen.getByText('Researcher A')).toBeTruthy();
    expect(screen.getByText('researcher.a@example.org')).toBeTruthy();
    expect(screen.getByText('LS Login')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
    expect(screen.queryByText(/Notifications|HPC|Editor/)).toBeNull();
  });

  it('without keys, says when they are made and offers the copy', async () => {
    await open();
    expect(screen.getByText(/There are no keys in this browser yet.*If you made them in another browser, bring them from your copy\./)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Bring my keys from a copy' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Make new keys' })).toBeNull();
  });

  it('with keys, says when they were made, that a copy was saved that day, and the key code', async () => {
    svc.keys = KEYS;
    await open();
    expect(screen.getByText(/^Made on 29 Sep( 2026)?, kept in this browser\. You saved a copy that day\.$/)).toBeTruthy();
    expect(screen.getByText('abcd efgh ijkl mnop')).toBeTruthy();
    expect(screen.queryByText(/hasn’t tied these keys/)).toBeNull();
  });

  it('says when the keys are not tied to the person yet, and ties them', async () => {
    svc.keys = { ...KEYS, bindingToken: null, copySavedAt: null };
    await open();
    expect(screen.getByText(/You didn’t save a copy, so they are only here\./)).toBeTruthy();
    click('Tie them to me');
    expect(svc.bind).toHaveBeenCalledWith('Your keys are tied to you');
  });

  it('says that a browser deletes keys without a copy, only where it does', async () => {
    svc.warning = 'So save a copy.';
    svc.keys = { ...KEYS, copySavedAt: null };
    await open();
    expect(screen.getByText('This browser deletes them after seven days without opening BioChef.')).toBeTruthy();
    click('Make new keys');
    click('Make new keys');
    expect(screen.getByText('So save a copy.')).toBeTruthy();
    cleanup();
    svc.keys = KEYS;
    await open();
    expect(screen.queryByText(/deletes them after seven days/)).toBeNull();
  });

  it.each([
    ['no-x25519', /no X25519/],
    ['no-storage', /private window/],
  ] as [Support, RegExp][])('says what this browser cannot do: %s', async (support, text) => {
    svc.support = support;
    await open();
    expect(screen.getByRole('status').textContent).toMatch(text);
    expect(screen.queryByRole('button', { name: 'Bring my keys from a copy' })).toBeNull();
  });

  it('brings the keys from a copy, and shows what was wrong with it', async () => {
    svc.keys = KEYS;
    await open();
    click('Bring my keys from a copy');
    expect(screen.getByText('No file chosen')).toBeTruthy();
    const input = document.querySelector('input[type=file]') as HTMLInputElement;
    const file = new File([new Uint8Array([1])], 'biochef-keys-2026-09-29.age');
    fireEvent.change(input, { target: { files: [file] } });
    fireEvent.change(screen.getByLabelText('Its password'), { target: { value: 'wrong' } });
    for (const phrase of ['This password does not open the file.', 'These keys belong to another account.']) {
      svc.restore.mockRejectedValueOnce(new Error(phrase));
      click('Bring the keys');
      await act(async () => undefined);
      expect(screen.getByRole('alert').textContent).toBe(phrase);
    }
    click('Bring the keys');
    await act(async () => undefined);
    expect(svc.restore).toHaveBeenLastCalledWith(file, 'wrong');
    expect(svc.bind).toHaveBeenCalledWith('Keys brought');
  });

  it('moves the focus into each part it opens, and back when it closes', async () => {
    svc.keys = KEYS;
    await open();
    click('Bring my keys from a copy');
    await act(async () => undefined);
    expect(document.activeElement?.textContent).toBe('Choose the file');
    click('Cancel');
    await act(async () => undefined);
    expect(document.activeElement?.textContent).toBe('Bring my keys from a copy');
    click('Make new keys');
    await act(async () => undefined);
    expect(document.activeElement?.getAttribute('aria-labelledby')).toBe('new-heading');
    click('Make new keys');
    await act(async () => undefined);
    expect(document.activeElement).toBe(screen.getByLabelText('A password for the copy, with 12 characters or more'));
  });

  it('warns before new keys, then asks about the copy, saves it and ties the keys', async () => {
    svc.keys = KEYS;
    svc.create.mockResolvedValue({ copy: { name: 'biochef-keys-2026-12-27.age', bytes: new Uint8Array([1, 2]) } });
    await open();
    click('Make new keys');
    expect(screen.getByText(/New keys can’t open what was sent to the old ones/)).toBeTruthy();
    expect(screen.getByText(/A study you created can’t change to new keys/)).toBeTruthy();
    expect(svc.create).not.toHaveBeenCalled();
    click('Make new keys');
    fireEvent.change(screen.getByLabelText('A password for the copy, with 12 characters or more'), { target: { value: 'a long phrase here' } });
    fireEvent.change(screen.getByLabelText('The password again'), { target: { value: 'a long phrase here' } });
    click('Make the keys and save the copy');
    await act(async () => undefined);
    expect(svc.create).toHaveBeenCalledWith({ copyPassword: 'a long phrase here' });
    expect(svc.downloads).toEqual(['biochef-keys-2026-12-27.age']);
    expect(svc.bind).not.toHaveBeenCalled();
    click('I have the file');
    expect(svc.bind).toHaveBeenCalledWith('New keys made, and biochef-keys-2026-12-27.age saved');
  });

  it('says which studies have other keys, and sends these to the ones the person did not create', async () => {
    svc.keys = KEYS;
    svc.others = [{ id: 'sha256:1', name: 'Rare variants', by: 'Researcher B', created: false }, { id: 'sha256:2', name: 'Pilot', by: 'Researcher A', created: true }];
    await open();
    const box = screen.getByRole('region', { name: '2 studies have other keys for you' });
    expect(within(box).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'Rare variantsResearcher B created itSend these keys',
      'PilotYou created it, so it keeps the keys it has. Bring them from your copy, or make a new study.',
    ]);
    expect(within(box).getByRole('link', { name: 'Rare variants' }).getAttribute('href')).toBe('/studies/sha256%3A1');
    svc.send.mockRejectedValueOnce(new Error('The studies registry is not answering.'));
    click('Send these keys');
    await act(async () => undefined);
    expect(within(box).getByRole('alert').textContent).toBe('The studies registry is not answering.');
    svc.send.mockRejectedValueOnce(new NeedsLogin());
    click('Send these keys');
    await act(async () => undefined);
    click('Sign in again');
    expect(svc.logins).toBe(1);
    click('Send these keys');
    await act(async () => undefined);
    expect(svc.send).toHaveBeenLastCalledWith('sha256:1');
    expect(box.textContent).toContain('Sent. Researcher B asks you for your key code, by phone or message.');
    expect(within(box).queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Send these keys' })).toBeNull();
  });

  it('asks nothing of the studies before the keys are tied, or in a BioChef without studies', async () => {
    svc.others = [{ id: 'sha256:1', name: 'Rare variants', by: 'Researcher B', created: false }];
    svc.keys = { ...KEYS, bindingToken: null };
    await open();
    expect(screen.queryByText(/other keys for you/)).toBeNull();
    cleanup();
    svc.studies = false;
    svc.keys = KEYS;
    await open();
    expect(screen.queryByText(/other keys for you/)).toBeNull();
    cleanup();
    svc.studies = true;
    svc.others = new Error('The studies registry is not answering.');
    await open();
    expect(screen.getByRole('alert').textContent).toContain('Whether your studies have these keys was not read. The studies registry is not answering.');
    svc.others = [];
    click('Try again');
    await act(async () => undefined);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says which studies could not be read, with or without others, and reads them again', async () => {
    svc.keys = KEYS;
    svc.unread = ['Pilot'];
    await open();
    expect(screen.getByRole('alert').textContent).toBe('Whether Pilot has these keys was not read.Try again');
    svc.others = [{ id: 'sha256:1', name: 'Rare variants', by: 'Researcher B', created: false }];
    svc.unread = ['Pilot', 'Cohort'];
    click('Try again');
    await act(async () => undefined);
    expect(screen.getByRole('region', { name: 'A study has other keys for you' })).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toBe('Whether 2 of your studies have these keys was not read.Try again');
    svc.unread = [];
    click('Try again');
    await act(async () => undefined);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says what came back from LS Login', async () => {
    svc.keys = KEYS;
    svc.back = { problem: null, note: 'Keys brought' };
    await open();
    expect(svc.toasts).toEqual([{ title: 'Keys brought' }]);
    cleanup();
    svc.toasts = [];
    svc.back = { problem: 'LS Login answered for other keys or another person.', note: 'Keys brought' };
    await open();
    expect(svc.toasts).toEqual([{ title: 'LS Login answered for other keys or another person.', kind: 'error' }]);
  });
});
