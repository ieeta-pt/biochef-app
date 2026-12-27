import { Play } from 'lucide-react';
import { useMemo } from 'react';
import { columnsOf, COMBINE_KINDS, COMBINE_NAMES, type ColumnUse, type CombineKind } from '../../core/combine';
import { fileNameOf } from '../../core/result';
import { readTables } from '../../core/table';
import { workflows } from '../../core/workflow/graph';
import type { CombineNode } from '../../core/workflow/types';
import { download } from '../../services/files';
import { Button } from '../../ui/Button';
import { controlStyle } from '../../ui/controlStyle';
import { ResultTables } from '../../ui/ResultTable';
import { TextView } from '../../ui/ResultView';
import { Tabs } from '../../ui/Tabs';
import { joiningOf, type Joining } from './join';
import type { PanelProps } from './Panel';
import { Foot, Head, Row, Types } from './PanelParts';
import { asCanvas } from './useWorkflow';

type JoinProps = PanelProps & { node: CombineNode };

const ADDS: Record<CombineKind, string> = { sum: 'Adds up', mean: 'Takes the mean', side: 'Goes side by side' };
const USE_NAMES: Record<ColumnUse, string> = { add: '', name: 'Names the row', out: 'Left out' };
const note = 'm-0 text-[13px] leading-[18px] text-muted';
const said = 'm-0 text-sm leading-5 text-ink';

export function JoinPanel(props: JoinProps) {
  const { node, nodes, edges, tab, setTab, workflow, phone } = props;
  const canvas = asCanvas(nodes, edges);
  const joining = useMemo(() => joiningOf(asCanvas(nodes, edges), node), [nodes, edges, node]);
  const value = ['input', 'parameters', 'output'].includes(tab) ? tab : 'parameters';
  return (
    <>
      <Head kind="Joins results from nodes" name={node.data.label} meta="In your editor" back={phone?.back}>
        <Tabs
          label={`About ${node.data.label}`}
          value={value}
          onValueChange={setTab}
          tabs={[
            { value: 'input', label: 'Input', panel: <InputTab joining={joining} /> },
            { value: 'parameters', label: 'Parameters', panel: <ParametersTab {...props} joining={joining} /> },
            { value: 'output', label: 'Output', panel: <OutputTab {...props} joining={joining} /> },
          ]}
        />
      </Head>
      <Foot>
        <Button onClick={() => workflow.remove(node.id)}>Remove</Button>
        {phone && (
          <Button
            variant="primary"
            onClick={() => {
              setTab('output');
              phone.run(workflows(canvas).find((ids) => ids.includes(node.id)) ?? [node.id]);
            }}
          >
            <Play aria-hidden="true" size={14} fill="currentColor" />
            Test it
          </Button>
        )}
      </Foot>
    </>
  );
}

function InputTab({ joining }: { joining: Joining }) {
  const { step, output, sent } = joining;
  return (
    <div className="flex flex-col gap-3">
      <div>
        <Row name="Takes">{step ? `${output} of ${step.data.label}` : 'Nothing yet'}</Row>
        <Row name="From">{sent ? (sent.length === 1 ? '1 node' : `${sent.length} nodes`) : 'Each node of a test'}</Row>
      </div>
      {!step && <p className={note}>Pull the dot under a step onto this block, and it joins what that step gives in each node.</p>}
      <p className={note}>It runs here, in your editor, and never in a node, because no node sees what the others send.</p>
    </div>
  );
}

function ParametersTab({ node, workflow, joining }: JoinProps & { joining: Joining }) {
  const columns = joining.sent ? columnsOf(joining.sent, node.data.columns) : [];
  const setKind = (kind: CombineKind) => workflow.update(node.id, { kind, label: COMBINE_NAMES[kind] });
  const setUse = (key: string, use: ColumnUse) => workflow.update(node.id, { columns: { ...node.data.columns, [key]: use } });
  return (
    <div className="flex flex-col gap-4">
      <div>
        <label htmlFor={`join-kind-${node.id}`} className="block text-[13px] leading-[18px] font-semibold text-soft">
          How it joins
        </label>
        <select id={`join-kind-${node.id}`} value={node.data.kind} onChange={(event) => setKind(event.target.value as CombineKind)} className={`${controlStyle} mt-1.5 cursor-pointer narrow:text-base`}>
          {COMBINE_KINDS.map((kind) => (
            <option key={kind} value={kind}>
              {COMBINE_NAMES[kind]}
            </option>
          ))}
        </select>
        {node.data.kind === 'mean' && <p className={`${note} mt-1.5`}>Each node counts the same, whatever its size.</p>}
      </div>
      <section aria-labelledby={`join-columns-${node.id}`} className="flex flex-col gap-1">
        <h3 id={`join-columns-${node.id}`} className="m-0 text-[13px] leading-[18px] font-semibold text-soft">
          Columns
        </h3>
        {columns.length === 0 ? (
          <p className={note}>{joining.sent ? 'What the nodes sent has no columns to choose.' : 'Test its workflow to see its columns, and what it does with each.'}</p>
        ) : (
          columns.map((column) => (
            <div key={column.key} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-center gap-3 border-0 border-b border-solid border-line-soft py-2 text-sm leading-5">
              <label htmlFor={`join-${node.id}-${column.key}`} className="break-words text-ink">
                {column.key}
              </label>
              {column.numeric ? (
                <select id={`join-${node.id}-${column.key}`} value={column.use} onChange={(event) => setUse(column.key, event.target.value as ColumnUse)} className={`${controlStyle} cursor-pointer narrow:text-base`}>
                  {(['add', 'name', 'out'] as ColumnUse[]).map((use) => (
                    <option key={use} value={use}>
                      {use === 'add' ? ADDS[node.data.kind] : USE_NAMES[use]}
                    </option>
                  ))}
                </select>
              ) : (
                <span id={`join-${node.id}-${column.key}`} className="text-soft">
                  Names the row
                </span>
              )}
            </div>
          ))
        )}
      </section>
    </div>
  );
}

function OutputTab({ node, workflow, joining }: JoinProps & { joining: Joining }) {
  const { running, sent, combined } = joining;
  return (
    <div className="flex flex-col gap-3">
      <Row name="Gives">
        <Types types={['TEXT']} />
      </Row>
      {running && <p className="m-0 text-sm leading-5 text-soft">Running. It joins once every node has sent its result.</p>}
      {!running && !combined && <p className="m-0 text-sm leading-5 text-muted">Test its workflow to see what this block gives.</p>}
      {combined && 'missing' in combined && (
        <>
          <p className="m-0 self-start rounded-md bg-warn-bg px-2 py-1 text-[13px] leading-[18px] text-warn">Waiting. {combined.missing.join(' and ')} sent nothing</p>
          <ul className="m-0 flex list-none flex-col gap-1 p-0 text-sm leading-5">
            {sent!.map((one) => (
              <li key={one.name}>
                {one.name} {combined.missing.includes(one.name) ? 'sent nothing' : 'sent its result'}
              </li>
            ))}
          </ul>
          <p className={said}>{combined.message}</p>
          <div>
            <Button onClick={() => workflow.update(node.id, { leaveOut: combined.missing })}>{combined.only}</Button>
          </div>
        </>
      )}
      {combined && 'refused' in combined && (
        <>
          <p className="m-0 text-sm leading-5 font-semibold text-bad">{combined.refused}</p>
          {combined.side && node.data.kind !== 'side' && (
            <div>
              <Button onClick={() => workflow.update(node.id, { kind: 'side', label: COMBINE_NAMES.side })}>Keep side by side instead</Button>
            </div>
          )}
        </>
      )}
      {combined && 'file' in combined && (
        <>
          {combined.notes.map((text) => (
            <p key={text} className={said}>
              {text}
            </p>
          ))}
          {combined.tables && <ResultTables name={`What ${node.data.label} gave`} tables={combined.tables} />}
          {combined.sections?.map((section) => <Section key={section.name} name={section.name} text={section.text} />)}
          <div>
            <Button onClick={() => download(fileNameOf(node.data.label, null, '.txt'), combined.file, 'text/plain')}>Save as a file</Button>
          </div>
        </>
      )}
    </div>
  );
}

function Section({ name, text }: { name: string; text: string }) {
  const tables = useMemo(() => readTables(text), [text]);
  return (
    <section aria-label={name} className="flex flex-col gap-2 border-0 border-t border-solid border-line-soft pt-3">
      <h4 className="m-0 text-sm leading-5 font-semibold">{name}</h4>
      {tables ? <ResultTables name={`What ${name} sent`} tables={tables} /> : <TextView name={name} text={text} />}
    </section>
  );
}
