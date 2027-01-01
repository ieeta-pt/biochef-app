import { inTurns } from '../core/inTurns';
import { dayOf, listed, resultRuns } from '../core/results';
import type { InStudy } from '../core/workflow/inStudy';
import { oneOfEach, versionsByName, type StudyWorkflow } from '../core/workflow/studyForm';
import { pieceOf, type StudyRan } from '../core/workflow/whatRan';
import { openFrom, sentBy } from './openedResults';
import { readRuns } from './runs';
import { readSiteList } from './siteList';
import { studies } from './studies';

// What the nodes let out of each version of a workflow of a study, with why what did not open here
// is not in it.
export async function ranInStudy(study: Pick<InStudy, 'id' | 'name' | 'digest'>): Promise<{ runs: StudyRan[]; missing: string[] }> {
  const [view, list, jobs] = await Promise.all([studies.view(study.id), readSiteList(), readRuns(study.id)]);
  const nameOf = (each: (typeof view.workflows)[number] | undefined) => each?.about?.name ?? '';
  const name = nameOf(view.workflows.find((each) => each.digest === study.digest));
  const versions = versionsByName(view.workflows);
  const missing: string[] = [];
  const runs = await inTurns(
    oneOfEach(view.workflows).filter((each) => nameOf(each) === name),
    async (each): Promise<StudyRan> => {
      const version = versions.get(each.digest) ?? 1;
      const nodes = await inTurns([...resultRuns(jobs, each.digest).sent.values()], async (from) => {
        const found = await openFrom(from, view.versions, list);
        const sent = await sentBy(from);
        if (!('files' in found) || !sent) {
          if ('problem' in found) missing.push(`Version ${version}, ${from.node}: ${found.problem}`);
          return null;
        }
        const files = await Promise.all(found.files.map(async (file) => [file.name, (await pieceOf(file.bytes))!] as const));
        return { node: from.node, sent_at: from.job.submitted_at, statement: sent.statement, signature: sent.signature, files: Object.fromEntries(files) };
      });
      return { where: 'study', study: { id: study.id, name: study.name }, workflow: each.workflow as StudyWorkflow, workflow_digest: each.digest, version, nodes: nodes.filter((node) => node !== null) };
    },
  );
  return { runs: runs.filter((run) => run.nodes.length > 0).sort((a, b) => b.version - a.version), missing };
}

// "Version 3 in Rare variants, sent by Node A and Node C on 14 Dec."
export function studyRanWords({ version, study, nodes }: StudyRan): string {
  const days = [...new Set(nodes.map((node) => dayOf(node.sent_at)))];
  const by = days.length === 1 ? `${listed(nodes.map((node) => node.node))} on ${days[0]}` : listed(nodes.map((node) => `${node.node} on ${dayOf(node.sent_at)}`));
  return `Version ${version} in ${study.name}, sent by ${by}.`;
}
