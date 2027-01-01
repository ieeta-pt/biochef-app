import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FromNode } from '../core/results';
import type { Job } from '../core/runs';

const svc = vi.hoisted(() => ({ jobs: [] as unknown[], found: new Map<string, unknown>() }));
const flow = (n: number) => ({ nodes: [{ id: `view-${n}`, type: 'workflowNode' }], edges: [] });
const shared = (digest: string, name: string, day: number) => ({ digest, study_version: 1, withdrawn: false, about: { name, canvas: null }, workflow: flow(day), added_at: `2026-12-${day}T10:00:00Z` });
vi.mock('./studies', () => ({ studies: { view: async () => ({ versions: [{ version: 1, digest: 'sha256:v' }], workflows: [shared('sha256:a', 'Counts', 10), shared('sha256:b', 'Reads', 11), shared('sha256:c', 'Counts', 12), { ...shared('sha256:c', 'Counts', 12), study_version: 2 }] }) } }));
vi.mock('./siteList', () => ({ readSiteList: async () => ({ list: { nodes: [] }, expired: false }) }));
vi.mock('./runs', () => ({ readRuns: async () => svc.jobs }));
// What a node sent is checked and opened by its own service, which has its own tests.
vi.mock('./openedResults', () => ({
  openFrom: async (from: FromNode) => svc.found.get(`${from.job.job_id}/${from.node}`),
  sentBy: async (from: FromNode) => ({ node: from.node, statement: { of: from.node }, signature: `signed by ${from.node}` }),
}));

const { ranInStudy, studyRanWords } = await import('./whatRan');

const job = (id: string, digest: string, at: string, nodes: string[]) => ({ job_id: id, workflow_digest: digest, submitted_at: at, tasks: nodes.map((node) => ({ node, state: 'partial_delivered' })) }) as unknown as Job;
const file = (text: string) => ({ files: [{ name: 'view-1-out', bytes: new TextEncoder().encode(text) }] });

beforeEach(() => {
  svc.jobs = [job('j1', 'sha256:a', '2026-12-13T10:00:00Z', ['Node A']), job('j2', 'sha256:c', '2026-12-14T10:00:00Z', ['Node A', 'Node C']), job('j3', 'sha256:b', '2026-12-15T10:00:00Z', ['Node A'])];
  svc.found = new Map<string, unknown>([['j1/Node A', file('1\n')], ['j2/Node A', file('2\n')], ['j2/Node C', file('3\n')], ['j3/Node A', file('4\n')]]);
});

describe('what ran of a workflow of a study', () => {
  it('has each version with its name, the newest first, with what each node signed and let out', async () => {
    const { runs, missing } = await ranInStudy({ id: 's1', name: 'Rare variants', digest: 'sha256:c' });
    expect(runs.map((run) => [run.version, run.workflow_digest, run.workflow, run.nodes.map((node) => [node.node, node.signature, node.files['view-1-out'].text])])).toEqual([
      [2, 'sha256:c', flow(12), [['Node A', 'signed by Node A', '2\n'], ['Node C', 'signed by Node C', '3\n']]],
      [1, 'sha256:a', flow(10), [['Node A', 'signed by Node A', '1\n']]],
    ]);
    expect(missing).toEqual([]);
    expect(runs.map(studyRanWords)).toEqual(['Version 2 in Rare variants, sent by Node A and Node C on 14 Dec.', 'Version 1 in Rare variants, sent by Node A on 13 Dec.']);
  });

  it('says what does not open here, and leaves it out', async () => {
    svc.found.set('j1/Node A', { problem: 'There are no keys in this browser.' });
    const { runs, missing } = await ranInStudy({ id: 's1', name: 'Rare variants', digest: 'sha256:c' });
    expect(runs.map((run) => run.version)).toEqual([2]);
    expect(missing).toEqual(['Version 1, Node A: There are no keys in this browser.']);
  });
});
