import type { ReactNode } from 'react';

// The white card.
export function Card({ children }: { children: ReactNode }) {
  return <div className="box-border rounded-2xl border border-solid border-line-soft bg-white p-[18px] font-sans text-ink">{children}</div>;
}
