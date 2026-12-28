import { tokenClaims } from './signed';
import type { DraftBody, OutputRules, StudyPlan } from './studyDraft';
import { longDay, names } from './studyNews';

// A draft or a version of a study in plain words, read from the document that is signed and never
// from a form. Each point says which fields of the document it reads, and a field no point reads
// stops the words, so that nothing is signed without being shown.
export type Point = { text: string; fields: string[] };
export type Words = { title: string; titleFields: string[]; points: Point[] };

type Person = { ls_aai_id: string; binding_token: string };
type Member = { member: string; ls_aai_id?: string; binding_token?: string; result_key: string };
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

export class UnreadField extends Error {}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function personName(person: Person): string {
  const name = tokenClaims(person.binding_token).name;
  return typeof name === 'string' && name.trim() ? `${name.trim()} (${person.ls_aai_id})` : person.ls_aai_id;
}

export function leaveWords(rules: OutputRules): string {
  const size = `${Math.round(rules.max_bytes / 1_048_576)} MB`;
  if (rules.aggregates_only) {
    return `Only counts and summaries, each from at least ${rules.min_count} people, can leave a node, as ${names(rules.types)}, up to ${size}. Single records never leave.`;
  }
  return `Files of these types can leave a node: ${names(rules.types) || 'none chosen yet'}, up to ${size}. Each count in them comes from at least ${rules.min_count} people.`;
}

function dataWords(nodes: { node: string; datasets: string[] }[], titleOf: TitleOf): string {
  if (nodes.length === 0) return 'You do not ask any node to take part yet.';
  const total = nodes.reduce((sum, n) => sum + n.datasets.length, 0);
  const each = nodes.map((n) => `${names(n.datasets.map((id) => { const title = titleOf(n.node, id); return title ? `${title} (${id})` : id; }))} from ${n.node}`);
  return `You ask ${names(nodes.map((n) => n.node))} to take part, with ${count(total, 'dataset', 'datasets')}: ${each.join('; ')}.`;
}

function checked(doc: object, words: Words): Words {
  const read = new Set([...words.titleFields, ...words.points.flatMap((p) => p.fields), 'signature']);
  const unread = Object.keys(doc).filter((key) => !read.has(key));
  if (unread.length) throw new UnreadField(`This document has ${unread.join(', ')}, which BioChef does not know how to show, so it cannot be signed or trusted here.`);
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
  });
}

export function versionWords(version: VersionDoc, titleOf: TitleOf = () => undefined): Words {
  const runs = version.members.filter((m): m is Member & Person => typeof m.ls_aai_id === 'string' && typeof m.binding_token === 'string');
  const proposer = runs.find((m) => m.member === version.proposer);
  const recipients = version.result_recipients === 'submitter' ? 'Results go only to whoever sent the run.' : `Results go to ${version.result_recipients}.`;
  const dates = version.starts_at ? `It runs from ${longDay(version.starts_at)} until the end of ${longDay(version.ends_at)}, in UTC.` : `It runs until the end of ${longDay(version.ends_at)}, in UTC.`;
  return checked(version, {
    title: `Version ${version.version} of ${version.name ?? version.goal}.`,
    titleFields: ['version', 'name'],
    points: [
      { text: version.goal, fields: ['goal'] },
      { text: `${dataWords(version.nodes, titleOf).slice(0, -1)}. Each node is named with the key it has in the list of nodes.`, fields: ['nodes'] },
      { text: leaveWords(version.output_rules), fields: ['output_rules'] },
      {
        text: `${names(runs.map(personName))} can run workflows. ${proposer ? `${personName(proposer)} created the study.` : `${version.proposer} created the study.`} ${recipients}`,
        fields: ['members', 'proposer', 'result_recipients'],
      },
      { text: dates, fields: ['starts_at', 'ends_at'] },
      {
        text: `${version.previous_digest ? `It comes after the version ${version.previous_digest}` : 'It is the first version'} of the study ${version.study_id}. Nothing runs until everyone in it signs and each node accepts it.`,
        fields: ['study_id', 'previous_digest'],
      },
    ],
  });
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
