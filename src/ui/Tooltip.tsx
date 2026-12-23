import { Tooltip as BaseTooltip } from '@base-ui/react/tooltip';
import type { ReactElement } from 'react';

interface TooltipProps {
  // What it is about. It must also have its own name, as the tooltip only adds to it.
  children: ReactElement;
  text: string;
  side?: 'top' | 'right' | 'bottom' | 'left';
}

export function Tooltip({ children, text, side = 'top' }: TooltipProps) {
  return (
    <BaseTooltip.Root>
      <BaseTooltip.Trigger render={children} />
      <BaseTooltip.Portal>
        <BaseTooltip.Positioner side={side} sideOffset={8} collisionPadding={8} className="z-50">
          <BaseTooltip.Popup className="box-border max-w-[240px] rounded-lg bg-toast px-2.5 py-2 font-sans text-[13px] leading-[18px] text-white">
            {text}
          </BaseTooltip.Popup>
        </BaseTooltip.Positioner>
      </BaseTooltip.Portal>
    </BaseTooltip.Root>
  );
}
