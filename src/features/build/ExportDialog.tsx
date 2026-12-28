import { useEffect, useState } from 'react';
import { Button } from '../../ui/Button';
import { Dialog, DialogClose } from '../../ui/Dialog';
import { Input } from '../../ui/Input';

interface ExportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  // The name the file gets unless it is changed.
  fileName: string;
  blocks: number;
  // How many data blocks hold text that could go in the file.
  withText: number;
  onExport: (fileName: string, withData: boolean) => void;
}

const option = 'flex cursor-pointer items-start gap-2.5 rounded-[10px] border border-solid px-3.5 py-2.5 has-checked:border-action has-checked:bg-tint border-line has-focus-visible:outline-2 has-focus-visible:outline-action';

// What goes in the exported file and its name. The input data stays out unless asked for.
export function ExportDialog({ open, onOpenChange, title, fileName, blocks, withText, onExport }: ExportDialogProps) {
  const [name, setName] = useState(fileName);
  const [withData, setWithData] = useState(false);
  useEffect(() => {
    if (!open) return;
    setName(fileName);
    setWithData(false);
  }, [open, fileName]);
  const file = name.trim() || fileName;
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Export “${title}”`}
      description={`A JSON file that opens the same in another BioChef editor, with its ${blocks === 1 ? 'block' : `${blocks} blocks`}, their parameters and the version of each tool.`}
      actions={
        <>
          <DialogClose>
            <Button>Cancel</Button>
          </DialogClose>
          <Button variant="primary" onClick={() => onExport(file.endsWith('.json') ? file : `${file}.json`, withData)}>
            Export
          </Button>
        </>
      }
    >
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
