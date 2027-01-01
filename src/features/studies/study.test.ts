// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReadList } from '../../services/siteList';
import type { StudySummary, StudyView } from '../../services/studies';
import { acceptanceOf, at, nodeKeys, realList, summary, twoVersions, V, version, versionAfter, view } from './fixtures';
import { ApiError, NeedsLogin, NotFound } from '../../services/http';
import { forgetFeed } from '../../services/studiesFeed';
import { isRead, loadStudies, loadStudy, news, studyName, takesRuns } from './study';
import { needsStudy } from './useNeeds';

const svc = vi.hoisted(() => ({
  runs: [] as unknown[] | Error,
  me: 'b@example.org',
  views: new Map<string, unknown>(),
  list: [] as unknown[],
  nodes: null as unknown,
  requests: [] as unknown[],
  invitations: [] as unknown[],
  open: 0,
  most: 0,
}));

vi.mock('../../services/login/login', async (original) => ({
  ...(await original<typeof import('../../services/login/login')>()),
  session: () => ({ person: { issuer: 'https://login.test/', sub: svc.me } }),
}));
vi.mock('../../services/siteList', async (original) => ({
  ...(await original<typeof import('../../services/siteList')>()),
  readSiteList: async () => svc.nodes,
}));
vi.mock('../../services/runs', () => ({
  readRuns: async () => {
    if (svc.runs instanceof Error) throw svc.runs;
    return svc.runs;
  },
}));
vi.mock('../../services/studies', () => ({
  studies: {
    list: async () => svc.list,
    view: async (id: string) => {
      svc.open++;
      svc.most = Math.max(svc.most, svc.open);
      await new Promise((resolve) => setTimeout(resolve, 1));
      svc.open--;
      const found = svc.views.get(id);
      if (found instanceof Error) throw found;
      return found;
    },
    draft: async () => ({ study_id: V.study_id, draft: V.draft }),
    joinRequests: async () => svc.requests,
    invitations: async () => svc.invitations,
    myInvitations: async () => [],
  },
}));

const NOW = new Date('2027-01-10T12:00:00Z');
const said = async (s: StudySummary, v: StudyView | null, nodes: ReadList = svc.nodes as ReadList) => {
  if (v) svc.views.set(s.study_id, v);
  return news(await loadStudy(s, nodes), NOW).text;
};

beforeEach(() => {
  svc.runs = [];
  svc.me = 'b@example.org';
  svc.views.clear();
  svc.nodes = realList();
  svc.requests = [];
  svc.invitations = [];
  svc.most = 0;
});

describe('what is happening in a study', () => {
  it('trusts the decision the node signed, as it came', async () => {
    svc.views.set(V.study_id, view([version([at('node-a', 'approved', [V.decisions[0]])])]));
    const loaded = await loadStudy(summary(), realList());
    expect(loaded.nodes.map((n) => n.state)).toEqual(['approved']);
    expect(news(loaded, NOW).text).toBe('Ready for a workflow');
  });

  it('shows what the registry says when the coordinator does not answer, and says what the runs do when it does', async () => {
    const v = view([version([at('node-a', 'approved', [V.decisions[0]])])]);
    svc.views.set(V.study_id, v);
    svc.runs = new Error('The coordinator is not answering.');
    const without = await loadStudy(summary(), realList());
    expect(without.runs).toBeNull();
    expect(news(without, NOW).text).toBe('Ready for a workflow');
    svc.runs = new NeedsLogin();
    await expect(loadStudy(summary(), realList())).rejects.toBeInstanceOf(NeedsLogin);
    svc.runs = [];
    expect((await loadStudy(summary(), realList())).runs?.jobs).toEqual([]);
  });

  it('says when it ended, first of all', async () => {
    expect(await said(summary(), view([version([at('node-a', 'pending')])]), realList())).toBe('Waiting for node-a');
    const later = new Date('2027-07-01T00:00:00Z');
    svc.views.set(V.study_id, view([version([at('node-a', 'pending')])]));
    expect(news(await loadStudy(summary(), realList()), later).text).toBe('Ended on 30 June 2027');
    // An end signed for an earlier day counts from that day.
    const end = { ...V.study_end, ends_at: '2027-01-05T23:59:59Z' } as unknown as StudyView['end'];
    expect(await said(summary(), view([version([at('node-a', 'pending')])], { end }), realList())).toBe('Ended on 5 January 2027');
  });

  it('tells whoever created it, before version 1, who is missing', async () => {
    svc.requests = [{ accepted: false, left_at: null, digest: 'sha256:j', join_request: V.join_request }, { accepted: true, left_at: null, digest: 'sha256:k', join_request: V.join_request }];
    svc.invitations = [{ state: 'sent' }, { state: 'not_sent' }, { state: 'used' }, { state: 'expired' }];
    expect(await said(summary({ role: 'proposer', latest_version: null }), view([]))).toBe('Not signed yet, 1 person to confirm and 2 invitations not answered yet');
    svc.requests = [];
    svc.invitations = [];
    expect(await said(summary({ role: 'proposer', latest_version: null }), view([]))).toBe('Not signed yet');
  });

  it('tells whoever asked to join who has to confirm them', async () => {
    expect(await said(summary({ role: 'pending', latest_version: null }), null)).toBe('Waiting for Researcher A to confirm you');
    expect(await said(summary({ role: 'pending', proposer_name: null }), null)).toBe('Waiting for whoever created the study to confirm you');
  });

  it('asks a member to sign the version, and says when the acceptance of whoever proposed it is missing', async () => {
    const unsigned = view([version([at('node-a', 'pending')], { acceptances: [] })]);
    expect(await said(summary(), unsigned)).toBe('Waiting for you to sign version 1');
    svc.me = 'a@example.org';
    expect(await said(summary({ role: 'proposer' }), unsigned)).toBe('Your acceptance is missing');
    const proposerOnly = view([version([at('node-a', 'pending')], { acceptances: [{ ...V.acceptance, member: 'm-01' }] as never })]);
    // No node accepts it before everyone in it signed.
    expect(await said(summary({ role: 'proposer' }), proposerOnly)).toBe('Waiting for Researcher B to sign version 1');
    const all = view([version([at('node-a', 'pending')], { acceptances: [{ ...V.acceptance, member: 'm-01' }, V.acceptance] as never })]);
    expect(await said(summary({ role: 'proposer' }), all)).toBe('Waiting for node-a');
  });

  it('tells someone confirmed since the version was signed which one they go in with', async () => {
    const alone = view([version([at('node-a', 'approved', [V.decisions[0]])], { study_version: { ...V.version, members: V.version.members.slice(0, 1) } as never })]);
    expect(await said(summary(), alone)).toBe('Waiting for Researcher A to sign version 2, with you in it');
    // Someone who only gets results is in a version without their LS Login ID, so they are not told that.
    const results = view([version([at('node-a', 'approved', [V.decisions[0]])], { study_version: { ...V.version, members: [V.version.members[0], { member: 'm-02', result_key: 'age1' }] } as never })]);
    expect((await loadStudy(summary(), realList())).facts.goesIn).toBe(2);
    svc.views.set(V.study_id, results);
    expect((await loadStudy(summary(), realList())).facts.goesIn).toBeUndefined();
  });

  it('knows, for whoever created it, who asked to join, who was confirmed and who left since the version', async () => {
    svc.me = 'a@example.org';
    const one = (change: object, join: object = {}) => ({ accepted: true, left_at: null, digest: 'sha256:j', join_request: { ...V.join_request, ...join }, ...change });
    svc.requests = [
      one({}),
      one({ accepted: false, digest: 'sha256:c' }, { ls_aai_id: 'c@example.org' }),
      one({}, { ls_aai_id: 'd@example.org', result_key: 'age1d', binding_token: 'e30.e30.c2ln' }),
      one({ left_at: '2027-01-05T10:00:00Z' }, { ls_aai_id: 'e@example.org' }),
    ];
    svc.views.set(V.study_id, view([version([at('node-a', 'pending')])], { role: 'proposer' }));
    const loaded = await loadStudy(summary({ role: 'proposer' }), realList(), false);
    expect(loaded.asking?.map((a) => a.digest)).toEqual(['sha256:c']);
    expect(loaded.joining).toEqual([{ name: 'd@example.org', again: false }]);
    expect([...loaded.left!]).toEqual([['e@example.org', '2027-01-05T10:00:00Z']]);
    // With new keys they go in with the next version, as someone new does.
    svc.requests = [one({}, { result_key: 'age1new' })];
    forgetFeed();
    expect((await loadStudy(summary({ role: 'proposer' }), realList(), false)).joining).toEqual([{ name: 'Researcher B', again: true }]);
  });

  it('says where a workflow goes on with the version before, for whoever is in it', async () => {
    const { list, view: both, own } = await twoVersions({ 'node-a': { two: 'approved', inTwo: 'approved' }, 'node-b': {} });
    svc.views.set(V.study_id, both);
    const loaded = await loadStudy(summary({ latest_version: 2 }), list);
    const [counts] = loaded.approvals!;
    expect(counts.cells.map((c) => [c.node, c.state, c.on])).toEqual([['node-a', 'approved', undefined], ['node-b', 'approved', 1]]);
    expect(loaded.approvals).toHaveLength(1);
    expect(['node-a', 'node-b'].map((node) => takesRuns(loaded, counts, node))).toEqual([true, true]);
    expect(needsStudy(loaded, NOW).workflows[0]).toMatchObject({ digest: own, version: 1 });
    // The bar says the same as the page.
    expect(news(await loadStudy(summary({ latest_version: 2 }), list, false), NOW).text).toBe('Waiting for node-b');
    // Someone who only came in with version 2 waits for the node.
    svc.me = 'c@example.org';
    const late = await twoVersions({ 'node-a': { two: 'approved', inTwo: 'approved' }, 'node-b': {} }, { change: { members: [...V.version.members, { ...V.version.members[1], member: 'm-03', ls_aai_id: 'c@example.org' }] } });
    svc.views.set(V.study_id, late.view);
    forgetFeed();
    const theirs = await loadStudy(summary({ latest_version: 2 }), late.list);
    expect(theirs.approvals![0].cells.map((c) => c.state)).toEqual(['approved', 'pending']);
    expect([...theirs.held]).toEqual([['node-b', 1]]);
    expect([...theirs.mineHeld]).toEqual([]);
  });

  it('keeps in the list a workflow the newest version did not ask for, where a node runs it with the one before', async () => {
    const { list, view: both } = await twoVersions({ 'node-a': { two: 'approved' }, 'node-b': {} }, { asked: false });
    svc.views.set(V.study_id, both);
    const loaded = await loadStudy(summary({ latest_version: 2 }), list, false);
    expect(loaded.approvals!.map((a) => a.cells.map((c) => [c.node, c.state, c.on]))).toEqual([[['node-a', 'not sent', undefined], ['node-b', 'approved', 1]]]);
  });

  it('knows which version holds in each node that has not approved the newest', async () => {
    const { list, sign } = await nodeKeys(['node-a', 'node-b', 'node-c', 'node-d']);
    const nodes = ['node-a', 'node-b', 'node-c', 'node-d'].map((node) => ({ ...V.version.nodes[0], node }));
    const base = await versionAfter({ ...version([]), version: 0, digest: null as never }, { version: 1, nodes });
    const yes = (node: string, v: { digest: string }, change = {}) => sign(node, { subject_hash: v.digest, study_digest: v.digest, ...change });
    const back = [await yes('node-c', base), await yes('node-c', base, { action: 'withdraw', at: '2026-12-24T11:00:00Z' })];
    const one = { ...base, nodes: [at('node-a', 'approved', [await yes('node-a', base)]), at('node-b', 'approved', [await yes('node-b', base)]), at('node-c', 'withdrawn', back), at('node-d', 'pending')] };
    const next = await versionAfter(one, { ends_at: '2027-09-30T23:59:59Z' });
    const two = { ...next, acceptances: [acceptanceOf(next, 'm-01')], nodes: [at('node-a', 'approved', [await yes('node-a', next)]), at('node-b', 'refused', [await yes('node-b', next, { action: 'refuse' })]), at('node-c', 'pending'), at('node-d', 'pending')] };
    svc.views.set(V.study_id, view([one, two] as never));
    const loaded = await loadStudy(summary({ latest_version: 2 }), list);
    expect(loaded.nodes.map((n) => n.state)).toEqual(['approved', 'refused', 'pending', 'pending']);
    // One that refused the newest goes on with the one it approved. One that took its approval back has none.
    expect([...loaded.held]).toEqual([['node-b', 1]]);
  });

  describe('with what each node decided', () => {
    it('says which node refused it or took its approval back, and which ones it waits for', async () => {
      const { list, sign } = await nodeKeys(['node-a', 'node-b', 'node-c']);
      const yes = await sign('node-a');
      const no = await sign('node-b', { action: 'refuse' });
      const back = [await sign('node-c'), await sign('node-c', { action: 'withdraw', at: '2026-12-24T11:00:00Z' })];
      const s = summary({ nodes: ['node-a', 'node-b', 'node-c'] });
      expect(await said(s, view([version([at('node-a', 'approved', [yes]), at('node-b', 'refused', [no]), at('node-c', 'pending')])]), list)).toBe('node-b refused it');
      expect(await said(s, view([version([at('node-a', 'approved', [yes]), at('node-b', 'pending'), at('node-c', 'withdrawn', back)])]), list)).toBe('node-c took back its approval');
      expect(await said(s, view([version([at('node-a', 'approved', [yes]), at('node-b', 'refused', [no]), at('node-c', 'withdrawn', back)])]), list)).toBe(
        'node-b refused it, and node-c took back its approval',
      );
      expect(await said(s, view([version([at('node-a', 'approved', [yes]), at('node-b', 'pending'), at('node-c', 'pending')])]), list)).toBe('Waiting for node-b and node-c');
    });

    it('is ready for a workflow when all accepted, and then says how many accepted', async () => {
      const { list, sign } = await nodeKeys(['node-a', 'node-b', 'node-c']);
      const all = view([version(await Promise.all(['node-a', 'node-b', 'node-c'].map(async (n) => at(n, 'approved', [await sign(n)]))))]);
      expect(await said(summary(), all, list)).toBe('Ready for a workflow');
      const workflow: StudyView['workflows'][number] = { digest: V.workflow_digest, study_version: 1, withdrawn: false, workflow: V.workflow as never, about: null, added_by: 'm-01', added_at: '2026-12-24T10:00:00Z', asked_at: null, nodes: [] };
      expect(await said(summary(), { ...all, workflows: [workflow] }, list)).toBe('Accepted by all 3 nodes');
      expect(await said(summary(), { ...all, workflows: [{ ...workflow, withdrawn: true }] }, list)).toBe('Ready for a workflow');
    });

    it('never counts an approval whose signature is another', async () => {
      const { list, sign } = await nodeKeys(['node-a']);
      const good = await sign('node-a');
      const other = await sign('node-a', { comment: 'something else' });
      const swapped = { ...good, signature: other.signature };
      svc.views.set(V.study_id, view([version([at('node-a', 'approved', [swapped])])]));
      const loaded = await loadStudy(summary(), list);
      expect(loaded.nodes[0].state).toBe('not verified');
      expect(news(loaded, NOW)).toEqual({ text: "Not verified. node-a's signature does not match the list of nodes.", tone: 'problem' });
    });

    it('never counts a signed refusal that the registry calls an approval', async () => {
      const { list, sign } = await nodeKeys(['node-a']);
      const no = await sign('node-a', { action: 'refuse' });
      svc.views.set(V.study_id, view([version([at('node-a', 'approved', [no])])]));
      const loaded = await loadStudy(summary(), list);
      expect(loaded.nodes[0].state).toBe('not verified');
      expect(news(loaded, NOW).tone).toBe('problem');
    });

    it('trusts no decision with a list of nodes past its date', async () => {
      const expired = { ...realList(), expired: true };
      svc.views.set(V.study_id, view([version([at('node-a', 'approved', [V.decisions[0]])])]));
      const loaded = await loadStudy(summary(), expired);
      expect(loaded.nodes[0].state).toBe('not checked');
      expect(news(loaded, NOW)).toEqual({ text: 'Not checked, because the list of nodes is past its date', tone: 'problem' });
      // A node that has not decided waits all the same.
      expect(await said(summary(), view([version([at('node-a', 'pending')])]), expired)).toBe('Waiting for node-a');
    });

    it('counts an approval only for the version the page shows', async () => {
      const other = { ...V.version, goal: 'Something else' } as unknown as StudyView['versions'][number]['study_version'];
      svc.views.set(V.study_id, view([version([at('node-a', 'approved', [V.decisions[0]])], { study_version: other })]));
      expect((await loadStudy(summary(), realList())).nodes[0].state).toBe('not verified');
    });

    it('shows the day and the comment only of a decision that checks', async () => {
      const { list, sign } = await nodeKeys(['node-a']);
      const no = await sign('node-a', { action: 'refuse', comment: 'Only for cancer research' });
      const refused = view([version([at('node-a', 'refused', [no])])]);
      svc.views.set(V.study_id, refused);
      expect((await loadStudy(summary(), list)).nodes[0]).toMatchObject({ comment: 'Only for cancer research', at: no.decision.at });
      const forged = { ...no, decision: { ...no.decision, comment: 'Write to me at evil.example' } };
      svc.views.set(V.study_id, view([version([at('node-a', 'refused', [forged])])]));
      expect((await loadStudy(summary(), list)).nodes[0]).toMatchObject({ state: 'not verified', comment: null, at: null });
      svc.views.set(V.study_id, refused);
      expect((await loadStudy(summary(), { ...list, list: { ...list.list, nodes: [] } })).nodes[0]).toMatchObject({ state: 'gone', comment: null, at: null });
    });

    it('says when a node is no longer in the list of nodes', async () => {
      svc.views.set(V.study_id, view([version([at('node-a', 'approved', [V.decisions[0]]), at('node-z', 'approved', [V.decisions[0]])])]));
      const loaded = await loadStudy(summary(), realList());
      expect(loaded.nodes.map((n) => n.state)).toEqual(['approved', 'gone']);
      expect(news(loaded, NOW).text).toBe('node-z is no longer in the list of nodes');
    });
  });
});

describe('the list of studies', () => {
  it('says what the nodes decided about the newest version of each workflow, and nothing of one taken back or not sent', async () => {
    const { list, sign } = await nodeKeys(['node-a']);
    svc.nodes = list;
    const versionYes = await sign('node-a');
    const about = (name: string) => ({ name, canvas: null });
    const workflow = (change: Record<string, unknown>) => ({ digest: V.workflow_digest, study_version: 1, withdrawn: false, workflow: V.workflow, about: about('Counts'), added_by: 'm-01', added_at: '2026-12-24T10:00:00Z', asked_at: '2026-12-24T10:00:00Z', nodes: [], ...change });
    const all = (...workflows: unknown[]) => view([version([at('node-a', 'approved', [versionYes])])], { workflows: workflows as never });
    const no = await sign('node-a', { ...V.decisions[1].decision, node: 'node-a', action: 'refuse' });

    expect(await said(summary(), all(workflow({})), list)).toBe('Waiting for node-a to approve “Counts”');
    const refused = workflow({ nodes: [at('node-a', 'refused', [no])] });
    expect(await said(summary(), all(refused), list)).toBe('node-a refused “Counts”');
    const later = { digest: V.canvas_workflow_digest, workflow: V.canvas_workflow, added_at: '2026-12-25T10:00:00Z' };
    expect(await said(summary(), all(refused, workflow(later)), list)).toBe('Waiting for node-a to approve “Counts”');
    expect(await said(summary(), all(refused, workflow({ ...later, withdrawn: true })), list)).toBe('node-a refused “Counts”');
    expect(await said(summary(), all(refused, workflow({ ...later, asked_at: null })), list)).toBe('Accepted by its node');
    const other = workflow({ ...later, about: about('Reads'), asked_at: null });
    expect(await said(summary(), all(workflow({ withdrawn: true, nodes: [at('node-a', 'refused', [no])] }), other), list)).toBe('Accepted by its node');
    // The list of the studies says the same, and checks no more than it needs for that.
    svc.views.set(V.study_id, all(refused, workflow(later), workflow({ ...later, digest: 'sha256:x', about: about('Not sent'), asked_at: null })));
    const [page, inList] = [await loadStudy(summary(), list), await loadStudy(summary(), list, false)];
    expect(news(inList, NOW)).toEqual(news(page, NOW));
    expect([page.approvals?.length, inList.approvals?.map((a) => a.stored.digest)]).toEqual([3, [V.canvas_workflow_digest]]);
    // A refusal of another workflow is not one of this.
    expect(await said(summary(), all(workflow({ ...later, nodes: [at('node-a', 'refused', [no])] })), list)).toBe('What node-a decided about “Counts” is not verified');
  });

  it('reads fifty studies, a few at a time', async () => {
    svc.list = Array.from({ length: 50 }, (_, i) => summary({ study_id: `sha256:${i}`, name: `Study ${i}` }));
    for (let i = 0; i < 50; i++) svc.views.set(`sha256:${i}`, view([version([at('node-a', 'approved', [V.decisions[0]])])]));
    const { studies } = await loadStudies();
    expect(studies).toHaveLength(50);
    expect(studies.map((s) => s.summary.name)).toEqual(Array.from({ length: 50 }, (_, i) => `Study ${i}`));
    expect(svc.most).toBeLessThanOrEqual(6);
    expect(svc.most).toBeGreaterThan(1);
  });

  it('keeps the others when one cannot be read, and forgets one the person is no longer in', async () => {
    svc.list = ['sha256:1', 'sha256:2', 'sha256:3'].map((study_id) => summary({ study_id }));
    svc.views.set('sha256:1', view([]));
    svc.views.set('sha256:2', new ApiError('The studies registry answered 500.', 500));
    svc.views.set('sha256:3', new NotFound('The studies registry does not have it.', 404));
    const { studies } = await loadStudies();
    expect(studies.map((s) => [s.summary.study_id, isRead(s)])).toEqual([['sha256:1', true], ['sha256:2', false]]);
    await expect(loadStudies('sha256:2')).rejects.toThrow('The studies registry answered 500.');
    svc.views.set('sha256:1', new ApiError('The studies registry is not answering.'));
    await expect(loadStudies()).rejects.toThrow(ApiError);
    svc.views.set('sha256:1', view([]));
    svc.views.set('sha256:2', new NeedsLogin());
    await expect(loadStudies()).rejects.toThrow(NeedsLogin);
  });

  it('calls a study without a name by the start of what it is for', () => {
    expect(studyName({ name: ' Rare variants ', goal: 'x' })).toBe('Rare variants');
    expect(studyName({ name: null, goal: 'To count reads' })).toBe('To count reads');
    expect(studyName({ name: '', goal: 'word '.repeat(800) })).toBe(`${'word '.repeat(24).trim()}…`);
  });

  it('reads only the study asked for', async () => {
    svc.list = [summary({ study_id: 'sha256:1' }), summary({ study_id: 'sha256:2' })];
    svc.views.set('sha256:2', view([]));
    expect((await loadStudies('sha256:2')).studies.map((s) => s.summary.study_id)).toEqual(['sha256:2']);
    expect((await loadStudies('not-a-study')).studies).toEqual([]);
  });
});
