import type { Edge, Node } from '@xyflow/react';
import { Radio } from '@base-ui/react/radio';
import { RadioGroup } from '@base-ui/react/radio-group';
import { X } from 'lucide-react';
import { workflows } from '../../core/workflow/graph';
import { nameOf, type Names } from '../../core/workflow/names';
import { calledIn, fileProblem, filesOf, hasFiles, nodeName, nodesOf, runsOn, type TestWith as Choice } from '../../core/workflow/nodeFiles';
import { needsFile } from '../../core/workflow/parameters';
import { bytesOf, sizeOf } from '../../core/workflow/run';
import type { InputNode } from '../../core/workflow/types';
import { chooseFiles, readFiles, type ReadFile } from '../../services/files';
import { workflowRules } from '../../services/workflowRules';
import { focusRing } from '../../ui/focus';
import { toast } from '../../ui/Toasts';
import { asCanvas } from './useWorkflow';

export interface TestWithWorkflow {
  testWith: Choice;
  setTestWith: (choice: Choice) => void;
  addNodeFiles: (into: string, files: ReadFile[]) => void;
  removeNodeFile: (from: string, index: number) => void;
}

const CHOICES: { value: Choice; label: string; help: string }[] = [
  { value: 'example', label: 'The data in each block', help: '' },
  { value: 'files', label: 'My files, one per node', help: 'Each file runs as if it were one node.' },
];

const linkStyle = `m-0 cursor-pointer self-start border-0 bg-transparent p-0 font-sans text-sm leading-5 font-semibold text-action underline underline-offset-2 narrow:min-h-11 narrow:text-base ${focusRing}`;

// The files of one data block, each with the node it stands for, why it cannot run when it cannot,
// and a way to add more.
export function NodeFiles({ node, nodes, edges, workflow }: { node: InputNode; nodes: Node[]; edges: Edge[]; workflow: TestWithWorkflow }) {
  const files = filesOf(node);
  const canvas = asCanvas(nodes, edges);
  const members = workflows(canvas).find((ids) => ids.includes(node.id)) ?? [node.id];
  const called = calledIn(canvas, members).get(node.id);
  const add = async () => {
    const chosen = await chooseFiles();
    if (chosen.length === 0) return;
    const { files: read, problems } = await readFiles(chosen);
    for (const problem of problems) toast({ title: problem, kind: 'error' });
    workflow.addNodeFiles(node.id, read);
  };
  return (
    <div className="flex flex-col gap-1">
      {files.length === 0 ? (
        <p className="m-0 text-[13px] leading-[18px] text-muted">
          No file yet. Add one for each node.{needsFile(node) || hasFiles(canvas, members) ? '' : ' Until then a test runs once, on the data in the block.'}
        </p>
      ) : (
        <ul aria-label={`Files of ${called}`} className="m-0 flex list-none flex-col p-0">
          {files.map((file, index) => {
            const name = file.fileName ?? 'A file';
            const type = workflowRules.detectTypes(file.out)[0];
            const problem = fileProblem(canvas, node, file, workflowRules);
            return (
              <li key={`${index}-${name}`} className="flex items-start gap-2 py-1.5">
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate font-mono text-[13px] leading-[18px] text-ink">{name}</span>
                  <span className="text-xs leading-4 text-muted">{[type, sizeOf(bytesOf(file.out))].filter(Boolean).join(', ')}</span>
                  {problem && <span className="text-xs leading-4 font-semibold text-bad">{problem}</span>}
                </span>
                <span className="shrink-0 text-xs leading-[18px] font-semibold text-deep">as {nodeName(index)}</span>
                <button
                  type="button"
                  aria-label={`Remove ${name}, ${nodeName(index)}`}
                  onClick={() => workflow.removeNodeFile(node.id, index)}
                  className={`m-0 -my-1 inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent p-0 text-muted hover:bg-hover hover:text-ink narrow:size-11 ${focusRing}`}
                >
                  <X aria-hidden="true" size={14} />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <button type="button" onClick={() => void add()} className={linkStyle}>
        Add files
      </button>
    </div>
  );
}

// Which node gets which file, when a workflow takes more than one data block.
function Pairs({ nodes, edges, members }: { nodes: Node[]; edges: Edge[]; members: string[] }) {
  const result = nodesOf(asCanvas(nodes, edges), members);
  if ('problem' in result) {
    return (
      <p role="alert" className="m-0 text-[13px] leading-[18px] font-semibold text-bad">
        {result.problem}
      </p>
    );
  }
  if (result.count === 0) return null;
  return (
    <ul aria-label="Files of each node" className="m-0 flex list-none flex-col gap-1 rounded-lg bg-rail p-3 text-[13px] leading-[18px]">
      {result.pairs.map((files, index) => (
        <li key={index}>
          <b className="font-semibold">{nodeName(index)}</b>: <span className="font-mono">{files.join(' and ')}</span>
        </li>
      ))}
    </ul>
  );
}

// What a test of the canvas runs on.
export function TestWith({ nodes, edges, names, workflow }: { nodes: Node[]; edges: Edge[]; names: Names; workflow: TestWithWorkflow }) {
  const canvas = asCanvas(nodes, edges);
  const all = workflows(canvas)
    .map((members) => ({ members, blocks: canvas.nodes.filter((node): node is InputNode => node.type === 'inputWorkflowNode' && members.includes(node.id)) }))
    .filter(({ blocks }) => blocks.length > 0);
  return (
    <section aria-labelledby="test-with" className="mt-5 border-0 border-t border-solid border-line-soft pt-4">
      <h3 id="test-with" className="m-0 text-[13px] leading-[18px] font-semibold text-soft">
        Test with
      </h3>
      <RadioGroup aria-labelledby="test-with" value={workflow.testWith} onValueChange={(next) => workflow.setTestWith(next as Choice)} className="mt-2 flex flex-col gap-1">
        {CHOICES.map((choice) => (
          <label key={choice.value} className="flex cursor-pointer items-start gap-3 py-1.5 narrow:min-h-11">
            <Radio.Root
              value={choice.value}
              className={`mt-0.5 box-border flex size-[18px] shrink-0 cursor-pointer items-center justify-center rounded-full border-2 border-solid border-field bg-white p-0 data-checked:border-action ${focusRing}`}
            >
              <Radio.Indicator className="size-2 rounded-full bg-action data-unchecked:hidden" />
            </Radio.Root>
            <span className="flex flex-col">
              <span className="text-sm leading-5 font-semibold text-ink">{choice.label}</span>
              <span className="text-[13px] leading-[18px] text-muted">{choice.value === 'example' ? runsOn(all.flatMap(({ blocks }) => blocks)) : choice.help}</span>
            </span>
          </label>
        ))}
      </RadioGroup>
      {workflow.testWith === 'files' && (
        <div className="mt-2 flex flex-col gap-4 pl-[30px]">
          {all.length === 0 && <p className="m-0 text-[13px] leading-[18px] text-muted">Add a data block to give it a file for each node.</p>}
          {all.map(({ members, blocks }) => (
            <div key={members[0]} className="flex flex-col gap-3">
              {all.length > 1 && <h4 className="m-0 text-[13px] leading-[18px] font-semibold">{nameOf(canvas, members, names)}</h4>}
              {blocks.map((block) => (
                <div key={block.id} className="flex flex-col gap-1">
                  {blocks.length > 1 && <h5 className="m-0 text-xs leading-4 font-semibold text-soft">{calledIn(canvas, members).get(block.id)}</h5>}
                  <NodeFiles node={block} nodes={nodes} edges={edges} workflow={workflow} />
                </div>
              ))}
              {blocks.length > 1 && <Pairs nodes={nodes} edges={edges} members={members} />}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
