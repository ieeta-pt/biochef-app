import { Field as BaseField } from '@base-ui/react/field';
import type { ReactNode } from 'react';

interface FieldProps {
  label: string;
  // One Input or one TextArea.
  children: ReactNode;
  help?: string;
  error?: string;
  disabled?: boolean;
}

// The label above, the help and the error below, all tied to the control.
export function Field({ label, children, help, error, disabled }: FieldProps) {
  return (
    <BaseField.Root invalid={Boolean(error)} disabled={disabled} className="flex flex-col gap-1.5 font-sans">
      <BaseField.Label className="text-[13px] leading-[18px] font-semibold text-soft">{label}</BaseField.Label>
      {children}
      {help && <BaseField.Description className="m-0 text-[13px] leading-[18px] text-muted">{help}</BaseField.Description>}
      {error && (
        <BaseField.Error match className="m-0 text-[13px] leading-[18px] font-semibold text-bad">
          {error}
        </BaseField.Error>
      )}
    </BaseField.Root>
  );
}
