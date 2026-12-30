import { useContext, useMemo } from 'react';
import { columnsOf, COMBINE_KINDS, COMBINE_NAMES, type ColumnUse, type CombineKind } from '../../core/combine';
import { fileNameOf } from '../../core/result';
import type { CombineNode } from '../../core/workflow/types';
import { download } from '../../services/files';
import { Button } from '../../ui/Button';
import { controlStyle } from '../../ui/controlStyle';
import { JoinColumns, JoinedResult } from '../../ui/JoinParts';
import { Tabs } from '../../ui/Tabs';
import { joiningOf, type Joining } from './join';
import type { PanelProps } from './Panel';
import { OldResults } from './Blocks';
import { BeforeTheChange, Foot, Head, Row, TestIt, Types } from './PanelParts';
import { asCanvas } from './useWorkflow';

type JoinProps = PanelProps & { node: CombineNode };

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
        {phone && <TestIt id={node.id} canvas={canvas} phone={phone} before={() => setTab('output')} />}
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
  const { kind, columns: uses } = node.data;
  const columns = useMemo(() => (joining.sent ? columnsOf(kind, joining.sent, uses) : []), [joining.sent, kind, uses]);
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
      <JoinColumns
        id={node.id}
        kind={node.data.kind}
        columns={columns}
        onUse={setUse}
        empty={joining.sent ? 'What the nodes sent has no columns to choose.' : 'Test its workflow to see its columns, and what it does with each.'}
      />
    </div>
  );
}

function OutputTab({ node, workflow, joining }: JoinProps & { joining: Joining }) {
  const { running, sent, combined, step } = joining;
  const old = useContext(OldResults);
  return (
    <div className="flex flex-col gap-3">
      {combined && !running && step && old.has(step.id) && <BeforeTheChange />}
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
      {combined && 'file' in combined && <JoinedResult name={node.data.label} combined={combined} onSave={() => download(fileNameOf(node.data.label, null, '.txt'), combined.file, 'text/plain')} />}
    </div>
  );
}
