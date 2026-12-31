import { ROOM } from '../../core/workflow/room';
import { sizeOf } from '../../core/workflow/run';
import { Button } from '../../ui/Button';
import { Dialog, DialogClose } from '../../ui/Dialog';

// Asked before a test that may not fit in the page. Whether it does depends on what the tools give
// back, so the person can go on.
export function TooBig({ bytes, onRun, onClose }: { bytes: number | null; onRun: () => void; onClose: () => void }) {
  return (
    <Dialog
      open={bytes !== null}
      onOpenChange={(open) => !open && onClose()}
      title="This may be too big for this browser"
      description={`${sizeOf(bytes ?? 0)} goes in. A test here has room for about ${ROOM / 1_000_000} MB, and for more when the steps give back little. If the page runs out of room it closes, and your workflow is here when you open it again.`}
      actions={
        <>
          <DialogClose>
            <Button>Not now</Button>
          </DialogClose>
          <Button variant="primary" onClick={onRun}>Test it anyway</Button>
        </>
      }
    />
  );
}
