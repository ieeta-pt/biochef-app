import { describe, expect, it } from 'vitest';
import { approvedText, beforeRun, datasetsFor, inputsOf, nodeReason, notChecked, sendText, stops } from './beforeRun';
import type { Chosen, RunFacts } from './beforeRun';
import type { Canvas, Rules } from './workflow/types';

const chosen = (node: string, change: Partial<Chosen> = {}): Chosen => ({ node, input: 'in-1', inputName: 'Variants', dataset: `${node}-variants`, title: `Variants of ${node}`, type: 'VCF', references: ['GRCh38'], accepts: ['VCF'], ...change });
const facts = (change: Partial<RunFacts> = {}): RunFacts => ({
  tools: [{ name: 'View (BCFtools)', listed: true }, { name: 'Query (BCFtools)', listed: true }],
  held: { text: null, all: false },
  datasets: [chosen('Node A'), chosen('Node C')],
  endsAt: '2027-06-30T23:59:59Z',
  version: 1,
  keys: 'same',
  joins: true,
  minCount: 10,
  now: new Date('2027-01-10T12:00:00Z'),
  ...change,
});
const marks = (change: Partial<RunFacts> = {}) => beforeRun(facts(change)).map((c) => [c.mark, c.text]);

describe('what is checked before a run', () => {
  it('passes every line it can check, and leaves the counts to the nodes', () => {
    expect(marks()).toEqual([
      ['ok', 'View (BCFtools) and Query (BCFtools) are in the signed catalogue.'],
      ['ok', 'What it gives may leave each node, as the study’s rules allow.'],
      ['ok', 'The data of each node is of a type its input takes.'],
      ['ok', 'The study is open until 30 Jun 2027.'],
      ['ok', 'The keys in this browser are the ones the study has for you.'],
      ['ok', 'The data of every node uses GRCh38.'],
      ['wait', notChecked(10)],
    ]);
    expect(notChecked(10)).toBe('Not checked yet. Each count must come from at least 10 people. Each node checks this when it runs, because it needs the data.');
    expect(stops(beforeRun(facts()))).toBe(false);
  });

  it('stops on a tool that is not in the signed catalogue with that build, and on a catalogue that did not answer', () => {
    const missing = beforeRun(facts({ tools: [{ name: 'View (BCFtools)', listed: true }, { name: 'biochef-plugins-bcftools.query', listed: false }] }))[0];
    expect(missing).toEqual({ mark: 'no', text: 'biochef-plugins-bcftools.query is not in the signed catalogue with this build, so no node would run it.' });
    const silent = beforeRun(facts({ tools: null }))[0];
    expect(silent).toEqual({ mark: 'no', text: 'The tools could not be checked, because the catalogue did not answer.', fix: { kind: 'retry' } });
  });

  it('stops when nothing may leave, and only warns when a part stays', () => {
    expect(beforeRun(facts({ held: { text: 'All of it stays.', all: true } }))[1]).toEqual({ mark: 'no', text: 'All of it stays.' });
    expect(beforeRun(facts({ held: { text: 'A part stays.', all: false } }))[1]).toEqual({ mark: 'warn', text: 'A part stays.' });
    expect(stops(beforeRun(facts({ held: { text: 'A part stays.', all: false } })))).toBe(false);
  });

  it('warns on a dataset of a type its input does not take, says when no node tells, and stops while a choice is missing', () => {
    expect(marks({ datasets: [chosen('Node A'), chosen('Node C', { type: 'BAM' })] })[2]).toEqual(['warn', 'Variants of Node C in Node C is BAM, and Variants takes VCF.']);
    expect(marks({ datasets: [chosen('Node A', { type: undefined }), chosen('Node C', { type: undefined })] })[2][0]).toBe('wait');
    expect(marks({ datasets: [] }).some(([, text]) => text.includes('type'))).toBe(false);
    const missing = beforeRun(facts({ datasets: [chosen('Node A'), { node: 'Node C', input: 'in-1', inputName: 'Variants', missing: true }] }));
    expect(missing[2]).toEqual({ mark: 'no', text: 'Choose which data of Node C goes to Variants.' });
  });

  it('stops when the study ended, or ends before the request could reach the nodes', () => {
    expect(marks({ endsAt: '2027-01-01T00:00:00Z' })[3]).toEqual(['no', 'The study ended on 1 Jan 2027, so no node takes a new run.']);
    expect(marks({ endsAt: '2027-01-10T12:05:00Z' })[3][0]).toBe('no');
    expect(marks({ endsAt: '2027-01-10T13:00:00Z' })[3][0]).toBe('ok');
  });

  it('stops when the keys of this browser are not the ones of the version, and leads to the account', () => {
    for (const keys of ['other', 'none'] as const) expect(beforeRun(facts({ keys }))[4]).toMatchObject({ mark: 'no', fix: { kind: 'account' } });
    expect(beforeRun(facts({ keys: 'not a member' }))[4]).toEqual({ mark: 'no', text: 'You are not a member of version 1 of the study, so the nodes would refuse it.' });
    expect(beforeRun(facts({ keys: 'reading' }))[4].mark).toBe('wait');
  });

  it('warns when what joins comes from other references, and offers to leave that node out', () => {
    const odd = beforeRun(facts({ datasets: [chosen('Node A'), chosen('Node B', { references: ['GRCh37'] }), chosen('Node C')] }));
    expect(odd[5]).toEqual({
      mark: 'warn',
      text: 'Node B uses GRCh37 and the others GRCh38, so the same rows sit at different places and what joins would mix them.',
      fix: { kind: 'leave out', node: 'Node B' },
    });
    // Without a block that joins, nothing is compared.
    expect(beforeRun(facts({ joins: false, datasets: [chosen('Node A'), chosen('Node B', { references: ['GRCh37'] })] })).some((c) => c.fix?.kind === 'leave out')).toBe(false);
    expect(marks({ datasets: [chosen('Node A'), chosen('Node B', { references: undefined })] })[5][0]).toBe('wait');
  });

  it('still warns about a node with other references when a third does not say which it uses', () => {
    const found = marks({ datasets: [chosen('Node A'), chosen('Node B', { references: ['GRCh37'] }), chosen('Node C', { references: undefined })] });
    expect(found.slice(5, 7)).toEqual([
      ['warn', 'Node B uses GRCh37 and Node A GRCh38, so the same rows sit at different places and what joins would mix them.'],
      ['wait', 'Node C does not say which references its data uses, so what joins may not line up.'],
    ]);
    const silent = marks({ datasets: [chosen('Node A', { references: undefined }), chosen('Node B', { references: [] })] });
    expect(silent[5]).toEqual(['wait', 'Node A and Node B do not say which references their data uses, so what joins may not line up.']);
  });
});

describe('the nodes of a run', () => {
  it('chooses only a node that approved the version and the workflow', () => {
    expect(nodeReason('approved', 'approved')).toBeNull();
    expect(nodeReason('approved', 'pending')).toBe('Needs approval');
    expect(nodeReason('approved', undefined)).toBe('Needs approval');
    expect(nodeReason('pending', 'approved')).toBe('Needs approval');
    expect(nodeReason('approved', 'withdrawn')).toBe('Approval taken back');
    expect(nodeReason('withdrawn', 'approved')).toBe('Approval taken back');
    expect(nodeReason('withdrawn', 'refused')).toBe('Refused');
    expect(nodeReason('approved', 'refused')).toBe('Refused');
    expect(nodeReason('approved', 'not verified')).toBe('Not verified');
    expect(nodeReason('not checked', 'approved')).toBe('Not verified');
  });

  it('puts first the datasets of a type the input takes', () => {
    const sorted = datasetsFor([{ id: 'bam', data_type: 'BAM' }, { id: 'none' }, { id: 'vcf', data_type: 'vcf' }], ['VCF']);
    expect(sorted.map((d) => d.id)).toEqual(['vcf', 'bam', 'none']);
  });

  it('knows what each input takes from the steps it goes to', () => {
    const canvas = {
      nodes: [
        { id: 'in-1', type: 'inputWorkflowNode', position: { x: 0, y: 0 }, data: { label: 'Variants' } },
        { id: 'in-2', type: 'inputWorkflowNode', position: { x: 0, y: 0 }, data: { label: 'Regions' } },
        { id: 'step', type: 'workflowNode', position: { x: 0, y: 0 }, data: { label: 'View (BCFtools)' } },
      ],
      edges: [
        { source: 'in-1', sourceHandle: 'out', target: 'step', targetHandle: 'in' },
        { source: 'in-2', sourceHandle: 'out', target: 'step', targetHandle: 'regions' },
      ],
    } as unknown as Canvas;
    const rules = { toolOf: () => ({ io: { inputs: [{ name: 'in', types: ['VCF', 'BCF'] }, { name: 'regions', types: ['BED'] }] } }) } as unknown as Pick<Rules, 'toolOf'>;
    expect(inputsOf(canvas, rules)).toEqual([{ id: 'in-1', accepts: ['VCF', 'BCF'] }, { id: 'in-2', accepts: ['BED'] }]);
  });

  it('says where it goes, and who approved it', () => {
    expect(sendText(['silo-a'])).toBe('Send to silo-a');
    expect(sendText(['Node A', 'Node B', 'Node C'])).toBe('Send to 3 nodes');
    expect(approvedText(4, 'Rare variants', ['Node A', 'Node C'], ['Node B'])).toBe('Version 4, approved by Node A and Node C in Rare variants. Node B hasn’t approved it yet.');
    expect(approvedText(1, 'Rare variants', [], ['Node A', 'Node B'])).toBe('Version 1, in Rare variants. Node A and Node B haven’t approved it yet.');
  });
});
