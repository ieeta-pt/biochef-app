import { Input as BaseInput } from '@base-ui/react/input';
import type { InputHTMLAttributes } from 'react';
import { controlStyle } from './controlStyle';

type InputProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'className' | 'style' | 'size'>;

// A one line text field. Put it inside a Field.
export function Input(props: InputProps) {
  return <BaseInput {...props} className={controlStyle} />;
}
