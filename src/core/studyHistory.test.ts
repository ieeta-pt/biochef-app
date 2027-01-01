import { describe, expect, it } from 'vitest';
import { inWeeks } from './studyHistory';
import type { Happened } from './studyHistory';

const at = (when: string): Happened => ({ id: when, at: when, kind: 'version', text: when });
const read = (whens: string[], now: string) => inWeeks(whens.map(at), new Date(now)).map((w) => [w.label, w.count, ...w.days.map((d) => d.label)]);

describe('the weeks of a history', () => {
  it('go from Monday to Sunday, the newest first, with the days that have something', () => {
    expect(read(['2026-12-17T10:00:00Z', '2026-12-17T09:00:00Z', '2026-12-14T00:00:00Z', '2026-12-13T23:59:59Z', '2026-12-07T10:00:00Z', '2026-12-06T10:00:00Z'], '2026-12-17T12:00:00Z')).toEqual([
      ['This week', 3, '17 December', '14 December'],
      ['Last week', 2, '13 December', '7 December'],
      ['30 November to 6 December', 1, '6 December'],
    ]);
  });

  it('say the year when it is not this one', () => {
    expect(read(['2027-01-08T10:00:00Z', '2027-01-03T10:00:00Z', '2026-12-28T10:00:00Z', '2026-12-22T10:00:00Z', '2025-12-29T10:00:00Z'], '2027-01-20T12:00:00Z')).toEqual([
      ['4 to 10 January', 1, '8 January'],
      ['28 December to 3 January', 2, '3 January', '28 December 2026'],
      ['21 to 27 December 2026', 1, '22 December 2026'],
      ['29 December to 4 January 2026', 1, '29 December 2025'],
    ]);
  });
});
