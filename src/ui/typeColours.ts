// The colours of each data type, on the blocks and the links of the builder. The names are theme
// colours, so the canvas can use var(--color-<name>) for the links.
export interface TypeColours {
  line: string;
  background: string;
  text: string;
  className: string;
}

const VCF: TypeColours = { line: 'vcf-line', background: 'vcf-bg', text: 'vcf', className: 'bg-vcf-bg text-vcf' };
const TEXT: TypeColours = { line: 'ok-dot', background: 'ok-bg', text: 'ok', className: 'bg-ok-bg text-ok' };
const TSV: TypeColours = { line: 'warn-dot', background: 'warn-bg', text: 'warn', className: 'bg-warn-bg text-warn' };
const BED: TypeColours = { line: 'bed-line', background: 'bed-bg', text: 'bed', className: 'bg-bed-bg text-bed' };
const SEQUENCE: TypeColours = { line: 'seq-line', background: 'seq-bg', text: 'seq', className: 'bg-seq-bg text-seq' };
const OTHER: TypeColours = { line: 'muted', background: 'line-soft', text: 'soft', className: 'bg-line-soft text-soft' };

const BY_TYPE: Record<string, TypeColours> = { VCF, TEXT, TSV, BED, FASTA: SEQUENCE, FASTQ: SEQUENCE };

export const ALL_TYPE_COLOURS = [VCF, TEXT, TSV, BED, SEQUENCE, OTHER];

export function typeColours(type: string): TypeColours {
  return BY_TYPE[type.toUpperCase()] ?? OTHER;
}
