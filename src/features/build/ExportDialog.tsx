import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { listed } from '../../core/workflow/notices';
import { Button } from '../../ui/Button';
import { Dialog, DialogClose } from '../../ui/Dialog';
import { Input } from '../../ui/Input';
import { Spinner } from '../../ui/Spinner';

// One workflow of the canvas, or all of them when `members` is null.
export interface ExportPart {
  title: string;
  // The name the file gets unless it is changed.
  fileName: string;
  blocks: number;
  // How many data blocks hold text that could go in the file.
  withText: number;
  members: string[] | null;
  // How many steps it has, and how many values are set in them.
  steps?: number;
  values?: number;
  // Whether something of it ran, here or in a study.
  ran?: boolean;
}

// What ran of a workflow, to go in the file, and what the person is told of it, one line for each.
export interface WhatRan {
  runs: unknown[];
  lines: string[];
  // What does not go in, and why.
  missing: string[];
}

interface ExportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  // Each workflow and then all of them, or only the one there is.
  parts: ExportPart[];
  // The one it opens with: the workflow of the chosen block.
  start: number;
  readRan: (members: string[]) => Promise<WhatRan>;
  onExport: (fileName: string, withData: boolean, members: string[] | null, runs?: unknown[]) => void;
}

const option = 'flex cursor-pointer items-start gap-2.5 rounded-[10px] border border-solid px-3.5 py-2.5 has-checked:border-action has-checked:bg-tint border-line has-focus-visible:outline-2 has-focus-visible:outline-action has-disabled:cursor-default has-disabled:opacity-70';
const legend = 'mb-2 p-0 text-sm leading-5 font-semibold';

function Choice({ name, checked, onChange, disabled, title, sub }: { name: string; checked: boolean; onChange: () => void; disabled?: boolean; title: string; sub?: string }) {
  return (
    <label className={option}>
      <input type="radio" name={name} checked={checked} onChange={onChange} disabled={disabled} className="mt-1 accent-action" />
      {sub ? (
        <span className="flex min-w-0 flex-col">
          <b className="text-[15px] leading-[22px] font-semibold break-words">{title}</b>
          <span className="text-[13px] leading-[18px] text-soft">{sub}</span>
        </span>
      ) : (
        <span className="text-sm leading-5">{title}</span>
      )}
    </label>
  );
}

const Row = ({ name, children }: { name: string; children: ReactNode }) => (
  <div className="grid grid-cols-[110px_minmax(0,1fr)] gap-3 border-0 border-b border-solid border-line-soft py-2 text-sm leading-5 last:border-b-0">
    <dt className="text-soft">{name}</dt>
    <dd className="m-0 break-words">{children}</dd>
  </div>
);

// What goes in the exported file and its name: which workflow, when there is more than one, whether
// what ran goes with it, and the input data, which stays out unless asked for.
export function ExportDialog({ open, onOpenChange, parts, start, readRan, onExport }: ExportDialogProps) {
  const [picked, setPicked] = useState(start);
  const part = parts[Math.min(picked, parts.length - 1)] ?? parts[0];
  const [name, setName] = useState(part?.fileName ?? '');
  const [withData, setWithData] = useState(false);
  const [withRuns, setWithRuns] = useState(false);
  const [ran, setRan] = useState<WhatRan | 'failed' | null>(null);
  const [tries, setTries] = useState(0);
  const suggested = part ? (withRuns ? part.fileName.replace(/(\.json)?$/, '-with-runs.json') : part.fileName) : '';
  useEffect(() => {
    if (open) setPicked(start);
  }, [open, start]);
  useEffect(() => {
    if (!open) return;
    setWithData(false);
    setWithRuns(false);
  }, [open, part?.fileName]);
  useEffect(() => {
    if (open) setName(suggested);
  }, [open, suggested]);
  const members = part?.members ?? null;
  useEffect(() => {
    setRan(null);
    if (!open || !withRuns || !members) return;
    let live = true;
    readRan(members).then(
      (found) => live && setRan(found),
      (error: unknown) => {
        console.error(error);
        if (live) setRan('failed');
      },
    );
    return () => {
      live = false;
    };
    // The members of the workflow are the same while the dialog is open.
  }, [open, withRuns, members?.join(), tries]);
  if (!part) return null;
  const file = name.trim() || suggested;
  const { blocks, withText, steps = 0, values = 0 } = part;
  const read = ran && ran !== 'failed' ? ran : null;
  const holds = ['the workflow', ...(withData ? ['its input data'] : []), ...(withRuns ? ['what came out of each run'] : [])];
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Export “${part.title}”`}
      actions={
        <>
          <DialogClose>
            <Button>Cancel</Button>
          </DialogClose>
          <Button variant="primary" disabled={withRuns && !read?.runs.length} onClick={() => onExport(file.endsWith('.json') ? file : `${file}.json`, withData, members, withRuns ? read?.runs : undefined)}>
            Export
          </Button>
        </>
      }
    >
      {parts.length > 1 && (
        <fieldset className="m-0 mb-3 flex flex-col gap-2 border-0 p-0">
          <legend className={legend}>Which workflow</legend>
          {parts.map((each, index) => (
            <Choice key={each.members?.[0] ?? 'all'} name="export-workflow" checked={each === part} onChange={() => setPicked(index)} title={each.members ? each.title : 'All of them, in one file'} sub={each.blocks === 1 ? '1 block' : `${each.blocks} blocks`} />
          ))}
        </fieldset>
      )}
      <fieldset className="m-0 mb-3 flex flex-col gap-2 border-0 p-0">
        <legend className={legend}>What goes in the file</legend>
        <Choice name="export-what" checked={!withRuns} onChange={() => setWithRuns(false)} title={members ? 'The workflow' : 'The workflows'} sub={`A JSON file that opens the same in another BioChef editor, with its ${blocks === 1 ? 'block, its' : `${blocks} blocks, their`} parameters and the version of each tool.`} />
        {members && (
          <Choice
            name="export-what"
            checked={withRuns}
            onChange={() => setWithRuns(true)}
            disabled={!part.ran}
            title="The workflow and what ran"
            sub={part.ran ? 'Adds each run, with what came out of it, so someone else can repeat the analysis and compare.' : 'Nothing of it ran yet. Test it here, or run it in a study.'}
          />
        )}
      </fieldset>
      {withText > 0 && (
        <fieldset className="m-0 mb-3 flex flex-col gap-2 border-0 p-0">
          <legend className={legend}>The input data</legend>
          <Choice name="export-data" checked={!withData} onChange={() => setWithData(false)} title="Leave it out" />
          <Choice name="export-data" checked={withData} onChange={() => setWithData(true)} title={`Put it in, from ${withText === 1 ? 'its data block' : `its ${withText} data blocks`}`} />
        </fieldset>
      )}
      {withRuns && (
        <dl aria-label="What goes in" className="m-0 mb-3">
          <Row name="Steps">{steps === 1 ? '1 step, with its tool’s version and digest' : `${steps} steps, each with its tool’s version and digest`}</Row>
          <Row name="Parameters">{values === 0 ? 'No value set' : values === 1 ? '1 value set' : `${values} values set`}</Row>
          <Row name="Runs">
            {ran === null && <Spinner label="Reading what ran" />}
            {ran === 'failed' && (
              <span className="flex flex-wrap items-center gap-3 text-bad">
                What ran in the study could not be read. <Button onClick={() => setTries((n) => n + 1)}>Try again</Button>
              </span>
            )}
            {read && (
              <>
                {read.lines.map((line) => <span key={line} className="block">{line}</span>)}
                {read.missing.map((line) => <span key={line} className="block text-warn">{line}</span>)}
              </>
            )}
          </Row>
        </dl>
      )}
      <p className="m-0 mb-3 rounded-lg bg-rail px-3 py-2.5 text-sm leading-5 text-soft">
        {holds.length === 1 ? 'The file holds the workflow, never data.' : `The file holds ${listed(holds)}. Anyone who opens it can read ${withRuns ? 'them' : 'the data'}.`}
      </p>
      <label className="mb-1 block text-sm leading-5 font-semibold" htmlFor="export-file-name">
        File name
      </label>
      <Input id="export-file-name" value={name} onChange={(event) => setName(event.target.value)} spellCheck={false} />
    </Dialog>
  );
}
