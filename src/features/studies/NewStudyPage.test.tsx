// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { base64url, canonical, studyId, unsigned, verifyMember } from '../../core/signed';
import type { MemberKey } from '../../core/signed';
import { emptyForm } from '../../core/studyDraft';
import type { StudyForm } from '../../core/studyDraft';
import { ApiError, NeedsLogin } from '../../services/http';
import type { ReadList, SiteList } from '../../services/siteList';
import { realList, V } from './fixtures';
import { NOT_THE_DIGEST } from './newStudy';
import NewStudyPage from './NewStudyPage';
import { settle } from './settle';

const svc = vi.hoisted(() => ({
  read: null as unknown,
  current: null as unknown,
  keys: null as null | { signingKey: unknown; resultKey: string; bindingToken: string | null; private?: CryptoKey },
  back: null as null | { problem: string | null; note: string },
  bound: [] as string[],
  sent: [] as string[],
  oldToken: false,
  session: 'usable' as 'usable' | 'renewable' | 'ended',
  renewed: null as null | { then: { kind: string }; error?: string },
  logins: 0,
  invited: [] as string[],
  create: null as null | ((draft: unknown) => Promise<{ study_id: string }>),
}));

vi.mock('../../services/login/login', async (original) => ({
  ...(await original<typeof import('../../services/login/login')>()),
  session: () => ({ person: { issuer: 'https://login.test/', sub: 'a@example.org' }, idToken: 'x', expiresAt: Date.now() + 3600_000 }),
  tokenForAction: async () => {
    if (svc.session === 'ended') throw new NeedsLogin();
    return svc.session === 'usable' ? 'x' : null;
  },
  takeReturn: () => {
    const back = svc.renewed;
    svc.renewed = null;
    return back;
  },
  startLogin: async () => void svc.logins++,
}));
vi.mock('../../services/siteList', async (original) => {
  const real = await original<typeof import('../../services/siteList')>();
  return {
    ...real,
    readSiteList: async () => svc.read,
    currentSiteList: async () => {
      const read = (svc.current ?? svc.read) as ReadList;
      if (read.expired) throw new real.SiteListExpired(read.list);
      return read.list;
    },
  };
});
vi.mock('../../services/keys', () => ({
  currentKeys: async () => svc.keys,
  keysWarning: () => null,
  passwordProblem: () => null,
  createKeys: async () => {
    svc.keys = { ...(await makeKeys()), bindingToken: null };
    return { copy: null };
  },
  bindKeys: async (note: string) => void svc.bound.push(note),
  tieAgain: async (_error: unknown, note: string) => svc.oldToken && svc.bound.push(note) > 0,
  finishBinding: async () => {
    const back = svc.back;
    svc.back = null;
    return back;
  },
  sign: async (doc: object) => {
    const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, svc.keys!.private!, canonical(unsigned(doc as { signature?: unknown }))));
    return { ...doc, signature: { alg: 'ES256', sig: base64url(sig) } };
  },
}));
vi.mock('../../services/studies', () => ({
  studies: {
    create: async (draft: unknown) => {
      svc.sent.push(JSON.stringify(draft));
      return svc.create!(draft);
    },
    invite: async (_id: string, email: string) => {
      svc.invited.push(email);
      if (email.startsWith('down')) throw new Error('The studies registry is not answering.');
      return { invitation_id: `i-${email}`, expires_at: '2099-01-01T00:00:00Z', link: 'https://editor.example.org/#/invite/x/y', emailed: true };
    },
  },
}));

async function makeKeys() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const jwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
  return { signingKey: { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y }, resultKey: V.draft.proposer.result_key, private: pair.privateKey };
}

const twoNodes = (expired = false): ReadList => {
  const base = realList().list;
  const list: SiteList = { ...base, nodes: [base.nodes[0], { ...base.nodes[0], node: 'node-b', datasets: [{ id: 'node-b-variants', title: 'Variants of node B', data_type: 'VCF' }] }] };
  return { list, expired };
};
const KEY = 'biochef.new-study.https://login.test/#a@example.org';
const ready = (change: Partial<StudyForm> = {}): StudyForm => ({
  ...emptyForm(),
  name: 'Read counts',
  goal: 'Count the reads of two nodes.',
  ends: '2099-06-30',
  data: { 'node-a': ['node-a-reads'], 'node-b': ['node-b-variants'] },
  ...change,
});
const keep = (form: StudyForm, step = 4) => localStorage.setItem(KEY, JSON.stringify({ form, step, signed: null }));

function Where() {
  return <output data-testid="where">{useLocation().pathname}</output>;
}
async function open(path = '/studies/new') {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/studies/new" element={<NewStudyPage />} />
        <Route path="/studies/:id" element={<p>The study page</p>} />
      </Routes>
      <Where />
    </MemoryRouter>,
  );
  await settle();
}
const click = async (name: string | RegExp) => {
  fireEvent.click(screen.getByRole('button', { name }));
  await settle();
};
const signNow = async () => {
  fireEvent.click(screen.getByRole('checkbox', { name: /I read what I am signing/ }));
  await click('Sign and send');
};

beforeEach(async () => {
  localStorage.clear();
  svc.read = twoNodes();
  svc.current = null;
  svc.keys = { ...(await makeKeys()), bindingToken: V.draft.proposer.binding_token };
  svc.back = null;
  svc.bound = [];
  svc.sent = [];
  svc.oldToken = false;
  svc.session = 'usable';
  svc.renewed = null;
  svc.logins = 0;
  svc.invited = [];
  svc.create = async (draft) => ({ study_id: await studyId(draft as { signature: { alg: 'ES256'; sig: string } }) });
});
afterEach(cleanup);

describe('a new study', () => {
  it('is written step by step, signed, sent, and opens the page of the study', async () => {
    await open();
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Read\u200b counts' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'What it is for' }), { target: { value: 'Count the reads of two nodes.' } });
    fireEvent.change(screen.getByLabelText('Ends'), { target: { value: '2099-06-30' } });
    await click('Next, data');
    expect(screen.getByRole('heading', { name: 'Data' })).toBeTruthy();
    await click('Next, what may leave');
    expect(screen.getByText('Pick at least one dataset.', { selector: '[role=status]' })).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox', { name: /Synthetic reads of node A/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: /Variants of node B/ }));
    await click('Next, what may leave');
    await click('Next, people');
    fireEvent.change(screen.getByLabelText('Add someone by email'), { target: { value: 'b@lab.example' } });
    await click('Add');
    await click('Next, sign and send');
    await click('Sign and send');
    expect(screen.getByText('Tick the box first, then sign.')).toBeTruthy();
    expect(svc.sent).toHaveLength(0);
    await signNow();

    expect(svc.sent).toHaveLength(1);
    const draft = JSON.parse(svc.sent[0]);
    expect(draft.name).toBe('Read counts');
    expect(draft.nodes).toEqual([{ node: 'node-a', datasets: ['node-a-reads'] }, { node: 'node-b', datasets: ['node-b-variants'] }]);
    expect(await verifyMember(svc.keys!.signingKey as MemberKey, draft)).toBe(true);
    const id = await studyId(draft);
    expect(screen.getByTestId('where').textContent).toBe(`/studies/${encodeURIComponent(id)}`);
    expect(localStorage.getItem(KEY)).toBeNull();
    const plan = JSON.parse(localStorage.getItem(`biochef.study-plan.https://login.test/#a@example.org.${id}`)!);
    expect(plan).toEqual({ ends_at: '2099-06-30T23:59:59Z', output_rules: { aggregates_only: true, min_count: 10, types: ['TEXT', 'NUM', 'LIST', 'JSON'], max_bytes: 10485760 }, emails: [] });
    // The invitation went once the draft was signed, so nobody waits in the list.
    expect(svc.invited).toEqual(['b@lab.example']);
  });

  it('sends the invitations once the draft is signed, one request each, and keeps those that did not go', async () => {
    keep(ready({ emails: ['c@example.org', 'down@example.org'] }));
    await open();
    await signNow();
    expect(svc.invited).toEqual(['c@example.org', 'down@example.org']);
    const id = await studyId(JSON.parse(svc.sent[0]));
    const plan = JSON.parse(localStorage.getItem(`biochef.study-plan.https://login.test/#a@example.org.${id}`)!);
    expect(plan.emails).toEqual(['down@example.org']);
    expect(screen.getByTestId('where').textContent).toBe(`/studies/${encodeURIComponent(id)}`);
  });

  it('shows what will be signed beside the steps, read from the draft', async () => {
    keep(ready(), 0);
    await open();
    const aside = screen.getByRole('complementary', { name: 'What you are signing' });
    expect(aside.textContent).toContain('The draft of Read counts.');
    expect(aside.textContent).toContain('The study asks node-a and node-b to take part, with 2 datasets');
    expect(aside.textContent).toContain('Signed by Researcher A (a@example.org)');
    expect(aside.textContent).toContain('It ends at the end of 30 June 2099, in UTC.');
  });

  it('is kept in this browser when the person leaves halfway, and comes back where it was', async () => {
    await open();
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Half done' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'What it is for' }), { target: { value: 'Something.' } });
    fireEvent.change(screen.getByLabelText('Ends'), { target: { value: '2099-01-01' } });
    await click('Next, data');
    cleanup();
    await open();
    expect(screen.getByRole('heading', { name: 'Data' })).toBeTruthy();
    expect(screen.getByText('Draft, kept in this browser')).toBeTruthy();
    await click('Back');
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Half done');
  });

  it('ties the keys to the person through LS Login, and signs by itself when the page comes back', async () => {
    svc.keys!.bindingToken = null;
    keep(ready());
    await open();
    await signNow();
    expect(svc.bound).toEqual(['new-study']);
    expect(svc.sent).toHaveLength(0);
    cleanup();

    svc.keys!.bindingToken = V.draft.proposer.binding_token;
    svc.back = { problem: null, note: 'new-study' };
    await open();
    expect(svc.sent).toHaveLength(1);
    expect(screen.getByTestId('where').textContent).toMatch(/^\/studies\/sha256/);
  });

  it('renews a session that ended while the person was writing, and signs by itself after', async () => {
    svc.session = 'renewable';
    keep(ready());
    await open();
    await signNow();
    expect(svc.sent).toHaveLength(0);
    expect(screen.queryByRole('alert')).toBeNull();
    cleanup();

    svc.session = 'usable';
    svc.renewed = { then: { kind: 'new-study-session' } };
    await open();
    expect(svc.sent).toHaveLength(1);
  });

  it('has the button that signs in when the session could not be renewed', async () => {
    svc.session = 'ended';
    keep(ready());
    await open();
    await signNow();
    expect(screen.getByRole('alert').textContent).toBe('Your session ended. Sign in again to go on.');
    await click('Sign in again');
    expect(svc.logins).toBe(1);
  });

  it('makes the keys first when there are none', async () => {
    svc.keys = null;
    keep(ready());
    await open();
    await signNow();
    expect(screen.getByRole('dialog', { name: 'Your keys' })).toBeTruthy();
    await click('Make them without a copy');
    expect(svc.bound).toEqual(['new-study']);
  });

  it('when the network drops, gives the button back, and sends the same bytes again for the same study', async () => {
    keep(ready());
    let fail = true;
    svc.create = async (draft) => {
      if (fail) throw new ApiError('The studies registry is not answering.');
      return { study_id: await studyId(draft as { signature: { alg: 'ES256'; sig: string } }) };
    };
    await open();
    await signNow();
    expect(screen.getByRole('alert').textContent).toBe('The studies registry is not answering.');
    expect((screen.getByRole('button', { name: 'Sign and send' }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.getByText('Draft signed, not sent yet')).toBeTruthy();
    fail = false;
    await click('Sign and send');
    expect(svc.sent).toHaveLength(2);
    expect(svc.sent[1]).toBe(svc.sent[0]);
    expect(screen.getByTestId('where').textContent).toBe(`/studies/${encodeURIComponent(await studyId(JSON.parse(svc.sent[0])))}`);
  });

  it('a change after signing signs again', async () => {
    keep(ready());
    svc.create = async () => {
      throw new ApiError('The studies registry is not answering.');
    };
    await open();
    await signNow();
    await click(/What it is for/);
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Other name' } });
    await click('Next, data');
    await click(/Sign and send/);
    // What was read is not what would be signed now.
    expect((screen.getByRole('checkbox', { name: /I read what I am signing/ }) as HTMLInputElement).checked).toBe(false);
    await click('Sign and send');
    expect(svc.sent).toHaveLength(1);
    await signNow();
    expect(svc.sent).toHaveLength(2);
    expect(JSON.parse(svc.sent[1]).name).toBe('Other name');
  });

  it('keeps the box ticked while nothing in what is signed changes', async () => {
    keep(ready());
    await open();
    fireEvent.click(screen.getByRole('checkbox', { name: /I read what I am signing/ }));
    await click('Back');
    await click('Next, sign and send');
    expect((screen.getByRole('checkbox', { name: /I read what I am signing/ }) as HTMLInputElement).checked).toBe(true);
  });

  it('after a refusal signs a new draft, because the registry would refuse the same bytes again', async () => {
    keep(ready());
    svc.create = async () => {
      throw new ApiError('Name: too long.', 422, { detail: 'name: too long' });
    };
    await open();
    await signNow();
    expect(screen.getByRole('alert').textContent).toBe('The studies registry did not take the draft. Name: too long.');
    expect(screen.getByText('Draft, kept in this browser')).toBeTruthy();
    expect(svc.bound).toEqual([]);
    await click('Sign and send');
    expect(svc.sent).toHaveLength(2);
    expect(svc.sent[1]).not.toBe(svc.sent[0]);
  });

  it.each([429, 503])('keeps the signed draft when the registry answers %s', async (status) => {
    keep(ready());
    svc.create = async () => {
      throw new ApiError('Try again in a moment.', status);
    };
    await open();
    await signNow();
    await click('Sign and send');
    expect(svc.sent[1]).toBe(svc.sent[0]);
  });

  it('ties the keys again when LS Login changed its own since', async () => {
    keep(ready());
    svc.oldToken = true;
    svc.create = async () => {
      throw new ApiError('Binding_token: not signed by its issuer.', 422, { detail: 'binding_token: not signed by its issuer' });
    };
    await open();
    await signNow();
    expect(svc.bound).toEqual(['new-study']);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says what is not chosen yet, and shows the data picked while the list of nodes does not load', async () => {
    svc.read = new Promise(() => undefined);
    keep(ready({ minCount: null as unknown as number }), 2);
    await open();
    const aside = screen.getByRole('complementary', { name: 'What you are signing' });
    expect(aside.textContent).toContain('The study asks node-a and node-b to take part, with 2 datasets: node-a-reads from node-a; node-b-variants from node-b.');
    expect(aside.textContent).toContain('What may leave is not chosen yet.');
    expect(aside.textContent).not.toMatch(/null|NaN/);
    expect((screen.getByLabelText('Fewest people behind each count') as HTMLInputElement).value).toBe('');
  });

  it('opens with what an earlier page kept, which had fewer fields', async () => {
    localStorage.setItem(KEY, JSON.stringify({ form: { name: 'Old one' }, step: 0 }));
    await open();
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Old one');
    expect(screen.getByRole('complementary').textContent).toContain('Only you so far.');
  });

  it('stops when the registry gives another ID than the digest of the draft', async () => {
    keep(ready());
    svc.create = async () => ({ study_id: V.study_id });
    await open();
    await signNow();
    expect(screen.getByRole('alert').textContent).toBe(NOT_THE_DIGEST);
    expect(screen.getByTestId('where').textContent).toBe('/studies/new');
  });

  it('goes back to the data when a node left the list of nodes between the data and signing', async () => {
    keep(ready());
    await open();
    svc.current = { list: { ...twoNodes().list, nodes: [twoNodes().list.nodes[0]] }, expired: false };
    await signNow();
    expect(svc.sent).toHaveLength(0);
    expect(screen.getByRole('heading', { name: 'Data' })).toBeTruthy();
    expect(screen.getByText('Take out the data that is gone, or pick other data.', { selector: 'p[role=status]' })).toBeTruthy();
  });

  it('says why a dataset is gone, and takes it out', async () => {
    keep(ready({ data: { 'node-a': ['node-a-reads'], 'node-c': ['old'] } }), 1);
    await open();
    expect(screen.getByRole('alert').textContent).toContain('node-c is no longer in the list of nodes.');
    await click('Take it out');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('does not sign with a list of nodes past its date', async () => {
    svc.read = twoNodes(true);
    keep(ready(), 1);
    await open();
    expect(screen.getByText(/The list of nodes ended on .* Until then, a study cannot be signed\./)).toBeTruthy();
    await click('Next, what may leave');
    expect(screen.getByText('The list of nodes is past its date.', { selector: '[role=status]' })).toBeTruthy();
    await click(/Sign and send/);
    await signNow();
    expect(svc.sent).toHaveLength(0);
    expect(screen.getByRole('alert').textContent).toMatch(/The list of nodes ended on/);
  });

  it('refuses an end in the past', async () => {
    keep(ready({ ends: '2020-01-01' }), 0);
    await open();
    await click('Next, data');
    expect(screen.getByText('That end day has passed. Choose today or a later day.', { selector: '[role=status]' })).toBeTruthy();
  });

  it('opens from a dataset with it picked', async () => {
    await open('/studies/new?node=node-b&dataset=node-b-variants');
    expect(screen.getByRole('heading', { name: 'Data' })).toBeTruthy();
    expect((screen.getByRole('checkbox', { name: /Variants of node B/ }) as HTMLInputElement).checked).toBe(true);
    expect(screen.getByTestId('where').textContent).toBe('/studies/new');
  });

  it('asks for types when files of other types may leave, with the warning', async () => {
    keep(ready(), 2);
    await open();
    fireEvent.click(screen.getByRole('radio', { name: /Files of other types/ }));
    await settle();
    expect(screen.getByText('A file like a VCF can hold the data of each person. The nodes will look at this closely.')).toBeTruthy();
    await click('Next, people');
    expect(screen.getByText('Choose at least one type of file.', { selector: '[role=status]' })).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox', { name: 'VCF' }));
    await click('Next, people');
    expect(screen.getByRole('heading', { name: 'People' })).toBeTruthy();
  });
});

describe('a new study on a phone', () => {
  beforeEach(() => {
    vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => ({ matches: !query.includes('min-width'), media: query, addEventListener: () => undefined, removeEventListener: () => undefined }) as unknown as MediaQueryList);
  });
  afterEach(() => vi.restoreAllMocks());

  it('is one step a screen, with the steps and what is signed over the page', async () => {
    keep(ready(), 1);
    await open();
    expect(screen.getByText('2 of 5')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Next, what may leave' })).toBeTruthy();
    await click('What you sign');
    expect(screen.getByRole('dialog', { name: 'What you are signing' }).textContent).toContain('The draft of Read counts.');
    await click('Back to the new study');
    await click(/Step 2 of 5, Data/);
    await click(/People/);
    expect(screen.getByText('4 of 5')).toBeTruthy();
  });

  it('shows everything signed on the last step, before the box', async () => {
    keep(ready(), 4);
    await open();
    expect(screen.queryByRole('button', { name: 'What you sign' })).toBeNull();
    expect(screen.getByRole('main').textContent).toContain('The draft of Read counts.');
    await signNow();
    expect(svc.sent).toHaveLength(1);
  });
});
