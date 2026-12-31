import { workflowCells } from '../core/approvals';
import type { InStudy } from '../core/workflow/inStudy';
import { versionsByName } from '../core/workflow/studyForm';
import logger from '../core/logger';
import { library } from './library';
import { readSiteList } from './siteList';
import { studies, type StudyView } from './studies';

// The version a workflow is in its study, and the one the next with its name would be.
export function versionIn(view: Pick<StudyView, 'workflows'>, digest: string): Pick<InStudy, 'version' | 'next'> {
  const stored = view.workflows.find((each) => each.digest === digest);
  const sameName = view.workflows.filter((each) => each.study_version === stored?.study_version && (each.about?.name ?? '') === (stored?.about?.name ?? ''));
  return { version: versionsByName(view.workflows).get(digest) ?? 1, next: sameName.length + 1 };
}

// How it stands in its study now, or null when the study no longer has it.
export async function readInStudy(study: Pick<InStudy, 'id' | 'digest'>): Promise<Pick<InStudy, 'version' | 'next' | 'approved'> | null> {
  const [view, list] = await Promise.all([studies.view(study.id), readSiteList()]);
  const stored = view.workflows.find((each) => each.digest === study.digest && !each.withdrawn);
  const version = view.versions.find((each) => each.version === stored?.study_version);
  if (!stored || !version) return null;
  const { cells } = await workflowCells(stored, version, { nodes: list.list.nodes, expired: list.expired });
  return { ...versionIn(view, study.digest), approved: cells.filter((cell) => cell.state === 'approved').map((cell) => cell.node) };
}

// A workflow of this browser was shared, with this name, from a page that does not have the canvas.
export async function keepShared(id: string, name: string, study: InStudy): Promise<void> {
  const kept = (await library.all().catch(() => [])).find((each) => each.id === id);
  if (kept) await library.put({ ...kept, name, study, named: true }).catch((error: unknown) => logger.error(error));
}
