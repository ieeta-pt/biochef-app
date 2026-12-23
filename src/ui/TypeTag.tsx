import { typeColours } from './typeColours';

// The name of a data type, in its colour.
export function TypeTag({ type }: { type: string }) {
  return (
    <span className={`box-border inline-flex h-[18px] items-center rounded-[9px] px-1.5 font-sans text-[10px] leading-[18px] font-semibold whitespace-nowrap ${typeColours(type).className}`}>
      {type}
    </span>
  );
}
