import { byName, versionCells, workflowCells } from '../../core/approvals';
import type { Cell, VersionCell } from '../../core/approvals';
import { inTurns } from '../../core/inTurns';
import { accessSaid, checkRefusal, latestTasks, refusalReason, STILL } from '../../core/runs';
import type { Job, Latest, RefusalCheck } from '../../core/runs';
import { keysNonce, tokenClaims } from '../../core/signed';
import { ended, studyNews } from '../../core/studyNews';
import type { News, StudyFacts } from '../../core/studyNews';
import { ApiError, NeedsLogin, NotFound } from '../../services/http';
import { currentKeys } from '../../services/keys';
import { PHRASES, session } from '../../services/login/login';
import { readSiteList, SiteListError } from '../../services/siteList';
import { openedRuns } from './opened';
import type { ReadList } from '../../services/siteList';
import { readRuns } from '../../services/runs';
import { studies } from '../../services/studies';
import type { MyInvitation, StoredVersion, StoredWorkflow, StudyDraft, StudySummary, StudyView } from '../../services/studies';

// Whoever waits to be confirmed sees when they accepted, and the key code they read out. It is the code
// of the keys in this browser: from the registry, one that swapped the keys would swap the code too.
// Null when the request has other keys than these.
export type Mine = { at: string; code: string | null };
// A workflow of the latest version, with the digest made here from what the registry keeps, and
// what each node of the version decided about it.
export type Approvals = { stored: StoredWorkflow; digest: string | null; cells: Cell[] };
export type Study = {
  summary: StudySummary;
  view: StudyView | null;
  draft: StudyDraft;
  nodes: VersionCell[];
  facts: StudyFacts;
  mine?: Mine;
  approvals?: Approvals[];
  // When each member who left did, by their LS Login ID. The registry says it only to whoever created the study.
  left?: Map<string, string>;
  // The person's own runs. Null when the coordinator did not answer: what the registry says still shows.
  runs?: Runs | null;
};
export type Runs = { jobs: Job[]; latest: Map<string, Map<string, Latest>>; access: Map<string, Latest>; checks: Map<string, RefusalCheck> };
export const checkKey = (jobId: string, node: string) => `${jobId}/${node}`;
type Listed = { nodes: ReadList['list']['nodes']; expired: boolean };

// Whether a node would take a run of this workflow now: it approves both the version and the workflow,
// nobody took the workflow back, and the study goes on.
export const takesRuns = (study: Study, { stored, cells }: Approvals, node: string): boolean =>
  !stored.withdrawn &&
  cells.find((c) => c.node === node)?.state === 'approved' &&
  study.nodes.find((n) => n.node === node)?.state === 'approved' &&
  !ended(study.facts, new Date());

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
export type Unread = { summary: StudySummary; unread: true };

export const latest = (view: StudyView | null): StoredVersion | undefined =>
  view?.versions.reduce<StoredVersion | undefined>((last, v) => (!last || v.version > last.version ? v : last), undefined);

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

type VersionMember = StoredVersion['study_version']['members'][number];
export const unsigned = (version: StoredVersion): VersionMember[] => version.study_version.members.filter((m) => !accepted(version, m.member));
export const memberName = (m: VersionMember) => ('binding_token' in m ? personName(m) : m.member);

export function signedByMe(version: StoredVersion, sub: string | undefined): boolean {
  const me = version.study_version.members.find((m) => 'ls_aai_id' in m && m.ls_aai_id === sub);
  // Whoever is not in the version has nothing to sign. Whoever proposed it signs the version and
  // an acceptance, and only the acceptance in the registry says both are there.
  if (!me) return true;
  return accepted(version, me.member);
}

async function waitingFor(id: string): Promise<StudyFacts['waiting']> {
  const [requests, invitations] = await Promise.all([studies.joinRequests(id), studies.invitations(id)]);
  return {
    toConfirm: requests.filter((r) => !r.accepted && r.left_at === null).length,
    notUsed: invitations.filter((i) => i.state === 'sent' || i.state === 'not_sent').length,
  };
}

// Without it the members still show.
const whoLeft = (id: string): Promise<Study['left']> =>
  studies.joinRequests(id).then(
    (requests) => new Map(requests.flatMap((r) => (r.left_at === null ? [] : [[r.join_request.ls_aai_id, r.left_at] as const]))),
    (error: unknown) => {
      if (error instanceof NeedsLogin) throw error;
      console.warn('Who left the study was not read', error);
      return undefined;
    },
  );

// `whole` is for the page of one study. The list of the studies says only what is happening, and for
// that it is enough to check the newest version of each workflow the nodes were asked about.
export async function loadStudy(summary: StudySummary, nodes: ReadList, whole = true): Promise<Study> {
  const base = { role: summary.role, proposerName: summary.proposer_name, version: summary.latest_version };
  if (summary.role === 'pending') {
    const rows = summary.nodes.map((node): VersionCell => ({ node, state: 'pending', at: null, comment: null }));
    const [{ draft }, requests, keys] = await Promise.all([studies.draft(summary.study_id), studies.joinRequests(summary.study_id), currentKeys().catch(() => null)]);
    const request = requests.find((r) => r.left_at === null)?.join_request;
    const same = request && keys?.nonce === (await keysNonce(request.signing_key, request.result_key));
    const mine = request && { at: request.at, code: same ? keys!.code : null };
    return { summary, view: null, draft, nodes: rows, facts: { ...base, endsAt: summary.ends_at, signedByMe: true, nodes: rows, workflows: 0 }, mine };
  }
  const view = await studies.view(summary.study_id);
  const version = latest(view);
  const listed = { nodes: nodes.list.nodes, expired: nodes.expired };
  const rows = version ? await versionCells(version, listed) : [];
  const workflows = view.workflows.filter((w) => w.study_version === version?.version);
  const newest = () => byName(workflows.map((stored) => ({ stored }))).map(({ main }) => main.stored).filter((w) => !w.withdrawn && w.asked_at !== null);
  const approvals = version
    ? await Promise.all((whole ? workflows : newest()).map(async (stored) => ({ stored, ...(await workflowCells(stored, version, listed)) })))
    : [];
  const reading = version
    ? readRuns(summary.study_id).then(
        (jobs) => runsFrom(jobs, workflows.map((w) => w.digest), listed),
        (error: unknown) => {
          if (error instanceof NeedsLogin) throw error;
          console.warn('The runs were not read', error);
          return null;
        },
      )
    : undefined;
  const [runs, left] = await Promise.all([reading, whole && version && summary.role === 'proposer' ? whoLeft(summary.study_id) : undefined]);
  const facts: StudyFacts = {
    ...base,
    runs: runs ? runFacts(runs, session()?.person.sub) : undefined,
    version: version?.version ?? null,
    endsAt: view.end?.ends_at ?? summary.ends_at,
    signedByMe: version ? signedByMe(version, session()?.person.sub) : true,
    unsigned: version ? unsigned(version).map(memberName) : [],
    nodes: rows,
    workflows: workflows.filter((w) => !w.withdrawn).length,
    waiting: !version && summary.role === 'proposer' ? await waitingFor(summary.study_id) : undefined,
    asked: byName(approvals).flatMap(({ name, main }) =>
      main.stored.withdrawn ? [] : [{ name, nodes: main.cells.flatMap(({ node, state }) => (state === 'not sent' ? [] : [{ node, state }])) }],
    ),
  };
  return { summary, view, draft: view.draft, nodes: rows, facts, approvals, runs, left };
}

export type Loaded = { studies: (Study | Unread)[]; nodes: ReadList; invitations: MyInvitation[] };
export const isRead = (study: Study | Unread): study is Study => !('unread' in study);

// Without them the studies still show.
const myInvitations = () =>
  studies.myInvitations().catch((error: unknown): MyInvitation[] => {
    if (error instanceof NeedsLogin) throw error;
    console.warn('The invitations were not shown', error);
    return [];
  });

export async function loadStudies(only?: string): Promise<Loaded> {
  const [summaries, nodes, invitations] = await Promise.all([studies.list(), readSiteList(), only === undefined ? myInvitations() : []]);
  if (only !== undefined) return { studies: await Promise.all(summaries.filter((s) => s.study_id === only).map((s) => loadStudy(s, nodes))), nodes, invitations };
  let problem: unknown;
  const read = await inTurns(summaries, async (summary): Promise<Study | Unread | null> => {
    try {
      return await loadStudy(summary, nodes, false);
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
