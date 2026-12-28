import type { Partial } from '../core/partial';
import { coordinator } from './coordinator';

// What the nodes sent for a run so far, each with its node's signed statement. Nothing of it is
// trusted before `checkPartial` passes.
export async function readPartials(jobId: string): Promise<Partial[]> {
  const { data } = await coordinator().GET('/api/v1/jobs/{job_id}/partials', { params: { path: { job_id: jobId } } });
  return (data ?? []) as Partial[];
}
