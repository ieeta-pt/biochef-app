import type { Rules } from '../core/workflow/types';
import { getTool } from './registry/catalog';
import { detectAllDataTypes } from '../utils/detectDataType';
import { isTypeBinary } from '../utils/typeDefinitions';

// The workflow rules with the tools of the catalogue and the types BioChef knows.
export const workflowRules: Rules = {
  toolOf: getTool,
  detectTypes: (value) => detectAllDataTypes(value) as string[],
  isBinaryType: isTypeBinary,
};
