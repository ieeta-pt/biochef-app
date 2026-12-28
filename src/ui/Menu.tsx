import { Menu as BaseMenu } from '@base-ui/react/menu';
import { Fragment } from 'react';
import type { ReactElement } from 'react';
import { focusRing } from './focus';

export interface MenuItem {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  // A line above it, to keep it apart from the ones before.
  apart?: boolean;
}

interface MenuProps {
  // The button that opens it.
  trigger: ReactElement;
  items: MenuItem[];
}

// A list of actions under a button, such as the More of the builder on a phone.
export function Menu({ trigger, items }: MenuProps) {
  return (
    <BaseMenu.Root>
      <BaseMenu.Trigger render={trigger} />
      <BaseMenu.Portal>
        <BaseMenu.Positioner sideOffset={6} align="end" collisionPadding={8} className="z-40">
          <BaseMenu.Popup className="box-border min-w-[248px] max-w-[calc(100vw-16px)] rounded-xl border border-solid border-line bg-white py-1.5 font-sans shadow-[0_12px_32px_rgba(23,28,27,.16)] outline-none">
            {items.map((item) => (
              <Fragment key={item.label}>
                {item.apart && <BaseMenu.Separator className="mx-1.5 my-1 h-px bg-line-soft" />}
                <BaseMenu.Item
                  disabled={item.disabled}
                  onClick={item.onClick}
                  className={`flex min-h-12 cursor-pointer items-center px-5 text-base leading-6 text-ink outline-none data-disabled:cursor-default data-disabled:text-faint data-highlighted:bg-hover ${focusRing}`}
                >
                  {item.label}
                </BaseMenu.Item>
              </Fragment>
            ))}
          </BaseMenu.Popup>
        </BaseMenu.Positioner>
      </BaseMenu.Portal>
    </BaseMenu.Root>
  );
}
