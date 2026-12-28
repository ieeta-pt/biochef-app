import type { MemberKey } from './signed';

// What the person writes in the five steps of a new study. Only what the draft carries is signed
// now. The end, what may leave and the people go into version 1, signed later.
export type StudyForm = {
  name: string;
  goal: string;
  // Days, as a date field gives them: "2027-06-30", or empty.
  starts: string;
  ends: string;
  // The datasets picked, by node.
  data: Record<string, string[]>;
  leaves: 'counts' | 'files';
  minCount: number;
  // The types chosen when files of other types may leave.
  types: string[];
  emails: string[];
};

export type OutputRules = { aggregates_only: boolean; min_count: number; types: string[]; max_bytes: number };
export type Proposer = { ls_aai_id: string; signing_key: MemberKey; result_key: string; binding_token: string };
export type DraftBody = {
  schema: 'biochef.study-draft.v1';
  name?: string;
  goal: string;
  starts_at?: string;
  nodes: { node: string; datasets: string[] }[];
  proposer?: Proposer;
  created_at: string;
};
// What the version is made from later, kept in this browser beside the study.
export type StudyPlan = { ends_at: string; output_rules: OutputRules; emails: string[] };

type ListedNode = { node: string; datasets: { id: string }[] };

export const MAX_NAME = 200;
export const MAX_GOAL = 4000;
export const MIN_COUNT = 10;
export const COUNT_TYPES = ['TEXT', 'NUM', 'LIST', 'JSON'];
export const MAX_BYTES = 10_485_760;
// The registry keeps no more than this many open invitations in a study.
export const MAX_PEOPLE = 50;
// The same plain address the registry takes.
const EMAIL = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[A-Za-z0-9-]{1,63}(\.[A-Za-z0-9-]{1,63})+$/;
// Control, format and line or paragraph separators, which the registry refuses in a name.
const HIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;

export const emptyForm = (): StudyForm => ({ name: '', goal: '', starts: '', ends: '', data: {}, leaves: 'counts', minCount: MIN_COUNT, types: [], emails: [] });

export const cleanName = (text: string) => text.replace(HIDDEN, '');

// The end lasts to the end of that day, in UTC.
export const endsAt = (day: string) => `${day}T23:59:59Z`;
export const startsAt = (day: string) => `${day}T00:00:00Z`;
const isDay = (day: string) => /^\d{4}-\d{2}-\d{2}$/.test(day) && !Number.isNaN(Date.parse(startsAt(day)));

export function nameProblem(name: string): string | null {
  const plain = cleanName(name).trim();
  if (!plain) return 'Give the study a name.';
  if ([...plain].length > MAX_NAME) return `The name has ${[...plain].length} characters. It can have ${MAX_NAME}.`;
  return null;
}

export function goalProblem(goal: string): string | null {
  if (!goal.trim()) return 'Say what the study is for.';
  if ([...goal.trim()].length > MAX_GOAL) return `This has ${[...goal.trim()].length} characters. It can have ${MAX_GOAL}.`;
  return null;
}

export function datesProblem(form: Pick<StudyForm, 'starts' | 'ends'>, now: Date): string | null {
  if (!form.ends) return 'Choose the day the study ends.';
  if (!isDay(form.ends) || (form.starts && !isDay(form.starts))) return 'Write the dates as days, like 2027-06-30.';
  if (Date.parse(endsAt(form.ends)) <= now.getTime()) return 'That end day has passed. Choose today or a later day.';
  if (form.starts && form.starts > form.ends) return 'The study ends before it starts.';
  return null;
}

export function emailProblem(email: string, emails: string[]): string | null {
  if (!EMAIL.test(email)) return 'Write a whole email address, like name@institution.org.';
  if (emails.some((other) => other.toLowerCase() === email.toLowerCase())) return 'They are in the list already.';
  if (emails.length >= MAX_PEOPLE) return `A study can have ${MAX_PEOPLE} invitations out at once.`;
  return null;
}

export const picked = (form: Pick<StudyForm, 'data'>) => Object.values(form.data).reduce((sum, ids) => sum + ids.length, 0);

// The picked nodes and datasets the list of nodes no longer has.
export function gone(form: Pick<StudyForm, 'data'>, nodes: ListedNode[]): { node: string; datasets: string[] }[] {
  return Object.entries(form.data).flatMap(([node, ids]) => {
    const listed = nodes.find((n) => n.node === node);
    const missing = ids.filter((id) => !listed?.datasets.some((d) => d.id === id));
    return ids.length && missing.length ? [{ node, datasets: listed ? missing : ids }] : [];
  });
}

export function goneText(lost: { node: string; datasets: string[] }[], nodes: ListedNode[]): string {
  return lost
    .map(({ node, datasets }) => (nodes.some((n) => n.node === node) ? `${node} no longer publishes ${datasets.join(', ')}.` : `${node} is no longer in the list of nodes.`))
    .join(' ');
}

export function outputRules(form: Pick<StudyForm, 'leaves' | 'minCount' | 'types'>): OutputRules {
  if (form.leaves === 'counts') return { aggregates_only: true, min_count: form.minCount, types: [...COUNT_TYPES], max_bytes: MAX_BYTES };
  return { aggregates_only: false, min_count: form.minCount, types: [...form.types], max_bytes: MAX_BYTES };
}

// What is missing in each of the five steps, or null. The list of nodes is what the data is checked against.
export function stepProblems(form: StudyForm, nodes: ListedNode[] | null, now: Date): (string | null)[] {
  const lost = nodes ? gone(form, nodes) : [];
  return [
    nameProblem(form.name) ?? goalProblem(form.goal) ?? datesProblem(form, now),
    picked(form) === 0 ? 'Pick at least one dataset.' : lost.length ? 'Take out the data that is gone, or pick other data.' : null,
    !Number.isInteger(form.minCount) || form.minCount < MIN_COUNT
      ? `Each count comes from at least ${MIN_COUNT} people. The number can go up, never below ${MIN_COUNT}.`
      : form.leaves === 'files' && form.types.length === 0
        ? 'Choose at least one type of file.'
        : null,
    null,
    null,
  ];
}

// The draft as it will be signed, in the order of the list of nodes. Without a proposer it is what
// the person reads before the keys exist, and without the list it has the data as it was picked.
export function draftBody(form: StudyForm, nodes: ListedNode[] | null, proposer: Proposer | undefined, createdAt: Date): DraftBody {
  const chosen = nodes
    ? nodes.flatMap((n) => {
        const ids = form.data[n.node] ?? [];
        const datasets = n.datasets.map((d) => d.id).filter((id) => ids.includes(id));
        return datasets.length ? [{ node: n.node, datasets }] : [];
      })
    : Object.entries(form.data).flatMap(([node, datasets]) => (datasets.length ? [{ node, datasets }] : []));
  const name = cleanName(form.name).trim();
  return {
    schema: 'biochef.study-draft.v1',
    ...(name && { name }),
    goal: form.goal.trim(),
    ...(form.starts && { starts_at: startsAt(form.starts) }),
    nodes: chosen,
    ...(proposer && { proposer }),
    created_at: createdAt.toISOString().replace(/\.\d{3}Z$/, 'Z'),
  };
}

export function studyPlan(form: StudyForm): StudyPlan {
  return { ends_at: endsAt(form.ends), output_rules: outputRules(form), emails: [...form.emails] };
}

// A new draft with the values of a signed one, for when it has to start over.
export function formFrom(draft: Omit<DraftBody, 'proposer'>, plan: StudyPlan | null): StudyForm {
  const rules = plan?.output_rules;
  return {
    ...emptyForm(),
    name: draft.name ?? '',
    goal: draft.goal,
    starts: draft.starts_at?.slice(0, 10) ?? '',
    ends: plan?.ends_at.slice(0, 10) ?? '',
    data: Object.fromEntries(draft.nodes.map((n) => [n.node, [...n.datasets]])),
    leaves: rules && !rules.aggregates_only ? 'files' : 'counts',
    minCount: rules?.min_count ?? MIN_COUNT,
    types: rules && !rules.aggregates_only ? [...rules.types] : [],
    emails: plan ? [...plan.emails] : [],
  };
}
