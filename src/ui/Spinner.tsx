import { LoaderCircle } from 'lucide-react';

interface SpinnerProps {
  label?: string;
  size?: 'small' | 'medium';
}

// The wait. The label is read by screen readers and shown next to it.
export function Spinner({ label = 'Loading', size = 'medium' }: SpinnerProps) {
  return (
    <span role="status" className="inline-flex items-center gap-2 text-sm text-muted">
      <LoaderCircle aria-hidden="true" className="animate-spin text-faint" size={size === 'small' ? 16 : 20} />
      <span>{label}</span>
    </span>
  );
}
