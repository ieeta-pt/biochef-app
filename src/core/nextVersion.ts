import { canonical } from './signed';
import { names, shortDay } from './studyNews';
import { memberOf, sameKeys, VersionProblem } from './studyVersion';
import type { Keys, NodeKeys } from './studyVersion';
import { leaveWords, RECIPIENTS, unknownText, UnreadField } from './studyWords';
import type { TitleOf, VersionDoc } from './studyWords';

// A version of a study after the first. It is the one before it, with who was confirmed since, who
// goes out, the end, and the data. Everything else stays as every member signed it.
type Member = VersionDoc['members'][number];
type NodeData = { node: string; datasets: string[] };

const isRunner = (m: Member): m is Member & Keys => m.signing_key !== undefined && m.ls_aai_id !== undefined;
const keysOf = (m: Keys) => ({ signingKey: m.signing_key, resultKey: m.result_key });
const numberIn = (member: string) => Number(/^m-(\d+)$/.exec(member)?.[1] ?? 0);

// What whoever created the study changes in it, besides who was confirmed since: the member names that
// go out, the day it ends, and the datasets of each node. Null is as it is.
export type Edits = { out: string[]; ends: string | null; data: Record<string, string[]> | null };
export const noEdits = (): Edits => ({ out: [], ends: null, data: null });

export function nextBody({ before, digest, used, people, out, endsAt, data, keys }: {
  before: VersionDoc;
  // The digest of the version before, worked out here.
  digest: string;
  // The member names of every version so far: one is never given to somebody else.
  used: string[];
  // Whoever was confirmed since: someone new, or someone in it already who has new keys.
  people: Keys[];
  // The member names that go out.
  out: string[];
  endsAt: string;
  data: NodeData[];
  keys: NodeKeys;
}): VersionDoc {
  const missing = data.filter((n) => !keys[n.node]).map((n) => n.node);
  if (missing.length) throw new VersionProblem(`${names(missing)} ${missing.length === 1 ? 'is' : 'are'} not in the list of nodes, so version ${before.version + 1} cannot have ${missing.length === 1 ? 'it' : 'them'}.`);
  if (!data.length) throw new VersionProblem('A study needs at least one node with data.');
  if (out.includes(before.proposer)) throw new VersionProblem('Whoever created the study stays in it.');
  const stay = before.members
    .filter((m) => !out.includes(m.member))
    .map((m) => {
      const now = isRunner(m) ? people.find((p) => p.ls_aai_id === m.ls_aai_id) : undefined;
      return now && !sameKeys(now, keysOf(m as Keys)) ? memberOf(m.member, now) : m;
    });
  let last = Math.max(0, ...used.map(numberIn), ...before.members.map((m) => numberIn(m.member)));
  const join = people
    .filter((p) => !before.members.some((m) => m.ls_aai_id === p.ls_aai_id))
    .map((p) => memberOf(`m-${String((last += 1)).padStart(2, '0')}`, p));
  const { signature: _signature, ...rest } = before;
  return {
    ...rest,
    version: before.version + 1,
    previous_digest: digest,
    members: [...stay, ...join],
    nodes: data.map((n) => ({ node: n.node, encryption_key: keys[n.node]!, datasets: [...n.datasets] })),
    ends_at: endsAt,
  };
}

// One thing that is not the same in two versions, said in a title and a line under it, and the field
// of the document it comes from.
export type Change = { field: string; title: string; text: string };
type Said = Omit<Change, 'field'>;

const same = (a: unknown, b: unknown) => {
  const [x, y] = [canonical({ value: a ?? null }), canonical({ value: b ?? null })];
  return x.length === y.length && x.every((byte, at) => byte === y[at]);
};
const day = (at: string | null | undefined) => (at ? `on ${shortDay(at)}` : 'with no day');

// The same person with the other role: only the result key says so, because one side has no LS Login ID.
const roleOnly = (was: Member, now: Member) => isRunner(was) !== isRunner(now) && was.result_key === now.result_key;

function membersChanged(before: VersionDoc, after: VersionDoc, nameOf: (m: Member) => string): Said[] {
  const role = (m: Member) => (isRunner(m) ? 'Runs workflows' : 'Gets results');
  const joins: Said[] = [];
  const stays: Said[] = [];
  for (const m of after.members) {
    const was = before.members.find((b) => b.member === m.member);
    if (!was || was.ls_aai_id !== m.ls_aai_id) {
      // Someone who goes from running workflows to only getting results loses their LS Login ID in it.
      if (was && roleOnly(was, m)) stays.push({ title: `${nameOf(isRunner(m) ? m : was)} ${isRunner(m) ? 'runs workflows now' : 'only gets results now'}`, text: `Before: ${role(was).toLowerCase()}` });
      else joins.push({ title: `${nameOf(m)} joins`, text: role(m) });
    } else if (was.result_key !== m.result_key || !same(was.signing_key, m.signing_key)) {
      stays.push({ title: `${nameOf(m)} has new keys`, text: 'The nodes take what they sign with these, and nothing signed with the ones before.' });
    } else if (was.binding_token !== m.binding_token) {
      stays.push({ title: `${nameOf(m)} signed in again for the same keys`, text: 'LS Login says again that the keys are theirs.' });
    } else if (!same(was, m)) throw new UnreadField(unknownText(`something else about ${nameOf(m)}`));
  }
  const stillIn = (m: Member) => after.members.some((a) => a.member === m.member && (a.ls_aai_id === m.ls_aai_id || roleOnly(m, a)));
  const leaves = before.members.filter((m) => !stillIn(m)).map((m): Said => ({
    title: `${nameOf(m)} goes out`,
    text: `A node that has version ${after.version} takes nothing more from them, and sends them no result.`,
  }));
  return [...joins, ...leaves, ...stays];
}

function nodesChanged(before: VersionDoc, after: VersionDoc, titleOf: TitleOf): Said[] {
  const called = (node: string, ids: string[]) => names(ids.map((id) => titleOf(node, id) ?? id));
  return [
    ...after.nodes.flatMap((n): Said[] => {
      const was = before.nodes.find((b) => b.node === n.node);
      if (!was) return [{ title: `${n.node} is asked to take part`, text: n.datasets.length ? `With ${called(n.node, n.datasets)}` : 'With no data' }];
      const added = n.datasets.filter((id) => !was.datasets.includes(id));
      const gone = was.datasets.filter((id) => !n.datasets.includes(id));
      const said = [...(added.length ? [`Added ${called(n.node, added)}.`] : []), ...(gone.length ? [`Taken out ${called(n.node, gone)}.`] : [])];
      return [
        ...(said.length ? [{ title: `The data of ${n.node} changes`, text: said.join(' ') }] : []),
        ...(was.encryption_key !== n.encryption_key ? [{ title: `${n.node} has a new key`, text: 'What you send there is closed with the one it has in the list of nodes.' }] : []),
        ...(same({ ...was, datasets: [], encryption_key: '' }, { ...n, datasets: [], encryption_key: '' }) ? [] : (() => { throw new UnreadField(unknownText(`something else about ${n.node}`)); })()),
      ];
    }),
    ...before.nodes.filter((b) => !after.nodes.some((n) => n.node === b.node)).map((b): Said => ({ title: `${b.node} is not in it any more`, text: 'Nothing new goes there from the editor. What it approved before holds there until it ends.' })),
  ];
}

// Everything a version changes from the one before, for whoever signs it. A field that differs and
// that nothing here reads stops it, so that nothing is signed without being said.
export function versionChanges(before: VersionDoc, after: VersionDoc, nameOf: (m: Member) => string, titleOf: TitleOf = () => undefined): Change[] {
  // The one before may have been written with a field this page does not know.
  const read: Record<string, () => Said[]> = {
    study_id: () => { throw new VersionProblem('The two versions are of different studies.'); },
    proposer: () => { throw new VersionProblem('It says that someone else created the study.'); },
    members: () => membersChanged(before, after, nameOf),
    ends_at: () => [{ title: `The study ends ${day(after.ends_at)}`, text: `Before, ${day(before.ends_at)}` }],
    starts_at: () => [{ title: `The study starts ${day(after.starts_at)}`, text: `Before, ${day(before.starts_at)}` }],
    nodes: () => nodesChanged(before, after, titleOf),
    name: () => [{ title: `The study is called “${after.name ?? after.goal}”`, text: `Before, “${before.name ?? before.goal}”` }],
    goal: () => [{ title: `It is for “${after.goal}”`, text: `Before, “${before.goal}”` }],
    output_rules: () => [{ title: 'What may leave each node changes', text: `${leaveWords(after.output_rules)} Before: ${leaveWords(before.output_rules)}` }],
    result_recipients: () => [{ title: 'Who gets the results changes', text: `${RECIPIENTS[after.result_recipients] ?? after.result_recipients} Before: ${RECIPIENTS[before.result_recipients] ?? before.result_recipients}` }],
    // Every version has its own.
    version: () => [],
    previous_digest: () => [],
    signature: () => [],
  };
  const [was, now] = [before, after] as unknown as Record<string, unknown>[];
  const fields = [...new Set([...Object.keys(read), ...Object.keys(was), ...Object.keys(now)])];
  return fields.flatMap((field) => {
    if (same(was[field], now[field])) return [];
    if (!read[field]) throw new UnreadField(unknownText(field));
    return read[field]().map((said) => ({ field, ...said }));
  });
}
