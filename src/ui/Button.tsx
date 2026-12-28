import { Button as BaseButton } from '@base-ui/react/button';
import { LoaderCircle } from 'lucide-react';
import clsx from 'clsx';
import { forwardRef } from 'react';
import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { focusRing } from './focus';

export type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'link';

interface ButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'className' | 'style' | 'children'> {
  children: ReactNode;
  variant?: ButtonVariant;
  // Working on what the click started: it shows, it is read out, and a new click does nothing.
  busy?: boolean;
}

const VARIANTS: Record<ButtonVariant, string> = {
  primary: 'px-[18px] border-action bg-action text-white hover:border-action-dark hover:bg-action-dark',
  secondary: 'px-[18px] border-line bg-white text-ink hover:bg-hover',
  danger: 'px-[18px] border-line bg-white text-bad hover:bg-bad-bg',
  link: 'px-1 border-transparent bg-transparent text-action-dark underline underline-offset-3 hover:text-deep',
};

// For a link that goes where a button would, beside buttons.
export const linkAsButton = (variant: 'primary' | 'secondary' = 'secondary') =>
  `box-border inline-flex min-h-11 items-center justify-center rounded-lg border border-solid font-sans text-[15px] leading-5 font-medium no-underline ${VARIANTS[variant]} ${focusRing}`;

// It forwards its ref, so a Dialog, a Popover or a Tooltip can open from it.
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { children, variant = 'secondary', busy = false, disabled = false, type = 'button', ...rest },
  ref,
) {
  return (
    <BaseButton
      {...rest}
      ref={ref}
      type={type}
      disabled={disabled || busy}
      focusableWhenDisabled={busy}
      aria-busy={busy || undefined}
      className={clsx(
        'm-0 box-border inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-lg border border-solid font-sans text-[15px] leading-5 font-medium',
        VARIANTS[variant],
        disabled && 'pointer-events-none opacity-55',
        focusRing,
      )}
    >
      {busy && <LoaderCircle aria-hidden="true" size={16} className="animate-spin" />}
      {children}
      {busy && <span className="sr-only">, working</span>}
    </BaseButton>
  );
});
