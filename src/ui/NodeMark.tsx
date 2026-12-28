// The circle with the letter of a node. The colour comes from where the node
// is in the list of sites, so it is the same on every screen.
const COLOURS = [
  'border-vcf-line bg-vcf-bg text-vcf',
  'border-seq-line bg-seq-bg text-seq',
  'border-bed-line bg-bed-bg text-bed',
];

// The same colour as a solid swatch, for a column or a bar of the node.
const SWATCHES = ['bg-vcf-line', 'bg-seq-line', 'bg-bed-line'];
export const swatchOf = (index: number) => SWATCHES[((index % SWATCHES.length) + SWATCHES.length) % SWATCHES.length];

const SIZES = {
  small: 'size-[22px] text-xs',
  medium: 'size-9 text-base',
  large: 'size-[52px] text-[22px]',
};

interface NodeMarkProps {
  // Where the node is in the list of sites, from 0.
  index: number;
  letter: string;
  // The name of the node. Read out when the name is not written next to the mark.
  name: string;
  nameShown?: boolean;
  size?: keyof typeof SIZES;
}

export function NodeMark({ index, letter, name, nameShown = false, size = 'medium' }: NodeMarkProps) {
  const colour = COLOURS[((index % COLOURS.length) + COLOURS.length) % COLOURS.length];
  return (
    <span
      role={nameShown ? undefined : 'img'}
      aria-label={nameShown ? undefined : name}
      aria-hidden={nameShown || undefined}
      className={`box-border inline-flex shrink-0 items-center justify-center rounded-full border-[1.5px] border-solid font-sans leading-none font-semibold ${colour} ${SIZES[size]}`}
    >
      {letter}
    </span>
  );
}
