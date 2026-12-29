import type { Rules } from '../core/workflow/types';
import { getTool } from './registry/catalog';
import { detectAllDataTypes } from '../core/types/detectDataType';
import { isTypeBinary } from '../core/types/typeDefinitions';

// A value on the canvas never changes in place, so its types are read once. The canvas asks for
// them each time it is drawn, and reading a file of 20 MB takes more than a second.
const known = new WeakMap<object, string[]>();

function detectTypes(value: unknown): string[] {
  if (typeof value !== 'object' || value === null) return [];
  const before = known.get(value);
  if (before) return before;
  const types = detectAllDataTypes(value) as string[];
  known.set(value, types);
  return types;
}

// The workflow rules with the tools of the catalogue and the types BioChef knows.
export const workflowRules: Rules = {
  toolOf: getTool,
  detectTypes,
  isBinaryType: isTypeBinary,
};
