import { versionCells, workflowCells } from '../../core/approvals';
import type { Cell } from '../../core/approvals';
import { standing } from '../../core/decisions';
import type { Decision } from '../../core/decisions';
import { keyCode, keysNonce, tokenClaims } from '../../core/signed';
import { studyNews } from '../../core/studyNews';
import type { News, NodeStanding, StudyFacts } from '../../core/studyNews';
import { ApiError, NeedsLogin } from '../../services/http';
import { PHRASES, session } from '../../services/login/login';
import { readSiteList, SiteListError } from '../../services/siteList';
import type { ReadList } from '../../services/siteList';
import { studies } from '../../services/studies';
import type { MyInvitation, StoredVersion, StoredWorkflow, StudyDraft, StudySummary, StudyView } from '../../services/studies';

export type NodeRow = NodeStanding & { at: string | null; comment: string | null };
// Whoever waits to be confirmed sees when they accepted, and the key code they read out.
export type Mine = { at: string; code: string };
// A workflow of the latest version, with the digest made here from what the registry keeps, and
// what each node of the version decided about it.
export type Approvals = { stored: StoredWorkflow; digest: string | null; cells: Cell[] };
export type Study = {
  summary: StudySummary;
  view: StudyView | null;
  draft: StudyDraft;
  nodes: NodeRow[];
  facts: StudyFacts;
  mine?: Mine;
  approvals?: Approvals[];
  versionCells?: Cell[];
};

export const latest = (view: StudyView | null): StoredVersion | undefined =>
  view?.versions.reduce<StoredVersion | undefined>((last, v) => (!last || v.version > last.version ? v : last), undefined);

export const studyName = (summary: Pick<StudySummary, 'name' | 'goal'>) => summary.name?.trim() || summary.goal;

// The name in the binding token, which LS Login signed. Without one, the LS Login ID.
export const personName = (person: { binding_token: string; ls_aai_id: string }) => {
  const name = tokenClaims(person.binding_token).name;
  return typeof name === 'string' && name.trim() ? name : person.ls_aai_id;
};

function lastDecision(decisions: Decision[]): Decision['decision'] | undefined {
  const time = (d: Decision) => Date.parse(String(d.decision.at));
  return decisions.length ? decisions.reduce((last, d) => (time(d) >= time(last) ? d : last)).decision : undefined;
}

// A list past its date is never used to trust a decision, so then every decision shows as not verified.
async function nodeRows(version: StoredVersion, { list, expired }: ReadList): Promise<NodeRow[]> {
  const trusted = expired ? [] : list.nodes;
  const states = await standing({ kind: 'version', digest: version.digest, nodes: version.nodes }, { nodes: trusted });
  return version.nodes.map((at, index) => {
    const last = lastDecision(at.decisions);
    const listed = list.nodes.some((node) => node.node === at.node);
    return {
      node: at.node,
      state: listed ? states[index].state : 'gone',
      at: last ? String(last.at) : null,
      comment: typeof last?.comment === 'string' && last.comment.trim() ? last.comment : null,
    };
  });
}

export const accepted = (version: StoredVersion, member: string) =>
  version.acceptances.some((a) => a.member === member && a.version === version.version && a.digest === version.digest);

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

// Only the page of one study shows what each node decided about each workflow.
export async function loadStudy(summary: StudySummary, nodes: ReadList, whole = false): Promise<Study> {
  const base = { role: summary.role, proposerName: summary.proposer_name, version: summary.latest_version };
  if (summary.role === 'pending') {
    const rows = summary.nodes.map((node): NodeRow => ({ node, state: 'pending', at: null, comment: null }));
    const [{ draft }, requests] = await Promise.all([studies.draft(summary.study_id), studies.joinRequests(summary.study_id)]);
    const request = requests.find((r) => r.left_at === null)?.join_request;
    const mine = request ? { at: request.at, code: keyCode(await keysNonce(request.signing_key, request.result_key)) } : undefined;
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
    nodes: rows,
    workflows: view.workflows.filter((w) => !w.withdrawn && w.study_version === version?.version).length,
    waiting: !version && summary.role === 'proposer' ? await waitingFor(summary.study_id) : undefined,
  };
  if (!version || !whole) return { summary, view, draft: view.draft, nodes: rows, facts };
  const shown = { nodes: nodes.list.nodes, expired: nodes.expired };
  const [approvals, cells] = await Promise.all([
    Promise.all(view.workflows.filter((w) => w.study_version === version.version).map(async (stored) => ({ stored, ...(await workflowCells(stored, version, shown)) }))),
    versionCells(version, shown),
  ]);
  return { summary, view, draft: view.draft, nodes: rows, facts, approvals, versionCells: cells };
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

export type Loaded = { studies: Study[]; nodes: ReadList; invitations: MyInvitation[] };

export async function loadStudies(only?: string): Promise<Loaded> {
  const [summaries, nodes, invitations] = await Promise.all([studies.list(), readSiteList(), only === undefined ? studies.myInvitations() : []]);
  const wanted = only === undefined ? summaries : summaries.filter((s) => s.study_id === only);
  return { studies: await inTurns(wanted, (s) => loadStudy(s, nodes, only !== undefined)), nodes, invitations };
}

export const news = (study: Study, now = new Date()): News => studyNews(study.facts, now);

export function problemText(error: unknown): string {
  if (error instanceof NeedsLogin) return PHRASES.keepUpToDate;
  if (error instanceof ApiError || error instanceof SiteListError) return error.message;
  console.error(error);
  return 'The studies could not be read. Try again in a moment.';
}
