import { focusRing } from '../ui/focus';

// How an item of the bar looks, open or closed, and when it is the page that is open.
export function barItem(wide: boolean, here: boolean) {
  const look = wide
    ? `min-h-11 w-full flex-row gap-3 px-3 text-[15px] leading-5 ${here ? 'bg-tint-strong text-deep' : 'text-soft hover:bg-line-soft'}`
    : `w-[72px] flex-col gap-1 pt-1 pb-1.5 text-center text-xs leading-4 ${here ? 'font-semibold text-ink' : 'text-soft'}`;
  const pill = wide
    ? 'size-6'
    : `h-8 w-14 rounded-2xl ${here ? 'bg-tint-on text-deep' : 'group-hover:bg-line-soft'}`;
  return {
    item: `group box-border flex items-center rounded-xl font-sans font-medium no-underline ${look} ${focusRing}`,
    pill: `flex shrink-0 items-center justify-center ${pill}`,
  };
}
