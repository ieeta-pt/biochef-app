import { Checkbox as BaseCheckbox } from '@base-ui/react/checkbox';
import { Check } from 'lucide-react';
import { focusRing } from './focus';

interface CheckboxProps {
  label: string;
  help?: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
}

// A box to tick, with what it means next to it.
export function Checkbox({ label, help, checked, onCheckedChange, disabled }: CheckboxProps) {
  return (
    <label className="box-border flex cursor-pointer items-start gap-3 rounded-[10px] border border-solid border-line-soft px-3 py-2.5 font-sans has-data-checked:border-action has-data-checked:bg-tint has-data-disabled:pointer-events-none">
      <BaseCheckbox.Root
        checked={checked}
        onCheckedChange={(next) => onCheckedChange(next)}
        disabled={disabled}
        className={`mt-0.5 box-border flex size-[18px] shrink-0 items-center justify-center rounded border border-solid border-field bg-white p-0 text-white data-checked:border-action data-checked:bg-action data-disabled:opacity-55 ${focusRing}`}
      >
        <BaseCheckbox.Indicator className="flex data-unchecked:hidden">
          <Check aria-hidden="true" size={14} strokeWidth={3} />
        </BaseCheckbox.Indicator>
      </BaseCheckbox.Root>
      <span className="flex flex-col">
        <span className="text-sm leading-5 font-semibold text-ink">{label}</span>
        {help && <span className="text-[13px] leading-[18px] text-muted">{help}</span>}
      </span>
    </label>
  );
}
