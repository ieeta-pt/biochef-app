import { Dialog as BaseDialog } from '@base-ui/react/dialog';
import { X } from 'lucide-react';
import type { ReactElement, ReactNode } from 'react';
import { focusRing } from './focus';

interface DialogProps {
  // The button that opens it. Focus goes back to it when the dialog closes.
  // Without one, open and onOpenChange say when it shows.
  trigger?: ReactElement;
  title: string;
  description?: string;
  children?: ReactNode;
  // The buttons at the bottom. Wrap the one that only closes in DialogClose.
  actions?: ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

export function Dialog({ trigger, title, description, children, actions, open, onOpenChange }: DialogProps) {
  return (
    <BaseDialog.Root open={open} onOpenChange={onOpenChange ? (next) => onOpenChange(next) : undefined}>
      {trigger && <BaseDialog.Trigger render={trigger} />}
      <BaseDialog.Portal>
        <BaseDialog.Backdrop className="fixed inset-0 z-40 bg-ink/40" />
        <BaseDialog.Popup className="fixed top-1/2 left-1/2 z-50 box-border flex max-h-[calc(100vh-32px)] w-[480px] max-w-[calc(100vw-16px)] -translate-x-1/2 -translate-y-1/2 flex-col overflow-y-auto rounded-xl border border-solid border-line bg-white p-5 font-sans text-[15px] leading-[22px] text-ink shadow-[0_12px_32px_rgba(23,28,27,.14)]">
          <div className="flex items-start gap-3">
            <div className="flex min-w-0 flex-1 flex-col gap-1 pt-2">
              <BaseDialog.Title className="m-0 text-lg leading-[26px] font-semibold">{title}</BaseDialog.Title>
              {description && <BaseDialog.Description className="m-0 text-sm leading-5 text-soft">{description}</BaseDialog.Description>}
            </div>
            <BaseDialog.Close
              aria-label="Close"
              className={`m-0 inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-[10px] border-0 bg-transparent p-0 text-soft hover:bg-line-soft hover:text-ink ${focusRing}`}
            >
              <X aria-hidden="true" size={20} />
            </BaseDialog.Close>
          </div>
          {children && <div className="mt-4">{children}</div>}
          {/* The buttons stay in view when what is above is longer than the window. */}
          {actions && <div className="sticky -bottom-5 -mx-5 mt-5 -mb-5 flex flex-wrap justify-end gap-2 border-0 border-t border-solid border-line-soft bg-white px-5 pt-4 pb-5">{actions}</div>}
        </BaseDialog.Popup>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  );
}

// Closes the dialog it is in, as the button it wraps.
export function DialogClose({ children }: { children: ReactElement }) {
  return <BaseDialog.Close render={children} />;
}
