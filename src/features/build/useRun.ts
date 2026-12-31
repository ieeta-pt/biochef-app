import { useCallback, useEffect, useRef, useState } from 'react';
import type { Edge, Node } from '@xyflow/react';
import { hasFiles, nodeName, type TestWith } from '../../core/workflow/nodeFiles';
import { failedNotice, overall, runEachNode, type NodeResult } from '../../core/workflow/nodeRuns';
import { listed } from '../../core/workflow/notices';
import { seconds } from '../../core/workflow/run';
import type { CanvasNode } from '../../core/workflow/types';
import { runTools, Stopped } from '../../services/browserRuntime';
import { workflowRules } from '../../services/workflowRules';
import { closeToast, toast as show, type ToastOptions } from '../../ui/Toasts';
import { ranOn } from '../../core/workflow/stale';
import { asCanvas } from './useWorkflow';

interface Running {
  nodes: Node[];
  edges: Edge[];
  testWith: TestWith;
  update: (id: string, patch: Record<string, unknown>) => void;
  showStep: (id: string) => void;
}

const SEE_OUTPUT = 'Click a block and open Output to see what it gave.';

// Runs one workflow here, in the browser, once or once for each node, and says how it went: how
// long it took, or which step failed and on which files, with a way to see it and to run again.
// One workflow runs at a time, and `stop` ends it at once, keeping what had finished.
export function useRun({ nodes, edges, testWith, update, showStep }: Running) {
  const latest = useRef({ nodes, edges, testWith });
  latest.current = { nodes, edges, testWith };
  const [running, setRunning] = useState<string[] | null>(null);
  const controller = useRef<AbortController | null>(null);
  const stop = useCallback(() => controller.current?.abort(), []);
  // Leaving the builder stops a test, as the stop button does: nothing would be there to take what it gives.
  useEffect(() => stop, [stop]);
  // A new test takes away what the last one said, so that an old error is not left beside a new
  // result. So does opening the file dialog, which it would lie over.
  const said = useRef<string[]>([]);
  const toast = useCallback((notice: ToastOptions) => void said.current.push(show(notice)), []);
  const hush = useCallback(() => said.current.splice(0).forEach(closeToast), []);

  const run = useCallback(
    async (members: string[]) => {
      if (controller.current) {
        toast({ title: 'A workflow is running. Stop it before you test another.', kind: 'error' });
        return;
      }
      hush();
      const canvas = asCanvas(latest.current.nodes, latest.current.edges);
      const perNode = latest.current.testWith === 'files' && hasFiles(canvas, members);
      const aborter = new AbortController();
      controller.current = aborter;
      const started = performance.now();
      const at = new Date().toISOString();
      const results: Record<string, NodeResult[]> = {};
      let finishedSteps = 0;
      let steps: string[] = [];
      let tested: Awaited<ReturnType<typeof runEachNode>>;
      try {
        tested = await runEachNode({
          canvas,
          members,
          rules: workflowRules,
          perNode,
          runOne: (invocations, done) => runTools(invocations, done, { signal: aborter.signal }),
          ends: (error) => error instanceof Stopped,
          starting: (index, count, ids) => {
            steps = ids;
            if (index === 0) setRunning(members);
            const progress = count > 1 ? `${nodeName(index)}, ${index + 1} of ${count}` : undefined;
            // Each step keeps what it runs on, to tell later whether its result is from before a change.
            const on = (id: string) => {
              const ran = ranOn(canvas, id, workflowRules, perNode ? 'files' : 'example');
              return ran && { ...ran, at };
            };
            for (const id of ids) update(id, { ran: on(id), isRunning: true, progress, ...(index === 0 ? { outputs: {}, run: undefined, nodeRuns: undefined } : {}) });
          },
          finished: (id, index, result) => {
            finishedSteps += 1;
            (results[id] ??= [])[index] = result;
            const all = results[id];
            update(id, {
              isRunning: false,
              progress: undefined,
              outputs: all.find(Boolean)?.outputs ?? {},
              run: overall(all),
              nodeRuns: perNode ? [...all] : undefined,
            });
          },
        });
      } catch (error) {
        for (const id of steps) if (!results[id]) update(id, { isRunning: false, progress: undefined });
        for (const node of latest.current.nodes) if ((node.data as { isRunning?: boolean }).isRunning) update(node.id, { isRunning: false, progress: undefined });
        if (error instanceof Stopped) {
          toast({ title: 'Stopped', body: finishedSteps > 0 ? 'The steps that had finished keep what they gave.' : 'No step had finished.' });
        } else {
          toast({ title: 'The test could not run.', body: error instanceof Error ? error.message : String(error), kind: 'error' });
        }
        return;
      } finally {
        controller.current = null;
        setRunning(null);
      }
      if ('reason' in tested) {
        const { step } = tested;
        toast({ title: tested.reason, body: tested.why, kind: 'error', actions: step ? [{ label: 'Show the step', onClick: () => showStep(step) }] : undefined });
        return;
      }
      const again = () => run(members);
      const failure = tested.failures[0];
      if (failure) {
        toast({
          ...failedNotice(tested, perNode),
          kind: 'error',
          actions: [
            { label: 'Show the step', onClick: () => showStep(failure.id) },
            { label: 'Run again', onClick: again },
          ],
        });
        return;
      }
      const time = seconds(performance.now() - started);
      if (perNode && tested.count > 1) {
        toast({ title: `Tested on ${tested.count} nodes in ${time}`, body: SEE_OUTPUT });
        return;
      }
      const data = (canvas.nodes as CanvasNode[]).filter((node) => node.type === 'inputWorkflowNode' && members.includes(node.id)).map((node) => (node.type === 'inputWorkflowNode' ? node.data.fileName ?? node.data.label : ''));
      const on = data.length > 0 ? ` on ${listed([...new Set(data)])}` : '';
      toast({ title: `Tested${on} in ${time}`, body: SEE_OUTPUT });
    },
    [update, showStep, toast, hush],
  );
  return { run, stop, running, hush };
}
