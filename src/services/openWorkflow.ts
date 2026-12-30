import { cutLooseEdges } from '../core/workflow/connections';
import { matchTools, withoutSteps, type WorkflowFile } from '../core/workflow/file';
import { openingNotices, type Notice } from '../core/workflow/notices';
import { reconcileParameters } from '../core/workflow/parameters';
import { settleResults } from '../core/workflow/results';
import { untangle } from '../core/workflow/untangle';
import type { CanvasNode } from '../core/workflow/types';
import logger from '../core/logger';
import { catalogueTools, loadTool } from './registry/catalog';
import { workflowRules } from './workflowRules';

export type Opened = { canvas: WorkflowFile; notices: Notice[] } | { notLoaded: string[] };

const loads = (tool: string) =>
  loadTool(tool).catch((error: unknown) => {
    logger.error(error);
    return false;
  });

// A saved workflow with its tools ready to use, in the build the catalogue has now. A step whose
// tool is no longer in the catalogue stays out. A tool that is there and did not load, as when the
// connection fails, stops it instead: the draft would be saved without that step. `without` has the
// tools the person chose to go on without. The values of each step are made to fit its recipe now,
// and a loop, or two lines in one input, which the canvas does not let anyone make, are undone.
export async function openWorkflow(saved: WorkflowFile, without: string[] = []): Promise<Opened> {
  const { canvas: matched, matches } = matchTools(saved, catalogueTools());
  const uses = (node: CanvasNode, tools: string[]) => node.type === 'workflowNode' && tools.includes(node.data.label);
  const canvas = withoutSteps(matched, new Set(matched.nodes.filter((node) => uses(node, without)).map((node) => node.id)));

  const tools = [...new Set(canvas.nodes.flatMap((node) => (node.type === 'workflowNode' ? [node.data.label] : [])))];
  const loaded = await Promise.all(tools.map(loads));
  const notLoaded = tools.filter((_, index) => !loaded[index]);
  if (notLoaded.length > 0) return { notLoaded };

  const { edges: loose, cut } = cutLooseEdges(canvas, workflowRules);
  const { edges, notices: tangled } = untangle({ ...canvas, edges: loose });
  const reconciled = reconcileParameters({ ...canvas, edges }, workflowRules);
  const settled = settleResults(reconciled.canvas, workflowRules);
  return { canvas: { ...canvas, ...settled }, notices: [...openingNotices(matches, cut), ...tangled, ...reconciled.notices] };
}
