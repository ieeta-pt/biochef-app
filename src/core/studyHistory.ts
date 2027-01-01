import { byName, UNNAMED } from './approvals';
import { checkedDecisions } from './decisions';
import type { AtNode, ListedNode } from './decisions';
import { versionChanges } from './nextVersion';
import type { Change } from './nextVersion';
import type { Job, RefusalCheck, Task } from './runs';
import { digest, versionDigest } from './signed';
import type { MemberSignature } from './signed';
import { names, shortDay } from './studyNews';
import { sameKeys } from './studyVersion';
import type { TitleOf, VersionDoc } from './studyWords';
import { oneOfEach } from './workflow/studyForm';

// Everything that happened in a study, by date, from what the registry and the coordinator keep. A
// decision of a node is here only when the node signed it.
export type Kind = 'version' | 'approval' | 'run' | 'results';
export type Happened = {
  // The same from one read to the next, so that what is open stays open.
  id: string;
  at: string;
  kind: Kind;
  text: string;
  bad?: boolean;
  // What a version of the study changed from the one before it.
  changes?: Change[];
  // A version of a workflow and the one before it, to see what changed.
  compare?: { name: string; digests: [string, string] };
  // The workflow whose results came.
  result?: string;
};

type Member = VersionDoc['members'][number];
type Version = {
  version: number;
  digest: string;
  stored_at: string;
  study_version: VersionDoc;
  acceptances: { member: string; version: number; digest: string; at: string }[];
  nodes: AtNode[];
  end?: { ends_at: string; at: string } | null;
};
type Workflow = { digest: string; study_version: number; withdrawn: boolean; workflow: unknown; about: { name: string } | null; added_by: string | null; added_at: string; asked_at: string | null; nodes: AtNode[] };
type Request = { digest: string; accepted: boolean; left_at: string | null; join_request: { ls_aai_id: string; signing_key: NonNullable<Member['signing_key']>; result_key: string; binding_token: string; at: string } };
type Invitation = { invitation_id: string | number; email: string | null; state: string; sent_at: string | null; used_at: string | null; join_request: string | null };
export type Past = {
  created: string;
  versions: Version[];
  workflows: Workflow[];
  // The person who looks, by their LS Login ID, and who created the study.
  me: string | undefined;
  creator: { mine: boolean; name: string | null };
  // Only whoever created the study has these two.
  requests?: Request[];
  invitations?: Invitation[];
  // The person's own runs, and what the check of each refusal said. Null when they did not come.
  jobs: Job[] | null;
  refusals: (job: Job, node: string) => RefusalCheck | undefined;
  listed: { nodes: ListedNode[]; expired: boolean };
  nameOf: (person: { ls_aai_id: string; binding_token: string }) => string;
  titleOf: TitleOf;
  now: Date;
};

const YOU = 'You';
const youFirst = (list: string[]) => [...list.filter((n) => n === YOU), ...list.filter((n) => n !== YOU)];
export const dayOf = (iso: string) => new Date(iso).toISOString().slice(0, 10);
// Two moments of one request to the registry.
const together = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) < 60_000;

const LONGEST = 120;
// "Researcher F joins and the study ends on 30 Sep 2027".
function said(changes: Change[]): string {
  const shown = changes.length > 3 ? changes.slice(0, 2) : changes;
  const parts = shown.map(({ title }, at) => {
    const text = title.length > LONGEST ? `${title.slice(0, LONGEST)}…` : title;
    return at > 0 && /^(The|What|Who|It) /.test(text) ? text[0].toLowerCase() + text.slice(1) : text;
  });
  return names([...parts, ...(changes.length > shown.length ? [`${changes.length - shown.length} more changes`] : [])]);
}

type Decided = { node: string; decision: Record<string, unknown> };
const DID: Record<string, (many: boolean) => string> = { approve: () => 'approved', refuse: () => 'refused', withdraw: (many) => `took back ${many ? 'their' : 'its'} approval of` };

// What the nodes decided about one thing. Those that said the same on one day, with no comment, are one line.
function decided(id: string, about: string, all: Decided[]): Happened[] {
  const lines = new Map<string, { nodes: string[]; at: string; action: string; comment: string }>();
  for (const { node, decision } of all) {
    const [action, at] = [String(decision.action), String(decision.at)];
    // The approval of the newer version says it.
    if (decision.reason === 'superseded' || !DID[action]) continue;
    const comment = typeof decision.comment === 'string' ? decision.comment.trim() : '';
    const key = `${action} ${comment ? `${node} ${at}` : dayOf(at)}`;
    const line = lines.get(key) ?? { nodes: [], at, action, comment };
    lines.set(key, { ...line, nodes: [...new Set([...line.nodes, node])], at: Date.parse(at) > Date.parse(line.at) ? at : line.at });
  }
  return [...lines].map(([key, { nodes, at, action, comment }]) => ({
    id: `${id} ${key}`,
    at,
    kind: 'approval',
    text: `${names(nodes)} ${DID[action](nodes.length > 1)} ${about}${comment ? `, and wrote “${comment}”` : ''}.`,
    ...(action === 'approve' ? {} : { bad: true }),
  }));
}

export async function studyHistory(past: Past): Promise<{ events: Happened[]; missing: string[] }> {
  const { me, listed, nameOf } = past;
  const versions = [...past.versions].sort((a, b) => a.version - b.version);
  const creator = past.creator.mine ? YOU : (past.creator.name ?? 'Whoever created the study');
  const person = (m: Member) => (m.ls_aai_id === undefined ? m.member : m.ls_aai_id === me ? YOU : nameOf(m as Parameters<typeof nameOf>[0]));
  const memberIn = (v: Version | undefined, member: string | null) => {
    const found = v?.study_version.members.find((m) => m.member === member);
    return found ? person(found) : null;
  };
  const events: Happened[] = [{ id: 'created', at: past.created, kind: 'version', text: `${creator} created the study.` }];
  const missing: string[] = [];
  const add = (event: Happened) => void events.push(event);

  // What the nodes signed, for each version and for each workflow in it.
  const gone = new Set<string>();
  const known = new Set(listed.nodes.map((n) => n.node));
  const check = async (id: string, about: string, subject: Parameters<typeof checkedDecisions>[0]) => {
    if (listed.expired) return;
    const found = await checkedDecisions(subject, listed);
    for (const { node, bad } of found) {
      if (!bad) continue;
      if (known.has(node)) missing.push(`What ${node} decided about ${about} is not verified, so it is not here.`);
      else gone.add(node);
    }
    decided(id, about, found.flatMap(({ node, decisions }) => decisions.map((decision) => ({ node, decision })))).forEach(add);
  };

  for (const [at, v] of versions.entries()) {
    const doc = v.study_version;
    const before = versions[at - 1]?.study_version;
    const called = `version ${v.version} of the study`;
    let rest = '';
    let changes: Change[] | undefined;
    if (before) {
      try {
        changes = versionChanges(before, doc, person, past.titleOf);
        rest = changes.length ? ` ${said(changes)}.` : '';
      } catch (error) {
        console.warn('What a version of the study changes was not read', error);
        rest = ' It changes something that this editor does not know how to show.';
      }
    } else {
      const others = youFirst(doc.members.filter((m) => m.member !== doc.proposer).map(person));
      const inIt = others.length ? `${names(others)} ${others.length === 1 && others[0] !== YOU ? 'is' : 'are'} in it, and it` : 'It';
      rest = ` ${inIt} ends on ${shortDay(doc.ends_at)}.`;
    }
    add({ id: `version ${v.version}`, at: v.stored_at, kind: 'version', text: `${creator} signed ${called}.${rest}`, ...(changes?.length ? { changes } : {}) });

    const signed = new Map<string, { who: string[]; at: string }>();
    for (const a of v.acceptances) {
      if (a.member === doc.proposer || a.version !== v.version || a.digest !== v.digest) continue;
      const line = signed.get(dayOf(a.at)) ?? { who: [], at: a.at };
      signed.set(dayOf(a.at), { who: [...line.who, memberIn(v, a.member) ?? a.member], at: Date.parse(a.at) > Date.parse(line.at) ? a.at : line.at });
    }
    for (const [day, { who, at: when }] of signed) add({ id: `signed ${v.version} ${day}`, at: when, kind: 'version', text: `${names(youFirst(who))} signed ${called}.` });

    await check(`version ${v.version}`, called, { kind: 'version', digest: await versionDigest(doc as VersionDoc & { signature?: MemberSignature }), nodes: v.nodes });

    // The day it stopped holding, by itself or because whoever created the study said so.
    const now = v.end && together(v.end.at, v.end.ends_at);
    if (v.end) add({ id: `end ${v.version}`, at: v.end.at, kind: 'version', text: now ? `${creator} ended the study.` : `${creator} made the study end sooner, on ${shortDay(v.end.ends_at)}.` });
    const over = v.end && Date.parse(v.end.ends_at) < Date.parse(doc.ends_at) ? v.end.ends_at : doc.ends_at;
    const until = versions[at + 1] ? Date.parse(versions[at + 1].stored_at) : past.now.getTime();
    if (!now && Date.parse(over) <= until) add({ id: `over ${v.version}`, at: over, kind: 'version', text: 'The study ended.' });
  }

  // The versions of each workflow, counted among all the study ever had.
  const groups = byName(oneOfEach(past.workflows).map((stored) => ({ stored })));
  const calledOf = new Map<string, string>();
  for (const group of groups) {
    const rows = [group.main, ...group.others].map(({ stored }) => ({ stored, number: group.versionOf({ stored }) })).sort((a, b) => a.number - b.number);
    for (const [at, { stored, number }] of rows.entries()) {
      const called = `${group.name}, version ${number}`;
      calledOf.set(stored.digest, called);
      const inVersions = past.workflows.filter((w) => w.digest === stored.digest).sort((a, b) => a.study_version - b.study_version);
      const first = inVersions[0];
      const by = inVersions.map((w) => memberIn(versions.find((v) => v.version === w.study_version), w.added_by)).find((n) => n !== null) ?? 'Someone no longer in the study';
      const atOnce = first.asked_at !== null && together(first.asked_at, first.added_at);
      const back = inVersions.at(-1)!.withdrawn ? ' It was taken back since.' : '';
      add({
        id: `made ${stored.digest}`,
        at: first.added_at,
        kind: 'version',
        text: `${by} made ${called}${atOnce ? ', and asked the nodes to approve it' : ''}.${back}`,
        ...(at > 0 ? { compare: { name: group.name, digests: [rows[at - 1].stored.digest, stored.digest] as [string, string] } } : {}),
      });
      const own = await Promise.resolve().then(() => digest(stored.workflow)).catch(() => null);
      for (const row of inVersions) {
        const later = row === first ? '' : `, in version ${row.study_version} of the study`;
        if (row.asked_at && !(row === first && atOnce)) add({ id: `asked ${row.study_version} ${row.digest}`, at: row.asked_at, kind: 'approval', text: `The nodes were asked to approve ${called}${later}.` });
        const study = versions.find((v) => v.version === row.study_version);
        if (own && study) await check(`${row.study_version} ${row.digest}`, `${called}${later}`, { kind: 'workflow', digest: own, studyDigest: await versionDigest(study.study_version as VersionDoc & { signature?: MemberSignature }), nodes: row.nodes });
      }
    }
  }

  // Who came and who left. The registry says it only to whoever created the study.
  for (const i of past.invitations ?? []) {
    const request = past.requests?.find((r) => r.digest === i.join_request);
    const who = request ? nameOf(request.join_request) : (i.email ?? 'someone');
    const end = i.state === 'declined' ? ' They said no.' : i.state === 'canceled' ? ' The invitation was canceled.' : i.state === 'expired' ? ' There was no answer in time.' : '';
    if (i.sent_at) add({ id: `invited ${i.invitation_id}`, at: i.sent_at, kind: 'version', text: `You invited ${who}.${end}` });
    if (i.used_at) add({
      id: `joined ${i.invitation_id}`,
      at: i.used_at,
      kind: 'version',
      text: request ? `${who} accepted your invitation${request.accepted ? ', and you confirmed them' : '. You have not confirmed them yet'}.` : 'Someone you invited accepted, and their request is no longer there.',
    });
  }
  for (const { digest: id, accepted, left_at, join_request: r } of past.requests ?? []) {
    const was = versions.some((v) => v.study_version.members.some((m) => m.ls_aai_id === r.ls_aai_id && m.signing_key && !sameKeys({ signing_key: m.signing_key, result_key: m.result_key }, { signingKey: r.signing_key, resultKey: r.result_key })));
    if (was) add({ id: `keys ${id}`, at: r.at, kind: 'version', text: `${nameOf(r)} sent new keys${accepted ? ', and you confirmed them' : '. You have not confirmed them yet'}.` });
    if (left_at) add({ id: `left ${id}`, at: left_at, kind: 'version', text: `${nameOf(r)} left the study.` });
  }

  for (const job of past.jobs ?? []) {
    const called = calledOf.get(job.workflow_digest) ?? UNNAMED;
    const where = (is: (t: Task) => boolean) => job.tasks.filter(is).map((t) => t.node);
    const asked = versions.find((v) => v.version === job.study_version)?.study_version.nodes.map((n) => n.node) ?? [];
    const without = asked.filter((node) => !job.tasks.some((t) => t.node === node));
    const refused = where((t) => t.state === 'refused');
    const signed = refused.filter((node) => past.refusals(job, node) === 'signed');
    const [failed, canceled, held, sent] = [where((t) => t.state === 'failed'), where((t) => t.state === 'canceled'), where((t) => t.state === 'withheld'), where((t) => t.state === 'partial_delivered')];
    const bad = [
      signed.length && `${names(signed)} refused it.`,
      refused.length > signed.length && `A refusal in the name of ${names(refused.filter((node) => !signed.includes(node)))} is not verified.`,
      failed.length && `It failed in ${names(failed)}.`,
      held.length && `${names(held)} held back the result.`,
    ].filter(Boolean);
    const text = [`You ran ${called}, in ${names(job.tasks.map((t) => t.node))}.`, without.length && `It did not go to ${names(without)}.`, canceled.length && `You canceled it${canceled.length < job.tasks.length ? ` in ${names(canceled)}` : ''}.`, ...bad];
    add({ id: `run ${job.job_id}`, at: job.submitted_at, kind: 'run', text: text.filter(Boolean).join(' '), ...(bad.length ? { bad: true } : {}) });
    // The coordinator does not say when a node finished, so they are on the day of the run.
    if (sent.length) add({ id: `results ${job.job_id}`, at: job.submitted_at, kind: 'results', text: `${called}, sent results from ${names(sent)}.`, result: job.workflow_digest });
  }

  if (listed.expired) missing.unshift('What the nodes decided is not here, because the list of nodes is past its date.');
  if (gone.size) missing.push(`What ${names([...gone])} decided is not here, because ${gone.size === 1 ? 'it is' : 'they are'} no longer in the list of nodes.`);
  if (past.jobs === null) missing.push('Your runs are not here, because the coordinator did not answer.');
  // The newest first, and of two at the same moment the one that was added last.
  return { events: events.map((event, at) => ({ event, at })).sort((a, b) => Date.parse(b.event.at) - Date.parse(a.event.at) || b.at - a.at).map(({ event }) => event), missing };
}

export type Day = { day: string; label: string; events: Happened[] };
export type Week = { key: string; label: string; count: number; days: Day[] };

const DAY = 86_400_000;
const words = (day: Date, now: Date, year = day.getUTCFullYear() !== now.getUTCFullYear()) => day.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', ...(year ? { year: 'numeric' } : {}), timeZone: 'UTC' });
export const dayWords = (iso: string, now: Date) => words(new Date(iso), now);
// The Monday of the week of a day.
const mondayOf = (day: Date) => new Date(Date.parse(day.toISOString().slice(0, 10)) - ((day.getUTCDay() + 6) % 7) * DAY);

// The events by week, the newest first, and each week by day.
export function inWeeks(events: Happened[], now: Date): Week[] {
  const weeks = new Map<string, Week>();
  const last = new Date(mondayOf(now).getTime() - 7 * DAY);
  for (const event of events) {
    const monday = mondayOf(new Date(event.at));
    const sunday = new Date(monday.getTime() + 6 * DAY);
    const key = monday.toISOString().slice(0, 10);
    const from = monday.getUTCMonth() === sunday.getUTCMonth() ? String(monday.getUTCDate()) : words(monday, now, false);
    const label = monday.getTime() === last.getTime() ? 'Last week' : monday > last ? 'This week' : `${from} to ${words(sunday, now)}`;
    const week = weeks.get(key) ?? { key, label, count: 0, days: [] };
    weeks.set(key, week);
    week.count += 1;
    const day = dayOf(event.at);
    if (week.days.at(-1)?.day !== day) week.days.push({ day, label: words(new Date(event.at), now), events: [] });
    week.days.at(-1)!.events.push(event);
  }
  return [...weeks.values()];
}
