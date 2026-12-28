import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fromFile } from './file';
import { drawingOf, readIndex, templateRows, type Template } from './templates';

const folder = new URL('../../../examples/workflows/', import.meta.url);
const index = readIndex(JSON.parse(readFileSync(new URL('index.json', folder), 'utf8')))!;
const opened = (file: string) => {
  const read = fromFile(readFileSync(new URL(file, folder), 'utf8'));
  if ('error' in read) throw new Error(read.error);
  return read.canvas;
};

const template = (name: string, takes: string[], group = 'Sequences'): Template => ({ file: `${name}.json`, name, sentence: `${name} does it.`, takes, group });

describe('the index of the templates', () => {
  it('has each workflow of the folder, and only those', () => {
    const files = readdirSync(folder).filter((file) => file.endsWith('.json') && file !== 'index.json');
    expect(index.map((entry) => entry.file).sort()).toEqual(files.sort());
  });

  it('refuses an entry without a name or types, or with a file outside the folder', () => {
    const good = template('mas-tree', ['FASTA']);
    expect(readIndex([good])).toEqual([good]);
    expect(readIndex([{ ...good, file: '../settings.json' }])).toBeNull();
    expect(readIndex([{ ...good, name: ' ' }])).toBeNull();
    expect(readIndex([{ ...good, takes: [] }])).toBeNull();
    expect(readIndex({ templates: [good] })).toBeNull();
  });
});

describe('the list of templates', () => {
  const all = [template('Tree', ['FASTA'], 'Phylogenetics'), template('Mapping', ['FASTQ', 'FASTA'], 'Reads'), template('Variants', ['VCF'], 'Variants')];
  const shown = (canvasTypes: string[], query = '') => templateRows(all, canvasTypes, query).map((row) => (row.kind === 'head' ? `# ${row.text}` : row.template.name));

  it('puts first those that take the data on the canvas, under their own heading', () => {
    expect(shown(['VCF'])).toEqual(['# Take VCF, like the data on your canvas', 'Variants', '# Phylogenetics', 'Tree', '# Reads', 'Mapping']);
    expect(shown(['FASTQ', 'BED'])).toEqual(['# Take FASTQ, like the data on your canvas', 'Mapping', '# Phylogenetics', 'Tree', '# Variants', 'Variants']);
  });

  it('shows each group when the canvas has no data', () => {
    expect(shown([])).toEqual(['# Phylogenetics', 'Tree', '# Reads', 'Mapping', '# Variants', 'Variants']);
  });

  it('finds them by name, sentence, group or type', () => {
    expect(shown([], 'fastq')).toEqual(['# Reads', 'Mapping']);
    expect(shown([], 'phylo')).toEqual(['# Phylogenetics', 'Tree']);
    expect(shown([], 'nothing like it')).toEqual([]);
  });
});

describe('the drawing of a template', () => {
  it('draws each block below what it takes from', () => {
    const drawing = drawingOf(opened('mas-tree.json'), 232);
    expect(drawing.blocks.map((block) => [block.id, block.y])).toEqual([
      ['in', 0],
      ['muscle', 62],
      ['tree', 124],
    ]);
    expect(drawing.lines).toHaveLength(2);
    expect(drawing.height).toBe(164);
  });

  it.each(index.map((entry) => entry.file))('fits %s in the width, with a line for each link', (file) => {
    const workflow = opened(file);
    const drawing = drawingOf(workflow, 232);
    const drawn = new Set(drawing.blocks.map((block) => block.id));
    expect(drawing.blocks.every((block) => block.x >= 0 && block.x + block.width <= 232.001)).toBe(true);
    expect(drawing.lines).toHaveLength(workflow.edges.filter((edge) => drawn.has(edge.source) && drawn.has(edge.target)).length);
    expect(drawing.lines.every((line) => line.to.y > line.from.y)).toBe(true);
    expect(drawing.blocks.every((block) => block.width >= 104)).toBe(true);
  });

  it('goes on in the row below when a row has more blocks than fit', () => {
    const block = (id: string, x: number) => ({ id, type: 'workflowNode' as const, position: { x, y: 0 }, data: { label: id } });
    const drawing = drawingOf({ nodes: [block('a', 0), block('b', 1), block('c', 2)], edges: [] }, 232);
    expect(drawing.blocks.map((b) => [b.id, b.y])).toEqual([['a', 0], ['b', 0], ['c', 62]]);
  });
});
