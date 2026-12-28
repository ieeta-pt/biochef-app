import { focusRing } from './focus';

// What Input and TextArea share.
export const controlStyle = [
  'box-border w-full min-h-11 rounded-lg border border-solid border-field bg-white px-3 py-2.5',
  'font-sans text-[15px] leading-[22px] text-ink placeholder:text-faint narrow:text-base',
  'data-invalid:border-bad-dot focus-visible:border-action',
  'data-disabled:border-line data-disabled:bg-rail data-disabled:text-soft',
  focusRing,
].join(' ');
