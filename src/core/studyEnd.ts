import { endsAt } from './studyDraft';
import { longDay } from './studyNews';
import { iso } from './studyVersion';

// Whoever created the study ends it before the date of its version, with the draft's key, so that
// each node can tell it was them and not the coordinator. It holds for the version it names and the
// ones before it.
export type EndDoc = { schema: 'biochef.study-end.v1'; study_id: string; version: number; ends_at: string; at: string };

export function endBody(id: string, version: number, ends: Date, at: Date): EndDoc {
  return { schema: 'biochef.study-end.v1', study_id: id, version, ends_at: iso(ends), at: iso(at) };
}

export const END_WORDS = {
  later: 'A later date is a new version of the study, that every member signs and every node accepts.',
  past: 'Choose today or a later day.',
  same: 'The study ends on that day already.',
  noDay: 'Choose the day it ends.',
  clock: 'The clock of this computer is not right, so the studies registry took the end as past. Set the date and time of the computer, and try again.',
  noKeys: 'There are no keys in this browser. Bring the copy of your keys to end the study.',
};

// "End it now" is null. A day ends at its last second, as the end of a version does.
export function endOf(day: string | null, now: Date): Date {
  return day === null ? now : new Date(endsAt(day));
}

const dayOf = (at: Date) => at.toISOString().slice(0, 10);

// Why the chosen day cannot be the end, or null. The end only moves to before the one the study has
// now, which is the version's, or an earlier one set since.
export function endProblem(day: string | null, held: string, now: Date): string | null {
  if (day === null) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(endsAt(day)))) return END_WORDS.noDay;
  if (day === dayOf(new Date(held))) return END_WORDS.same;
  if (Date.parse(endsAt(day)) > Date.parse(held)) return END_WORDS.later;
  if (Date.parse(endsAt(day)) < now.getTime()) return END_WORDS.past;
  return null;
}

// The days that can be chosen, as a date field takes them: from today to the one before the study
// ends. Null when there is none, and then it only ends now.
export function daysBefore(held: string, now: Date): { min: string; max: string } | null {
  const max = dayOf(new Date(Date.parse(`${dayOf(new Date(held))}T00:00:00Z`) - 1));
  const min = dayOf(now);
  return max < min ? null : { min, max };
}

// The registry refuses an end more than five minutes before its own clock. With "End it now" that is
// this computer's clock being behind.
export const behindClock = (text: string) => text.includes('more than five minutes in the past');

// What happens, said before anything is signed. The coordinator says nothing of the runs of the
// other members, so what is said of them is true with or without any.
export function endWords(day: string | null): string[] {
  return [
    ...(day === null
      ? ['No new run starts, yours or the other members’.', 'The runs other members started cannot be stopped from here. Each node finishes them.']
      : ['After that day no new run starts, yours or the other members’.', 'Each node finishes the runs it has by then.']),
    'The results that already left stay with whoever asked for them.',
    'This cannot be undone.',
  ];
}
// Once it is done.
export const endedToast = (day: string | null) =>
  day === null ? { title: 'The study ended', body: 'No new run starts.' } : { title: `The study ends on ${longDay(endsAt(day))}`, body: 'No new run starts after that day.' };

// "Let my run finish", "Let my 2 runs finish".
export const letFinish = (mine: number) => (mine === 1 ? 'Let my run finish' : `Let my ${mine} runs finish`);
export const stopThem = (mine: number) => (mine === 1 ? 'Stop it' : 'Stop them');
export const stopMine = (mine: number) => (mine === 1 ? 'Stop my run' : `Stop my ${mine} runs`);

export const endsSoonWords = (ends: string) =>
  `This study ends on ${new Date(ends).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' })}.`;

// Three weeks before, the page of whoever created it says so.
export const SOON_DAYS = 21;
export function endsSoon(ends: string | null, now: Date): boolean {
  if (ends === null) return false;
  const left = Date.parse(ends) - now.getTime();
  return left > 0 && left <= SOON_DAYS * 24 * 60 * 60 * 1000;
}

export const endedWords = (ends: string) => `The study ended on ${longDay(ends)}. Its results and history stay open to its members.`;
export const endsWords = (ends: string) => `It ends by itself on ${longDay(ends)}. Ending it sooner holds at once in every node.`;

// What leaving does. The results not opened yet are counted, and the runs that would still bring one.
export function leaveWords(unopened: number, going: number): string[] {
  return [
    'The study goes from your list, and the results you have not opened stop being here.',
    ...(unopened > 0 ? [unopened === 1 ? 'You have not opened 1 result of it yet.' : `You have not opened ${unopened} results of it yet.`] : []),
    ...(going > 0 ? [going === 1 ? 'You have a run going, and its result will not be here either.' : `You have ${going} runs going, and their results will not be here either.`] : []),
    'To come back you need a new invitation.',
  ];
}
