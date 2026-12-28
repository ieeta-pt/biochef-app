import { describe, expect, it } from 'vitest';
import { canonical, unsigned, verifyMember } from './signed';
import type { MemberKey } from './signed';
import V from './signed/vectors.json';
import { behindClock, daysBefore, END_WORDS, endBody, endedToast, endOf, endProblem, endsSoon, endsSoonWords, endWords, leaveWords, letFinish, stopMine, stopThem } from './studyEnd';

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const versionEnds = '2027-06-30T23:59:59Z';

describe('the end of a study', () => {
  it('is the document of the shared vectors, byte for byte, before it is signed', () => {
    const end = V.study_end;
    const body = endBody(end.study_id, end.version, new Date(end.ends_at), new Date(end.at));
    expect(text(canonical(body))).toBe(text(canonical(unsigned(end))));
  });

  it('checks with the key of whoever created the study, and not with the other member’s', async () => {
    expect(await verifyMember(V.draft.proposer.signing_key as MemberKey, V.study_end as never)).toBe(true);
    expect(await verifyMember(V.people.b.signing_key as MemberKey, V.study_end as never)).toBe(false);
  });

  it('writes its dates without milliseconds, as the other signed documents', () => {
    const body = endBody('sha256:x', 2, new Date('2027-01-15T18:00:00.123Z'), new Date('2027-01-15T17:00:00.999Z'));
    expect(body).toEqual({ schema: 'biochef.study-end.v1', study_id: 'sha256:x', version: 2, ends_at: '2027-01-15T18:00:00Z', at: '2027-01-15T17:00:00Z' });
  });

  it('ends now, or at the last second of the day chosen', () => {
    const now = new Date('2027-01-10T09:30:00Z');
    expect(endOf(null, now)).toBe(now);
    expect(endOf('2027-02-01', now).toISOString()).toBe('2027-02-01T23:59:59.000Z');
  });

  it('only moves to before the end it has, and not to a day that passed', () => {
    const now = new Date('2027-01-10T09:30:00Z');
    expect(endProblem(null, versionEnds, now)).toBeNull();
    expect(endProblem('2027-06-29', versionEnds, now)).toBeNull();
    expect(endProblem('2027-06-30', versionEnds, now)).toBe(END_WORDS.same);
    expect(endProblem('2027-01-10', versionEnds, now)).toBeNull();
    // An end set earlier holds from then on.
    expect(endProblem('2027-03-02', '2027-03-01T23:59:59Z', now)).toBe(END_WORDS.later);
    expect(endProblem('2027-07-01', versionEnds, now)).toBe(END_WORDS.later);
    expect(endProblem('2027-01-09', versionEnds, now)).toBe(END_WORDS.past);
    expect(endProblem('2027-13-40', versionEnds, now)).toBe(END_WORDS.noDay);
  });

  it('offers the days from today to the one before it ends, and none on its last day', () => {
    expect(daysBefore(versionEnds, new Date('2027-01-10T09:30:00Z'))).toEqual({ min: '2027-01-10', max: '2027-06-29' });
    expect(daysBefore(versionEnds, new Date('2027-06-29T09:30:00Z'))).toEqual({ min: '2027-06-29', max: '2027-06-29' });
    expect(daysBefore(versionEnds, new Date('2027-06-30T09:30:00Z'))).toBeNull();
    expect(daysBefore('2027-03-01T00:00:00Z', new Date('2027-01-10T09:30:00Z'))?.max).toBe('2027-02-28');
  });

  it('tells a clock that is behind from the registry’s words', () => {
    expect(behindClock('The end is more than five minutes in the past.')).toBe(true);
    expect(behindClock('A later end is a new version of the study.')).toBe(false);
  });

  it('says what happens now, and what happens on a later day', () => {
    expect(endWords(null)).toEqual([
      'No new run starts, yours or the other members’.',
      'The runs other members started cannot be stopped from here. Each node finishes them.',
      'The results that already left stay with whoever asked for them.',
      'This cannot be undone.',
    ]);
    expect(endWords('2027-03-01').slice(0, 2)).toEqual(['After that day no new run starts, yours or the other members’.', 'Each node finishes the runs it has by then.']);
    expect(endedToast(null)).toEqual({ title: 'The study ended', body: 'No new run starts.' });
    expect(endedToast('2027-03-01')).toEqual({ title: 'The study ends on 1 March 2027', body: 'No new run starts after that day.' });
    expect([letFinish(1), letFinish(2), stopThem(1), stopThem(2), stopMine(1), stopMine(2)]).toEqual(['Let my run finish', 'Let my 2 runs finish', 'Stop it', 'Stop them', 'Stop my run', 'Stop my 2 runs']);
  });

  it('says it ends soon three weeks before, and not before that or after it ended', () => {
    expect(endsSoon(versionEnds, new Date('2027-06-09T23:59:59Z'))).toBe(true);
    expect(endsSoon(versionEnds, new Date('2027-06-09T23:59:58Z'))).toBe(false);
    expect(endsSoon(versionEnds, new Date('2027-07-01T00:00:00Z'))).toBe(false);
    expect(endsSoon(null, new Date())).toBe(false);
    expect(endsSoonWords(versionEnds)).toBe('This study ends on 30 June.');
  });

  it('counts the results not opened, and the runs still going, when someone leaves', () => {
    expect(leaveWords(0, 0)).toEqual(['The study goes from your list, and the results you have not opened stop being here.', 'To come back you need a new invitation.']);
    expect(leaveWords(1, 0)[1]).toBe('You have not opened 1 result of it yet.');
    expect(leaveWords(3, 1).slice(1, 3)).toEqual(['You have not opened 3 results of it yet.', 'You have a run going, and its result will not be here either.']);
    expect(leaveWords(0, 2)[1]).toBe('You have 2 runs going, and their results will not be here either.');
  });
});
