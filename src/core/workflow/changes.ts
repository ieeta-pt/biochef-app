import { hasValue } from './parameters';
import { resultsOf } from './results';
import type { Canvas, ParameterValue, Rules, ToolNode } from './types';

const LONGEST = 34;
const valueOf = (value: ParameterValue | undefined): string | null => {
  if (!value?.enabled || !hasValue(value.value)) return null;
  const text = String(value.value);
  return text.length > LONGEST ? `${text.slice(0, LONGEST - 1)}…` : text;
};
const stepsOf = (canvas: Canvas) => new Map(canvas.nodes.filter((node): node is ToolNode => node.type === 'workflowNode').map((node) => [node.id, node]));

// What changed in a workflow, of what the nodes of a study approve, one sentence for each change.
// Nothing is said of what they do not see, such as where a block is, or its data.
export function changesOf(was: Canvas, now: Canvas, rules: Pick<Rules, 'toolOf'>): string[] {
  const [before, after] = [stepsOf(was), stepsOf(now)];
  const changes: string[] = [];
  for (const node of after.values()) if (!before.has(node.id)) changes.push(`You added ${node.data.label}.`);
  for (const node of before.values()) if (!after.has(node.id)) changes.push(`You took out ${node.data.label}.`);
  for (const [id, { data }] of after) {
    const old = before.get(id)?.data;
    if (!old) continue;
    for (const { name, type } of rules.toolOf(data.label)?.parameters ?? []) {
      const called = `${name.replace(/_/g, ' ')} in ${data.label}`;
      if (type === 'flag') {
        const [wasOn, isOn] = [old.paramValues?.[name]?.enabled === true, data.paramValues?.[name]?.enabled === true];
        if (wasOn !== isOn) changes.push(`You turned ${isOn ? 'on' : 'off'} ${called}.`);
        continue;
      }
      const [from, to] = [valueOf(old.paramValues?.[name]), valueOf(data.paramValues?.[name])];
      if (from !== to) changes.push(from === null ? `You set ${called} to ${to}.` : to === null ? `You took away ${called}, which was ${from}.` : `You changed ${called} from ${from} to ${to}.`);
    }
  }
  if (changes.length > 0) return changes;
  const [came, comes] = [resultsOf(was, rules), resultsOf(now, rules)];
  const back = [...after].filter(([id]) => [...(came[id] ?? [])].sort().join() !== [...(comes[id] ?? [])].sort().join());
  return back.length > 0 ? back.map(([, node]) => `You changed what comes back from ${node.data.label}.`) : ['You changed how its blocks join.'];
}
