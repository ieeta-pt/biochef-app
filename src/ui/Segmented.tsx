import { Radio } from '@base-ui/react/radio';
import { RadioGroup } from '@base-ui/react/radio-group';
import { focusRing } from './focus';

interface SegmentedProps<T extends string> {
  // What the choice is about, for screen readers.
  label: string;
  options: { value: T; label: string }[];
  value: T;
  onValueChange: (value: T) => void;
}

// Two or three values, one of them chosen.
export function Segmented<T extends string>({ label, options, value, onValueChange }: SegmentedProps<T>) {
  return (
    <RadioGroup
      aria-label={label}
      value={value}
      onValueChange={(next) => onValueChange(next as T)}
      className="box-border inline-flex self-start rounded-[10px] bg-line-soft p-[3px] font-sans"
    >
      {options.map((option) => (
        <Radio.Root
          key={option.value}
          value={option.value}
          nativeButton
          render={<button type="button" />}
          className={`m-0 h-8 cursor-pointer rounded-lg border-0 bg-transparent px-3.5 font-sans text-sm leading-5 font-medium text-soft hover:text-ink data-checked:bg-white data-checked:text-ink data-checked:shadow-[0_1px_2px_rgba(23,28,27,.16)] ${focusRing}`}
        >
          {option.label}
        </Radio.Root>
      ))}
    </RadioGroup>
  );
}
