import { latestTasks, refusalReason, runWords, STILL } from './runs';
import type { Job, Latest, RefusalCheck, Task } from './runs';
import { endsSoon } from './studyEnd';
import { listed } from './workflow/notices';

// What waits for the person, made from what the studies registry and the coordinator already say.
// There is no service of notices: each read of the studies makes the list again.

export type NeedKind = 'invitation' | 'confirm' | 'sign' | 'refused' | 'approved' | 'failed' | 'ready' | 'held' | 'access' | 'ends';

// Where a notice leads, and the state the page takes there.
export type Way = { label: string; to: string; state?: unknown };

export type Need = {
  // The same notice has the same id at each read, so what was seen stays seen.
  id: string;
  kind: NeedKind;
  study: string;
  studyId: string | null;
  title: string;
  text: string;
  // When it happened, when that is known. For what a run brought, when the run was sent: the
  // coordinator does not say when a node finished.
  at: string | null;
  sent?: true;
  // What to do about it, the first one first.
  ways: Way[];
  // It waits for something the person does, and counts until it is done. The others only tell, and
  // count until they are opened.
  acts: boolean;
  // Someone to confirm, done from the notice.
  confirm?: { digest: string };
};

type Decided = { node: string; state: string; at: string | null; on?: number };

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
  // Whoever created it: who accepted and waits to be confirmed. Before version 1, how many were
  // confirmed, and the invitations nobody used yet. After it, who was confirmed since.
  // `again` is someone in it already, with new keys.
  asking: { name: string; at: string; digest: string; again?: boolean }[];
  confirmed: number;
  invitationsOpen: number;
  joining: { name: string; again?: boolean }[];
  versionCells: Decided[];
  // The version that holds in each node that has not approved the newest.
  held: Map<string, number>;
  // The newest version of each workflow the nodes were asked about.
  workflows: { digest: string; name: string; version: number; withdrawn: boolean; cells: Decided[] }[];
  // The name of every workflow the study had, the older ones too: a run can be of any.
  names: Map<string, string>;
  // The person's own runs, what they say of access in each node, and which refusals the nodes signed.
  jobs: Job[];
  access: Map<string, Latest>;
  checks: Map<string, RefusalCheck>;
};

export type NeedsInvitation = { name: string; invited_by: string | null; expires_at: string };

const path = (id: string, rest = '') => `/studies/${encodeURIComponent(id)}${rest}`;
const runPath = (id: string, digest: string) => path(id, `/run/${encodeURIComponent(digest)}`);
// The page of the study opens on what a node says of a workflow, and the results on those of one.
const onCell = (digest: string, node: string) => ({ cell: { digest, node } });
const resultsOf = (study: NeedsStudy, digest: string, label: string): Way => ({ label, to: path(study.id, '/results'), state: { result: digest } });
const ACCESS = new Set(['visa_missing', 'access_revoked']);
const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' });
const newest = (cells: Decided[]) => cells.reduce<Decided | null>((last, c) => (c.at && (!last?.at || Date.parse(c.at) > Date.parse(last.at)) ? c : last), null);
const asked = (cells: Decided[]) => cells.filter((c) => c.state !== 'not sent' && c.state !== 'gone');
const nameOf = (study: NeedsStudy, digest: string) => study.names.get(digest) ?? 'A workflow';
// A node runs a workflow only while it approves the version of the study it is in, the newest or the one before.
const takes = (study: NeedsStudy, cell: Decided) => cell.state === 'approved' && (cell.on !== undefined || study.versionCells.find((v) => v.node === cell.node)?.state === 'approved');

function fromWorkflow(study: NeedsStudy, w: NeedsStudy['workflows'][number]): Need[] {
  // Once the study ended nothing runs, whatever the nodes said.
  if (w.withdrawn || study.ended) return [];
  const about = { study: study.name, studyId: study.id };
  const label = `${w.name}, version ${w.version}`;
  const out = w.cells.flatMap((c): Need[] => {
    if (c.state !== 'refused' && c.state !== 'withdrawn') return [];
    const no = c.state === 'refused';
    return [{
      ...about,
      id: `refused ${study.id} ${w.digest} ${c.node} ${c.state} ${c.at}`,
      kind: 'refused',
      title: no ? `${c.node} refused ${label}` : `${c.node} took back its approval of ${label}`,
      text: no ? `It does not run in ${c.node}.` : `Nothing new of it runs in ${c.node}.`,
      at: c.at,
      ways: [{ label: 'See what it said', to: path(study.id), state: onCell(w.digest, c.node) }],
      acts: false,
    }];
  });
  // Once no node is left to decide, and not one by one. Once it ran, it is known that it can. One that
  // still runs it with the version before has not decided about this one.
  const nodes = asked(w.cells);
  const yes = nodes.filter((c) => takes(study, c) && c.on === undefined);
  const last = newest(yes);
  const ran = study.jobs.some((j) => j.workflow_digest === w.digest && !(last?.at && Date.parse(j.submitted_at) < Date.parse(last.at)));
  if (yes.length > 0 && !nodes.some((c) => c.state === 'pending' || c.on !== undefined) && !ran)
    out.push({
      ...about,
      // Each version of the study has its own approvals.
      id: `approved ${study.id}${(study.version ?? 1) > 1 ? ` v${study.version}` : ''} ${w.digest}`,
      kind: 'approved',
      title: `${last?.node ?? yes[0].node} approved ${label}`,
      text: nodes.length === 1 ? 'It can run now.' : `${listed(yes.map((c) => c.node), Infinity)} approved it, so it can run ${yes.length === nodes.length ? 'now' : 'there now'}.`,
      at: last?.at ?? null,
      ways: [{ label: 'Run it', to: runPath(study.id, w.digest) }],
      acts: false,
    });
  return out;
}

const finished = (task: Task) => !STILL.has(task.state);
const checkOf = (study: NeedsStudy, { job, task }: Latest) => study.checks.get(`${job.job_id}/${task.node}`);
const overAccess = (study: NeedsStudy, run: Latest) => {
  const reason = run.task.state === 'refused' && checkOf(study, run) === 'signed' ? refusalReason(run.task) : null;
  return reason !== null && ACCESS.has(reason) ? reason : null;
};

function fromRuns(study: NeedsStudy, opened: Set<string>): Need[] {
  const about = { study: study.name, studyId: study.id };
  const out: Need[] = [];
  // Only what the page of the results shows: what each node sent for the last run it had.
  const sent = new Map<string, { job: Job; nodes: string[] }>();
  // The last run of each workflow in each node: an older failure that ran again since is not said.
  for (const [digest, byNode] of latestTasks(study.jobs, [...study.names.keys()]))
    for (const run of byNode.values()) {
      const { job, task } = run;
      const label = nameOf(study, digest);
      if (task.state === 'partial_delivered') sent.set(job.job_id, { job, nodes: [...(sent.get(job.job_id)?.nodes ?? []), task.node] });
      if (task.state === 'withheld')
        out.push({
          ...about,
          id: `held ${job.job_id} ${task.node}`,
          kind: 'held',
          title: `${task.node} held back a result`,
          text: `Of ${label}.`,
          at: job.submitted_at,
          sent: true,
          ways: [resultsOf(study, digest, 'See why')],
          acts: false,
        });
      // What it says of access is said once for the node, below.
      if ((task.state === 'failed' || task.state === 'refused') && !overAccess(study, run)) {
        const words = runWords(run, checkOf(study, run), false);
        const cell = study.workflows.find((w) => w.digest === digest && !w.withdrawn)?.cells.find((c) => c.node === task.node);
        const again = words.again && !study.ended && cell !== undefined && takes(study, cell);
        out.push({
          ...about,
          id: `failed ${job.job_id} ${task.node}`,
          kind: 'failed',
          title: task.state === 'failed' ? `${label} failed in ${task.node}` : `${task.node} refused to run ${label}`,
          text: `${task.step ? `At step ${task.step.number} of ${task.step.of}. ` : ''}${words.reason ?? (task.state === 'failed' ? 'It stopped with an error.' : 'It did not say why.')}`,
          at: job.submitted_at,
          sent: true,
          ways: [
            ...(again ? [{ label: `Run again in ${task.node}`, to: runPath(study.id, digest), state: { only: task.node } }] : []),
            { label: 'See the run', to: path(study.id), state: onCell(digest, task.node) },
          ],
          acts: false,
        });
      }
    }
  // Every node chosen answered, and at least one sent something.
  for (const { job, nodes } of sent.values())
    if (!opened.has(job.job_id) && job.tasks.every(finished))
      out.push({
        ...about,
        id: `ready ${job.job_id}`,
        kind: 'ready',
        title: 'Results are ready',
        text: `Of ${nameOf(study, job.workflow_digest)}, from ${listed(nodes, Infinity)}.`,
        at: job.submitted_at,
        sent: true,
        ways: [resultsOf(study, job.workflow_digest, 'See the results')],
        acts: false,
      });
  // Until a run goes through in that node.
  for (const [node, run] of study.ended ? [] : study.access) {
    const reason = overAccess(study, run);
    if (!reason) continue;
    const missing = reason === 'visa_missing';
    out.push({
      ...about,
      id: `access ${run.job.job_id} ${node}`,
      kind: 'access',
      title: missing ? `Your access is not approved in ${node} yet` : `Your access was taken back in ${node}`,
      text: `${node} refused ${nameOf(study, run.job.workflow_digest)}, because your access to its data ${missing ? 'is not approved yet' : 'was taken back'}.`,
      at: run.job.submitted_at,
      sent: true,
      ways: [{ label: 'See your access', to: path(study.id) }],
      acts: false,
    });
  }
  return out;
}

export function needsOf(studies: NeedsStudy[], invitations: NeedsInvitation[], opened: Set<string>, now: Date): Need[] {
  const out = invitations.map((i): Need => ({
    id: `invitation ${i.name} ${i.expires_at}`,
    kind: 'invitation',
    study: i.name,
    studyId: null,
    title: 'You have an invitation',
    text: `${i.invited_by ?? 'Someone'} invites you to ${i.name}. Open the link in your email, until ${day(i.expires_at)}.`,
    at: null,
    ways: [{ label: 'See your studies', to: '/studies' }],
    acts: true,
  }));
  for (const study of studies) {
    const about = { study: study.name, studyId: study.id };
    for (const person of study.asking)
      out.push({
        ...about,
        id: `confirm ${study.id} ${person.digest}`,
        kind: 'confirm',
        title: person.again ? `${person.name} has new keys` : `${person.name} accepted your invitation`,
        text: `Compare their key code, and confirm them.${person.again ? ` If you refuse, they are no longer in the study, and go out with version ${study.version! + 1}.` : ''}`,
        at: person.at,
        ways: [{ label: 'Open the study', to: path(study.id, study.version === null ? '' : '/members') }],
        acts: true,
        confirm: { digest: person.digest },
      });
    // Before version 1 whoever created the study signs it first, once nobody is waited for. Until
    // someone else is in, more may still be invited, so nothing is asked.
    if (study.version === null && study.role === 'proposer' && !study.ended && study.confirmed > 0 && study.asking.length === 0 && study.invitationsOpen === 0)
      out.push({
        ...about,
        id: `sign ${study.id} 1`,
        kind: 'sign',
        title: `Sign version 1 of ${study.name}`,
        text: 'Nobody waits to join or to be confirmed. Version 1 starts with your signature, and then the others sign it.',
        at: null,
        ways: [{ label: 'Read and sign it', to: path(study.id) }],
        acts: true,
      });
    // Whoever was confirmed since goes in with the next version, that whoever created the study signs
    // once nobody else waits to be confirmed.
    if (study.version !== null && study.role === 'proposer' && !study.ended && study.joining.length > 0 && study.asking.length === 0)
      out.push({
        ...about,
        id: `next ${study.id} ${study.version + 1} ${study.joining.map((p) => p.name).join(' ')}`,
        kind: 'sign',
        title: `${study.joining.every((p) => p.again) ? 'The new keys of ' : ''}${listed(study.joining.map((p) => p.name), Infinity)} ${study.joining.length === 1 && !study.joining[0].again ? 'goes' : 'go'} in with version ${study.version + 1}`,
        text: `You confirmed them. Every member signs version ${study.version + 1}, and each node approves it again.`,
        at: null,
        ways: [{ label: 'Read and sign it', to: path(study.id, '/members') }],
        acts: true,
      });
    if (study.version !== null && !study.signedByMe && !study.ended)
      out.push({
        ...about,
        id: `sign ${study.id} ${study.version}`,
        kind: 'sign',
        title: `Sign version ${study.version} of ${study.name}`,
        text: study.version === 1 ? 'No node accepts it before every member signs it.' : 'No node accepts it before every member signs it. Until then each one goes on with the version it has.',
        at: study.versionAt,
        ways: [{ label: 'Read and sign it', to: path(study.id) }],
        acts: true,
      });
    for (const c of study.ended ? [] : study.versionCells)
      if (c.state === 'refused' || c.state === 'withdrawn')
        out.push({
          ...about,
          id: `refused ${study.id} v${study.version} ${c.node} ${c.state} ${c.at}`,
          kind: 'refused',
          title: c.state === 'refused' ? `${c.node} refused version ${study.version} of ${study.name}` : `${c.node} took back its approval of version ${study.version}`,
          text: study.held.has(c.node) ? `Version ${study.held.get(c.node)} goes on there.` : `Nothing of the study runs in ${c.node}.`,
          at: c.at,
          ways: [{ label: 'See what it said', to: path(study.id, '/members') }],
          acts: false,
        });
    for (const w of study.workflows) out.push(...fromWorkflow(study, w));
    out.push(...fromRuns(study, opened));
    if (study.role === 'proposer' && !study.ended && endsSoon(study.endsAt, now))
      out.push({
        ...about,
        id: `ends ${study.id} ${study.endsAt}`,
        kind: 'ends',
        title: `${study.name} ends on ${day(study.endsAt!)}`,
        text: 'After that no new run starts. A later end is a new version, that every member signs.',
        at: null,
        ways: [{ label: 'Open the study', to: path(study.id, '/members') }],
        acts: false,
      });
  }
  // What waits for the person first, and then the newest. What has no time is of now.
  const time = (n: Need) => (n.at === null ? Number.MAX_SAFE_INTEGER : Date.parse(n.at));
  return out.sort((a, b) => Number(b.acts) - Number(a.acts) || time(b) - time(a));
}

// What counts in the number: what waits for an action, and what only tells until it is opened.
export const counted = (needs: Need[], seen: Set<string>) => needs.filter((n) => n.acts || !seen.has(n.id));

export type Going = {
  jobId: string;
  study: string;
  studyId: string;
  workflow: string;
  at: string;
  nodes: { node: string; state: string; step: Task['step'] }[];
  // The page of the study, on a node that still runs it.
  way: Way;
};

// The person's runs that a node still has to do.
export function runningOf(studies: NeedsStudy[]): Going[] {
  return studies.flatMap((study) =>
    study.jobs.flatMap((job) => {
      const still = job.tasks.find((t) => STILL.has(t.state));
      if (!still) return [];
      return [{
        jobId: job.job_id,
        study: study.name,
        studyId: study.id,
        workflow: nameOf(study, job.workflow_digest),
        at: job.submitted_at,
        nodes: job.tasks.map((t) => ({ node: t.node, state: t.state, step: t.step ?? null })),
        way: { label: 'See the run', to: path(study.id), state: study.names.has(job.workflow_digest) ? onCell(job.workflow_digest, still.node) : undefined },
      }];
    }),
  )
    // The newest first, so that the run just sent is at the top.
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

// What to say, once, of a run that was going and is over, and where to go. Null when the person
// stopped it, and when the study no longer has it.
export function overWords(study: NeedsStudy | undefined, jobId: string): { title: string; body: string; sent: boolean; way: Way } | null {
  const job = study?.jobs.find((j) => j.job_id === jobId);
  if (!study || !job || !job.tasks.every(finished)) return null;
  const name = nameOf(study, job.workflow_digest);
  const sent = job.tasks.filter((t) => t.state === 'partial_delivered').map((t) => t.node);
  if (sent.length) return { title: 'Results are ready', body: `Of ${name}, from ${listed(sent, Infinity)}, in ${study.name}.`, sent: true, way: resultsOf(study, job.workflow_digest, 'See the results') };
  const other = job.tasks.find((t) => t.state !== 'canceled');
  if (!other) return null;
  return { title: `${name} ended without results`, body: `In ${study.name}.`, sent: false, way: { label: 'See why', to: path(study.id), state: onCell(job.workflow_digest, other.node) } };
}

// The ring of the bar: of all the nodes of the runs going, how many finished.
export function ringOf(going: Going[]): { done: number; of: number; label: string } {
  const of = going.reduce((n, g) => n + g.nodes.length, 0);
  const done = going.reduce((n, g) => n + g.nodes.filter((x) => !STILL.has(x.state)).length, 0);
  return { done, of, label: `Running, ${done} of ${of} finished` };
}

// What a node of a run going is doing, beside its name.
export function goingWords(node: Going['nodes'][number]): string {
  switch (node.state) {
    case 'queued': return 'Has not taken it yet';
    case 'leased': return 'Is checking it';
    case 'running': return node.step ? `At step ${node.step.number} of ${node.step.of}` : 'Running';
    case 'barrier_1': return 'Being checked before it leaves';
    case 'partial_delivered': return 'Sent its result';
    case 'withheld': return 'Held its result back';
    case 'failed': return 'Failed';
    case 'refused': return 'Refused it';
    case 'canceled': return 'Canceled';
    default: return node.state;
  }
}
