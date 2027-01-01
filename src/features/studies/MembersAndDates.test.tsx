// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { digest, versionDigest } from '../../core/signed';
import { ApiError } from '../../services/http';
import type { StoredKeys } from '../../services/keys/store';
import type { StoredVersion, StoredWorkflow, StudyVersion } from '../../services/studies';
import { Toasts } from '../../ui/Toasts';
import { acceptanceOf, at, keptKeys, realList, summary, twoVersions, V, version, versionAfter, view } from './fixtures';
import { settle } from './settle';
import StudyPage from './StudyPage';

// A registry in memory: a version that goes in is in the study from then on, with the workflows of the
// one before, as the real one does.
const svc = vi.hoisted(() => ({
  me: 'a@example.org',
  db: new Map<string, unknown>(),
  list: [] as unknown[],
  versions: [] as unknown[],
  workflows: [] as unknown[],
  end: null as unknown,
  requests: [] as Record<string, unknown>[],
  invitations: [] as unknown[],
  sent: [] as unknown[],
  asked: [] as string[],
  askFails: new Set<string>(),
  acceptFails: false,
  calls: [] as string[],
  sites: null as unknown,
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
vi.mock('../../services/siteList', async (original) => ({ ...(await original<typeof import('../../services/siteList')>()), readSiteList: async () => svc.sites ?? realList() }));
vi.mock('../../services/coordinator', () => ({ coordinator: () => ({ GET: async () => ({ data: [] }) }) }));
vi.mock('../../services/runs', () => ({ readRuns: async () => [], followRun: () => new Promise(() => undefined), cancelRun: async () => ({}) }));
vi.mock('../../services/studies', () => ({
  studies: {
    list: async () => svc.list,
    view: async () => view(svc.versions as StoredVersion[], { role: svc.me === 'a@example.org' ? 'proposer' : 'member', workflows: svc.workflows as StoredWorkflow[], end: svc.end as never }),
    draft: async () => ({ study_id: V.study_id, draft: V.draft }),
    joinRequests: async () => svc.requests,
    invitations: async () => svc.invitations,
    myInvitations: async () => [],
    invite: async (_id: string, email: string) => {
      svc.calls.push(`invite ${email}`);
      return { invitation_id: `i-${email}`, expires_at: '2027-01-17T10:00:00Z', link: 'https://editor.example.org/#/invite/s/k', emailed: true };
    },
    acceptJoinRequest: async (_id: string, which: string) => {
      svc.calls.push(`accept ${which}`);
      svc.requests = svc.requests.map((r) => (r.digest === which ? { ...r, accepted: true } : r));
    },
    refuseJoinRequest: async (_id: string, which: string) => {
      svc.calls.push(`refuse ${which}`);
      svc.requests = svc.requests.filter((r) => r.digest !== which);
    },
    addVersion: async (_id: string, doc: StudyVersion) => {
      const own = await versionDigest(doc as never);
      svc.sent.push(doc);
      svc.versions = [...svc.versions, { version: doc.version, digest: own, stored_at: '2027-01-10T12:00:00Z', study_version: doc, acceptances: [], nodes: doc.nodes.map((n) => at(n.node, 'pending')) }];
      svc.workflows = [...svc.workflows, ...(svc.workflows as StoredWorkflow[]).filter((w) => w.study_version === doc.version - 1 && !w.withdrawn).map((w) => ({ ...w, study_version: doc.version, asked_at: null, nodes: [] }))];
      svc.list = [summary({ role: 'proposer', latest_version: doc.version, ends_at: doc.ends_at })];
      return { digest: own };
    },
    accept: async (_id: string, number: number, acceptance: object) => {
      if (svc.acceptFails) throw new ApiError('The studies registry is not answering.', 503);
      svc.versions = (svc.versions as StoredVersion[]).map((v) => (v.version === number ? { ...v, acceptances: [...v.acceptances, acceptance] } : v));
    },
    askWorkflow: async (_id: string, which: string) => {
      if (svc.askFails.has(which)) throw new ApiError('The studies registry is not answering.', 503);
      svc.asked.push(which);
      svc.workflows = (svc.workflows as StoredWorkflow[]).map((w) => (w.digest === which && w.study_version === (svc.versions as StoredVersion[]).length ? { ...w, asked_at: '2027-01-10T12:00:00Z' } : w));
    },
  },
}));

const { keptConfirmed, keptEdits } = await import('../../services/studies/kept');

const members = `/studies/${encodeURIComponent(V.study_id)}/members`;
async function open(path = members) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/studies/:id/*" element={<StudyPage />} />
      </Routes>
    </MemoryRouter>,
  );
  await settle();
}
const panel = () => screen.getByRole('region', { name: 'Members, data and dates' });
const button = (name: string | RegExp) => within(panel()).getByRole('button', { name });
const ends = () => within(panel()).getByLabelText('Ends') as HTMLInputElement;
const signing = () => screen.getByRole('region', { name: /^Sign version/ });
const cards = () => within(signing()).getAllByRole('listitem').map((li) => li.textContent);
const inB = { digest: V.join_request_digest, role: 'runs_jobs', accepted: true, left_at: null, join_request: V.join_request };
// Someone else with keys and a request of their own. Nothing here checks their token.
const dora = { ...V.join_request, ls_aai_id: 'd@example.org', result_key: 'age1dora', signing_key: { ...V.people.a.signing_key }, binding_token: 'e30.e30.c2ln' };
const asks = async (join_request: object, change: object = {}) => ({ digest: await digest(join_request), role: 'runs_jobs', accepted: true, left_at: null, join_request, ...change });
const workflow = (name: string, digestOf: string, change: Partial<StoredWorkflow> = {}): StoredWorkflow =>
  ({ digest: digestOf, study_version: 1, withdrawn: false, workflow: V.workflow, about: { name, canvas: null }, added_by: 'm-01', added_at: '2026-12-24T10:00:00Z', asked_at: '2026-12-24T10:00:00Z', nodes: [], ...change }) as unknown as StoredWorkflow;

beforeEach(async () => {
  Object.assign(svc, { me: 'a@example.org', db: new Map(), versions: [version([at('node-a', 'approved', [V.decisions[0] as never])])], workflows: [], end: null, requests: [inB], invitations: [], sent: [], asked: [], askFails: new Set(), acceptFails: false, calls: [], sites: null });
  svc.list = [summary({ role: 'proposer' })];
  localStorage.clear();
  const keys = await keptKeys(V.people.a);
  svc.db.set(keys.person, keys);
});
afterEach(cleanup);

describe('the data of a study that has a version', () => {
  // The list of nodes of the tests, with one more node that has data of its own.
  const withNodeB = () => {
    const list = realList();
    const [a] = list.list.nodes;
    a.datasets.push({ ...a.datasets[0], id: 'node-a-exomes', title: 'Synthetic exomes of node A' });
    list.list.nodes.push({ ...a, node: 'node-b', datasets: [{ ...a.datasets[0], id: 'node-b-reads', title: 'Synthetic reads of node B' }] });
    svc.sites = list;
  };
  const picking = () => screen.getByRole('region', { name: 'Data in version 2' });
  const tick = (name: RegExp) => fireEvent.click(within(picking()).getByRole('checkbox', { name }));
  const press = (name: string) => fireEvent.click(within(picking()).getByRole('button', { name }));

  it('asks one more node for its data, says what it was before, and signs it', async () => {
    withNodeB();
    await open();
    expect(panel().textContent).toContain('1 dataset in node-a');
    fireEvent.click(button('Change the data'));
    expect(within(picking()).getByRole('heading', { name: 'Data in version 2' })).toBe(document.activeElement);
    expect((within(picking()).getAllByRole('checkbox') as HTMLInputElement[]).map((c) => c.checked)).toEqual([true, false, false]);
    tick(/reads of node B/);
    press('Done');
    await settle();
    expect(panel().textContent).toContain('2 datasets in node-a and node-bBefore, 1 dataset in node-a');
    expect(keptEdits.read(V.study_id)?.data).toEqual({ 'node-a': ['node-a-reads'], 'node-b': ['node-b-reads'] });
    fireEvent.click(button('Review and sign version 2'));
    await settle();
    expect(cards()).toEqual(['node-b is asked to take partWith Synthetic reads of node B', 'Each node approves it againThe study, and the access to its data']);
    fireEvent.click(within(signing()).getByRole('checkbox'));
    fireEvent.click(within(signing()).getByRole('button', { name: 'Sign version 2' }));
    await settle();
    expect((svc.sent[0] as StudyVersion).nodes.map((n) => [n.node, n.datasets])).toEqual([['node-a', ['node-a-reads']], ['node-b', ['node-b-reads']]]);
  });

  it('changes what is asked of a node, undoes it, and needs at least one dataset', async () => {
    withNodeB();
    await open();
    fireEvent.click(button('Change the data'));
    tick(/reads of node A/);
    expect((within(picking()).getByRole('button', { name: 'Done' }) as HTMLButtonElement).disabled).toBe(true);
    tick(/exomes of node A/);
    press('Done');
    await settle();
    fireEvent.click(button('Review and sign version 2'));
    await settle();
    expect(cards()[0]).toBe('The data of node-a changesAdded Synthetic exomes of node A. Taken out Synthetic reads of node A.');
    fireEvent.click(within(signing()).getByRole('button', { name: 'Cancel' }));
    await settle();
    fireEvent.click(button('Undo changes'));
    await settle();
    expect(panel().textContent).not.toContain('version 2');
    expect(panel().textContent).not.toContain('Before,');
  });

  it('asks for nothing when the same is ticked at the end, or when it is canceled', async () => {
    withNodeB();
    await open();
    fireEvent.click(button('Change the data'));
    tick(/reads of node B/);
    press('Cancel');
    await settle();
    expect(panel().textContent).not.toContain('version 2');
    fireEvent.click(button('Change the data'));
    tick(/reads of node B/);
    tick(/reads of node B/);
    press('Done');
    await settle();
    expect(panel().textContent).not.toContain('version 2');
    expect(keptEdits.read(V.study_id)?.data).toBeNull();
  });
});

describe('the members and the dates of a study that has a version', () => {
  it('has each one with their role and the end, and asks for nothing while nothing changes', async () => {
    await open();
    expect(within(panel()).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['RAYouCreated it, runs workflowsCreated it, runs workflows', 'RBResearcher BRuns workflowsRuns workflows']);
    expect(ends().value).toBe('2027-06-30');
    expect(panel().textContent).not.toContain('version 2');
    // An end moved sooner before is in the next version, and by itself asks for none.
    cleanup();
    svc.end = { ...V.study_end, ends_at: '2027-02-05T23:59:59Z' };
    await open();
    expect(ends().value).toBe('2027-02-05');
    expect(panel().textContent).not.toContain('version 2');
  });

  it('says what a new end asks of everyone, keeps it in this browser, and undoes it', async () => {
    await open();
    fireEvent.change(ends(), { target: { value: '2027-09-30' } });
    await settle();
    expect(panel().textContent).toContain('Every member signs version 2. Then each node approves it, the access to its data, and the workflows again. Until a node does, version 1 holds there.');
    cleanup();
    await open();
    expect(ends().value).toBe('2027-09-30');
    expect(button('Review and sign version 2')).toBeTruthy();
    fireEvent.click(button('Undo changes'));
    await settle();
    expect(ends().value).toBe('2027-06-30');
    expect(panel().textContent).not.toContain('version 2');
    expect(keptEdits.read(V.study_id)).toBeNull();
  });

  it('does not take a day that passed, and says how to end it sooner', async () => {
    await open();
    fireEvent.change(ends(), { target: { value: '2027-01-09' } });
    await settle();
    expect(panel().textContent).toContain('That end day has passed. Choose today or a later day.');
    expect(button('Review and sign version 2').hasAttribute('disabled')).toBe(true);
    fireEvent.change(ends(), { target: { value: '2027-02-05' } });
    await settle();
    expect(panel().textContent).toContain('To end it sooner you don’t need a new version. End the study, below, holds at once in every node.');
  });

  it('goes on after its end with a later one, and says so', async () => {
    svc.end = { ...V.study_end, ends_at: '2027-01-08T10:00:00Z' };
    await open();
    expect(panel().textContent).toContain('The study ended on 8 January 2027. Choose a later day for it to go on.');
    expect(within(panel()).queryByRole('button', { name: 'Invite someone' })).toBeNull();
    fireEvent.change(ends(), { target: { value: '2027-09-30' } });
    await settle();
    expect(button('Review and sign version 2').hasAttribute('disabled')).toBe(false);
    // Nothing holds in the nodes after the end.
    expect(panel().textContent).not.toContain('holds there');
  });

  it('says when the list of nodes is what asks for a new version, and why', async () => {
    const list = realList();
    list.list.nodes[0].encryption_key = 'age1another';
    svc.sites = list;
    await open();
    expect(panel().textContent).toContain('node-a has a new key in the list of nodes, and version 2 names it. Every member signs version 2.');
    cleanup();
    svc.versions = [version([at('node-a', 'approved', [V.decisions[0] as never])], { study_version: { ...V.version, nodes: [...V.version.nodes, { ...V.version.nodes[0], node: 'node-z' }] } as never })];
    svc.sites = null;
    await open();
    expect(panel().textContent).toContain('node-z is no longer in the list of nodes, so version 2 goes without it.');
  });

  it('says what holds in each node until it approves, also when they are on different versions', async () => {
    const both = await twoVersions({ 'node-a': { two: 'approved' }, 'node-b': {} }, { ends: V.version.ends_at });
    svc.sites = both.list;
    svc.versions = both.view.versions;
    svc.list = [summary({ role: 'proposer', latest_version: 2 })];
    await open();
    expect(panel().textContent).toContain('node-b approves it next. Until a node does, version 1 holds there.');
    fireEvent.click(button('Change it again'));
    fireEvent.change(ends(), { target: { value: '2027-09-30' } });
    await settle();
    expect(panel().textContent).toContain('Every member signs version 3. Then each node approves it, the access to its data, and the workflows again. Until a node does, the version it approved before holds there.');
  });

  it('takes a member out, and keeps them again before it is signed', async () => {
    await open();
    fireEvent.click(button('Take Researcher B out'));
    await settle();
    expect(panel().textContent).toContain('Goes out with version 2');
    fireEvent.click(button('Keep'));
    await settle();
    expect(panel().textContent).not.toContain('version 2');
    fireEvent.click(button('Take Researcher B out'));
    await settle();
    fireEvent.click(button('Review and sign version 2'));
    await settle();
    expect(cards()[0]).toBe('Researcher B goes outA node that has version 2 takes nothing more from them, and sends them no result.');
  });

  it('confirms who accepts, and puts them in the version it signs, with what each node approves again', async () => {
    svc.workflows = [workflow('Counts', 'sha256:1'), workflow('Reads', 'sha256:2'), workflow('Draft', 'sha256:3', { asked_at: null })];
    const request = await asks({ ...dora, binding_token: V.join_request.binding_token }, { accepted: false });
    svc.requests = [inB, request];
    await open();
    // A request that does not check can only be refused; this one is let in here by hand.
    expect(within(panel()).getByRole('group', { name: /to confirm$/ })).toBeTruthy();
    expect(panel().textContent).not.toContain('Review and sign');
    cleanup();
    const joined = await asks(dora);
    svc.requests = [inB, joined];
    keptConfirmed.add(V.study_id, joined.digest, new Date());
    await open();
    expect(panel().textContent).toContain('New, confirmed on 10 Jan');
    fireEvent.click(button('Review and sign version 2'));
    await settle();
    expect(within(signing()).getByRole('heading', { name: 'Sign version 2 of the study' })).toBe(document.activeElement);
    expect(cards()).toEqual(['d@example.org joinsRuns workflows', 'Each node approves it againThe study, the access to its data, and its 2 workflows']);
    const ticks = within(signing()).getAllByRole('checkbox') as HTMLInputElement[];
    expect(ticks.map((t) => [t.closest('label')!.textContent, t.checked])).toEqual([
      ['Counts, version 1No node approved it yet', true],
      ['Reads, version 1No node approved it yet', true],
      ['Draft, version 1No node approved it yet', false],
      ['I read what I am signingYou sign with the key kept in this browser.', false],
    ]);
    fireEvent.click(ticks[1]);
    expect(cards()[1]).toContain('and its workflow');
    const sign = within(signing()).getByRole('button', { name: 'Sign version 2' });
    expect(sign.hasAttribute('disabled')).toBe(true);
    fireEvent.click(ticks[3]);
    fireEvent.click(sign);
    await settle();
    expect(svc.sent).toHaveLength(1);
    expect(svc.sent[0]).toMatchObject({ version: 2, previous_digest: V.version_digest, ends_at: V.version.ends_at });
    expect((svc.sent[0] as StudyVersion).members.map((m) => m.member)).toEqual(['m-01', 'm-02', 'm-03']);
    expect((svc.versions as StoredVersion[])[1].acceptances).toMatchObject([{ member: 'm-01', version: 2 }]);
    expect(svc.asked).toEqual(['sha256:1']);
  });

  it('then waits for the others, says what holds until each node approves, and can be changed again', async () => {
    await open();
    fireEvent.change(ends(), { target: { value: '2027-09-30' } });
    await settle();
    fireEvent.click(button('Review and sign version 2'));
    await settle();
    expect(cards()).toEqual(['The study ends on 30 Sep 2027Before, on 30 Jun 2027', 'Each node approves it againThe study, and the access to its data']);
    fireEvent.click(within(signing()).getByRole('checkbox'));
    fireEvent.click(within(signing()).getByRole('button', { name: 'Sign version 2' }));
    await settle();
    expect(panel().textContent).toMatch(/You signed version 2 at 12:00\. Researcher B signs it next\. Then node-a approves it\. Until a node does, version 1 holds there\./);
    expect(within(panel()).getAllByRole('listitem')[1].textContent).toContain('Hasn’t signed version 2 yet');
    expect(within(panel()).queryByLabelText('Ends')).toBeNull();
    // What it asks for stays in sight, and changes only with it.
    expect(panel().textContent).toMatch(/Data\d+ datasets? in node-a/);
    expect(within(panel()).queryByRole('button', { name: 'Change the data' })).toBeNull();
    expect(keptEdits.read(V.study_id)).toBeNull();
    fireEvent.click(button('Change it again'));
    await settle();
    expect(ends().value).toBe('2027-09-30');
    fireEvent.click(button('Take Researcher B out'));
    await settle();
    expect(button('Review and sign version 3')).toBeTruthy();
  });

  it('goes back without signing, with what was chosen still there', async () => {
    await open();
    fireEvent.change(ends(), { target: { value: '2027-09-30' } });
    await settle();
    fireEvent.click(button('Review and sign version 2'));
    await settle();
    fireEvent.click(within(signing()).getByRole('button', { name: 'Read all of version 2' }));
    expect(signing().textContent).toContain('It comes after version 1');
    fireEvent.click(within(signing()).getByRole('button', { name: 'Cancel' }));
    await settle();
    expect(ends().value).toBe('2027-09-30');
    expect(svc.sent).toEqual([]);
  });

  it('keeps the version it signed when what follows does not go, and says what is missing', async () => {
    svc.workflows = [workflow('Counts', 'sha256:1')];
    svc.askFails.add('sha256:1');
    svc.acceptFails = true;
    render(<Toasts />);
    await open();
    fireEvent.change(ends(), { target: { value: '2027-09-30' } });
    await settle();
    fireEvent.click(button('Review and sign version 2'));
    await settle();
    fireEvent.click(within(signing()).getByRole('checkbox', { name: /I read/ }));
    fireEvent.click(within(signing()).getByRole('button', { name: 'Sign version 2' }));
    await settle();
    expect(svc.sent).toHaveLength(1);
    expect(screen.getByText('Counts, version 1 did not go to the nodes. Ask them from the study.')).toBeTruthy();
    expect(panel().textContent).toContain('Hasn’t signed version 2 yet');
    cleanup();
    svc.acceptFails = false;
    await open(`/studies/${encodeURIComponent(V.study_id)}`);
    expect(screen.getByRole('heading', { name: 'Your acceptance is missing' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Ask the nodes to approve it' })).toBeTruthy();
  });

  it('asks to confirm the new keys of a member before it signs', async () => {
    const again = await asks({ ...V.join_request, result_key: 'age1new' }, { accepted: false });
    svc.requests = [again];
    await open();
    expect(panel().textContent).toContain('Has new keys');
    fireEvent.change(ends(), { target: { value: '2027-09-30' } });
    await settle();
    expect(button('Review and sign version 2').hasAttribute('disabled')).toBe(true);
    expect(panel().textContent).toContain('Confirm the new keys first, or refuse them.');
    expect(panel().textContent).toContain('If you refuse, they are no longer in the study, and go out with version 2.');
    cleanup();
    svc.requests = [{ ...again, accepted: true }];
    keptConfirmed.add(V.study_id, again.digest as string, new Date());
    await open();
    expect(panel().textContent).toContain('New keys, confirmed on 10 Jan');
    expect(button('Review and sign version 2').hasAttribute('disabled')).toBe(false);
  });

  it('takes a member out with the next version when their new keys are refused', async () => {
    const again = await asks({ ...V.join_request, result_key: 'age1new' }, { accepted: false });
    svc.requests = [again];
    await open();
    // These were not signed with its key, so it can only be refused.
    fireEvent.click(button('Refuse'));
    await settle();
    expect(svc.calls).toEqual([`refuse ${again.digest}`]);
    expect(panel().textContent).toContain('No longer in the study. They go out with version 2.');
    fireEvent.click(button('Review and sign version 2'));
    await settle();
    expect(cards()[0]).toContain('Researcher B goes out');
  });

  it('says that who was to go out still does, once the new keys they made since are confirmed', async () => {
    const again = await asks({ ...V.join_request, result_key: 'age1new' });
    svc.requests = [again];
    keptConfirmed.add(V.study_id, again.digest, new Date());
    keptEdits.write(V.study_id, { out: ['m-02'], ends: null, data: null });
    await open();
    expect(panel().textContent).toContain('Goes out with version 2');
    fireEvent.click(button('Keep'));
    await settle();
    expect(panel().textContent).toContain('New keys, confirmed on 10 Jan');
    fireEvent.click(button('Review and sign version 2'));
    await settle();
    expect(cards()[0]).toContain('Researcher B has new keys');
  });

  it('asks to compare, in the review, someone confirmed where this browser did not see it', async () => {
    svc.requests = [inB, await asks(dora)];
    await open();
    fireEvent.click(button('Review and sign version 2'));
    await settle();
    expect(within(signing()).getByRole('group', { name: 'd@example.org, to compare' })).toBeTruthy();
  });

  it('invites one more, and takes back someone confirmed by mistake', async () => {
    const joined = await asks(dora);
    svc.requests = [inB, joined];
    keptConfirmed.add(V.study_id, joined.digest, new Date());
    await open();
    fireEvent.click(button('Invite someone'));
    fireEvent.change(within(panel()).getByRole('textbox', { name: /Add someone by email/ }), { target: { value: 'e@example.org' } });
    fireEvent.click(button('Invite'));
    await settle();
    expect(svc.calls).toEqual(['invite e@example.org']);
    fireEvent.click(button('Take d@example.org out'));
    await settle();
    expect(screen.getByRole('dialog').textContent).toContain('What they sent is deleted, and they do not go into version 2.');
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Take them out' }));
    await settle();
    expect(svc.calls).toContain(`refuse ${joined.digest}`);
    expect(panel().textContent).not.toContain('version 2');
  });
});

describe('the others, while a study changes', () => {
  beforeEach(async () => {
    svc.me = 'b@example.org';
    const keys = await keptKeys(V.people.b);
    svc.db.set(keys.person, keys);
    svc.list = [summary({ latest_version: 2 })];
  });

  it('read what the next version changes from the one they signed, with all of it a press away', async () => {
    const one = version([at('node-a', 'approved', [V.decisions[0] as never])]);
    const two = await versionAfter(one, { ends_at: '2027-09-30T23:59:59Z' });
    svc.versions = [one, { ...two, acceptances: [acceptanceOf(two, 'm-01')] }];
    await open(`/studies/${encodeURIComponent(V.study_id)}`);
    const card = screen.getByRole('region', { name: 'Sign version 2 of Rare variants' });
    expect(card.textContent).toContain('Researcher A signed version 2');
    expect(card.textContent).toContain('Until a node accepts it, what it accepted before holds there.');
    expect(within(card).getByRole('heading', { name: 'What changes from version 1' })).toBeTruthy();
    expect(within(card).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['The study ends on 30 Sep 2027Before, on 30 Jun 2027']);
    fireEvent.click(within(card).getByRole('button', { name: 'Read all of version 2' }));
    expect(card.textContent).toContain('It comes after version 1');
    fireEvent.click(within(card).getByRole('checkbox'));
    fireEvent.click(within(card).getByRole('button', { name: 'Sign version 2' }));
    await settle();
    expect((svc.versions as StoredVersion[])[1].acceptances.map((a) => a.member)).toEqual(['m-01', 'm-02']);
  });

  it('read all of it when they did not sign the one before', async () => {
    const one = version([at('node-a', 'approved', [V.decisions[0] as never])], { acceptances: [] });
    const two = await versionAfter(one, { goal: 'Read the reads of one node' });
    svc.versions = [one, two];
    await open(`/studies/${encodeURIComponent(V.study_id)}`);
    const card = screen.getByRole('region', { name: 'Sign version 2 of Rare variants' });
    expect(within(card).getByRole('heading', { name: 'What you are signing' })).toBeTruthy();
    expect(card.textContent).toContain('It is not the same as the draft you accepted. What it is for was');
    expect(card.textContent).toContain('Researcher A confirmed you and signed version 2');
  });

  it('wait, when they were confirmed after it, for a version with them in it', async () => {
    svc.versions = [{ ...version([at('node-a', 'approved', [V.decisions[0] as never])]), study_version: { ...V.version, members: V.version.members.slice(0, 1) } }];
    svc.workflows = [workflow('Counts', 'sha256:1')];
    svc.list = [summary()];
    await open(`/studies/${encodeURIComponent(V.study_id)}`);
    expect(screen.getAllByText('Waiting for Researcher A to sign version 2, with you in it').length).toBeGreaterThan(0);
    expect(screen.getByRole('heading', { name: 'You go in with version 2' })).toBeTruthy();
    expect(screen.getByText('Not asked yet. node-a asks when you sign version 2.')).toBeTruthy();
    expect(screen.queryByRole('link', { name: /^Run / })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Ask the nodes to approve it' })).toBeNull();
  });

  describe('with new keys', () => {
    const page = `/studies/${encodeURIComponent(V.study_id)}`;
    // This browser has other keys than version 1 has for Researcher B.
    beforeEach(async () => {
      svc.db.set(`${V.issuer}#b@example.org`, { ...(await keptKeys(V.people.a)), person: `${V.issuer}#b@example.org` });
      svc.versions = [version([at('node-a', 'approved', [V.decisions[0] as never])])];
      svc.workflows = [workflow('Counts', 'sha256:1', { asked_at: null })];
      svc.list = [summary()];
    });
    const theirs = { ...V.join_request, signing_key: V.people.a.signing_key, result_key: V.people.a.result_key };

    it('are told that the study has others, with the way to bring them or to send these', async () => {
      await open(page);
      expect(screen.getByText(/The keys in this browser are not the ones this study has for you, so nothing you send here would run/)).toBeTruthy();
      expect(screen.getByRole('link', { name: 'Bring them, or send the study these' }).getAttribute('href')).toBe('/account');
      expect(screen.queryByRole('heading', { name: /go in with version 2/ })).toBeNull();
    });

    it('are told, in a study they created, only to bring them', async () => {
      svc.me = 'a@example.org';
      svc.db.set(`${V.issuer}#a@example.org`, { ...(await keptKeys(V.people.b)), person: `${V.issuer}#a@example.org` });
      svc.list = [summary({ role: 'proposer' })];
      await open(page);
      expect(screen.getByRole('link', { name: 'Bring them from your copy' }).getAttribute('href')).toBe('/account');
    });

    it('wait, once they are confirmed, for a version with them', async () => {
      svc.requests = [await asks(theirs)];
      await open(page);
      expect(screen.getAllByText('Waiting for Researcher A to sign version 2, with your new keys').length).toBeGreaterThan(0);
      expect(screen.getByRole('heading', { name: 'Your new keys go in with version 2' })).toBeTruthy();
      expect(screen.queryByText(/The keys in this browser are not the ones/)).toBeNull();
      expect(screen.getByText('Shared, not sent to the nodes yet')).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Ask the nodes to approve it' })).toBeNull();
    });
  });
});
