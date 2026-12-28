import { latestTasks, STILL } from './runs';
import type { Job, Task } from './runs';
import { endsSoon } from './studyEnd';
import { listed } from './workflow/notices';

// What waits for the person, made from what the studies registry and the coordinator already say.
// There is no service of notices: each read of the studies makes the list again.

export type NeedKind = 'invitation' | 'confirm' | 'sign' | 'refused' | 'approved' | 'failed' | 'ready' | 'held' | 'access' | 'ends';

export type Need = {
  // The same notice has the same id at each read, so what was seen stays seen.
  id: string;
  kind: NeedKind;
  study: string;
  studyId: string | null;
  title: string;
  text: string;
  // When it happened, when that is known.
  at: string | null;
  // Where it leads, and the state the page takes there.
  to: string;
  state?: unknown;
  // It waits for something the person does, and counts until it is done. The others only tell, and
  // count until they are opened.
  acts: boolean;
  // A run again in one node, done from the notice.
  again?: { node: string; to: string };
  // Someone to confirm, done from the notice.
  confirm?: { digest: string };
};

type Decided = { node: string; state: string; at: string | null };

// What the bar knows of one study, from its read.
export type NeedsStudy = {
  id: string;
  name: string;
  role: 'proposer' | 'member' | 'pending';
  endsAt: string | null;
  ended: boolean;
  version: number | null;
  versionAt: string | null;
  signedByMe: boolean;
  // Whoever created it, before version 1: who accepted and waits to be confirmed.
  asking: { name: string; at: string; digest: string }[];
  // Whoever created it, before version 1: the invitations nobody used yet.
  invitationsOpen: number;
  versionCells: Decided[];
  workflows: { digest: string; name: string; version: number; withdrawn: boolean; cells: Decided[] }[];
  // The person's own runs, and the refusals that check.
  jobs: Job[];
  signedRefusals: Set<string>;
};

export type NeedsInvitation = { name: string; invited_by: string | null; expires_at: string };

const path = (id: string, rest = '') => `/studies/${encodeURIComponent(id)}${rest}`;
const runPath = (id: string, digest: string) => path(id, `/run/${encodeURIComponent(digest)}`);
const ACCESS = new Set(['visa_missing', 'access_revoked']);
const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' });
const newest = (cells: Decided[]) => cells.reduce<Decided | null>((last, c) => (c.at && (!last?.at || c.at > last.at) ? c : last), null);
const asked = (cells: Decided[]) => cells.filter((c) => c.state !== 'not sent' && c.state !== 'gone');

function fromWorkflow(study: NeedsStudy, w: NeedsStudy['workflows'][number]): Need[] {
  if (w.withdrawn) return [];
  const out: Need[] = [];
  const label = `${w.name}, version ${w.version}`;
  for (const c of w.cells)
    if (c.state === 'refused' || c.state === 'withdrawn')
      out.push({
        id: `refused ${study.id} ${w.digest} ${c.node} ${c.state} ${c.at}`,
        kind: 'refused',
        study: study.name,
        studyId: study.id,
        title: c.state === 'refused' ? `${c.node} refused ${label}` : `${c.node} took back its approval of ${label}`,
        text: c.state === 'refused' ? `It does not run in ${c.node}.` : `Nothing new of it runs in ${c.node}.`,
        at: c.at,
        to: path(study.id),
        acts: false,
      });
  // Only the last approval that was missing, and not one by one.
  const nodes = asked(w.cells);
  if (!study.ended && nodes.length > 0 && nodes.every((c) => c.state === 'approved')) {
    const last = newest(nodes);
    out.push({
      id: `approved ${study.id} ${w.digest}`,
      kind: 'approved',
      study: study.name,
      studyId: study.id,
      title: `${last?.node ?? nodes[0].node} approved ${label}`,
      text: nodes.length === 1 ? 'It can run now.' : `${listed(nodes.map((c) => c.node), Infinity)} approved it, so it can run now.`,
      at: last?.at ?? null,
      to: runPath(study.id, w.digest),
      acts: false,
    });
  }
  return out;
}

const finished = (task: Task) => !STILL.has(task.state);

function fromRuns(study: NeedsStudy, opened: Set<string>): Need[] {
  const out: Need[] = [];
  const names = new Map(study.workflows.map((w) => [w.digest, w]));
  const nameOf = (digest: string) => {
    const w = names.get(digest);
    return w ? `${w.name}, version ${w.version}` : 'A workflow';
  };
  // The last run of each workflow in each node: an older failure that ran again since is not said.
  // A run of a workflow that is no longer in the version is still the person's run.
  const digests = [...new Set([...names.keys(), ...study.jobs.map((j) => j.workflow_digest)])];
  for (const [digest, byNode] of latestTasks(study.jobs, digests))
    for (const { job, task } of byNode.values()) {
      const signed = study.signedRefusals.has(`${job.job_id}/${task.node}`);
      const reason = typeof task.refusal?.decision.reason === 'string' ? task.refusal.decision.reason : null;
      if (task.state === 'refused' && signed && reason && ACCESS.has(reason)) {
        out.push({
          id: `access ${job.job_id} ${task.node}`,
          kind: 'access',
          study: study.name,
          studyId: study.id,
          title: reason === 'visa_missing' ? `Your access was not approved in ${task.node}` : `Your access was taken back in ${task.node}`,
          text: reason === 'visa_missing' ? `${task.node} refused ${nameOf(digest)}, because your access to its data is not approved yet.` : `${task.node} refused ${nameOf(digest)}, because your access to its data was taken back.`,
          at: job.submitted_at,
          to: path(study.id),
          acts: false,
        });
        continue;
      }
      if (task.state === 'withheld')
        out.push({
          id: `held ${job.job_id} ${task.node}`,
          kind: 'held',
          study: study.name,
          studyId: study.id,
          title: `${task.node} held back a result`,
          text: `Of ${nameOf(digest)}. The results say why.`,
          at: job.submitted_at,
          to: path(study.id, '/results'),
          acts: false,
        });
      if (task.state === 'failed' || task.state === 'refused')
        out.push({
          id: `failed ${job.job_id} ${task.node}`,
          kind: 'failed',
          study: study.name,
          studyId: study.id,
          title: `${nameOf(digest)} failed in ${task.node}`,
          text: task.state === 'refused' ? `${task.node} refused the run.` : task.step ? `It stopped at step ${task.step.number} of ${task.step.of}.` : 'It stopped with an error.',
          at: task.step?.since ?? job.submitted_at,
          to: path(study.id),
          acts: false,
          again: study.ended ? undefined : { node: task.node, to: runPath(study.id, digest) },
        });
    }
  for (const job of study.jobs) {
    const label = nameOf(job.workflow_digest);
    // Every node chosen answered, and at least one sent something.
    if (!opened.has(job.job_id) && job.tasks.length > 0 && job.tasks.every(finished) && job.tasks.some((t) => t.state === 'partial_delivered'))
      out.push({
        id: `ready ${job.job_id}`,
        kind: 'ready',
        study: study.name,
        studyId: study.id,
        title: 'Results are ready',
        text: `Of ${label}, from ${listed(job.tasks.filter((t) => t.state === 'partial_delivered').map((t) => t.node), Infinity)}.`,
        at: job.submitted_at,
        to: path(study.id, '/results'),
        acts: false,
      });
  }
  return out;
}

export function needsOf(studies: NeedsStudy[], invitations: NeedsInvitation[], opened: Set<string>, now: Date): Need[] {
  const out: Need[] = invitations.map((i) => ({
    id: `invitation ${i.name} ${i.expires_at}`,
    kind: 'invitation' as const,
    study: i.name,
    studyId: null,
    title: 'You have an invitation',
    text: `${i.invited_by ?? 'Someone'} invites you to ${i.name}. It can be answered until ${day(i.expires_at)}.`,
    at: null,
    to: '/studies',
    acts: true,
  }));
  for (const study of studies) {
    for (const person of study.asking)
      out.push({
        id: `confirm ${study.id} ${person.digest}`,
        kind: 'confirm',
        study: study.name,
        studyId: study.id,
        title: `${person.name} accepted your invitation`,
        text: 'Compare their key code, and confirm them.',
        at: person.at,
        to: path(study.id),
        acts: true,
        confirm: { digest: person.digest },
      });
    // Before version 1, whoever created the study signs it first, once nobody is waited for.
    if (study.version === null && study.role === 'proposer' && !study.ended && study.asking.length === 0 && study.invitationsOpen === 0)
      out.push({
        id: `sign ${study.id} 1`,
        kind: 'sign',
        study: study.name,
        studyId: study.id,
        title: `Sign version 1 of ${study.name}`,
        text: 'Nobody waits to join or to be confirmed. Version 1 starts with your signature, and then the others sign it.',
        at: null,
        to: path(study.id),
        acts: true,
      });
    if (study.version !== null && !study.signedByMe && !study.ended)
      out.push({
        id: `sign ${study.id} ${study.version}`,
        kind: 'sign',
        study: study.name,
        studyId: study.id,
        title: `Sign version ${study.version} of ${study.name}`,
        text: 'No node accepts it before every member signs it.',
        at: study.versionAt,
        to: path(study.id),
        acts: true,
      });
    for (const c of study.versionCells)
      if (c.state === 'refused' || c.state === 'withdrawn')
        out.push({
          id: `refused ${study.id} v${study.version} ${c.node} ${c.state} ${c.at}`,
          kind: 'refused',
          study: study.name,
          studyId: study.id,
          title: c.state === 'refused' ? `${c.node} refused version ${study.version} of ${study.name}` : `${c.node} took back its approval of version ${study.version}`,
          text: `Nothing of the study runs in ${c.node}.`,
          at: c.at,
          to: path(study.id, '/members'),
          acts: false,
        });
    for (const w of study.workflows) out.push(...fromWorkflow(study, w));
    out.push(...fromRuns(study, opened));
    if (study.role === 'proposer' && !study.ended && endsSoon(study.endsAt, now))
      out.push({
        id: `ends ${study.id} ${study.endsAt}`,
        kind: 'ends',
        study: study.name,
        studyId: study.id,
        title: `${study.name} ends on ${day(study.endsAt!)}`,
        text: 'After that no new run starts. A later end is a new version, that every member signs.',
        at: null,
        to: path(study.id, '/members'),
        acts: false,
      });
  }
  // The newest first, and what has no time at the top.
  return out.sort((a, b) => (b.at ?? '9').localeCompare(a.at ?? '9'));
}

// What counts in the number: what waits for an action, and what only tells until it is opened.
export const counted = (needs: Need[], seen: Set<string>) => needs.filter((n) => n.acts || !seen.has(n.id));

export type Going = {
  jobId: string;
  study: string;
  studyId: string;
  workflow: string;
  digest: string;
  at: string;
  nodes: { node: string; state: string; step: Task['step'] }[];
};

// The person's runs that a node still has to do.
export function runningOf(studies: NeedsStudy[]): Going[] {
  return studies.flatMap((study) =>
    study.jobs
      .filter((job) => job.tasks.some((t) => STILL.has(t.state)))
      .map((job) => {
        const w = study.workflows.find((x) => x.digest === job.workflow_digest);
        return {
          jobId: job.job_id,
          study: study.name,
          studyId: study.id,
          workflow: w ? `${w.name}, version ${w.version}` : 'A workflow',
          digest: job.workflow_digest,
          at: job.submitted_at,
          nodes: job.tasks.map((t) => ({ node: t.node, state: t.state, step: t.step ?? null })),
        };
      }),
  )
    // The newest first, so that the run just sent is at the top.
    .sort((a, b) => b.at.localeCompare(a.at));
}

// The ring of the bar: of all the nodes of the runs going, how many finished.
export function ringOf(going: Going[]): { done: number; of: number; label: string } {
  const of = going.reduce((n, g) => n + g.nodes.length, 0);
  const done = going.reduce((n, g) => n + g.nodes.filter((x) => !STILL.has(x.state)).length, 0);
  return { done, of, label: `Running, ${done} of ${of} finished` };
}

// What a node of a run going is doing, in words.
export function goingWords(node: Going['nodes'][number]): string {
  if (node.state === 'queued') return 'Waiting for the node to take it';
  if (node.state === 'leased') return 'The node took it';
  if (node.state === 'barrier_1') return 'Waiting for its manager to let the result leave';
  if (node.state === 'running') return node.step ? `At step ${node.step.number} of ${node.step.of}` : 'Running';
  if (node.state === 'partial_delivered') return 'Sent its result';
  if (node.state === 'withheld') return 'Held its result back';
  if (node.state === 'failed') return 'Failed';
  if (node.state === 'refused') return 'Refused it';
  if (node.state === 'canceled') return 'Canceled';
  return node.state;
}
