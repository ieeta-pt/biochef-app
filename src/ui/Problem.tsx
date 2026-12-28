import { Button } from './Button';

// What did not load, why, and a way to try again.
export function Problem({ title, detail, retry, label = 'Try again' }: { title: string; detail?: string; retry: () => void; label?: string }) {
  return (
    <div role="alert" className="flex flex-col items-start gap-3 py-6">
      <p className="m-0 text-[15px] leading-[22px] font-semibold text-ink">{title}</p>
      {detail && <p className="m-0 font-mono text-[13px] leading-5 break-words text-soft">{detail}</p>}
      <Button onClick={retry}>{label}</Button>
    </div>
  );
}
