import { versionCells } from '../core/approvals';
import { cellsNow, heldBefore, heldFor, newestOf } from '../core/changeover';
import type { WorkflowFile } from '../core/workflow/file';
import type { InStudy } from '../core/workflow/inStudy';
import { toKeep } from '../core/workflow/library';
import { oneOfEach, versionsByName } from '../core/workflow/studyForm';
import logger from '../core/logger';
import { library } from './library';
import { session } from './login/login';
import { readSiteList } from './siteList';
import { studies, type StudyView } from './studies';
import { workflowRules } from './workflowRules';

// The version a workflow is in its study, and the one the next with its name would be.
export function versionIn(view: Pick<StudyView, 'workflows'>, digest: string): Pick<InStudy, 'version' | 'next'> {
  const each = oneOfEach(view.workflows);
  const name = each.find((w) => w.digest === digest)?.about?.name ?? '';
  return { version: versionsByName(view.workflows).get(digest) ?? 1, next: each.filter((w) => (w.about?.name ?? '') === name).length + 1 };
}

// How it stands in its study now, or null when the study no longer has it.
export async function readInStudy(study: Pick<InStudy, 'id' | 'digest'>): Promise<Pick<InStudy, 'version' | 'next' | 'approved'> | null> {
  const [view, list] = await Promise.all([studies.view(study.id), readSiteList()]);
  // Each version of the study has its own workflows, and what is not in the newest is not in the study.
  const version = newestOf(view.versions);
  const stored = view.workflows.find((each) => each.digest === study.digest && each.study_version === version?.version && !each.withdrawn);
  if (!stored || !version) return null;
  const listed = { nodes: list.list.nodes, expired: list.expired };
  const held = heldFor(session()?.person.sub, view.versions, await heldBefore(view, await versionCells(version, listed), listed, new Date()));
  const { cells } = await cellsNow(stored, version, view, held, listed);
  return { ...versionIn(view, study.digest), approved: cells.filter((cell) => cell.state === 'approved').map((cell) => cell.node) };
}

// A workflow of this browser was shared, with this name, from a page that does not have the canvas. A
// tool shared as it was tried is not in the library yet, and is from here on.
export async function keepShared(id: string, one: WorkflowFile, name: string, study: InStudy): Promise<void> {
  try {
    const kept = (await library.all()).find((each) => each.id === id) ?? { id, ...toKeep(one, workflowRules), savedAt: new Date().toISOString() };
    await library.put({ ...kept, name, study, named: true });
  } catch (error) {
    logger.error(error);
  }
}
