import { useCallback, useRef, useState } from 'react';
import type { Edge, Node } from '@xyflow/react';
import { invocationsOf } from '../../core/workflow/invocations';
import { listed } from '../../core/workflow/notices';
import { seconds, stepRun, thrownRun, type StepRun } from '../../core/workflow/run';
import type { CanvasNode } from '../../core/workflow/types';
import { runTools, Stopped } from '../../services/browserRuntime';
import { workflowRules } from '../../services/workflowRules';
import { toast } from '../../ui/Toasts';
import { asCanvas } from './useWorkflow';

interface Running {
  nodes: Node[];
  edges: Edge[];
  update: (id: string, patch: Record<string, unknown>) => void;
  showStep: (id: string) => void;
}


const SEE_OUTPUT = 'Click a block and open Output to see what it gave.';

// Runs one workflow here, in the browser, and says how it went: how long it took, or which step
// failed, with a way to see it and to run again. One workflow runs at a time, and `stop` ends it
// at once, keeping what had finished.
export function useRun({ nodes, edges, update, showStep }: Running) {
  const latest = useRef({ nodes, edges });
  latest.current = { nodes, edges };
  const [running, setRunning] = useState<string[] | null>(null);
  const controller = useRef<AbortController | null>(null);
  const stop = useCallback(() => controller.current?.abort(), []);

  const run = useCallback(
    async (members: string[]) => {
      const canvas = asCanvas(latest.current.nodes, latest.current.edges);
      const result = invocationsOf(canvas, members, workflowRules);
      if ('reason' in result) {
        toast({ title: result.reason, kind: 'error' });
        return;
      }
      if (controller.current) {
        toast({ title: 'A workflow is running. Stop it before you test another.', kind: 'error' });
        return;
      }
      const { invocations } = result;
      const aborter = new AbortController();
      controller.current = aborter;
      setRunning(members);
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
      let stopped = false;
      try {
        await runTools(invocations, (id, outputs, messages) => done(id, outputs, stepRun(outputs, messages)), { signal: aborter.signal });
      } catch (error) {
        stopped = error instanceof Stopped;
        const unfinished = invocations.find((invocation) => !finished.has(invocation.uniqueId));
        if (unfinished && !stopped) done(unfinished.uniqueId, {}, thrownRun(error));
        for (const invocation of invocations) if (!finished.has(invocation.uniqueId)) update(invocation.uniqueId, { isRunning: false });
      } finally {
        controller.current = null;
        setRunning(null);
      }
      if (stopped) {
        toast({ title: 'Stopped', body: finished.size > 0 ? 'The steps that had finished keep what they gave.' : 'No step had finished.' });
        return;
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
  return { run, stop, running };
}
