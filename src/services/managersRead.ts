import { whatManagersSee } from '../core/approvals';
import type { ApprovedWorkflow, ManagersRead } from '../core/approvals';
import { heldText } from '../core/workflow/results';
import { drawingOfApproved } from '../core/workflow/studyForm';
import type { StudyWorkflow } from '../core/workflow/studyForm';
import { catalogueTools, loadTool, loadToolIndex } from './registry/catalog';
import { workflowRules } from './workflowRules';

const plain = (workflow: ApprovedWorkflow): ManagersRead => {
  const { steps, returns } = whatManagersSee(workflow);
  const named = steps.map((step) => ({ ...step, name: step.tool, version: null }));
  return { steps: named, returns: returns.map(({ step, output }) => `${named.find((s) => s.id === step)?.name ?? step}, ${output}`), held: null };
};

// What the manager of each node reads before deciding, from the workflow the registry keeps, because
// that is the one the node approves. `named` comes later, with the names of the catalogue.
export function managersRead(workflow: ApprovedWorkflow, lets: string[]): { now: ManagersRead; named: Promise<ManagersRead> } {
  const now = plain(workflow);
  const named = async (): Promise<ManagersRead> => {
    if (!(await loadToolIndex())) return now;
    const tools = catalogueTools();
    const toolOf = new Map(now.steps.map((step) => [step.id, tools.find((tool) => tool.repo === step.repo)] as const));
    await Promise.all([...new Set([...toolOf.values()].flatMap((tool) => (tool ? [tool.name] : [])))].map((name) => loadTool(name)));
    const canvas = drawingOfApproved(workflow as unknown as StudyWorkflow);
    const nodes = canvas.nodes.map((node) => (node.type === 'workflowNode' ? { ...node, data: { ...node.data, label: toolOf.get(node.id)?.name ?? node.data.label } } : node));
    const outputsOf = (step: string) => workflowRules.toolOf(toolOf.get(step)?.name ?? '')?.io?.outputs ?? [];
    return {
      steps: now.steps.map((step) => {
        const tool = toolOf.get(step.id);
        return { ...step, name: tool?.name ?? step.name, version: tool && tool.digest === step.digest ? (tool.version ?? null) : null };
      }),
      returns: whatManagersSee(workflow).returns.map(({ step, output }) => {
        const outputs = outputsOf(step);
        const types = outputs.find((o) => o.name === output)?.types ?? [];
        const parts = [toolOf.get(step)?.name ?? now.steps.find((s) => s.id === step)?.name ?? step, ...(outputs.length === 1 ? [] : [output]), ...(types.length ? [types.join(' or ')] : [])];
        return parts.join(', ');
      }),
      held: heldText({ ...canvas, nodes }, lets, workflowRules),
    };
  };
  return { now, named: named() };
}
