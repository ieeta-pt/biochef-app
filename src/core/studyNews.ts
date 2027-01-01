import type { NodeState } from './decisions';
import { listed } from './workflow/notices';

export type StudyRole = 'proposer' | 'member' | 'pending';

// What the editor knows of a node in the newest version. The last three never count as a decision:
// "not verified" is one that does not check, "not checked" is when the list of nodes is past its
// date, and "gone" is a node that is no longer in that list.
export type NodeStanding = { node: string; state: NodeState | 'not verified' | 'not checked' | 'gone' };

export type StudyFacts = {
  role: StudyRole;
  proposerName: string | null;
  endsAt: string | null;
  version: number | null;
  signedByMe: boolean;
  // Someone confirmed since the newest version was signed is in the study and in no version yet. It is
  // the number of the one they go in with. With new keys, someone in it already is the same.
  goesIn?: number;
  // The person sent new keys, that wait to be confirmed or to go in.
  newKeys?: boolean;
  // The others in the newest version who have not signed it, by name. No node accepts it before they do.
  unsigned?: string[];
  nodes: NodeStanding[];
  workflows: number;
  // The newest version of each workflow the nodes were asked to approve, with what each node decided.
  asked?: { name: string; nodes: NodeStanding[] }[];
  // Only for whoever created a study with no version yet.
  waiting?: { toConfirm: number; notUsed: number };
  // The person's own runs: the nodes where the last run of a workflow failed or was refused, those
  // where one is going, and whether results came that were not opened yet.
  runs?: { failed: string[]; running: string[]; unopened: boolean };
};

export type News = { text: string; tone: 'ended' | 'waiting' | 'problem' | 'good' };

export const longDay = (iso: string) =>
  new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
// Every month in three letters: en-GB writes Sept.
export const shortDay = (iso: string) =>
  new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).replace('Sept', 'Sep');

// "17 Dec", where the year is of no use.
export const dayMonth = (iso: string) => shortDay(iso).replace(/ \d{4}$/, '');

// "A", "A and B", "A, B and C".
export const names = (list: string[]) => listed(list, Infinity);
export const capital = (text: string) => text[0].toUpperCase() + text.slice(1);
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const where = (nodes: NodeStanding[], ...states: NodeStanding['state'][]) => nodes.filter((n) => states.includes(n.state)).map((n) => n.node);
const approvals = (nodes: string[]) => `took back ${nodes.length === 1 ? 'its' : 'their'} approval`;

export function ended(facts: Pick<StudyFacts, 'endsAt'>, now: Date): boolean {
  return facts.endsAt !== null && Date.parse(facts.endsAt) <= now.getTime();
}

// "accepted by all 3 nodes", "accepted by 2 of 3 nodes". Only a verified approval counts.
export function acceptedText(nodes: NodeStanding[]): string {
  const yes = where(nodes, 'approved').length;
  if (nodes.length === 1) return yes ? 'accepted by its node' : 'not accepted yet';
  if (yes < nodes.length) return `accepted by ${yes} of ${nodes.length} nodes`;
  return nodes.length === 2 ? 'accepted by both nodes' : `accepted by all ${nodes.length} nodes`;
}

function notSigned(waiting: StudyFacts['waiting']): string {
  const parts = [];
  if (waiting?.toConfirm) parts.push(`${count(waiting.toConfirm, 'person', 'people')} to confirm`);
  if (waiting?.notUsed) parts.push(`${count(waiting.notUsed, 'invitation', 'invitations')} not answered yet`);
  return parts.length ? `Not signed yet, ${names(parts)}` : 'Not signed yet';
}

function unchecked(nodes: NodeStanding[]): string | null {
  const gone = where(nodes, 'gone');
  if (gone.length) return `${names(gone)} ${gone.length === 1 ? 'is' : 'are'} no longer in the list of nodes`;
  const bad = where(nodes, 'not verified');
  if (bad.length === 1) return `Not verified. ${bad[0]}'s signature does not match the list of nodes.`;
  if (bad.length) return `Not verified. The signatures of ${names(bad)} do not match the list of nodes.`;
  if (where(nodes, 'not checked').length) return 'Not checked, because the list of nodes is past its date';
  return null;
}

// What the nodes decided about the workflows, once all of them accepted the version, and the runs.
function workflowNews(asked: NonNullable<StudyFacts['asked']>, runs: StudyFacts['runs']): News | null {
  const by = (state: NodeStanding['state']) => asked.map(({ name, nodes }) => ({ name, nodes: where(nodes, state) })).filter((w) => w.nodes.length);
  if (runs?.failed.length) return { text: `Failed in ${names(runs.failed)}`, tone: 'problem' };
  const [refused] = by('refused');
  if (refused) return { text: `${names(refused.nodes)} refused “${refused.name}”`, tone: 'problem' };
  const [withdrawn] = by('withdrawn');
  if (withdrawn) return { text: `${names(withdrawn.nodes)} ${approvals(withdrawn.nodes)} of “${withdrawn.name}”`, tone: 'problem' };
  const [bad] = by('not verified');
  if (bad) return { text: `What ${names(bad.nodes)} decided about “${bad.name}” is not verified`, tone: 'problem' };
  if (runs?.running.length) return { text: `Running in ${names(runs.running)}`, tone: 'waiting' };
  const waiting = by('pending');
  if (waiting.length === 1) return { text: `Waiting for ${names(waiting[0].nodes)} to approve “${waiting[0].name}”`, tone: 'waiting' };
  if (waiting.length) return { text: `Waiting for the nodes to approve ${waiting.length} workflows`, tone: 'waiting' };
  if (runs?.unopened) return { text: 'Results are ready', tone: 'good' };
  return null;
}

// What is happening in a study, in one phrase. The first that is true wins.
export function studyNews(facts: StudyFacts, now: Date): News {
  if (ended(facts, now)) return { text: `Ended on ${longDay(facts.endsAt!)}`, tone: 'ended' };
  if (facts.version === null && facts.role === 'proposer') return { text: notSigned(facts.waiting), tone: 'waiting' };
  if (facts.role === 'pending') return { text: `Waiting for ${facts.proposerName ?? 'whoever created the study'} to confirm ${facts.newKeys ? 'your new keys' : 'you'}`, tone: 'waiting' };
  if (facts.version === null) return { text: `Waiting for ${facts.proposerName ?? 'whoever created the study'} to sign version 1`, tone: 'waiting' };
  if (facts.goesIn) return { text: `Waiting for ${facts.proposerName ?? 'whoever created the study'} to sign version ${facts.goesIn}, with ${facts.newKeys ? 'your new keys' : 'you in it'}`, tone: 'waiting' };
  if (!facts.signedByMe && facts.role === 'proposer') return { text: 'Your acceptance is missing', tone: 'problem' };
  if (!facts.signedByMe) return { text: `Waiting for you to sign version ${facts.version}`, tone: 'waiting' };

  const refused = where(facts.nodes, 'refused');
  const withdrawn = where(facts.nodes, 'withdrawn');
  if (refused.length || withdrawn.length) {
    const parts = [];
    if (refused.length) parts.push(`${names(refused)} refused it`);
    if (withdrawn.length) parts.push(`${names(withdrawn)} ${approvals(withdrawn)}`);
    return { text: parts.join(', and '), tone: 'problem' };
  }
  const problem = unchecked(facts.nodes);
  if (problem) return { text: problem, tone: 'problem' };
  if (facts.unsigned?.length) return { text: `Waiting for ${names(facts.unsigned)} to sign version ${facts.version}`, tone: 'waiting' };
  const waiting = where(facts.nodes, 'pending', 'superseded');
  if (waiting.length) return { text: `Waiting for ${names(waiting)}`, tone: 'waiting' };
  if (facts.workflows === 0) return { text: 'Ready for a workflow', tone: 'good' };
  return workflowNews(facts.asked ?? [], facts.runs) ?? { text: capital(acceptedText(facts.nodes)), tone: 'good' };
}
