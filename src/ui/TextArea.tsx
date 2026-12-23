import { Field as BaseField } from '@base-ui/react/field';
import type { TextareaHTMLAttributes } from 'react';
import { controlStyle } from './controlStyle';

type TextAreaProps = Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'className' | 'style'>;

// A text field of several lines. Put it inside a Field.
export function TextArea({ rows = 4, ...props }: TextAreaProps) {
  return <BaseField.Control render={<textarea {...props} rows={rows} />} className={`${controlStyle} min-h-[90px] resize-y`} />;
}
