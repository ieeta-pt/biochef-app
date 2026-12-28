import { listed } from './notices';
import type { Notice } from './notices';
import type { Canvas, CanvasNode, ParameterValue, Rules, ToolParameter, ToolShape } from './types';

export type Values = Record<string, ParameterValue>;

export interface Lack {
  parameter: string;
  text: string;
}

export const NEEDED = 'Needed';
export const WHOLE_NUMBER = 'Needs a whole number';
export const NUMBER = 'Needs a number';

// 0 and false are values. Only nothing, or text with nothing but spaces, is not.
export function hasValue(value: unknown): boolean {
  if (value === undefined || value === null) return false;
  return typeof value !== 'string' || value.trim() !== '';
}

const WHOLE = /^[-+]?\d+$/;
// 1.5, .5, 5., 1e-5 and 2.5E+3 are numbers.
const DECIMAL = /^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/;

// What a step lacks to run, from its recipe and the values it has: a required parameter with no
// value, or a value that is not of its type. A parameter counts when it is required or turned on.
export function lacksOf(tool: ToolShape | undefined, values: Values = {}): Lack[] {
  const lacks: Lack[] = [];
  for (const parameter of tool?.parameters ?? []) {
    const chosen = values[parameter.name];
    if (parameter.type === 'flag') continue;
    const set = chosen?.enabled === true && hasValue(chosen.value);
    if (!set) {
      if (parameter.required) lacks.push({ parameter: parameter.name, text: NEEDED });
      continue;
    }
    const text = String(chosen!.value).trim();
    if (parameter.type === 'integer' && !WHOLE.test(text)) lacks.push({ parameter: parameter.name, text: WHOLE_NUMBER });
    else if (parameter.type === 'float' && !DECIMAL.test(text)) lacks.push({ parameter: parameter.name, text: NUMBER });
  }
  return lacks;
}

// A value turns its parameter on, and taking it away turns it off. A flag is on when it is checked.
export function setParameter(values: Values, parameter: ToolParameter, value: unknown): Values {
  if (parameter.type === 'flag') return { ...values, [parameter.name]: { enabled: value === true, value: value === true } };
  return { ...values, [parameter.name]: { enabled: hasValue(value), value } };
}

const isSet = (parameter: ToolParameter, chosen: ParameterValue | undefined) =>
  chosen?.enabled === true && (parameter.type === 'flag' || hasValue(chosen.value));

// The parameters the panel shows: the ones with a value first, then the required ones, then the rest.
export function shownParameters(tool: ToolShape | undefined, values: Values = {}): ToolParameter[] {
  const shown = (tool?.parameters ?? []).filter((parameter) => !parameter.hidden);
  const rank = (parameter: ToolParameter) => (isSet(parameter, values[parameter.name]) ? 0 : parameter.required ? 1 : 2);
  return shown.map((parameter, index) => ({ parameter, index })).sort((a, b) => rank(a.parameter) - rank(b.parameter) || a.index - b.index).map(({ parameter }) => parameter);
}

// The values a new step starts with: every default, turned on when the parameter is required.
export function startingValues(tool: ToolShape | undefined): Values {
  return Object.fromEntries((tool?.parameters ?? []).map((parameter) => [parameter.name, { enabled: parameter.required ?? false, value: parameter.default ?? '' }]));
}

export const leftOut = (tool: string, parameter: string) => `${tool} does not have "${parameter}" now, so its value was left out.`;

// The values of a saved step, made to fit the recipe it has now. A required parameter the file does
// not name takes the recipe default. A value set for a parameter the recipe no longer has is dropped,
// and the person is told.
export function reconcileParameters(canvas: Canvas, rules: Pick<Rules, 'toolOf'>): { canvas: Canvas; notices: Notice[] } {
  const dropped: { tool: string; parameter: string }[] = [];
  const nodes = canvas.nodes.map((node): CanvasNode => {
    if (node.type !== 'workflowNode') return node;
    const tool = rules.toolOf(node.data.label);
    if (!tool) return node;
    const parameters = tool.parameters ?? [];
    const values: Values = {};
    for (const [name, chosen] of Object.entries(node.data.paramValues ?? {})) {
      const parameter = parameters.find((candidate) => candidate.name === name);
      if (parameter) values[name] = chosen;
      else if (chosen.enabled === true && (hasValue(chosen.value) || chosen.value === undefined)) dropped.push({ tool: node.data.label, parameter: name });
    }
    for (const parameter of parameters) {
      if (parameter.required && !(parameter.name in values) && parameter.default !== undefined) values[parameter.name] = { enabled: true, value: parameter.default };
    }
    return { ...node, data: { ...node.data, paramValues: values } };
  });
  const notices: Notice[] = [];
  if (dropped.length === 1) notices.push({ severity: 'warning', text: leftOut(dropped[0].tool, dropped[0].parameter) });
  else if (dropped.length > 1) {
    const tools = [...new Set(dropped.map((drop) => drop.tool))];
    notices.push({ severity: 'warning', text: `${dropped.length} values were left out, because ${listed(tools)} do not have those parameters now.` });
  }
  return { canvas: { ...canvas, nodes }, notices };
}

const hasData = (value: unknown) => {
  if (typeof value !== 'object' || value === null || !('data' in value)) return false;
  const data = (value as { data: unknown }).data;
  return typeof data === 'string' ? data !== '' : data instanceof Uint8Array ? data.length > 0 : hasValue(data);
};

export const needsFile = (node: CanvasNode) => node.type === 'inputWorkflowNode' && !hasData(node.data.outputs?.out);

// Why a workflow cannot run yet, one line for each block that lacks something.
export function workflowLacks(canvas: Canvas, members: string[], rules: Pick<Rules, 'toolOf'>): string[] {
  const lacks: string[] = [];
  for (const node of canvas.nodes) {
    if (!members.includes(node.id)) continue;
    if (needsFile(node)) lacks.push(`${node.data.label} needs a file`);
    if (node.type !== 'workflowNode') continue;
    const tool = rules.toolOf(node.data.label);
    if (!tool) {
      lacks.push(`${node.data.label} is not loaded`);
      continue;
    }
    const inputs = tool.io?.inputs ?? [];
    for (const input of inputs) {
      if (canvas.edges.some((edge) => edge.target === node.id && edge.targetHandle === input.name)) continue;
      lacks.push(inputs.length > 1 ? `${node.data.label} has nothing in ${input.name}` : `${node.data.label} has nothing to read`);
    }
    for (const lack of lacksOf(tool, node.data.paramValues)) lacks.push(`${node.data.label} needs a value for ${lack.parameter}`);
  }
  return lacks;
}
