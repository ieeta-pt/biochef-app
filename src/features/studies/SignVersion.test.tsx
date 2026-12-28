// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within as inside } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keysNonce } from '../../core/signed';
import type { StoredKeys } from '../../services/keys/store';
import { at, realList, summary, V, version, view } from './fixtures';
import StudiesPage from './StudiesPage';
import StudyPage from './StudyPage';

const svc = vi.hoisted(() => ({
  me: 'b@example.org',
  db: new Map<string, unknown>(),
  list: [] as unknown[],
  views: new Map<string, unknown>(),
  requests: [] as unknown[],
  accepted: [] as unknown[],
}));

vi.mock('../../services/keys/store', () => ({
  keyStore: {
    get: async (person: string) => svc.db.get(person) ?? null,
    put: async (keys: StoredKeys) => void svc.db.set(keys.person, keys),
    remove: async () => undefined,
    probe: async () => undefined,
  },
}));
vi.mock('../../services/login/login', async (original) => ({
  ...(await original<typeof import('../../services/login/login')>()),
  session: () => ({ person: { issuer: V.issuer, sub: svc.me } }),
  loginTrust: async () => ({ issuer: V.issuer, audience: V.client_id, keys: V.jwks.keys }),
}));
vi.mock('../../services/siteList', async (original) => ({
  ...(await original<typeof import('../../services/siteList')>()),
  readSiteList: async () => realList(),
}));
vi.mock('../../services/studies', () => ({
  studies: {
    list: async () => svc.list,
    view: async (id: string) => svc.views.get(id),
    draft: async () => ({ study_id: V.study_id, draft: V.draft }),
    joinRequests: async () => svc.requests,
    invitations: async () => [],
    myInvitations: async () => [],
    acceptJoinRequest: async () => undefined,
    accept: async (_id: string, _v: number, acceptance: unknown) => void svc.accepted.push(acceptance),
  },
}));

const { keptConfirmed, keptPlan } = await import('../../services/studies/kept');

async function keep(person: typeof V.people.a) {
  const signing = await crypto.subtle.importKey('jwk', { ...person.signing_key, d: person.signing_private_d }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const result = await crypto.subtle.importKey('jwk', person.result_private_jwk, { name: 'X25519' }, false, ['deriveBits']);
  const signingKey = person.signing_key as StoredKeys['signingKey'];
  svc.db.set(`${V.issuer}#${person.sub}`, {
    person: `${V.issuer}#${person.sub}`, signing, result, signingKey, resultKey: person.result_key,
    nonce: await keysNonce(signingKey, person.result_key), madeAt: '2026-12-20T10:00:00Z', copySavedAt: null, broughtAt: null, bindingToken: person.binding_token,
  });
}

// Web Crypto answers outside React's act, so the waiting is done between short acts.
async function settle() {
  for (let i = 0; i < 15; i++) {
    await act(async () => undefined);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}
async function open(path: string) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/studies" element={<StudiesPage />} />
        <Route path="/studies/:id/*" element={<StudyPage />} />
        <Route path="/account" element={<p>Account</p>} />
      </Routes>
    </MemoryRouter>,
  );
  await settle();
}
const page = `/studies/${encodeURIComponent(V.study_id)}`;
const request = { digest: V.join_request_digest, role: 'runs_jobs', accepted: true, left_at: null, join_request: V.join_request };
const within = (label: string) => inside(screen.getByRole('group', { name: label }));
const box = () => screen.getByRole('checkbox', { name: /I read what I am signing/ }) as HTMLInputElement;

beforeEach(() => {
  svc.me = 'b@example.org';
  svc.db = new Map();
  svc.requests = [];
  svc.accepted = [];
  svc.views.clear();
  svc.views.set(V.study_id, view([version([at('node-a', 'pending')], { acceptances: [{ ...V.acceptance, member: 'm-01' }] as never })]));
  svc.list = [summary()];
  localStorage.clear();
});
afterEach(cleanup);

describe('a member signs version 1', () => {
  it('reads it in the list and signs it only with the box ticked', async () => {
    await keep(V.people.b);
    await open('/studies');
    expect(screen.getByRole('heading', { name: 'Sign version 1 of Rare variants' })).toBeTruthy();
    expect(screen.getByText('Researcher A confirmed you and signed version 1')).toBeTruthy();
    expect(screen.getByText(/The study asks node-a to take part/)).toBeTruthy();
    const sign = screen.getByRole('button', { name: 'Sign version 1' });
    expect(sign.hasAttribute('disabled')).toBe(true);
    fireEvent.click(box());
    fireEvent.click(sign);
    await settle();
    expect(svc.accepted).toHaveLength(1);
    expect(svc.accepted[0]).toMatchObject({ member: 'm-02', digest: V.version_digest });
  });

  it('says the keys are in another browser, with the way to the account, and does not let them sign', async () => {
    await open(page);
    expect(screen.getByRole('alert').textContent).toContain('Your keys for this study are in another browser. Bring them from your copy.');
    expect(screen.getByRole('link', { name: 'Bring your keys to this browser' }).getAttribute('href')).toBe('/account');
    expect(screen.queryByRole('button', { name: 'Sign version 1' })).toBeNull();
  });

  it('shows who is still missing, and then what each node decided', async () => {
    await keep(V.people.b);
    await open(page);
    expect(screen.getByText('1 of 2 signed')).toBeTruthy();
    expect(screen.getByText(/Waiting for Researcher B/)).toBeTruthy();
    expect(screen.getByText('Has not decided yet')).toBeTruthy();
  });
});

describe('whoever created the study', () => {
  beforeEach(async () => {
    svc.me = 'a@example.org';
    await keep(V.people.a);
  });

  it('is told the acceptance is missing, with a button, and is not counted as signed', async () => {
    svc.views.set(V.study_id, view([version([at('node-a', 'pending')], { acceptances: [] })], { role: 'proposer' }));
    svc.list = [summary({ role: 'proposer' })];
    await open(page);
    expect(screen.getByRole('heading', { name: 'Your acceptance is missing' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sign your acceptance' })).toBeTruthy();
    expect(screen.getByText('0 of 2 signed')).toBeTruthy();
  });

  it('signs version 1 with whoever they confirmed here, and the box unticks when that changes', async () => {
    svc.views.set(V.study_id, view([], { role: 'proposer' }));
    svc.list = [summary({ role: 'proposer', latest_version: null })];
    svc.requests = [request];
    keptPlan.write(V.study_id, { ends_at: V.version.ends_at, output_rules: V.version.output_rules, emails: [] });
    await open(page);
    expect(screen.getAllByText('You sign the version, and that you accept it.').length).toBeGreaterThan(0);
    expect(screen.getByText('You did not confirm Researcher B in this browser. Compare their key code before you sign.')).toBeTruthy();
    expect(screen.getByText(V.people.b.key_code)).toBeTruthy();
    expect(screen.getByText(/Once version 1 is signed, nobody else joins this study/)).toBeTruthy();
    fireEvent.click(box());
    expect(box().checked).toBe(true);
    expect(screen.getByRole('button', { name: 'Sign version 1 and send it' }).hasAttribute('disabled')).toBe(true);
    fireEvent.click(within('Researcher B, to compare').getByRole('button', { name: 'It is the same, confirm' }));
    await settle();
    expect(keptConfirmed.read(V.study_id).map((c) => c.digest)).toEqual([V.join_request_digest]);
    expect(screen.getByText('Researcher B reads the same version and signs it too.')).toBeTruthy();
    expect(box().checked).toBe(false);
    expect(screen.getByRole('button', { name: 'Sign version 1 and send it' }).hasAttribute('disabled')).toBe(true);
    fireEvent.click(box());
    expect(screen.getByRole('button', { name: 'Sign version 1 and send it' }).hasAttribute('disabled')).toBe(false);
  });
});
