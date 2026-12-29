import { useEffect, useState } from 'react';
import { Button } from '../../ui/Button';
import { Dialog, DialogClose } from '../../ui/Dialog';
import { Input } from '../../ui/Input';

// One workflow of the canvas, or all of them when `members` is null.
export interface ExportPart {
  title: string;
  // The name the file gets unless it is changed.
  fileName: string;
  blocks: number;
  // How many data blocks hold text that could go in the file.
  withText: number;
  members: string[] | null;
}

interface ExportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  // Each workflow and then all of them, or only the one there is.
  parts: ExportPart[];
  // The one it opens with: the workflow of the chosen block.
  start: number;
  onExport: (fileName: string, withData: boolean, members: string[] | null) => void;
}

const option = 'flex cursor-pointer items-start gap-2.5 rounded-[10px] border border-solid px-3.5 py-2.5 has-checked:border-action has-checked:bg-tint border-line has-focus-visible:outline-2 has-focus-visible:outline-action';

// What goes in the exported file and its name: which workflow, when there is more than one, and the
// input data, which stays out unless asked for.
export function ExportDialog({ open, onOpenChange, parts, start, onExport }: ExportDialogProps) {
  const [picked, setPicked] = useState(start);
  const part = parts[Math.min(picked, parts.length - 1)] ?? parts[0];
  const [name, setName] = useState(part?.fileName ?? '');
  const [withData, setWithData] = useState(false);
  useEffect(() => {
    if (open) setPicked(start);
  }, [open, start]);
  useEffect(() => {
    if (!open) return;
    setName(part?.fileName ?? '');
    setWithData(false);
  }, [open, part?.fileName]);
  if (!part) return null;
  const file = name.trim() || part.fileName;
  const { blocks, withText } = part;
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Export “${part.title}”`}
      description={`A JSON file that opens the same in another BioChef editor, with its ${blocks === 1 ? 'block, its' : `${blocks} blocks, their`} parameters and the version of each tool.`}
      actions={
        <>
          <DialogClose>
            <Button>Cancel</Button>
          </DialogClose>
          <Button variant="primary" onClick={() => onExport(file.endsWith('.json') ? file : `${file}.json`, withData, part.members)}>
            Export
          </Button>
        </>
      }
    >
      {parts.length > 1 && (
        <fieldset className="m-0 mb-3 flex flex-col gap-2 border-0 p-0">
          <legend className="mb-2 p-0 text-sm leading-5 font-semibold">Which workflow</legend>
          {parts.map((each, index) => (
            <label key={each.members?.[0] ?? 'all'} className={option}>
              <input type="radio" name="export-workflow" checked={each === part} onChange={() => setPicked(index)} className="mt-1 accent-action" />
              <span className="flex min-w-0 flex-col">
                <b className="text-[15px] leading-[22px] font-semibold break-words">{each.members ? each.title : 'All of them, in one file'}</b>
                <span className="text-[13px] leading-[18px] text-soft">{each.blocks === 1 ? '1 block' : `${each.blocks} blocks`}</span>
              </span>
            </label>
          ))}
        </fieldset>
      )}
      {withText > 0 && (
        <fieldset className="m-0 mb-3 flex flex-col gap-2 border-0 p-0">
          <legend className="mb-2 p-0 text-sm leading-5 font-semibold">The input data</legend>
          <label className={option}>
            <input type="radio" name="export-data" checked={!withData} onChange={() => setWithData(false)} className="mt-1 accent-action" />
            <span className="text-sm leading-5">Leave it out</span>
          </label>
          <label className={option}>
            <input type="radio" name="export-data" checked={withData} onChange={() => setWithData(true)} className="mt-1 accent-action" />
            <span className="text-sm leading-5">Put it in, from {withText === 1 ? 'its data block' : `its ${withText} data blocks`}</span>
          </label>
        </fieldset>
      )}
      <p className="m-0 mb-3 rounded-lg bg-rail px-3 py-2.5 text-sm leading-5 text-soft">
        {withData ? 'The file holds the workflow and its input data. Anyone who opens it can read the data.' : 'The file holds the workflow, never data.'}
      </p>
      <label className="mb-1 block text-sm leading-5 font-semibold" htmlFor="export-file-name">
        File name
      </label>
      <Input id="export-file-name" value={name} onChange={(event) => setName(event.target.value)} spellCheck={false} />
    </Dialog>
  );
}
