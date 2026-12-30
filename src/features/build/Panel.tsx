import type { Edge, Node } from '@xyflow/react';
import { Play } from 'lucide-react';
import { useContext, useState } from 'react';
import { sourcesFor, typesOfData } from '../../core/workflow/connections';
import { workflows } from '../../core/workflow/graph';
import { apart, nameOf, type Names } from '../../core/workflow/names';
import { workflowLacks } from '../../core/workflow/lacks';
import { hasValue, lacksOf, setParameter, shownParameters, type Values } from '../../core/workflow/parameters';
import { fileNameOf, kindOf, type ResultKind } from '../../core/result';
import { resultsOf } from '../../core/workflow/results';
import { bytesOf, firstLines, sizeOf, type StepRun } from '../../core/workflow/run';
import type { NodeResult } from '../../core/workflow/nodeRuns';
import { listed } from '../../core/workflow/notices';
import { isExample, ownName } from '../../core/workflow/tryTool';
import type { CanvasNode, InputNode, ToolNode, ToolParameter, ToolPort } from '../../core/workflow/types';
import { chooseFiles, download, readFiles, type ReadFile } from '../../services/files';
import { getAllTools, getTool } from '../../services/registry/catalog';
import { settings } from '../../services/settings';
import { workflowRules } from '../../services/workflowRules';
import { Button } from '../../ui/Button';
import { Checkbox } from '../../ui/Checkbox';
import { controlStyle } from '../../ui/controlStyle';
import { Field } from '../../ui/Field';
import { focusRing } from '../../ui/focus';
import { Input } from '../../ui/Input';
import { ResultView } from '../../ui/ResultView';
import { Tabs } from '../../ui/Tabs';
import { TextArea } from '../../ui/TextArea';
import { toast } from '../../ui/Toasts';
import { getDefaultExtension } from '../../core/types/typeDefinitions';
import { JoinPanel } from './JoinPanel';
import { OldResults } from './Blocks';
import { Back, BeforeTheChange, Foot, Head, Row, TestIt, textOf, Types, type PhonePanel } from './PanelParts';
import { NodeFiles, TestWith, type TestWithWorkflow } from './TestWith';
import { asCanvas } from './useWorkflow';

export interface PanelWorkflow extends TestWithWorkflow {
  update: (id: string, patch: Record<string, unknown>) => void;
  remove: (id: string) => void;
  setInput: (step: string, input: string, source: { node: string; handle: string } | null) => void;
  setResultOf: (step: string, output: string, on: boolean) => string | null;
  addFiles: (files: ReadFile[], into: string) => void;
}

export interface PanelProps {
  nodes: Node[];
  edges: Edge[];
  names: Names;
  chosen: string | null;
  tab: string;
  setTab: (tab: string) => void;
  workflow: PanelWorkflow;
  phone?: PhonePanel;
}

const PREVIEW_LINES = 20;
const MIME: Record<ResultKind, string> = { table: 'text/plain', text: 'text/plain', json: 'application/json', svg: 'image/svg+xml', binary: 'application/octet-stream' };
// Longer text is not put in a field to change, where the browser would slow down.
const TYPING_LIMIT = 100000;

// "min_quality" reads as "Min quality".
export const readable = (name: string) => {
  const spaced = name.replace(/[_-]+/g, ' ').trim();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
};

// "Stats (BCFtools)" comes from the recipe of BCFtools.
const recipeOf = (name: string) => /\(([^)]+)\)\s*$/.exec(name)?.[1] ?? name;

export function Panel(props: PanelProps) {
  const node = props.nodes.find((candidate) => candidate.id === props.chosen) as unknown as CanvasNode | undefined;
  if (!node) return <CanvasPanel {...props} />;
  if (node.type === 'inputWorkflowNode') return <DataPanel {...props} node={node} />;
  if (node.type === 'workflowNode') return <StepPanel {...props} node={node} />;
  if (node.type === 'combineNode') return <JoinPanel {...props} node={node} />;
  return <CanvasPanel {...props} />;
}

const TIPS = [
  'Click a block to see what goes in, its parameters and what comes out.',
  'Pull the dot under a block to an empty spot. You only see steps that take what it gives.',
];

function CanvasPanel({ nodes, edges, names, phone, workflow }: PanelProps) {
  const canvas = asCanvas(nodes, edges);
  const all = workflows(canvas);
  return (
    <section className={`px-5 pb-5 ${phone ? 'pt-2' : 'pt-5'}`}>
      <div className="flex items-center gap-1">
        {phone && <Back back={phone.back} />}
        <h2 className="m-0 text-[17px] leading-6 font-semibold">{phone ? 'Test with' : 'This canvas'}</h2>
      </div>
      <p className="m-0 mt-1 text-sm leading-5 text-soft">Each box is a workflow. Its play button tests it here in the browser.</p>
      {all.length === 0 ? (
        <p className="m-0 mt-4 text-sm leading-5 text-muted">Nothing on the canvas yet. Add data to start a workflow.</p>
      ) : (
        <ul aria-label="Workflows" className="m-0 mt-4 flex list-none flex-col gap-2 p-0">
          {all.map((members) => {
            const steps = canvas.nodes.filter((member) => members.includes(member.id) && member.type === 'workflowNode').length;
            const lacks = workflowLacks(canvas, members, workflowRules);
            const name = nameOf(canvas, members, names);
            return (
              <li key={members[0]} className="flex items-center gap-3 rounded-xl bg-rail px-4 py-3">
                {phone && steps > 0 && lacks.length === 0 && (
                  <button
                    type="button"
                    aria-label={`Test ${name}`}
                    onClick={() => {
                      phone.back();
                      phone.run(members);
                    }}
                    className={`m-0 inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-[10px] border-0 bg-action p-0 text-white hover:bg-action-dark ${focusRing}`}
                  >
                    <Play aria-hidden="true" size={14} fill="currentColor" />
                  </button>
                )}
                <div className="min-w-0">
                  <p title={name} className="m-0 line-clamp-2 text-[15px] leading-5 font-semibold break-words">{name}</p>
                  <p className="m-0 mt-0.5 text-[13px] leading-[18px] text-soft">
                    {steps} {steps === 1 ? 'step' : 'steps'}. {lacks.length === 0 ? (steps > 0 ? 'Ready to test here.' : 'Add a step to test it.') : 'Before it can run:'}
                  </p>
                  {lacks.length > 0 && (
                    <ul className="m-0 mt-1 list-disc pl-5 text-[13px] leading-[18px] text-soft">
                      {lacks.map((lack) => (
                        <li key={lack.text}>{lack.text}</li>
                      ))}
                    </ul>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <TestWith nodes={nodes} edges={edges} names={names} workflow={workflow} />
      <ol className="m-0 mt-5 flex list-none flex-col gap-3 p-0 text-[13px] leading-[18px] text-muted">
        {TIPS.map((tip, index) => (
          <li key={tip} className="flex gap-2.5">
            <span aria-hidden="true" className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-tint text-[11px] font-semibold text-deep">
              {index + 1}
            </span>
            {tip}
          </li>
        ))}
      </ol>
    </section>
  );
}

type StepProps = PanelProps & { node: ToolNode };

function StepPanel(props: StepProps) {
  const { node, nodes, edges, tab, setTab, workflow, phone } = props;
  const tool = getTool(node.data.label);
  const recipe = `${recipeOf(node.data.label)}${node.data.version ? ` ${node.data.version}` : ''}`;
  const meta = [tool?.bin, recipe].filter(Boolean).join(', ');
  const value = ['input', 'parameters', 'output'].includes(tab) ? tab : 'parameters';
  return (
    <>
      <Head kind="Step" name={node.data.label} meta={meta} back={phone?.back}>
        <Tabs
          label={`About ${node.data.label}`}
          value={value}
          onValueChange={setTab}
          tabs={[
            { value: 'input', label: 'Input', panel: <InputTab {...props} /> },
            { value: 'parameters', label: 'Parameters', panel: <ParametersTab key={node.id} {...props} recipe={recipe} /> },
            { value: 'output', label: 'Output', panel: <OutputTab key={node.id} {...props} /> },
          ]}
        />
      </Head>
      <Foot>
        <Button onClick={() => workflow.remove(node.id)}>Remove</Button>
        {phone && <TestIt id={node.id} canvas={asCanvas(nodes, edges)} phone={phone} before={() => setTab('output')} />}
      </Foot>
    </>
  );
}

const NOTHING = '';
const sourceLabel = (node: CanvasNode) => (node.type === 'inputWorkflowNode' && node.data.fileName ? `${node.data.label}, ${node.data.fileName}` : node.data.label);

function InputTab({ node, nodes, edges, names, workflow }: StepProps) {
  const canvas = asCanvas(nodes, edges);
  const inputs = workflowRules.toolOf(node.data.label)?.io?.inputs ?? [];
  if (inputs.length === 0) return <p className="m-0 text-sm leading-5 text-muted">This step takes nothing in.</p>;
  return (
    <div className="flex flex-col gap-5">
      {inputs.map((input) => {
        const edge = canvas.edges.find((candidate) => candidate.target === node.id && candidate.targetHandle === input.name);
        const fitting = apart(canvas, sourcesFor(canvas, node.id, input.name, workflowRules), names);
        const current = edge ? `${edge.source}\n${edge.sourceHandle ?? 'out'}` : NOTHING;
        // The block it comes from stays in the list when it does not fit, so that it can be seen.
        const from = edge && !fitting.some((source) => `${source.node}\n${source.handle}` === current) ? canvas.nodes.find((candidate) => candidate.id === edge.source) : undefined;
        const sources = from ? [{ node: from.id, handle: edge!.sourceHandle ?? 'out', label: `${sourceLabel(from)}, does not fit` }, ...fitting] : fitting;
        const id = `from-${node.id}-${input.name}`;
        return (
          <section key={input.name} aria-label={readable(input.name)}>
            {inputs.length > 1 && <h3 className="m-0 mb-1 text-sm leading-5 font-semibold">{readable(input.name)}</h3>}
            <Row name="Takes">
              <Types types={input.types} />
            </Row>
            <label htmlFor={id} className="mt-3 block text-[13px] leading-[18px] font-semibold text-soft">
              Comes from
            </label>
            <select
              id={id}
              value={current}
              onChange={(event) => {
                const [source, handle] = event.target.value.split('\n');
                workflow.setInput(node.id, input.name, event.target.value === NOTHING ? null : { node: source, handle });
              }}
              className={`${controlStyle} mt-1.5 cursor-pointer narrow:text-base`}
            >
              <option value={NOTHING}>Nothing yet</option>
              {sources.map((source) => (
                <option key={`${source.node}\n${source.handle}`} value={`${source.node}\n${source.handle}`}>
                  {source.label}
                </option>
              ))}
            </select>
          </section>
        );
      })}
    </div>
  );
}

// What an empty field says: that it is needed, or the value the recipe runs with until the person
// changes it, which does not go into the command, or that it is not set.
const placeholderOf = (parameter: ToolParameter) =>
  parameter.required ? 'Needed' : hasValue(parameter.default) ? `${String(parameter.default)} unless you change it` : 'Not set';

function ParametersTab({ node, workflow, recipe }: StepProps & { recipe: string }) {
  const tool = workflowRules.toolOf(node.data.label);
  const values: Values = node.data.paramValues ?? {};
  // In the order they had when the tab opened, so that a field stays under the hand that fills it in.
  const [order] = useState(() => shownParameters(tool, values).map((parameter) => parameter.name));
  const shown = order.flatMap((name) => tool?.parameters?.find((parameter) => parameter.name === name) ?? []);
  const lacks = lacksOf(tool, values);
  const change = (parameter: ToolParameter, value: unknown) => workflow.update(node.id, { paramValues: setParameter(values, parameter, value) });
  if (shown.length === 0) return <p className="m-0 text-sm leading-5 text-muted">This step has no parameters to set.</p>;
  return (
    <div className="flex flex-col gap-4">
      <p className="m-0 text-[13px] leading-[18px] text-muted">From the recipe of {recipe}</p>
      {shown.map((parameter) => {
        const chosen = values[parameter.name];
        const label = parameter.flag ? `${readable(parameter.name)}  ${parameter.flag}` : readable(parameter.name);
        if (parameter.type === 'flag') {
          return <Checkbox key={parameter.name} label={label} checked={chosen?.enabled === true} onCheckedChange={(checked) => change(parameter, checked)} />;
        }
        const lack = lacks.find((candidate) => candidate.parameter === parameter.name);
        const text = chosen?.enabled && hasValue(chosen.value) ? String(chosen.value) : '';
        return (
          <Field key={parameter.name} label={label} error={lack?.text}>
            <Input
              value={text}
              placeholder={placeholderOf(parameter)}
              inputMode={parameter.type === 'integer' ? 'numeric' : parameter.type === 'float' ? 'decimal' : undefined}
              onChange={(event) => change(parameter, event.target.value)}
            />
          </Field>
        );
      })}
    </div>
  );
}

// One output as it can be seen and saved.
function OutputView({ step, output, value, many, node }: { step: string; output: ToolPort; value: unknown; many: boolean; node?: string }) {
  const text = textOf(value);
  const size = bytesOf(value);
  if (size === 0) return <p className="m-0 text-sm leading-5 text-soft">It gave nothing.</p>;
  const kind = kindOf(output.types, text !== null);
  return (
    <ResultView
      name={[node, readable(output.name)].filter(Boolean).join(', ')}
      kind={kind}
      text={text}
      bytes={size}
      type={output.types[0] ?? ''}
      csv={output.types.includes('CSV')}
      onSave={() => {
        const data = (value as { data: string | Uint8Array<ArrayBuffer> }).data;
        const extension = output.types[0] ? getDefaultExtension(output.types[0]) : text !== null ? '.txt' : '.bin';
        const part = [many ? output.name : null, node ? node.replace('Node ', 'node_') : null].filter(Boolean).join('_');
        download(fileNameOf(step, part || null, extension), data, MIME[kind]);
      }}
    />
  );
}

// What each node gave, one after the other, and what it said when it failed.
function NodeOutputs({ step, runs, outputs }: { step: string; runs: NodeResult[]; outputs: ToolPort[] }) {
  const failed = runs.filter((result) => result?.run.failed);
  return (
    <div className="flex flex-col gap-3">
      {failed.length > 0 && (
        <p className="m-0 self-start rounded-md bg-bad-bg px-2 py-1 text-[13px] leading-[18px] text-bad">Failed on {listed(failed.map((result) => result.files))}</p>
      )}
      {runs.map((result) =>
        result ? (
          <section key={result.name} aria-label={`${result.name}, ${result.files}`} className="flex flex-col gap-2 border-0 border-t border-solid border-line-soft pt-3">
            <h4 className="m-0 text-sm leading-5 font-semibold">
              {result.name}, <span className="font-mono font-normal">{result.files}</span>
            </h4>
            {result.run.failed ? (
              <Failure run={result.run} />
            ) : (
              <>
                {outputs.map((output) => (
                  <OutputView key={output.name} step={step} output={output} value={result.outputs[output.name]} many={outputs.length > 1} node={result.name} />
                ))}
                <Log text={result.run.log} />
              </>
            )}
          </section>
        ) : null,
      )}
    </div>
  );
}

function OutputTab({ node, nodes, edges, workflow }: StepProps) {
  const [refused, setRefused] = useState<string | null>(null);
  const old = useContext(OldResults);
  const outputs = workflowRules.toolOf(node.data.label)?.io?.outputs ?? [];
  const coming = resultsOf(asCanvas(nodes, edges), workflowRules)[node.id] ?? [];
  const shown = node.data as ToolNode['data'] & { run?: StepRun; outputs?: Record<string, unknown>; isRunning?: boolean; progress?: string; nodeRuns?: NodeResult[] };
  const perNode = shown.nodeRuns !== undefined;
  return (
    <div className="flex flex-col gap-4">
      {shown.isRunning && <p className="m-0 text-sm leading-5 text-soft">Running{shown.progress ? `, ${shown.progress}` : ''}.</p>}
      {shown.run && !shown.isRunning && old.has(node.id) && <BeforeTheChange />}
      {!shown.run && !shown.isRunning && <p className="m-0 text-sm leading-5 text-muted">Test its workflow to see what this step gives.</p>}
      {!perNode && shown.run?.failed && <Failure run={shown.run} />}
      {outputs.map((output) => (
        <section key={output.name} aria-label={readable(output.name)} className="flex flex-col gap-2">
          {outputs.length > 1 && <h3 className="m-0 text-sm leading-5 font-semibold">{readable(output.name)}</h3>}
          <Row name="Gives">
            <Types types={output.types} />
          </Row>
          {/* Without studies no node runs it, so nothing comes back from one. */}
          {settings().studies && (
            <Checkbox
              label="Send this back from the nodes"
              checked={coming.includes(output.name)}
              onCheckedChange={(checked) => setRefused(workflow.setResultOf(node.id, output.name, checked))}
            />
          )}
          {!perNode && shown.run && !shown.run.failed && <OutputView step={node.data.label} output={output} value={shown.outputs?.[output.name]} many={outputs.length > 1} />}
        </section>
      ))}
      {refused && (
        <p role="alert" className="m-0 text-[13px] leading-[18px] font-semibold text-bad">
          {refused}
        </p>
      )}
      {/* A tool that went well can say why it gave little, or nothing. */}
      {!perNode && shown.run && !shown.run.failed && <Log text={shown.run.log} />}
      {perNode && <NodeOutputs step={node.data.label} runs={shown.nodeRuns!} outputs={outputs} />}
    </div>
  );
}

// All that the tool wrote while it ran. It opens closed, and its text is put on the page only once it is opened.
function Log({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  if (!text.trim()) return null;
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className={`cursor-pointer py-2 text-sm leading-5 font-semibold text-action ${focusRing}`}>Show the log</summary>
      {open && (
        <pre tabIndex={0} aria-label="The log" className={`m-0 max-h-80 overflow-auto rounded-lg bg-ink p-3 font-mono text-xs leading-[18px] text-white ${focusRing}`}>
          {text}
        </pre>
      )}
    </details>
  );
}

export function Failure({ run }: { run: StepRun }) {
  return (
    <div className="flex flex-col gap-2">
      <p className="m-0 text-sm leading-5 font-semibold text-bad">It failed. The tool said:</p>
      <pre className="m-0 max-h-60 overflow-auto rounded-lg bg-bad-bg p-3 font-mono text-xs leading-[18px] whitespace-pre-wrap text-ink">{run.message}</pre>
      <Log text={run.log} />
    </div>
  );
}

type DataProps = PanelProps & { node: InputNode };

// The text types some step of the catalogue takes, apart from the ones the content fits already.
function otherTextTypes(fits: string[]): string[] {
  const taken = getAllTools().flatMap((tool) => tool.inputTypes ?? tool.io?.inputs?.flatMap((input) => input.types) ?? []);
  return [...new Set(taken)].filter((type) => type !== 'TEXT' && !fits.includes(type) && !workflowRules.isBinaryType(type)).sort();
}

function DataPanel(props: DataProps) {
  const { node, nodes, edges, tab, setTab, workflow, phone } = props;
  const value = node.data.outputs?.out;
  const text = textOf(value);
  const size = bytesOf(value);
  const empty = size === 0;
  const example = isExample(node.data.label);
  const types = empty ? [] : workflowRules.detectTypes(value);
  const given = empty ? [] : typesOfData(node, workflowRules);
  // Text can be read as any text type a step of the catalogue takes, after the ones its content fits.
  const textual = !empty && (value as { kind?: unknown } | undefined)?.kind === 'text';
  const others = textual ? otherTextTypes(types) : [];
  const meta = [node.data.fileName, empty ? '' : sizeOf(size)].filter(Boolean).join(', ');
  const current = ['about', 'preview'].includes(tab) ? tab : 'about';

  const choose = async () => {
    const chosen = await chooseFiles();
    if (chosen.length === 0) return;
    const { files, problems } = await readFiles(chosen);
    for (const problem of problems) toast({ title: problem, kind: 'error' });
    workflow.addFiles(files, node.id);
  };

  const about = (
    <div className="flex flex-col gap-4">
      <div>
        <Row name="Name">{node.data.fileName ?? (empty ? 'No file yet' : example ? 'From BioChef' : 'Typed here')}</Row>
        <Row name="Size">{empty ? 'Empty' : sizeOf(size)}</Row>
        <Row name="Type">
          <Types types={given.slice(0, 1)} />
        </Row>
        {node.data.unzippedFrom && <p className="m-0 mt-1.5 text-[13px] leading-[18px] text-muted">Unzipped here from {node.data.unzippedFrom}</p>}
      </div>
      {(types.length > 1 || others.length > 0) && (
        <div>
          <label htmlFor={`read-as-${node.id}`} className="block text-[13px] leading-[18px] font-semibold text-soft">
            Read as
          </label>
          <select
            id={`read-as-${node.id}`}
            value={given[0]}
            onChange={(event) => workflow.update(node.id, { readAs: event.target.value })}
            className={`${controlStyle} mt-1.5 cursor-pointer narrow:text-base`}
          >
            {types.map((type) => (
              <option key={type} value={type}>
                {type}
              </option>
            ))}
            {others.length > 0 && (
              <optgroup label="Other types">
                {others.map((type) => (
                  <option key={type} value={type}>
                    {type}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
          <p className="m-0 mt-1.5 text-[13px] leading-[18px] text-muted">
            {types.length > 1 ? 'Its content fits more than one type. ' : ''}The steps after it read it as this one.
          </p>
        </div>
      )}
      {workflow.testWith === 'files' ? (
        <section aria-labelledby={`node-files-${node.id}`} className="flex flex-col gap-1">
          <h3 id={`node-files-${node.id}`} className="m-0 text-[13px] leading-[18px] font-semibold text-soft">
            Files, one per node
          </h3>
          <NodeFiles node={node} nodes={nodes} edges={edges} workflow={workflow} />
        </section>
      ) : (
        <Button onClick={choose}>{empty ? 'Choose a file' : 'Replace the file'}</Button>
      )}
      {!node.data.fileName && (text !== null || empty) && (text ?? '').length <= TYPING_LIMIT && (
        <Field label={empty ? 'Or type it here' : example ? 'What it holds' : 'Typed here'}>
          <TextArea rows={6} value={text ?? ''} onChange={(event) => workflow.update(node.id, { label: ownName(node.data.label), outputs: { out: { kind: 'text', data: event.target.value } }, readAs: undefined, unzippedFrom: undefined })} />
        </Field>
      )}
    </div>
  );

  const preview = empty ? (
    <p className="m-0 text-sm leading-5 text-muted">Nothing in it yet.</p>
  ) : text === null ? (
    <p className="m-0 text-sm leading-5 text-muted">Binary data, {sizeOf(size)}. It has no lines to show.</p>
  ) : (
    <pre tabIndex={0} aria-label={`The first lines of ${node.data.label}`} className={`m-0 max-h-96 overflow-auto rounded-lg bg-ink p-3 font-mono text-xs leading-[18px] text-white ${focusRing}`}>
      {firstLines(text, PREVIEW_LINES)}
    </pre>
  );

  return (
    <>
      <Head kind="Data" name={node.data.label} meta={meta} back={phone?.back}>
        <Tabs
          label={`About ${node.data.label}`}
          value={current}
          onValueChange={setTab}
          tabs={[
            { value: 'about', label: 'About', panel: about },
            { value: 'preview', label: 'Preview', panel: preview },
          ]}
        />
      </Head>
      <Foot>
        <Button onClick={() => workflow.remove(node.id)}>Remove</Button>
        {phone && <Button onClick={choose}>{empty ? 'Choose a file' : 'Use another file'}</Button>}
      </Foot>
    </>
  );
}

