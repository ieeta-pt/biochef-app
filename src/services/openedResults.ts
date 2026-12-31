import { checkPartial, LOCKED, NO_KEYS, type Checked, type Partial } from '../core/partial';
import type { FromNode } from '../core/results';
import { currentKeys, openResult } from './keys';
import { whenSignedOut } from './login/login';
import { readPartials } from './results';
import type { ReadList } from './siteList';
import type { StudyView } from './studies';

// What was opened stays in memory, for as long as the page is open, and never on the disk of the browser.
const opened = new Map<string, Promise<Checked>>();
const partials = new Map<string, ReturnType<typeof readPartials>>();
whenSignedOut(() => {
  opened.clear();
  partials.clear();
});
export const keyOf = (from: FromNode) => `${from.job.job_id}/${from.node}`;

function partialsOf(jobId: string) {
  const found = partials.get(jobId) ?? readPartials(jobId);
  partials.set(jobId, found);
  found.catch(() => partials.delete(jobId));
  return found;
}

export const NOT_THERE = (node: string) => `${node}'s result is not at the coordinator any more.`;

// The newest one a node sent for a run. What a run has grows as its nodes send: a node not there yet
// is asked for again.
export async function sentBy(from: FromNode): Promise<Partial | undefined> {
  const newest = (all: Partial[]) => all.filter((p) => p.node === from.node).sort((a, b) => b.attempt - a.attempt)[0];
  const sent = newest(await partialsOf(from.job.job_id));
  if (sent) return sent;
  partials.delete(from.job.job_id);
  return newest(await partialsOf(from.job.job_id));
}

// Checks what a node sent and opens it with the keys of this browser.
export function openFrom(from: FromNode, versions: Pick<StudyView['versions'][number], 'version' | 'digest'>[], list: ReadList): Promise<Checked> {
  const key = keyOf(from);
  const known = opened.get(key);
  if (known) return known;
  const checking = (async (): Promise<Checked> => {
    const sent = await sentBy(from);
    if (!sent) return { problem: NOT_THERE(from.node) };
    const digest = versions.find((v) => v.version === from.job.study_version)?.digest ?? '';
    const run = { request_id: from.job.request_id, study_digest: digest, workflow_digest: from.job.workflow_digest };
    const found = await checkPartial(sent, run, { nodes: list.list.nodes, expired: list.expired }, openResult);
    if ('problem' in found && found.problem === LOCKED && !(await currentKeys())) return { problem: NO_KEYS };
    return found;
  })();
  opened.set(key, checking);
  // What did not open is tried again, as once the person brings their keys or there is a new list.
  checking.then((found) => 'problem' in found && opened.delete(key), () => opened.delete(key));
  return checking;
}
