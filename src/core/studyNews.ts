import type { NodeState } from './decisions';

export type StudyRole = 'proposer' | 'member' | 'pending';

// What the editor knows of a node in the newest version. "not verified" never counts as a decision,
// and "gone" is a node that is no longer in the list of nodes, so nothing it signed can be checked.
export type NodeStanding = { node: string; state: NodeState | 'not verified' | 'gone' };

export type StudyFacts = {
  role: StudyRole;
  proposerName: string | null;
  endsAt: string | null;
  version: number | null;
  signedByMe: boolean;
  nodes: NodeStanding[];
  workflows: number;
  // Only for whoever created a study with no version yet.
  waiting?: { toConfirm: number; notUsed: number };
};

export type News = { text: string; tone: 'ended' | 'waiting' | 'problem' | 'good' };

export const longDay = (iso: string) =>
  new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
export const shortDay = (iso: string) =>
  new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

// "A", "A and B", "A, B and C".
export function names(list: string[]): string {
  return list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const where = (nodes: NodeStanding[], ...states: NodeStanding['state'][]) => nodes.filter((n) => states.includes(n.state)).map((n) => n.node);

export function ended(facts: Pick<StudyFacts, 'endsAt'>, now: Date): boolean {
  return facts.endsAt !== null && Date.parse(facts.endsAt) <= now.getTime();
}

// "accepted by all 3 nodes", "accepted by 2 of 3 nodes". Only a verified approval counts.
export function acceptedText(nodes: NodeStanding[]): string {
  const yes = where(nodes, 'approved').length;
  return yes === nodes.length ? `accepted by all ${count(nodes.length, 'node', 'nodes')}` : `accepted by ${yes} of ${count(nodes.length, 'node', 'nodes')}`;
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
  return null;
}

// What is happening in a study, in one phrase. The first that is true wins.
export function studyNews(facts: StudyFacts, now: Date): News {
  if (ended(facts, now)) return { text: `Ended on ${longDay(facts.endsAt!)}`, tone: 'ended' };
  if (facts.version === null && facts.role === 'proposer') return { text: notSigned(facts.waiting), tone: 'waiting' };
  if (facts.role === 'pending') return { text: `Waiting for ${facts.proposerName ?? 'whoever created the study'} to confirm you`, tone: 'waiting' };
  if (facts.version === null) return { text: 'Not signed yet', tone: 'waiting' };
  if (!facts.signedByMe && facts.role === 'proposer') return { text: 'Your acceptance is missing', tone: 'problem' };
  if (!facts.signedByMe) return { text: `Waiting for you to sign version ${facts.version}`, tone: 'waiting' };

  const refused = where(facts.nodes, 'refused');
  const withdrawn = where(facts.nodes, 'withdrawn');
  if (refused.length || withdrawn.length) {
    const parts = [];
    if (refused.length) parts.push(`${names(refused)} refused it`);
    if (withdrawn.length) parts.push(`${names(withdrawn)} took back ${withdrawn.length === 1 ? 'its' : 'their'} approval`);
    return { text: parts.join(', and '), tone: 'problem' };
  }
  const problem = unchecked(facts.nodes);
  if (problem) return { text: problem, tone: 'problem' };
  const waiting = where(facts.nodes, 'pending', 'superseded');
  if (waiting.length) return { text: `Waiting for ${names(waiting)}`, tone: 'waiting' };
  if (facts.workflows === 0) return { text: 'Ready for a workflow', tone: 'good' };
  return { text: `Accepted by all ${count(facts.nodes.length, 'node', 'nodes')}`, tone: 'good' };
}
