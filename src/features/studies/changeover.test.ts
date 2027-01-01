import { describe, expect, it } from 'vitest';
import { versionCells } from '../../core/approvals';
import { cellsNow, heldBefore, heldFor, holdsUntil, newestOf } from '../../core/changeover';
import type { InVersions } from '../../core/changeover';
import { twoVersions, V, versionAfter } from './fixtures';

const NOW = new Date('2027-01-10T12:00:00Z');
const read = async (by: Parameters<typeof twoVersions>[0], more: Parameters<typeof twoVersions>[1] = {}, now = NOW) => {
  const made = await twoVersions(by, more);
  const study = made.view as unknown as InVersions;
  const listed = { nodes: made.list.list.nodes, expired: false };
  const newest = study.versions[1];
  const held = await heldBefore(study, await versionCells(newest, listed), listed, now);
  return { made, study, listed, newest, held };
};

describe('a study whose nodes are not all on the same version', () => {
  it('holds the version before in a node until it approves the newest, also after it refuses it', async () => {
    const { held } = await read({ a: { two: 'approved' }, b: {}, c: { two: 'refused' }, d: { one: 'withdrawn' }, e: { one: 'pending' }, f: { one: 'refused' } });
    expect([...held]).toEqual([['b', 1], ['c', 1]]);
  });

  it('stops at the last version the node decided about, and does not go back past one it took back', async () => {
    const { made, study, listed } = await read({ a: { two: 'withdrawn' }, b: { two: 'approved' }, c: {} });
    const third = await versionAfter(made.two);
    const three = { ...study, versions: [...study.versions, third] } as unknown as InVersions;
    expect([...(await heldBefore(three, await versionCells(third, listed), listed, NOW))]).toEqual([['b', 2], ['c', 1]]);
  });

  it('holds nothing where the version before is over, by its date or by an end signed for it', async () => {
    const past = await read({ a: {} }, { ends: '2027-01-08T00:00:00Z', change: { ends_at: '2027-09-30T23:59:59Z' } });
    expect([...past.held]).toEqual([]);
    const { study, listed, newest } = await read({ a: {} });
    const cells = await versionCells(newest, listed);
    study.versions[0].end = { ends_at: '2027-01-09T00:00:00Z' };
    expect([...(await heldBefore(study, cells, listed, NOW))]).toEqual([]);
    study.versions[0].end = { ends_at: '2027-02-09T00:00:00Z' };
    expect([...(await heldBefore(study, cells, listed, NOW))]).toEqual([['a', 1]]);
  });

  it('takes runs with a version until its date, or the first end signed for it or for a later one', async () => {
    const { study } = await read({ a: {} }, { change: { ends_at: '2027-09-30T23:59:59Z' } });
    expect([1, 2].map((n) => holdsUntil(study, n))).toEqual([V.version.ends_at, '2027-09-30T23:59:59Z']);
    expect(holdsUntil({ ...study, end: { ends_at: '2027-03-01T00:00:00Z' } }, 1)).toBe('2027-03-01T00:00:00Z');
    study.versions[0].end = { ends_at: '2027-02-01T00:00:00Z' };
    expect([1, 2].map((n) => holdsUntil(study, n))).toEqual(['2027-02-01T00:00:00Z', '2027-09-30T23:59:59Z']);
    study.versions[1].end = { ends_at: '2027-01-20T00:00:00Z' };
    expect([1, 2].map((n) => holdsUntil(study, n))).toEqual(['2027-01-20T00:00:00Z', '2027-01-20T00:00:00Z']);
  });

  it('runs a workflow with the version before only where that one holds and the workflow was approved in it', async () => {
    const { made, study, listed, newest, held } = await read({ a: { two: 'approved', inTwo: 'approved' }, b: {}, c: { inOne: 'pending' }, d: { two: 'approved' } });
    const { cells, digest } = await cellsNow(study.workflows[1], newest, study, held, listed);
    expect(digest).toBe(made.own);
    expect(cells.map((c) => [c.node, c.state, c.on])).toEqual([['a', 'approved', undefined], ['b', 'approved', 1], ['c', 'pending', undefined], ['d', 'pending', undefined]]);
    // One that no node was asked about again still runs where the version before holds.
    const quiet = await read({ a: { two: 'approved' }, b: {} }, { asked: false });
    const now = await cellsNow(quiet.study.workflows[1], quiet.newest, quiet.study, quiet.held, quiet.listed);
    expect(now.cells.map((c) => [c.state, c.on])).toEqual([['not sent', undefined], ['approved', 1]]);
  });

  it('holds for whoever is in both versions with the same keys, and not for someone who joined since', async () => {
    const [a, b] = V.version.members;
    const { study, held } = await read({ x: {} }, { change: { members: [a, { ...b, result_key: 'age1new' }, { ...b, member: 'm-03', ls_aai_id: 'c@example.org' }] } });
    const who = (sub: string | undefined) => [...heldFor(sub, study.versions, held)];
    expect(who('a@example.org')).toEqual([['x', 1]]);
    expect(who('b@example.org')).toEqual([]);
    expect(who('c@example.org')).toEqual([]);
    expect(who(undefined)).toEqual([]);
  });

  it('has the newest version whatever the order they come in', () => {
    expect(newestOf([{ version: 2 }, { version: 3 }, { version: 1 }])).toEqual({ version: 3 });
    expect(newestOf([])).toBeUndefined();
  });
});
