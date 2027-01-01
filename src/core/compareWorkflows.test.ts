import { describe, expect, it } from 'vitest';
import type { ApprovedWorkflow } from './approvals';
import { compareWorkflows } from './compareWorkflows';
import type { ToCompare } from './compareWorkflows';

const VIEW = 'biochef-plugins-bcftools.view';
const QUERY = 'biochef-plugins-bcftools.query';
const NAMES: Record<string, string> = { [VIEW]: 'View (BCFtools)', [QUERY]: 'Query (BCFtools)' };
const build = (c: string) => `sha256:${c.repeat(64)}`;
type Made = { id: string; repo: string; built: string; on?: Record<string, string>; off?: string[] };

// Steps one after the other, with the data before the first and what comes back after the last.
function flow(steps: Made[], { edges, inputs = ['input-1'] }: { edges?: ApprovedWorkflow['edges']; inputs?: string[] } = {}): ApprovedWorkflow {
  const line = [inputs[0], ...steps.map((s) => s.id)];
  const last = steps[steps.length - 1].id;
  return {
    nodes: [
      ...inputs.map((id) => ({ id, type: 'inputWorkflowNode' })),
      ...steps.map((s) => ({ id: s.id, type: 'workflowNode', data: { repo: `${s.repo}@${s.built}`, paramValues: { ...Object.fromEntries(Object.entries(s.on ?? {}).map(([k, v]) => [k, { enabled: true, value: v }])), ...Object.fromEntries((s.off ?? []).map((k) => [k, { enabled: false, value: 'x' }])) } } })),
      { id: `output-${last}-out`, type: 'outputWorkflowNode' },
    ],
    edges: [...(edges ?? line.slice(1).map((id, i) => ({ source: line[i], sourceHandle: 'out', target: id, targetHandle: 'in' }))), { source: last, sourceHandle: 'out', target: `output-${last}-out` }],
  };
}
const side = (workflow: ApprovedWorkflow, versions: Record<string, string> = {}, drawing?: unknown): ToCompare => ({
  workflow,
  drawing,
  steps: workflow.nodes.filter((n) => n.type === 'workflowNode').map((n) => {
    const [repo, digest] = n.data!.repo!.split('@');
    return { id: n.id, repo, tool: repo, digest, parameters: [], name: NAMES[repo] ?? repo, version: versions[digest] ?? null };
  }),
});
const view = (change: Partial<Made> = {}): Made => ({ id: 'view-1', repo: VIEW, built: build('b'), on: { command: 'view', include: 'INFO/DP>=10' }, ...change });
const query = (change: Partial<Made> = {}): Made => ({ id: 'query-1', repo: QUERY, built: build('d'), on: { format: '%CHROM' }, ...change });

describe('two versions of a workflow', () => {
  it('show the builds and the values that are not the same, side by side, and that the rest is', () => {
    const versions = { [build('b')]: '1.10-bc.2', [build('c')]: '1.24-bc.1', [build('d')]: '1.24-bc.1' };
    const { parts, blocks } = compareWorkflows(side(flow([view({ off: ['threads'] }), query()]), versions), side(flow([view({ built: build('c'), on: { command: 'view', include: 'INFO/DP>=20', drop_genotypes: '' } }), query()]), versions));
    expect(parts).toEqual([
      { part: 'View (BCFtools), tool version', before: '1.10-bc.2', after: '1.24-bc.1' },
      { part: 'View (BCFtools), drop_genotypes', before: null, after: 'on' },
      { part: 'View (BCFtools), include', before: 'INFO/DP>=10', after: 'INFO/DP>=20' },
    ]);
    expect(blocks).toEqual({ before: '3 blocks, 2 connections', after: '3 blocks, 2 connections', same: true });
  });

  it('say the version the drawing gives for a build no longer in the catalogue, only for that build, and else the build', () => {
    const drawing = (repo: string) => ({ nodes: [{ id: 'view-1', data: { repo, version: '1.10-bc.2' } }] });
    const after = side(flow([view({ built: build('c') })]), { [build('c')]: '1.24-bc.1' });
    const before = (d?: unknown) => compareWorkflows(side(flow([view()]), {}, d), after).parts[0].before;
    expect(before(drawing(`${VIEW}@${build('b')}`))).toBe('1.10-bc.2');
    expect(before(drawing(`${VIEW}@${build('e')}`))).toBe('sha256:bbbbbbbbbbbb…');
    expect(before()).toBe('sha256:bbbbbbbbbbbb…');
    // A drawing that says the same version for another build does not hide that it is another.
    const same = compareWorkflows(side(flow([view()]), {}, { nodes: [{ id: 'view-1', data: { repo: `${VIEW}@${build('b')}`, version: '1.24-bc.1' } }] }), after);
    expect(same.parts).toEqual([{ part: 'View (BCFtools), tool version', before: '1.24-bc.1, sha256:bbbbbbbbbbbb…', after: '1.24-bc.1, sha256:cccccccccccc…' }]);
  });

  it('show a step put in and one taken out, with the connections that changed', () => {
    const one = side(flow([view(), query()]), { [build('b')]: '1.24-bc.1', [build('d')]: '1.24-bc.1' });
    const two = side(flow([view()]), { [build('b')]: '1.24-bc.1' });
    expect(compareWorkflows(two, one)).toEqual({
      parts: [
        { part: 'Query (BCFtools)', before: null, after: '1.24-bc.1' },
        { part: 'From View (BCFtools) to Query (BCFtools)', before: null, after: 'Connected' },
        { part: 'From Query (BCFtools) to the results', before: null, after: 'Connected' },
        { part: 'From View (BCFtools) to the results', before: 'Connected', after: null },
      ],
      blocks: { before: '2 blocks, 1 connection', after: '3 blocks, 2 connections', same: false },
    });
    expect(compareWorkflows(one, two).parts[0]).toEqual({ part: 'Query (BCFtools)', before: '1.24-bc.1', after: null });
  });

  it('take a step made again, with another id, as the same one', () => {
    const { parts, blocks } = compareWorkflows(side(flow([view(), query()])), side(flow([view({ id: 'view-9' }), query({ on: { format: '%POS' } })])));
    expect(parts).toEqual([{ part: 'Query (BCFtools), format', before: '%CHROM', after: '%POS' }]);
    expect(blocks.same).toBe(true);
  });

  it('tell two steps of the same tool apart by their place, and two connections by what they carry', () => {
    const twice = (include: string) => side(flow([view(), view({ id: 'view-2', on: { include } }), query()]));
    expect(compareWorkflows(twice('A'), twice('B')).parts).toEqual([{ part: 'View (BCFtools), step 2, include', before: 'A', after: 'B' }]);
    const data = (edges: ApprovedWorkflow['edges']) => side(flow([view()], { inputs: ['input-1', 'input-2'], edges }));
    const to = (source: string, targetHandle: string) => ({ source, sourceHandle: 'out', target: 'view-1', targetHandle });
    expect(compareWorkflows(data([to('input-1', 'in'), to('input-2', 'regions')]), data([to('input-1', 'in'), to('input-2', 'targets')])).parts).toEqual([
      { part: 'From the data 2, out, to View (BCFtools), targets', before: null, after: 'Connected' },
      { part: 'From the data 2, out, to View (BCFtools), regions', before: 'Connected', after: null },
    ]);
  });
});
