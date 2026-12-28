import { describe, expect, it } from 'vitest';
import {
  cleanName,
  datesProblem,
  draftBody,
  emailProblem,
  emptyForm,
  formFrom,
  gone,
  goneText,
  nameProblem,
  outputRules,
  stepProblems,
  studyPlan,
} from './studyDraft';
import type { StudyForm } from './studyDraft';

const NOW = new Date('2026-12-28T10:00:00Z');
const NODES = [
  { node: 'node-a', datasets: [{ id: 'a-reads' }, { id: 'a-variants' }] },
  { node: 'node-b', datasets: [{ id: 'b-reads' }] },
];
const form = (change: Partial<StudyForm> = {}): StudyForm => ({
  ...emptyForm(),
  name: 'Read counts',
  goal: 'Count the reads of two nodes.',
  starts: '2027-01-01',
  ends: '2027-06-30',
  data: { 'node-b': ['b-reads'], 'node-a': ['a-variants', 'a-reads'] },
  ...change,
});

describe('the name', () => {
  it('loses the invisible characters the registry refuses, as it is pasted', () => {
    expect(cleanName('Read\u200b counts\u202e\n')).toBe('Read counts');
    expect(nameProblem('Read\u200b counts')).toBeNull();
    expect(draftBody(form({ name: ' Read\u200b counts ' }), NODES, undefined, NOW).name).toBe('Read counts');
  });

  it('is needed, and only spaces is no name', () => {
    expect(nameProblem('   ')).toBe('Give the study a name.');
    expect(nameProblem('\u200b')).toBe('Give the study a name.');
    expect(stepProblems(form({ name: '  ' }), NODES, NOW)[0]).toBe('Give the study a name.');
  });

  it('has up to 200 characters', () => {
    expect(nameProblem('x'.repeat(200))).toBeNull();
    expect(nameProblem('x'.repeat(201))).toBe('The name has 201 characters. It can have 200.');
  });

  it('comes with what the study is for, up to 4000 characters', () => {
    expect(stepProblems(form({ goal: ' ' }), NODES, NOW)[0]).toBe('Say what the study is for.');
    expect(stepProblems(form({ goal: 'x'.repeat(4001) }), NODES, NOW)[0]).toBe('This has 4001 characters. It can have 4000.');
  });
});

describe('the dates', () => {
  it('end at the end of the day, in UTC, and start at its beginning', () => {
    const body = draftBody(form(), NODES, undefined, NOW);
    expect(body.starts_at).toBe('2027-01-01T00:00:00Z');
    expect(studyPlan(form()).ends_at).toBe('2027-06-30T23:59:59Z');
  });

  it('refuse an end that has passed, and take today', () => {
    expect(datesProblem({ starts: '', ends: '2026-12-27' }, NOW)).toBe('That end day has passed. Choose today or a later day.');
    expect(datesProblem({ starts: '', ends: '2026-12-28' }, NOW)).toBeNull();
  });

  it('refuse an end before the start, and no end', () => {
    expect(datesProblem({ starts: '2027-07-01', ends: '2027-06-30' }, NOW)).toBe('The study ends before it starts.');
    expect(datesProblem({ starts: '', ends: '' }, NOW)).toBe('Choose the day the study ends.');
  });

  it('leave out the start when there is none', () => {
    expect(draftBody(form({ starts: '' }), NODES, undefined, NOW)).not.toHaveProperty('starts_at');
  });
});

describe('the data', () => {
  it('needs at least one dataset', () => {
    expect(stepProblems(form({ data: {} }), NODES, NOW)[1]).toBe('Pick at least one dataset.');
    expect(stepProblems(form({ data: { 'node-a': [] } }), NODES, NOW)[1]).toBe('Pick at least one dataset.');
  });

  it('goes in the order of the list of nodes, without the nodes that have none', () => {
    expect(draftBody(form({ data: { 'node-b': ['b-reads'], 'node-a': ['a-variants', 'a-reads'] } }), NODES, undefined, NOW).nodes).toEqual([
      { node: 'node-a', datasets: ['a-reads', 'a-variants'] },
      { node: 'node-b', datasets: ['b-reads'] },
    ]);
    expect(draftBody(form({ data: { 'node-a': [], 'node-b': ['b-reads'] } }), NODES, undefined, NOW).nodes).toEqual([{ node: 'node-b', datasets: ['b-reads'] }]);
  });

  it('says which node or dataset left the list of nodes', () => {
    const left = [NODES[0]];
    expect(gone(form(), left)).toEqual([{ node: 'node-b', datasets: ['b-reads'] }]);
    expect(goneText(gone(form(), left), left)).toBe('node-b is no longer in the list of nodes.');
    expect(stepProblems(form(), left, NOW)[1]).toBe('Take out the data that is gone, or pick other data.');
    const fewer = [{ node: 'node-a', datasets: [{ id: 'a-reads' }] }];
    expect(goneText(gone(form(), fewer), fewer)).toBe('node-b is no longer in the list of nodes. node-a no longer publishes a-variants.');
  });

  it('is what was picked while the list of nodes is not there', () => {
    expect(draftBody(form({ data: { 'node-b': ['b-reads'], 'node-a': [] } }), null, undefined, NOW).nodes).toEqual([{ node: 'node-b', datasets: ['b-reads'] }]);
  });
});

describe('what may leave', () => {
  it('is counts and summaries unless the person chooses files', () => {
    expect(outputRules(emptyForm())).toEqual({ aggregates_only: true, min_count: 10, types: ['TEXT', 'NUM', 'LIST', 'JSON'], max_bytes: 10485760 });
  });

  it('with files, is the types chosen, and not only aggregates', () => {
    expect(outputRules({ leaves: 'files', minCount: 10, types: ['VCF', 'TEXT'] })).toEqual({ aggregates_only: false, min_count: 10, types: ['VCF', 'TEXT'], max_bytes: 10485760 });
    expect(stepProblems(form({ leaves: 'files', types: [] }), NODES, NOW)[2]).toBe('Choose at least one type of file.');
  });

  it('can count from more people, never fewer than 10', () => {
    expect(outputRules({ leaves: 'counts', minCount: 25, types: [] }).min_count).toBe(25);
    expect(stepProblems(form({ minCount: 9 }), NODES, NOW)[2]).toMatch(/never below 10/);
    expect(stepProblems(form({ minCount: Number.NaN }), NODES, NOW)[2]).toMatch(/never below 10/);
    expect(stepProblems(form({ minCount: 10 }), NODES, NOW)[2]).toBeNull();
  });
});

describe('the people', () => {
  it('are whole addresses, once each', () => {
    expect(emailProblem('ana@lab.example', [])).toBeNull();
    expect(emailProblem('ana', [])).toBe('Write a whole email address, like name@institution.org.');
    expect(emailProblem('a, b@lab.example', [])).toBe('Write a whole email address, like name@institution.org.');
    expect(emailProblem('Ana@lab.example', ['ana@lab.example'])).toBe('They are in the list already.');
  });
});

describe('the draft', () => {
  it('has only the fields the registry takes, and the time without milliseconds', () => {
    const proposer = { ls_aai_id: 'a@example.org', signing_key: { kty: 'EC' as const, crv: 'P-256' as const, x: 'x', y: 'y' }, result_key: 'age1', binding_token: 't' };
    const body = draftBody(form(), NODES, proposer, new Date('2026-12-28T10:00:00.123Z'));
    expect(Object.keys(body).sort()).toEqual(['created_at', 'goal', 'name', 'nodes', 'proposer', 'schema', 'starts_at']);
    expect(body.created_at).toBe('2026-12-28T10:00:00Z');
    expect(body.schema).toBe('biochef.study-draft.v1');
  });

  it('starts over with the values of a signed one and what was kept beside it', () => {
    const plan = studyPlan(form({ leaves: 'files', types: ['VCF'], minCount: 20, emails: ['b@lab.example'] }));
    const again = formFrom(draftBody(form(), NODES, undefined, NOW), plan);
    expect(again).toEqual(form({ leaves: 'files', types: ['VCF'], minCount: 20, emails: ['b@lab.example'], data: { 'node-a': ['a-reads', 'a-variants'], 'node-b': ['b-reads'] } }));
    expect(formFrom(draftBody(form(), NODES, undefined, NOW), null).ends).toBe('');
  });
});
