import { STILL } from '../../core/runs';
import type { Job } from '../../core/runs';
import { DELIVERED } from '../../core/results';
import { behindClock, END_WORDS, endBody } from '../../core/studyEnd';
import type { EndDoc } from '../../core/studyEnd';
import { shortDay } from '../../core/studyNews';
import { sameKeys, VERSION_CHECK } from '../../core/studyVersion';
import type { SignedDraft } from '../../core/studyVersion';
import { ApiError, NeedsLogin } from '../../services/http';
import { currentKeys, sign } from '../../services/keys';
import { session } from '../../services/login/login';
import { cancelRun } from '../../services/runs';
import { studies } from '../../services/studies';
import type { StudyEnd } from '../../services/studies';
import { openedRuns } from './opened';
import { latest } from './study';
import type { Study } from './study';

// Without keys in this browser the page sends the person to their account.
export class NoKeys extends Error {
  constructor() {
    super(END_WORDS.noKeys);
  }
}

// The runs this person started that a node still has to do. The coordinator lists only theirs.
export const runsGoing = (jobs: Job[] | undefined) => (jobs ?? []).filter((job) => job.tasks.some((task) => STILL.has(task.state)));

// The runs with a result this person has not opened in this browser.
export function unopened(jobs: Job[] | undefined, sub: string | undefined): number {
  const opened = openedRuns(sub);
  return (jobs ?? []).filter((job) => !opened.has(job.job_id) && job.tasks.some((task) => DELIVERED.has(task.state))).length;
}

// Signed with the draft's key, for the newest version the registry has.
export async function signEnd(study: Study, ends: Date, now: Date): Promise<StudyEnd> {
  if (!session()) throw new NeedsLogin();
  const version = latest(study.view);
  if (!version) throw new Error('The study has no version yet.');
  const keys = await currentKeys();
  if (!keys) throw new NoKeys();
  if (!sameKeys((study.draft as unknown as SignedDraft).proposer, keys)) throw new Error(VERSION_CHECK.otherBrowser);
  const body: EndDoc = endBody(study.summary.study_id, version.version, ends, now);
  return (await sign(body)) as StudyEnd;
}

// Sent as it was signed: the registry takes the same document again.
export async function sendEnd(id: string, end: StudyEnd): Promise<void> {
  try {
    await studies.end(id, end);
  } catch (error) {
    if (error instanceof ApiError && error.status === 422 && behindClock(error.message)) throw new ApiError(END_WORDS.clock, 422, error.detail);
    throw error;
  }
}

// Only after the end went: each run that did not stop is said, by its day.
export async function stopRuns(jobs: Job[], name: (job: Job) => string): Promise<string[]> {
  const results = await Promise.allSettled(jobs.map((job) => cancelRun(job.job_id)));
  return results.flatMap((result, index) => {
    if (result.status === 'fulfilled') return [];
    const job = jobs[index];
    const why = result.reason instanceof Error ? result.reason.message : String(result.reason);
    return [`${name(job)} of ${shortDay(job.submitted_at)} did not stop. ${why}`];
  });
}
