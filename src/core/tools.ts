import { COMMON_TOOLS } from './commonTools';
import { typesFit } from './workflow/connections';

// What these rules need of a tool. A catalogue entry has all of it.
export interface ToolSummary {
  id?: string;
  name: string;
  description?: string;
  category?: string | null;
  inputTypes?: string[];
  outputTypes?: string[];
}

export const OTHER_GROUP = 'Other';

// Every word has to be there, in any order and in any of the fields.
export function searchTools<T extends ToolSummary>(tools: T[], query: string): T[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return tools;
  return tools.filter((tool) => {
    const text = [tool.name, tool.id, tool.description, tool.category].join('\n').toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

// A filter by type is of the tools that take it, or of the ones that give it.
export type Side = 'takes' | 'gives';

// The tools that can start from it.
export function toolsThatTake<T extends ToolSummary>(tools: T[], type: string): T[] {
  return tools.filter((tool) => tool.inputTypes?.includes(type));
}

// The tools that can lead to it.
export function toolsThatGive<T extends ToolSummary>(tools: T[], type: string): T[] {
  return tools.filter((tool) => tool.outputTypes?.includes(type));
}

// The side with tools for a type: the one asked for, or the other when it has none.
export function sideWithTools(tools: ToolSummary[], type: string, side: Side): Side {
  const has = { takes: toolsThatTake(tools, type).length > 0, gives: toolsThatGive(tools, type).length > 0 };
  const other = side === 'takes' ? 'gives' : 'takes';
  return !has[side] && has[other] ? other : side;
}

// The common ones first, in the order of their list, then the rest by name.
export function orderTools<T extends ToolSummary>(tools: T[]): T[] {
  const rank = (tool: T) => {
    const index = COMMON_TOOLS.indexOf(tool.id ?? '');
    return index < 0 ? COMMON_TOOLS.length : index;
  };
  return [...tools].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}

export function groupOf(tool: ToolSummary): string {
  const category = tool.category?.trim();
  return !category || category === 'Uncategorized' ? OTHER_GROUP : category;
}

// The groups with the most tools first.
export function groupTools<T extends ToolSummary>(tools: T[]): { name: string; tools: T[] }[] {
  const groups = new Map<string, T[]>();
  for (const tool of orderTools(tools)) {
    const name = groupOf(tool);
    groups.set(name, [...(groups.get(name) ?? []), tool]);
  }
  return [...groups]
    .map(([name, members]) => ({ name, tools: members }))
    .sort((a, b) => b.tools.length - a.tools.length || a.name.localeCompare(b.name));
}

// Every type a tool takes or gives, the most used first.
export function typesInCatalogue(tools: ToolSummary[]): string[] {
  const counts = new Map<string, number>();
  for (const tool of tools) {
    for (const type of new Set([...(tool.inputTypes ?? []), ...(tool.outputTypes ?? [])])) {
      counts.set(type, (counts.get(type) ?? 0) + 1);
    }
  }
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([type]) => type);
}

// The types of the editor's examples in the order of typesInCatalogue, the most used first, and at
// the end the ones no tool takes by name.
export function examplesInOrder(examples: string[], tools: ToolSummary[]): string[] {
  const order = typesInCatalogue(tools);
  const taken = new Set(tools.flatMap((tool) => tool.inputTypes ?? []));
  const rank = (type: string) => (order.includes(type) ? order.indexOf(type) : order.length);
  return [...examples].sort((a, b) => Number(!taken.has(a)) - Number(!taken.has(b)) || rank(a) - rank(b));
}

// The type to show, and how many more there are. The chosen one, if it is there,
// or else the first that comes in the order given.
export function firstType(types: string[] = [], chosen: string | null = null, order: string[] = []): { type: string; more: number } | null {
  if (types.length === 0) return null;
  const type = [...(chosen ? [chosen] : []), ...order].find((candidate) => types.includes(candidate)) ?? types[0];
  return { type, more: types.length - 1 };
}

// The tools that can come after a block that gives these types, by the same rule that lets
// a connection be made. The catalogue lists every type a tool takes, so no bundle is opened.
export function toolsThatFit<T extends ToolSummary>(tools: T[], given: string[], isBinaryType: (type: string) => boolean): T[] {
  if (given.length === 0) return [];
  return orderTools(tools.filter((tool) => typesFit(given, tool.inputTypes ?? [], { isBinaryType })));
}
