import { studyHistory } from '../../core/studyHistory';
import type { Happened } from '../../core/studyHistory';
import { checkRefusal } from '../../core/runs';
import type { RefusalCheck } from '../../core/runs';
import { session } from '../../services/login/login';
import type { ReadList } from '../../services/siteList';
import { studies } from '../../services/studies';
import { checkKey, feed, personName } from './study';
import type { Study } from './study';

export type Told = { events: Happened[]; missing: string[] };

// What happened in a study, with what only whoever created it can read: who was invited and who joined.
// What does not come is said, and the rest shows without it.
export async function loadPast(study: Study, { list, expired }: ReadList): Promise<Told> {
  const { summary, view, runs } = study;
  if (!view) return { events: [], missing: [] };
  const id = summary.study_id;
  const mine = summary.role === 'proposer';
  const listed = { nodes: list.nodes, expired };
  const refusals = new Map<string, RefusalCheck>();
  const checking = (runs?.jobs ?? []).flatMap((job) => job.tasks.filter((t) => t.state === 'refused').map(async (task) => refusals.set(checkKey(job.job_id, task.node), await checkRefusal(job, task, listed))));
  const [people] = await Promise.all([
    mine
      ? Promise.all([feed(`requests ${id}`, () => studies.joinRequests(id), 'page'), feed(`invitations ${id}`, () => studies.invitations(id), 'page')]).catch((error: unknown) => {
          console.warn('Who was invited was not read', error);
          return null;
        })
      : undefined,
    ...checking,
  ]);
  const told = await studyHistory({
    created: view.draft.created_at,
    versions: view.versions,
    workflows: view.workflows,
    me: session()?.person.sub,
    creator: { mine, name: summary.proposer_name },
    requests: people?.[0],
    invitations: people?.[1],
    // Before version 1 there is nothing to run.
    jobs: runs === undefined ? [] : (runs?.jobs ?? null),
    refusals: (job, node) => refusals.get(checkKey(job.job_id, node)),
    listed,
    nameOf: personName,
    titleOf: (node, dataset) => list.nodes.find((n) => n.node === node)?.datasets.find((d) => d.id === dataset)?.title,
    now: new Date(),
  });
  return people === null ? { ...told, missing: [...told.missing, 'Who was invited and who left is not here, because the registry did not answer.'] } : told;
}
