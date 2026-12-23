export type BadgeTone = 'ok' | 'warn' | 'bad' | 'neutral';

interface BadgeProps {
  tone: BadgeTone;
  // Always words: the colour alone says nothing to some people.
  children: string;
}

const TONES: Record<BadgeTone, { badge: string; dot: string }> = {
  ok: { badge: 'bg-ok-bg text-ok', dot: 'bg-ok-dot' },
  warn: { badge: 'bg-warn-bg text-warn', dot: 'bg-warn-dot' },
  bad: { badge: 'bg-bad-bg text-bad', dot: 'bg-bad-dot' },
  neutral: { badge: 'bg-line-soft text-soft', dot: 'bg-faint' },
};

export function Badge({ tone, children }: BadgeProps) {
  return (
    <span className={`box-border inline-flex h-6 items-center gap-1.5 rounded-xl px-[9px] font-sans text-[13px] leading-[18px] font-medium whitespace-nowrap ${TONES[tone].badge}`}>
      <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${TONES[tone].dot}`} />
      {children}
    </span>
  );
}
