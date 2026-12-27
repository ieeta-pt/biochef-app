import { useCallback, useRef } from 'react';
import type { Edge, Node } from '@xyflow/react';
import { invocationsOf } from '../../core/workflow/invocations';
import { listed } from '../../core/workflow/notices';
import { seconds, stepRun, thrownRun, type StepRun } from '../../core/workflow/run';
import type { CanvasNode } from '../../core/workflow/types';
import { runTools } from '../../services/browserRuntime';
import { workflowRules } from '../../services/workflowRules';
import { toast } from '../../ui/Toasts';
import { asCanvas } from './useWorkflow';

interface Running {
  nodes: Node[];
  edges: Edge[];
  update: (id: string, patch: Record<string, unknown>) => void;
  showStep: (id: string) => void;
}

type RunTools = (invocations: unknown[], done: (id: string, outputs: Record<string, unknown>, messages: string[]) => void) => Promise<unknown>;
const runAll = runTools as unknown as RunTools;

const SEE_OUTPUT = 'Click a block and open Output to see what it gave.';

// Runs one workflow here, in the browser, and says how it went: how long it took, or which step
// failed, with a way to see it and to run again.
export function useRun({ nodes, edges, update, showStep }: Running) {
  const latest = useRef({ nodes, edges });
  latest.current = { nodes, edges };

  const run = useCallback(
    async (members: string[]) => {
      const canvas = asCanvas(latest.current.nodes, latest.current.edges);
      const result = invocationsOf(canvas, members, workflowRules);
      if ('reason' in result) {
        toast({ title: result.reason, kind: 'error' });
        return;
      }
      const { invocations } = result;
      for (const invocation of invocations) update(invocation.uniqueId, { isRunning: true, outputs: {}, run: undefined });
      const started = performance.now();
      const finished = new Set<string>();
      let failed: { step: number; id: string; name: string } | null = null;
      const done = (id: string, outputs: Record<string, unknown> | undefined, said: StepRun) => {
        finished.add(id);
        update(id, { isRunning: false, outputs: outputs ?? {}, run: said });
        const step = invocations.findIndex((invocation) => invocation.uniqueId === id);
        if (said.failed && !failed) failed = { step: step + 1, id, name: invocations[step]?.toolName ?? id };
      };
      try {
        await runAll(invocations, (id, outputs, messages) => done(id, outputs, stepRun(outputs, messages)));
      } catch (error) {
        const stopped = invocations.find((invocation) => !finished.has(invocation.uniqueId));
        if (stopped) done(stopped.uniqueId, {}, thrownRun(error));
        for (const invocation of invocations) if (!finished.has(invocation.uniqueId)) update(invocation.uniqueId, { isRunning: false });
      }
      const again = () => run(members);
      const failure = failed as { step: number; id: string; name: string } | null;
      if (failure) {
        toast({
          title: `Step ${failure.step}, ${failure.name}, failed`,
          kind: 'error',
          actions: [
            { label: 'Show the step', onClick: () => showStep(failure.id) },
            { label: 'Run again', onClick: again },
          ],
        });
        return;
      }
      const data = (canvas.nodes as CanvasNode[]).filter((node) => node.type === 'inputWorkflowNode' && members.includes(node.id)).map((node) => (node.type === 'inputWorkflowNode' ? node.data.fileName ?? node.data.label : ''));
      const on = data.length > 0 ? ` on ${listed(data)}` : '';
      toast({ title: `Tested${on} in ${seconds(performance.now() - started)}`, body: SEE_OUTPUT });
    },
    [update, showStep],
  );
  return run;
}
