import { Tabs as BaseTabs } from '@base-ui/react/tabs';
import type { ReactNode } from 'react';
import { focusRing } from './focus';

interface TabsProps<T extends string> {
  label: string;
  tabs: { value: T; label: string; panel: ReactNode }[];
  value: T;
  onValueChange: (value: T) => void;
}

export function Tabs<T extends string>({ label, tabs, value, onValueChange }: TabsProps<T>) {
  return (
    <BaseTabs.Root value={value} onValueChange={(next) => onValueChange(next as T)} className="font-sans">
      <BaseTabs.List aria-label={label} className="flex flex-wrap gap-x-[22px] gap-y-1 border-0 border-b border-solid border-line">
        {tabs.map((tab) => (
          <BaseTabs.Tab
            key={tab.value}
            value={tab.value}
            className={`m-0 h-10 cursor-pointer border-0 border-b-2 font-sans border-solid border-transparent bg-transparent p-0 text-sm leading-5 font-medium text-muted hover:text-ink data-active:border-brand data-active:text-ink ${focusRing}`}
          >
            {tab.label}
          </BaseTabs.Tab>
        ))}
      </BaseTabs.List>
      {tabs.map((tab) => (
        <BaseTabs.Panel key={tab.value} value={tab.value} className={`pt-4 ${focusRing}`}>
          {tab.panel}
        </BaseTabs.Panel>
      ))}
    </BaseTabs.Root>
  );
}
