import { versionCells, workflowCells } from './approvals';
import type { Cell, VersionCell } from './approvals';
import type { AtNode, ListedNode } from './decisions';
import type { MemberKey, MemberSignature } from './signed';
import { sameKeys } from './studyVersion';

// A node approves one version of a study at a time. Until it approves the newest, the one it approved
// before holds there, with its workflows, its people and its end. So for a while a study can have nodes
// on one version and nodes on another.
type Listed = { nodes: ListedNode[]; expired: boolean };
type Member = { ls_aai_id?: string; signing_key?: MemberKey; result_key: string };
export type Version = {
  version: number;
  study_version: { signature?: MemberSignature; ends_at: string; nodes: { node: string; datasets: string[] }[]; members: Member[] };
  nodes: AtNode[];
  // The end whoever created the study signed for it, sooner than its date.
  end?: { ends_at: string } | null;
};
type Workflow = { digest: string; study_version: number; workflow: unknown; nodes: AtNode[]; asked_at: string | null };
export type InVersions = { versions: Version[]; workflows: Workflow[]; end?: { ends_at: string } | null };

export const newestOf = <T extends { version: number }>(versions: T[]): T | undefined => versions.reduce<T | undefined>((last, v) => (!last || v.version > last.version ? v : last), undefined);

// Until when a node that holds a version takes runs with it. An end signed for a version holds for the
// ones before it too, and the one of the study is of its newest.
export function holdsUntil({ versions, end }: InVersions, number: number): string {
  const all = versions.filter((v) => v.version >= number);
  const ends = [all.find((v) => v.version === number)!.study_version.ends_at, ...[...all.map((v) => v.end), end].flatMap((e) => (e ? [e.ends_at] : []))];
  return ends.reduce((first, at) => (Date.parse(at) < Date.parse(first) ? at : first));
}

// The version that holds in each node that has not approved the newest, or that refused it. A node that
// took back its approval has none, and neither has one whose version is over.
export async function heldBefore(view: InVersions, newest: VersionCell[], listed: Listed, now: Date): Promise<Map<string, number>> {
  const held = new Map<string, number>();
  const open = new Set(newest.filter((c) => c.state === 'pending' || c.state === 'refused').map((c) => c.node));
  for (const version of [...view.versions].sort((a, b) => b.version - a.version).slice(1)) {
    if (!open.size) break;
    const over = Date.parse(holdsUntil(view, version.version)) <= now.getTime();
    for (const cell of await versionCells(version, listed)) {
      if (!open.has(cell.node) || cell.state === 'pending' || cell.state === 'refused') continue;
      open.delete(cell.node);
      if (cell.state === 'approved' && !over) held.set(cell.node, version.version);
    }
  }
  return held;
}

// Of those, the ones that hold for this person: they are in that version, with the keys they have in
// the newest. Someone who joined since, or who made new keys, waits for each node.
export function heldFor(sub: string | undefined, versions: Version[], held: Map<string, number>): Map<string, number> {
  const me = (v: Version | undefined) => v?.study_version.members.find((m) => m.ls_aai_id !== undefined && m.ls_aai_id === sub);
  const now = me(newestOf(versions));
  return new Map(
    [...held].filter(([, number]) => {
      const then = me(versions.find((v) => v.version === number));
      return now?.signing_key && then?.signing_key && sameKeys({ signing_key: then.signing_key, result_key: then.result_key }, { signingKey: now.signing_key, resultKey: now.result_key });
    }),
  );
}

// What each node of the newest version says of a workflow now. Where a version before still holds, and
// the node approved the workflow in it, it runs there, with that version.
export async function cellsNow(stored: Workflow, version: Version, { versions, workflows }: InVersions, held: Map<string, number>, listed: Listed): Promise<{ digest: string | null; cells: Cell[] }> {
  const { digest, cells } = await workflowCells(stored, version, listed);
  const before = new Map<number, Cell[]>();
  for (const number of new Set(held.values())) {
    const then = versions.find((v) => v.version === number);
    const same = workflows.find((w) => w.study_version === number && w.digest === stored.digest);
    before.set(number, then && same ? (await workflowCells(same, then, listed)).cells : []);
  }
  return {
    digest,
    cells: cells.map((cell) => {
      const number = held.get(cell.node);
      const was = number === undefined ? undefined : before.get(number)!.find((c) => c.node === cell.node);
      return was?.state === 'approved' ? { ...was, on: number } : cell;
    }),
  };
}
