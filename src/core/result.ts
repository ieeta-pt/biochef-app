// How the panel shows what a step gave, from the type of the output.
export type ResultKind = 'table' | 'text' | 'json' | 'svg' | 'binary';

// Types whose text can be a table. Genomics types, such as FASTA or VCF, are shown as they are.
const MAY_BE_TABLES = ['TEXT', 'LIST', 'SAMPLE_LIST', 'NUM', 'CSV', 'TSV'];

export function kindOf(types: string[], isText: boolean): ResultKind {
  if (!isText) return 'binary';
  if (types.includes('SVG')) return 'svg';
  if (types.includes('JSON')) return 'json';
  if (!types.length || types.some((type) => MAY_BE_TABLES.includes(type))) return 'table';
  return 'text';
}

// What a node sends has no type beside it, so a list or an object of JSON is told by reading it.
export function typesOf(text: string): string[] {
  if (!/^\s*[[{]/.test(text)) return [];
  try {
    JSON.parse(text);
    return ['JSON'];
  } catch {
    return [];
  }
}

const slug = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

// "Stats (BCFtools)" with ".txt" is saved as "stats-bcftools.txt". A step with more than one
// output adds the name of the output.
export function fileNameOf(step: string, output: string | null, extension: string): string {
  const name = [slug(step) || 'result', output ? slug(output) : ''].filter(Boolean).join('-');
  return `${name}${extension.startsWith('.') ? extension : `.${extension}`}`;
}
