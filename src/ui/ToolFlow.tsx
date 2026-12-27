import { ArrowRight } from 'lucide-react';
import { firstType, type ToolSummary } from '../core/tools';
import { TypeTag } from './TypeTag';

// The type shown first is the one most tools use, since a list by name starts with AminoAcids.
export function ToolFlow({ tool, chosen = null, order = [] }: { tool: ToolSummary; chosen?: string | null; order?: string[] }) {
  const tag = (types: string[] = [], label: string) => {
    const first = firstType(types, chosen, order);
    if (!first) return <span className="text-xs text-muted"><span className="sr-only">{label} </span>nothing</span>;
    return (
      // With more than one, the tag is grey.
      <span title={types.join(', ')} aria-label={`${label}: ${types.join(', ')}`} className="inline-flex">
        <TypeTag type={first.more > 0 ? `${first.type} +${first.more}` : first.type} />
      </span>
    );
  };
  return (
    <span className="flex shrink-0 items-center gap-1.5">
      {tag(tool.inputTypes, 'Takes')}
      <ArrowRight aria-hidden="true" size={12} className="text-faint" />
      {tag(tool.outputTypes, 'Gives')}
    </span>
  );
}
