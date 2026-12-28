import { createParser } from 'eventsource-parser';
import type { Job } from '../core/runs';
import { coordinator } from './coordinator';
import { ApiError, NeedsLogin } from './http';
import { idToken } from './login/login';
import { studiesSettings } from './studiesConfig';

// The person's own runs in a study, newest first.
export async function readRuns(studyId: string): Promise<Job[]> {
  const { data } = await coordinator().GET('/api/v1/studies/{study_id}/jobs', { params: { path: { study_id: studyId } } });
  return (data ?? []) as Job[];
}

// Only whoever sent it. Each node stops the next time it checks in.
export async function cancelRun(jobId: string): Promise<Job> {
  const { data } = await coordinator().POST('/api/v1/jobs/{job_id}/cancel', { params: { path: { job_id: jobId } } });
  return data as Job;
}

// The state of a run now, and again at each change, until nothing in it can change. Each event is
// the whole run. It ends when the coordinator closes the stream, and throws when it breaks.
export async function followRun(jobId: string, onState: (job: Job) => void, signal: AbortSignal): Promise<void> {
  const response = await fetch(`${studiesSettings().coordinatorUrl}/api/v1/jobs/${encodeURIComponent(jobId)}/events`, {
    headers: { Accept: 'text/event-stream', Authorization: `Bearer ${idToken()}` },
    signal,
  });
  if (response.status === 401) throw new NeedsLogin();
  if (!response.ok || !response.body) throw new ApiError(`The coordinator answered ${response.status}.`, response.status);
  const parser = createParser({
    onEvent: (event) => {
      try {
        onState(JSON.parse(event.data) as Job);
      } catch (error) {
        console.warn('An event of a run was not read', error);
      }
    },
  });
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    parser.feed(value);
  }
}
