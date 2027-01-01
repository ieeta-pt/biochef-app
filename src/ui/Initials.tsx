export function initialsOf(name: string): string {
  const words = name.trim().split(/[\s@._-]+/).filter(Boolean);
  const letters = words.length > 1 ? words[0][0] + words[words.length - 1][0] : (words[0] ?? '?').slice(0, 2);
  return letters.toUpperCase();
}

// Beside the name of a person, which says who they are, so nothing reads the initials out.
export function Initials({ name }: { name: string }) {
  return (
    <span aria-hidden="true" className="inline-flex size-[30px] shrink-0 items-center justify-center rounded-full bg-tint-strong text-xs font-semibold text-deep">
      {initialsOf(name)}
    </span>
  );
}
