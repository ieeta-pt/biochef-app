import { tokenClaims } from './signed';
import type { MemberKey } from './signed';
import type { DraftBody, OutputRules, StudyPlan } from './studyDraft';
import { longDay, names } from './studyNews';

// A draft or a version of a study in plain words, read from the document that is signed and never
// from a form. Each point says which fields of the document it reads, and a field no point reads
// stops the words, so that nothing is signed without being shown.
export type Point = { text: string; fields: string[] };
export type Words = { title: string; titleFields: string[]; points: Point[] };

type Person = { ls_aai_id: string; binding_token: string };
type Member = { member: string; ls_aai_id?: string; signing_key?: MemberKey; binding_token?: string; result_key: string };
export type VersionDoc = {
  study_id: string;
  version: number;
  previous_digest?: string | null;
  name?: string | null;
  goal: string;
  starts_at?: string | null;
  members: Member[];
  nodes: { node: string; encryption_key: string; datasets: string[] }[];
  output_rules: OutputRules;
  result_recipients: string;
  ends_at: string;
  proposer: string;
  signature?: unknown;
};
export type DraftDoc = DraftBody & { signature?: unknown };
// The title a node gives a dataset in the list of nodes, when the list has it.
export type TitleOf = (node: string, dataset: string) => string | undefined;
// The digest of the key each node has in the list of nodes today, to compare with the one signed.
export type ListedKeys = Record<string, string | undefined>;

export class UnreadField extends Error {}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function personName(person: Person): string {
  const name = tokenClaims(person.binding_token).name;
  return typeof name === 'string' && name.trim() ? `${name.trim()} (${person.ls_aai_id})` : person.ls_aai_id;
}

export function leaveWords(rules: OutputRules): string {
  const size = `${Math.round(rules.max_bytes / 1_048_576)} MB`;
  if (rules.aggregates_only) {
    return `Only counts and summaries may leave a node, each from at least ${rules.min_count} people, as ${names(rules.types)}, up to ${size}. Single records may not.`;
  }
  return `Files of these types may leave a node: ${names(rules.types)}, up to ${size}. Each count in them has to come from at least ${rules.min_count} people.`;
}

function dataWords(nodes: { node: string; datasets: string[] }[], titleOf: TitleOf): string {
  if (nodes.length === 0) return 'The study asks no node to take part yet.';
  const total = nodes.reduce((sum, n) => sum + n.datasets.length, 0);
  const each = nodes.map((n) => `${names(n.datasets.map((id) => { const title = titleOf(n.node, id); return title ? `${title} (${id})` : id; }))} from ${n.node}`);
  return `The study asks ${names(nodes.map((n) => n.node))} to take part, with ${count(total, 'dataset', 'datasets')}: ${each.join('; ')}.`;
}

// Each node is named by the digest of its key, so that is said only once it is the key listed today.
function keyWords(nodes: { node: string; encryption_key: string }[], listed: ListedKeys): string {
  const other = nodes.filter((n) => listed[n.node] !== n.encryption_key).map((n) => n.node);
  if (!other.length) return 'Each node is named with the key it has in the list of nodes.';
  return other.map((node) => (listed[node] ? `${node} has another key in the list of nodes today.` : `${node} is not in the list of nodes today.`)).join(' ');
}

export const RECIPIENTS: Record<string, string> = {
  submitter: 'Results go only to whoever sent the run.',
  all_members: 'Everyone in it gets the results.',
};

// The fields inside the document count too: one no point reads stops the words as well.
type Inner = Record<string, string[]>;
const DRAFT_INNER: Inner = { nodes: ['node', 'datasets'], proposer: ['ls_aai_id', 'signing_key', 'result_key', 'binding_token'] };
const VERSION_INNER: Inner = {
  nodes: ['node', 'encryption_key', 'datasets'],
  members: ['member', 'ls_aai_id', 'signing_key', 'result_key', 'binding_token'],
  output_rules: ['aggregates_only', 'min_count', 'types', 'max_bytes'],
};

function innerUnread(doc: object, inner: Inner): string[] {
  return Object.entries(inner).flatMap(([field, known]) => {
    const value = (doc as Record<string, unknown>)[field];
    const items = Array.isArray(value) ? value : value && typeof value === 'object' ? [value] : [];
    const keys = new Set(items.flatMap((item) => (item && typeof item === 'object' ? Object.keys(item) : [])));
    return [...keys].filter((key) => !known.includes(key)).map((key) => `${field}.${key}`);
  });
}

export const unknownText = (what: string) => `This document has ${what}, which BioChef does not know how to show, so it cannot be signed or trusted here.`;

function checked(doc: object, words: Words, inner: Inner): Words {
  const read = new Set([...words.titleFields, ...words.points.flatMap((p) => p.fields), 'signature']);
  const unread = [...Object.keys(doc).filter((key) => !read.has(key)), ...innerUnread(doc, inner)];
  if (unread.length) throw new UnreadField(unknownText(unread.join(', ')));
  return words;
}

export function draftWords(draft: DraftDoc, titleOf: TitleOf = () => undefined): Words {
  const signer = draft.proposer ? personName(draft.proposer) : 'you';
  return checked(draft, {
    title: `The draft of ${draft.name ?? 'a study without a name'}.`,
    titleFields: ['name'],
    points: [
      { text: draft.goal, fields: ['goal'] },
      { text: dataWords(draft.nodes, titleOf), fields: ['nodes'] },
      ...(draft.starts_at ? [{ text: `It starts on ${longDay(draft.starts_at)}. That day is only to be read: nothing runs until each node accepts the study.`, fields: ['starts_at'] }] : []),
      { text: `Signed by ${signer} on ${longDay(draft.created_at)}, with the key kept in ${draft.proposer ? 'their' : 'this'} browser.`, fields: ['proposer', 'created_at'] },
      { text: 'It is a draft, and it does not go to the nodes. Version 1, which everyone in the study signs, says who is in it, what may leave each node and when it ends.', fields: ['schema'] },
      { text: 'No workflow is in the study yet. Each one added later needs each node’s approval.', fields: [] },
    ],
  }, DRAFT_INNER);
}

export function versionWords(version: VersionDoc, listed: ListedKeys, titleOf: TitleOf = () => undefined): Words {
  const recipients = RECIPIENTS[version.result_recipients];
  if (!recipients) throw new UnreadField(unknownText(`results going to “${version.result_recipients}”`));
  const runs = version.members.filter((m): m is Member & Person => typeof m.ls_aai_id === 'string' && typeof m.binding_token === 'string');
  const only = version.members.filter((m) => !runs.includes(m as Member & Person));
  const proposer = runs.find((m) => m.member === version.proposer);
  const dates = version.starts_at ? `It runs from ${longDay(version.starts_at)} until the end of ${longDay(version.ends_at)}, in UTC.` : `It runs until the end of ${longDay(version.ends_at)}, in UTC.`;
  const people = [
    `${names(runs.map(personName))} can run workflows.`,
    `${proposer ? personName(proposer) : version.proposer} created the study.`,
    ...only.map((m) => `${m.member} is in it and runs nothing.`),
    recipients,
  ];
  return checked(version, {
    title: `Version ${version.version} of ${version.name ?? version.goal}.`,
    titleFields: ['version', 'name'],
    points: [
      { text: version.goal, fields: ['goal'] },
      { text: `${dataWords(version.nodes, titleOf)} ${keyWords(version.nodes, listed)}`, fields: ['nodes'] },
      { text: leaveWords(version.output_rules), fields: ['output_rules'] },
      { text: people.join(' '), fields: ['members', 'proposer', 'result_recipients'] },
      { text: dates, fields: ['starts_at', 'ends_at'] },
      {
        text: version.previous_digest
          ? `It comes after version ${version.version - 1}, ${version.previous_digest}, of the study ${version.study_id}. Everyone in it signs it, and until a node accepts it, what that node accepted before holds there.`
          : `It is the first version of the study ${version.study_id}. Nothing runs until everyone in it signs and each node accepts it.`,
        fields: ['study_id', 'previous_digest'],
      },
    ],
  }, VERSION_INNER);
}

// What version 1 will say beyond the draft. It is kept in this browser and signed later.
export function planWords(plan: StudyPlan): string[] {
  return [
    `It ends at the end of ${longDay(plan.ends_at)}, in UTC.`,
    leaveWords(plan.output_rules),
    plan.emails.length
      ? `You invite ${names(plan.emails)}. They go in once they accept and you confirm them.`
      : 'Only you so far. The people you invite go in once you confirm them.',
  ];
}
