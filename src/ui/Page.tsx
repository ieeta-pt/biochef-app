import type { ReactNode } from 'react';

interface PageProps {
  title: string;
  // One sentence on what the page is for.
  lead?: string;
  // The buttons of the page, on the right of the title.
  actions?: ReactNode;
  children: ReactNode;
}

export function Page({ title, lead, actions, children }: PageProps) {
  return (
    <main className="box-border min-h-[var(--page-height,100vh)] bg-white font-sans text-[15px] leading-[22px] text-ink">
      <div className="mx-auto box-border max-w-[1280px] px-4 py-6 sm:px-10 sm:pt-7 sm:pb-5">
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <h1 className="m-0 text-[28px] leading-9 font-semibold">{title}</h1>
            {lead && <p className="m-0 mt-1 max-w-[70ch] text-[15px] leading-[22px] text-soft">{lead}</p>}
          </div>
          {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
        </header>
        <div className="mt-6">{children}</div>
      </div>
    </main>
  );
}
