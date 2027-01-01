import { accessRows, byName, versionCells } from '../../core/approvals';
import type { AccessRow, Cell, VersionCell } from '../../core/approvals';
import { cellsNow, heldBefore, heldFor, holdsUntil, newestOf } from '../../core/changeover';
import { inTurns } from '../../core/inTurns';
import { KEPT_DAYS } from '../../core/results';
import { accessSaid, checkRefusal, latestTasks, refusalReason, STILL } from '../../core/runs';
import type { Job, Latest, RefusalCheck } from '../../core/runs';
import { keysNonce, tokenClaims } from '../../core/signed';
import { ended, studyNews } from '../../core/studyNews';
import type { News, StudyFacts } from '../../core/studyNews';
import { ApiError, NeedsLogin, NotFound } from '../../services/http';
import { currentKeys } from '../../services/keys';
import { keysIn } from '../../services/newKeys';
import { keptNewKeys } from '../../services/studies/kept';
import { PHRASES, session } from '../../services/login/login';
import { readSiteList, SiteListError } from '../../services/siteList';
import { openedRuns } from './opened';
import type { ReadList } from '../../services/siteList';
import { readRuns } from '../../services/runs';
import { shared } from '../../services/studiesFeed';
import type { Reader } from '../../services/studiesFeed';
import { studies } from '../../services/studies';
import type { MyInvitation, StoredJoinRequest, StoredVersion, StoredWorkflow, StudyDraft, StudySummary, StudyView } from '../../services/studies';

// Whoever waits to be confirmed sees when they accepted, and the key code they read out. It is the code
// of the keys in this browser: from the registry, one that swapped the keys would swap the code too.
// Null when the request has other keys than these.
export type Mine = { at: string; code: string | null };
// A workflow of the latest version, with the digest made here from what the registry keeps, and
// what each node of the version decided about it.
export type Approvals = { stored: StoredWorkflow; digest: string | null; cells: Cell[] };

// Read through the tab's shared reads, by person, so that the bar and an open page ask once.
export const feed = <T>(key: string, load: () => Promise<T>, by: Reader) => shared(`${session()?.person.sub ?? ''} ${key}`, load, by);
export type Study = {
  summary: StudySummary;
  view: StudyView | null;
  draft: StudyDraft;
  nodes: VersionCell[];
  facts: StudyFacts;
  // For each node that has not approved the newest version, the one it approved before, which holds
  // there until it does. And of those, the ones this person runs with there.
  held: Map<string, number>;
  mineHeld: Map<string, number>;
  mine?: Mine;
  // The keys in this browser are not the ones the study has for this person, who has not sent them to it.
  otherKeys?: boolean;
  approvals?: Approvals[];
  // When each member who left did, by their LS Login ID. The registry says it only to whoever created the study.
  left?: Map<string, string>;
  // The person's own runs. Null when the coordinator did not answer: what the registry says still shows.
  runs?: Runs | null;
  // For whoever created the study: who accepted and waits to be confirmed, how many were before
  // version 1, and after it the names of who was confirmed since and goes in with the next one.
  // `again` is someone in it already, with new keys.
  asking?: Person[];
  confirmed?: number;
  joining?: Pick<Person, 'name' | 'again'>[];
};
type Person = { name: string; at: string; digest: string; again: boolean };
export type Runs = { jobs: Job[]; latest: Map<string, Map<string, Latest>>; access: Map<string, Latest>; checks: Map<string, RefusalCheck> };
export const checkKey = (jobId: string, node: string) => `${jobId}/${node}`;
type Listed = { nodes: ReadList['list']['nodes']; expired: boolean };

// Whether a node would take a run of this workflow now: it approves both the workflow and the version
// of the study it is in, nobody took the workflow back, and the study goes on.
export const takesRuns = (study: Study, { stored, cells }: Approvals, node: string): boolean => {
  const cell = cells.find((c) => c.node === node);
  return !stored.withdrawn && cell?.state === 'approved' && (cell.on !== undefined || study.nodes.find((n) => n.node === node)?.state === 'approved') && !ended(study.facts, new Date());
};

// The last task of each workflow in each node, what the runs say of access to the data of each, and
// whether each refusal among them is signed by its node.
export async function runsFrom(jobs: Job[], digests: string[], listed: Listed, known = new Map<string, RefusalCheck>()): Promise<Runs> {
  const latest = latestTasks(jobs, digests);
  const access = accessSaid(jobs, digests);
  const checks = new Map(known);
  for (const { job, task } of [...[...latest.values()].flatMap((byNode) => [...byNode.values()]), ...access.values()])
    if (task.state === 'refused' && !checks.has(checkKey(job.job_id, task.node))) checks.set(checkKey(job.job_id, task.node), await checkRefusal(job, task, listed));
  return { jobs, latest, access, checks };
}

// What the runs add to the phrase of the study.
export function runFacts(runs: Runs, sub: string | undefined): StudyFacts['runs'] {
  const failed = new Set<string>();
  const running = new Set<string>();
  let unopened = false;
  const opened = openedRuns(sub);
  for (const byNode of runs.latest.values())
    for (const { job, task } of byNode.values()) {
      if (task.state === 'failed' || task.state === 'refused') failed.add(task.node);
      if (STILL.has(task.state)) running.add(task.node);
      if (task.state === 'partial_delivered' && !opened.has(job.job_id)) unopened = true;
    }
  return { failed: [...failed], running: [...running], unopened };
}

// The data the nodes refused for, until a run goes through there. The refusal does not say which
// dataset it was, so it counts for all those of the node in the study.
export function accessRefusals(runs: Runs | null | undefined, version: StoredVersion) {
  return [...(runs?.access ?? [])].flatMap(([node, { job, task }]) => {
    const reason = task.state === 'refused' && runs!.checks.get(checkKey(job.job_id, node)) === 'signed' ? refusalReason(task) : null;
    if (reason !== 'visa_missing' && reason !== 'access_revoked') return [];
    return [{ node, reason: reason as 'visa_missing' | 'access_revoked', datasets: version.study_version.nodes.find((n) => n.node === node)?.datasets ?? [] }];
  });
}

// One that could not be read. It has its row all the same, and the others are not lost with it.
// A study that ended long ago is not read in the list, only named, so its row says it ended.
export type Unread = { summary: StudySummary; unread: true; ended?: true };

export const latest = (view: StudyView | null): StoredVersion | undefined => newestOf(view?.versions ?? []);

// A study made without a name is called by the start of what it is for, which can be a whole page.
const GOAL_AS_NAME = 120;
export const studyName = ({ name, goal }: Pick<StudySummary, 'name' | 'goal'>) =>
  name?.trim() || (goal.length > GOAL_AS_NAME ? `${goal.slice(0, GOAL_AS_NAME).trimEnd()}…` : goal);

// The name in the binding token, which LS Login signed. Without one, the LS Login ID.
export const personName = (person: { binding_token: string; ls_aai_id: string }) => {
  const name = tokenClaims(person.binding_token).name;
  return typeof name === 'string' && name.trim() ? name : person.ls_aai_id;
};

export const accepted = (version: StoredVersion, member: string) =>
  version.acceptances.some((a) => a.member === member && a.version === version.version && a.digest === version.digest);

// How this person's access to each dataset of the newest version stands.
export function accessOf(study: Study, version: StoredVersion, { list }: ReadList): AccessRow[] {
  const { view, mineHeld, facts, summary } = study;
  const me = version.study_version.members.find((m) => 'ls_aai_id' in m && m.ls_aai_id === session()?.person.sub)?.member;
  const acceptance = version.acceptances.find((a) => a.member === me && a.version === version.version && a.digest === version.digest);
  const dataIn = (number: number, node: string) => view!.versions.find((v) => v.version === number)!.study_version.nodes.find((n) => n.node === node)?.datasets ?? [];
  return accessRows({
    version,
    nodes: study.nodes,
    endsAt: facts.endsAt ?? version.study_version.ends_at,
    list,
    acceptedAt: acceptance ? String(acceptance.at) : null,
    goesIn: facts.goesIn,
    held: new Map([...mineHeld].map(([node, number]) => [node, { version: number, until: holdsUntil(view!, number), datasets: dataIn(number, node) }])),
    proposer: summary.role === 'proposer',
    refusals: accessRefusals(study.runs, version),
  });
}

type VersionMember = StoredVersion['study_version']['members'][number];
export const unsigned = (version: StoredVersion): VersionMember[] => version.study_version.members.filter((m) => !accepted(version, m.member));
export const memberName = (m: VersionMember) => ('binding_token' in m ? personName(m) : m.member);

// Whether someone is in a version. Who only gets results is in it without their LS Login ID, so with one
// of those nobody can be said to be out.
const isIn = (version: StoredVersion, sub: string | undefined) => version.study_version.members.some((m) => !('ls_aai_id' in m) || m.ls_aai_id === sub);

export function signedByMe(version: StoredVersion, sub: string | undefined): boolean {
  const me = version.study_version.members.find((m) => 'ls_aai_id' in m && m.ls_aai_id === sub);
  // Whoever is not in the version has nothing to sign. Whoever proposed it signs the version and
  // an acceptance, and only the acceptance in the registry says both are there.
  if (!me) return true;
  return accepted(version, me.member);
}

// What can be missing without the rest: the page shows without it. When the session ended, nothing is read.
const notRead = <T>(what: string, instead: T) => (error: unknown): T => {
  if (error instanceof NeedsLogin) throw error;
  console.warn(what, error);
  return instead;
};

const askingOf = (requests: StoredJoinRequest[], version?: StoredVersion): Person[] =>
  requests.filter((r) => !r.accepted && r.left_at === null).map((r) => ({ name: personName(r.join_request), at: r.join_request.at, digest: r.digest, again: version !== undefined && inBefore(version, r) }));

async function waitingFor(id: string): Promise<{ waiting: StudyFacts['waiting']; asking: Study['asking']; confirmed: number }> {
  const [requests, invitations] = await Promise.all([studies.joinRequests(id), studies.invitations(id)]);
  const asking = askingOf(requests);
  return {
    confirmed: requests.filter((r) => r.accepted && r.left_at === null).length,
    waiting: { toConfirm: asking.length, notUsed: invitations.filter((i) => i.state === 'sent' || i.state === 'not_sent').length },
    asking,
  };
}

// What changed in the people since the newest version was signed. Without it the members still show.
const sinceVersion = (id: string, version: StoredVersion, by: Reader): Promise<Pick<Study, 'asking' | 'joining' | 'left'>> =>
  feed(`requests ${id}`, () => studies.joinRequests(id), by).then(
    (requests) => ({
      asking: askingOf(requests, version),
      joining: requests.filter((r) => r.accepted && r.left_at === null && !listed(version, r)).map((r) => ({ name: personName(r.join_request), again: inBefore(version, r) })),
      left: new Map(requests.flatMap((r) => (r.left_at === null ? [] : [[r.join_request.ls_aai_id, r.left_at] as const]))),
    }),
    notRead('Who joined or left the study since its version was not read', {}),
  );
const inBefore = (version: StoredVersion, { join_request: { ls_aai_id } }: StoredJoinRequest) => version.study_version.members.some((m) => 'ls_aai_id' in m && m.ls_aai_id === ls_aai_id);
// Whether a version has someone with the keys of their request: with new ones they go in with the next.
const listed = (version: StoredVersion, { join_request: { result_key, ls_aai_id } }: StoredJoinRequest) =>
  version.study_version.members.some((m) => m.result_key === result_key && (!('ls_aai_id' in m) || m.ls_aai_id === ls_aai_id));

// `whole` is for the page of one study. The list of the studies says only what is happening, and for
// that it is enough to check the newest version of each workflow the nodes were asked about.
export async function loadStudy(summary: StudySummary, nodes: ReadList, whole = true, by: Reader = 'page'): Promise<Study> {
  const base = { role: summary.role, proposerName: summary.proposer_name, version: summary.latest_version };
  if (summary.role === 'pending') {
    const rows = summary.nodes.map((node): VersionCell => ({ node, state: 'pending', at: null, comment: null }));
    const [{ draft }, requests, keys] = await Promise.all([studies.draft(summary.study_id), studies.joinRequests(summary.study_id), currentKeys().catch(() => null)]);
    const request = requests.find((r) => r.left_at === null)?.join_request;
    const same = request && keys?.nonce === (await keysNonce(request.signing_key, request.result_key));
    const mine = request && { at: request.at, code: same ? keys!.code : null };
    const newKeys = Boolean(same) && keptNewKeys.read(summary.study_id) === keys!.nonce;
    return { summary, view: null, draft, nodes: rows, held: new Map(), mineHeld: new Map(), facts: { ...base, endsAt: summary.ends_at, signedByMe: true, newKeys, nodes: rows, workflows: 0 }, mine };
  }
  const view = await feed(`view ${summary.study_id}`, () => studies.view(summary.study_id), by);
  const version = latest(view);
  const inList = { nodes: nodes.list.nodes, expired: nodes.expired };
  const rows = version ? await versionCells(version, inList) : [];
  const sub = session()?.person.sub;
  const held = await heldBefore(view, rows, inList, new Date());
  const mineHeld = heldFor(sub, view.versions, held);
  const workflows = view.workflows.filter((w) => w.study_version === version?.version);
  const newest = () => byName(workflows.map((stored) => ({ stored })), view.workflows).map(({ main }) => main.stored).filter((w) => !w.withdrawn);
  // A workflow the newest version has not asked for yet still counts where a node runs it with the one before.
  const asked = (a: { stored: StoredWorkflow; cells: { on?: number }[] }) => whole || a.stored.asked_at !== null || a.cells.some((c) => c.on !== undefined);
  const approvals = version
    ? (await Promise.all((whole ? workflows : newest()).map(async (stored) => ({ stored, ...(await cellsNow(stored, version, view, mineHeld, inList)) })))).filter(asked)
    : [];
  const reading = version
    ? feed(`runs ${summary.study_id}`, () => readRuns(summary.study_id), by).then(
        (jobs) => runsFrom(jobs, workflows.map((w) => w.digest), inList),
        notRead('The runs were not read', null),
      )
    : undefined;
  const creating = summary.role === 'proposer';
  const over = ended({ endsAt: view.end?.ends_at ?? summary.ends_at }, new Date());
  const inIt = version !== undefined && isIn(version, sub);
  const [runs, since, people, myKeys] = await Promise.all([
    reading,
    // Once it ended nobody joins, and the list of the studies has nothing to say of it.
    creating && version && (whole || !over) ? sinceVersion(summary.study_id, version, by) : undefined,
    !version && creating ? waitingFor(summary.study_id) : undefined,
    (summary.role === 'member' || creating) && inIt && !over ? keysIn(summary.study_id, version, sub).catch(notRead('How the keys stand in the study was not read', null)) : null,
  ]);
  const facts: StudyFacts = {
    ...base,
    runs: runs ? runFacts(runs, sub) : undefined,
    version: version?.version ?? null,
    endsAt: view.end?.ends_at ?? summary.ends_at,
    signedByMe: version ? signedByMe(version, sub) : true,
    goesIn: summary.role === 'member' && version && (!inIt || myKeys === 'waiting') ? version.version + 1 : undefined,
    newKeys: myKeys === 'waiting',
    unsigned: version ? unsigned(version).map(memberName) : [],
    nodes: rows,
    workflows: workflows.filter((w) => !w.withdrawn).length,
    waiting: people?.waiting,
    asked: byName(approvals, view.workflows).flatMap(({ name, main }) =>
      main.stored.withdrawn ? [] : [{ name, nodes: main.cells.flatMap(({ node, state }) => (state === 'not sent' ? [] : [{ node, state }])) }],
    ),
  };
  return { summary, view, draft: view.draft, nodes: rows, held, mineHeld, facts, approvals, runs, left: since?.left, asking: people?.asking ?? since?.asking, confirmed: people?.confirmed, joining: since?.joining, otherKeys: myKeys === 'other' };
}

export type Loaded = { studies: (Study | Unread)[]; nodes: ReadList; invitations: MyInvitation[] };
export const isRead = (study: Study | Unread): study is Study => !('unread' in study);

// Without them the studies still show.
const myInvitations = (by: Reader) =>
  feed('invitations', () => studies.myInvitations(), by).catch((error: unknown): MyInvitation[] => {
    if (error instanceof NeedsLogin) throw error;
    console.warn('The invitations were not shown', error);
    return [];
  });

export async function loadStudies(only?: string, by: Reader = 'page'): Promise<Loaded> {
  const [summaries, nodes, invitations] = await Promise.all([feed('list', () => studies.list(), by), feed('sites', readSiteList, by), only === undefined ? myInvitations(by) : []]);
  if (only !== undefined) return { studies: await Promise.all(summaries.filter((s) => s.study_id === only).map((s) => loadStudy(s, nodes, true, by))), nodes, invitations };
  let problem: unknown;
  const now = Date.now();
  const read = await inTurns(summaries, async (summary): Promise<Study | Unread | null> => {
    // The runs it had go on after a study ends, and their results come. Once the coordinator keeps
    // none, nothing in it changes, so the list does not ask for it again. Its page does.
    if (summary.role !== 'pending' && summary.ends_at && Date.parse(summary.ends_at) + KEPT_DAYS * 24 * 3600_000 <= now) return { summary, unread: true, ended: true };
    try {
      return await loadStudy(summary, nodes, false, by);
    } catch (error) {
      if (error instanceof NeedsLogin) throw error;
      // The person left it, or was taken out, after the list came.
      if (error instanceof NotFound) return null;
      problem = error;
      return { summary, unread: true };
    }
  });
  const found = read.filter((study) => study !== null);
  // When none could be read it is the registry, and not the studies.
  if (problem && !found.some(isRead)) throw problem;
  return { studies: found, nodes, invitations };
}

export const news = (study: Study, now = new Date()): News => studyNews(study.facts, now);

export function problemText(error: unknown): string {
  if (error instanceof NeedsLogin) return PHRASES.keepUpToDate;
  if (error instanceof ApiError || error instanceof SiteListError) return error.message;
  console.error(error);
  return 'The studies could not be read. Try again in a moment.';
}
