import type { ReactNode } from 'react';

interface EmptyProps {
  title: string;
  // What to do next.
  children: string;
  action?: ReactNode;
}

// What a page shows when there is nothing in it yet.
export function Empty({ title, children, action }: EmptyProps) {
  return (
    <div className="flex max-w-[62ch] flex-col items-start gap-3 py-4 font-sans">
      <h2 className="m-0 text-lg leading-[26px] font-semibold text-ink">{title}</h2>
      <p className="m-0 text-sm leading-5 text-soft">{children}</p>
      {action}
    </div>
  );
}
