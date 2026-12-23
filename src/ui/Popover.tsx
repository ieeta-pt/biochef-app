import { Popover as BasePopover } from '@base-ui/react/popover';
import type { ReactElement, ReactNode } from 'react';
import { focusRing } from './focus';

interface PopoverProps {
  // The button that opens it.
  trigger: ReactElement;
  title?: string;
  children: ReactNode;
}

// A small card next to a button, such as the help of a field.
export function Popover({ trigger, title, children }: PopoverProps) {
  return (
    <BasePopover.Root>
      <BasePopover.Trigger render={trigger} />
      <BasePopover.Portal>
        <BasePopover.Positioner sideOffset={6} collisionPadding={8} className="z-40">
          <BasePopover.Popup className={`box-border w-[312px] max-w-[calc(100vw-16px)] rounded-xl border border-solid border-line bg-white px-3.5 py-3 font-sans text-sm leading-5 text-ink shadow-[0_12px_32px_rgba(23,28,27,.16)] ${focusRing}`}>
            {title && <BasePopover.Title className="m-0 mb-1 text-sm leading-5 font-semibold">{title}</BasePopover.Title>}
            <div className="text-soft">{children}</div>
          </BasePopover.Popup>
        </BasePopover.Positioner>
      </BasePopover.Portal>
    </BasePopover.Root>
  );
}
