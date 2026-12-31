import { listed } from '../../core/workflow/notices';
import type { InStudy } from '../../core/workflow/inStudy';
import { Button } from '../../ui/Button';

interface Props {
  name: string;
  study: InStudy;
  // What changed since the version the nodes approved.
  changes: string[];
  // Whether the panel lies over the right of the canvas, as on a narrow window.
  covered: boolean;
  onNew: () => void;
  onCopy: () => void;
  onUndo: () => void;
}

// Asks what a change to a workflow that nodes approved is for: a new version, which they have to
// approve, or a copy to test. It stands at the top of the canvas, so that the field someone is
// typing in stays where it is.
export function ApprovedChange({ name, study, changes, covered, onNew, onCopy, onUndo }: Props) {
  const { version, next, approved } = study;
  const what = changes.length === 1 ? changes[0] : `You made ${changes.length} changes.`;
  return (
    <div role="status" className={`absolute top-0 left-0 z-[12] box-border flex flex-wrap items-center gap-x-5 gap-y-2.5 border-0 border-b border-solid border-[#f3d9a6] bg-warn-bg px-5 py-3 font-sans ${covered ? 'right-[348px]' : 'right-0'}`}>
      <div className="flex min-w-0 flex-[1_1_360px] flex-col gap-0.5 text-[13px] leading-[18px] text-warn">
        <b className="text-sm leading-5 font-semibold break-words text-ink">This change makes version {next} of {name}</b>
        <span className="break-words">
          {what} {listed(approved, approved.length)} {approved.length === 1 ? 'has' : 'have'} to approve version {next}. Version {version} stays as it is and still runs.
        </span>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" onClick={onNew}>Make version {next}</Button>
        <Button onClick={onCopy}>Make a copy to test</Button>
        <Button onClick={onUndo}>{changes.length === 1 ? 'Undo the change' : 'Undo the changes'}</Button>
      </div>
    </div>
  );
}
