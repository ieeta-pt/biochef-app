import { useState } from 'react';
import type { ReactNode } from 'react';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { Checkbox } from '../ui/Checkbox';
import { Dialog, DialogClose } from '../ui/Dialog';
import { Empty } from '../ui/Empty';
import { Field } from '../ui/Field';
import { Input } from '../ui/Input';
import { NodeMark } from '../ui/NodeMark';
import { Page } from '../ui/Page';
import { Popover } from '../ui/Popover';
import { Segmented } from '../ui/Segmented';
import { Spinner } from '../ui/Spinner';
import { Tabs } from '../ui/Tabs';
import { TextArea } from '../ui/TextArea';
import { Toasts, toast } from '../ui/Toasts';
import { Tooltip } from '../ui/Tooltip';
import { TypeTag } from '../ui/TypeTag';

// Every shared component in every state, at /#/ui. Only in development.
export default function UiGallery() {
  const [role, setRole] = useState<'runs' | 'gets'>('runs');
  const [tab, setTab] = useState<'status' | 'versions' | 'results'>('status');
  const [agreed, setAgreed] = useState(true);
  const [notified, setNotified] = useState(false);

  return (
    <Page title="Components" lead="Every shared component, in each of its states." actions={<Button variant="primary">New study</Button>}>
      <div className="flex flex-col gap-6">
        <Section title="Buttons">
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="primary">Save</Button>
            <Button>Cancel</Button>
            <Button variant="danger">Leave the study</Button>
            <Button variant="link">See the results</Button>
            <Button variant="primary" busy>
              Sending
            </Button>
            <Button variant="primary" disabled>
              Run
            </Button>
          </div>
        </Section>

        <Section title="Fields">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Name" help="Everyone in the study sees it.">
              <Input placeholder="Allele frequency" />
            </Field>
            <Field label="Ends on" error="Pick a day after today.">
              <Input defaultValue="2026-12-01" />
            </Field>
            <Field label="Goal" help="One or two sentences.">
              <TextArea defaultValue="Count the variants in each node." />
            </Field>
            <Field label="Proposer" disabled>
              <Input defaultValue="Researcher A" />
            </Field>
          </div>
          <div className="mt-4 flex flex-col gap-2">
            <Checkbox label="Only totals leave the nodes" help="No row of data leaves a node." checked={agreed} onCheckedChange={setAgreed} />
            <Checkbox label="Tell me when it ends" checked={notified} onCheckedChange={setNotified} />
            <Checkbox label="Share with every node" help="Not in version 1." checked={false} onCheckedChange={() => undefined} disabled />
          </div>
        </Section>

        <Section title="Choices">
          <Segmented
            label="Role"
            value={role}
            onValueChange={setRole}
            options={[
              { value: 'runs', label: 'Runs workflows' },
              { value: 'gets', label: 'Gets results' },
            ]}
          />
          <div className="mt-4">
            <Tabs
              label="Study"
              value={tab}
              onValueChange={setTab}
              tabs={[
                { value: 'status', label: 'Status', panel: <p className="m-0 text-sm text-soft">Two of three nodes answered.</p> },
                { value: 'versions', label: 'Versions and members', panel: <p className="m-0 text-sm text-soft">Version 2 is in use.</p> },
                { value: 'results', label: 'Results', panel: <p className="m-0 text-sm text-soft">No results yet.</p> },
              ]}
            />
          </div>
        </Section>

        <Section title="Over the page">
          <div className="flex flex-wrap items-center gap-2">
            <Dialog
              trigger={<Button>Open a dialog</Button>}
              title="Leave the study?"
              description="You stop getting its results. The others carry on without you."
              actions={
                <>
                  <DialogClose>
                    <Button>Cancel</Button>
                  </DialogClose>
                  <DialogClose>
                    <Button variant="danger">Leave the study</Button>
                  </DialogClose>
                </>
              }
            />
            <Popover trigger={<Button variant="link">What is a node?</Button>} title="A node">
              A computer that holds data and runs the steps of a study next to it.
            </Popover>
            <Tooltip text="Copies the code of your key">
              <Button>Copy</Button>
            </Tooltip>
            <Button onClick={() => toast({ title: 'Results are ready', body: 'Allele frequency 4, added up from Node A and Node C.', action: { label: 'See the results', onClick: () => undefined } })}>
              Show a notice
            </Button>
            <Button onClick={() => toast({ kind: 'error', title: 'Node B still doesn’t answer', body: 'It last answered at 10:02. Its part of the run waits.' })}>
              Show an error
            </Button>
          </div>
        </Section>

        <Section title="Marks">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="ok">Answers</Badge>
            <Badge tone="warn">Waiting</Badge>
            <Badge tone="bad">Refused</Badge>
            <Badge tone="neutral">Draft</Badge>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {['VCF', 'TEXT', 'TSV', 'BED', 'FASTA', 'FASTQ', 'JSON'].map((type) => (
              <TypeTag key={type} type={type} />
            ))}
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-4">
            {['Node A', 'Node B', 'Node C', 'Node D'].map((name, index) => (
              <span key={name} className="inline-flex items-center gap-2 text-sm">
                <NodeMark index={index} letter={name.slice(-1)} name={name} nameShown />
                {name}
              </span>
            ))}
            <NodeMark index={0} letter="A" name="Node A" size="small" />
            <NodeMark index={1} letter="B" name="Node B" size="large" />
          </div>
        </Section>

        <Section title="Waiting and empty">
          <Spinner label="Loading the studies" />
          <Empty title="No studies yet" action={<Button variant="primary">New study</Button>}>
            Start a study to run a workflow in the nodes that hold the data.
          </Empty>
        </Section>
      </div>
      <Toasts />
    </Page>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card>
      <h2 className="m-0 mb-4 text-base leading-[22px] font-semibold">{title}</h2>
      {children}
    </Card>
  );
}
