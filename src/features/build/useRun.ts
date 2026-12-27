import { useReactFlow } from '@xyflow/react';
import { useCallback } from 'react';
import { invocationsOf } from '../../core/workflow/invocations';
import type { CanvasNode } from '../../core/workflow/types';
import { runTools as runToolsJs } from '../../services/runTools';
import { workflowRules } from '../../services/workflowRules';
import { toast } from '../../ui/Toasts';
import { asCanvas, message } from './useWorkflow';

type Messages = Record<string, { error?: string[]; info?: string[] }>;
type Outputs = Record<string, { data?: unknown } | null | undefined>;

// The runner is still JavaScript, and its default for the callback hides that it gets three values.
const runTools = runToolsJs as (invocations: unknown, onFinished: (id: string, outputs: Outputs, errors: string[]) => void) => Promise<unknown>;

// Runs one workflow here in the browser, as its play button asks. Each step shows what it
// gave, and what it wrote on its error output.
export function useRun() {
  const { getNode, getNodes, getEdges, updateNodeData } = useReactFlow();

  return useCallback(
    async (members: string[]) => {
      const result = invocationsOf(asCanvas(getNodes(), getEdges()), members, workflowRules);
      if ('reason' in result) {
        toast({ title: result.reason, kind: 'error' });
        return;
      }
      const steps = members.filter((id) => getNode(id)?.type === 'workflowNode');
      for (const id of steps) updateNodeData(id, { outputs: {}, isRunning: true });

      try {
        await runTools(result.invocations, (id, outputs, errors) => {
          const node = getNode(id) as unknown as CanvasNode & { data: { toolMessages?: Messages } };
          const messages: Messages = { ...(node?.data.toolMessages ?? {}), Output: {} };
          const lines = errors.join('\n').split('\n').map((line) => line.trim()).filter(Boolean);
          if (lines.length > 0) {
            const gaveSomething = Object.values(outputs).some((value) => value !== undefined && value !== null && value.data !== '');
            messages.Output = gaveSomething ? { info: lines } : { error: lines };
          }
          updateNodeData(id, { outputs, toolMessages: messages, isRunning: false });
        });
      } catch (error) {
        toast({ title: 'Could not run the workflow.', body: message(error), kind: 'error' });
        for (const id of steps) if (getNode(id)) updateNodeData(id, { isRunning: false });
      }
    },
    [getNode, getNodes, getEdges, updateNodeData],
  );
}
