import { useEffect, useRef } from 'react';
import { Button } from '../ui/Button';

// Shown instead of the editor when the server's settings.json is missing or broken.
export function SettingsFailed({ reason, onRetry }: { reason: string; onRetry: () => void }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), [reason]);

  return (
    <main className="mx-auto max-w-[560px] px-6 py-24 font-sans text-ink">
      <h1 ref={heading} tabIndex={-1} className="m-0 text-[22px] leading-7 font-semibold outline-none">
        BioChef could not start
      </h1>
      <p className="mt-3 mb-0 text-[15px] leading-6">{reason}</p>
      <p className="mt-2 mb-6 text-[15px] leading-6 text-muted">
        The editor asks the server for its settings before it opens. Try again, and if it keeps failing, tell whoever
        runs this server.
      </p>
      <Button variant="primary" onClick={onRetry}>
        Try again
      </Button>
    </main>
  );
}
