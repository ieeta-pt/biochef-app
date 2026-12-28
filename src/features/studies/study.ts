import { standing } from '../../core/decisions';
import type { Decision } from '../../core/decisions';
import { keysNonce, tokenClaims, versionDigest } from '../../core/signed';
import { studyNews } from '../../core/studyNews';
import type { News, NodeStanding, StudyFacts } from '../../core/studyNews';
import { ApiError, NeedsLogin, NotFound } from '../../services/http';
import { currentKeys } from '../../services/keys';
import { PHRASES, session } from '../../services/login/login';
import { readSiteList, SiteListError } from '../../services/siteList';
import type { ReadList } from '../../services/siteList';
import { studies } from '../../services/studies';
import type { MyInvitation, StoredVersion, StudyDraft, StudySummary, StudyView } from '../../services/studies';

export type NodeRow = NodeStanding & { at: string | null; comment: string | null };
// Whoever waits to be confirmed sees when they accepted, and the key code they read out. It is the code
// of the keys in this browser: from the registry, one that swapped the keys would swap the code too.
// Null when the request has other keys than these.
export type Mine = { at: string; code: string | null };
export type Study = { summary: StudySummary; view: StudyView | null; draft: StudyDraft; nodes: NodeRow[]; facts: StudyFacts; mine?: Mine };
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

function lastDecision(decisions: Decision[]): Decision['decision'] | undefined {
  const time = (d: Decision) => Date.parse(String(d.decision.at));
  return decisions.length ? decisions.reduce((last, d) => (time(d) >= time(last) ? d : last)).decision : undefined;
}

// What each node decided about the version the page shows, so its digest is of that version, and not
// the one the registry says. A list past its date is never used to trust a decision. The day and the
// comment of one that does not check are not shown either, because anyone could have written them.
async function nodeRows(version: StoredVersion, { list, expired }: ReadList): Promise<NodeRow[]> {
  const trusted = expired ? [] : list.nodes;
  const states = await standing({ kind: 'version', digest: await versionDigest(version.study_version), nodes: version.nodes }, { nodes: trusted });
  return version.nodes.map((at, index) => {
    const { state, signed } = states[index];
    const last = signed ? lastDecision(at.decisions) : undefined;
    const listed = list.nodes.some((node) => node.node === at.node);
    return {
      node: at.node,
      state: !listed ? 'gone' : expired && state === 'not verified' ? 'not checked' : state,
      at: last ? String(last.at) : null,
      comment: typeof last?.comment === 'string' && last.comment.trim() ? last.comment : null,
    };
  });
}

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

export async function loadStudy(summary: StudySummary, nodes: ReadList): Promise<Study> {
  const base = { role: summary.role, proposerName: summary.proposer_name, version: summary.latest_version };
  if (summary.role === 'pending') {
    const rows = summary.nodes.map((node): NodeRow => ({ node, state: 'pending', at: null, comment: null }));
    const [{ draft }, requests, keys] = await Promise.all([studies.draft(summary.study_id), studies.joinRequests(summary.study_id), currentKeys().catch(() => null)]);
    const request = requests.find((r) => r.left_at === null)?.join_request;
    const same = request && keys?.nonce === (await keysNonce(request.signing_key, request.result_key));
    const mine = request && { at: request.at, code: same ? keys!.code : null };
    return { summary, view: null, draft, nodes: rows, facts: { ...base, endsAt: summary.ends_at, signedByMe: true, nodes: rows, workflows: 0 }, mine };
  }
  const view = await studies.view(summary.study_id);
  const version = latest(view);
  const rows = version ? await nodeRows(version, nodes) : [];
  const facts: StudyFacts = {
    ...base,
    version: version?.version ?? null,
    endsAt: view.end?.ends_at ?? summary.ends_at,
    signedByMe: version ? signedByMe(version, session()?.person.sub) : true,
    unsigned: version ? unsigned(version).map(memberName) : [],
    nodes: rows,
    workflows: view.workflows.filter((w) => !w.withdrawn && w.study_version === version?.version).length,
    waiting: !version && summary.role === 'proposer' ? await waitingFor(summary.study_id) : undefined,
  };
  return { summary, view, draft: view.draft, nodes: rows, facts };
}

// Fifty studies are fifty calls, a few at a time.
async function inTurns<T, R>(items: T[], work: (item: T) => Promise<R>, at = 6): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      out[index] = await work(items[index]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(at, items.length) }, worker));
  return out;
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
      return await loadStudy(summary, nodes);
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
