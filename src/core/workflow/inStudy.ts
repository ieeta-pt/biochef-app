import { canonical } from '../signed';
import type { WorkflowFile } from './file';
import { formOf, type StudyWorkflow } from './studyForm';
import type { Rules } from './types';

// Where a workflow of this browser is in a study: which one it came from, or was shared as.
export interface InStudy {
  // The study, and what it is called.
  id: string;
  name: string;
  // The workflow as the study has it, its digest, and which version it is there.
  workflow: StudyWorkflow;
  digest: string;
  version: number;
  // The version a change would be.
  next: number;
  // The nodes that approved it, when that was last read.
  approved: string[];
  // Whether it is still as the study has it.
  same: boolean;
}

// Whether the workflow is the one the study has, whatever else changed that the nodes do not see.
export function sameAsStudy(one: WorkflowFile, study: Pick<InStudy, 'workflow'>, rules: Pick<Rules, 'toolOf'>): boolean {
  const text = (doc: unknown) => new TextDecoder().decode(canonical(doc));
  return text(formOf(one, rules)) === text(study.workflow);
}
