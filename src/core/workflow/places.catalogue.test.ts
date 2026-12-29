import { describe, expect, it } from 'vitest';
import { detectAllDataTypes } from '../types/detectDataType';
import { isTypeBinary } from '../types/typeDefinitions';
import { connectionFits, handlesOf } from './connections';
import { placesFor } from './places';
import catalogue from './testdata/catalogue-io.json';
import type { Canvas, CanvasNode, Rules } from './types';

// The inputs and outputs of each tool of the catalogue, as the registry sends them.
const tools = new Map(catalogue.map((tool) => [tool.name, { name: tool.name, parameters: [], io: { inputs: tool.inputs, outputs: tool.outputs } }]));
const nameOf = (id: string) => catalogue.find((tool) => tool.id === id)!.name;
const rules: Rules = {
  toolOf: (name) => tools.get(name) as ReturnType<Rules['toolOf']>,
  detectTypes: (value) => detectAllDataTypes(value) as string[],
  isBinaryType: isTypeBinary,
};

const at = { x: 0, y: 0 };
const data = (id: string, text: string, fileName: string): CanvasNode => ({ id, type: 'inputWorkflowNode', position: at, data: { label: 'Input', fileName, outputs: { out: { kind: 'text', data: text } } } });
const step = (id: string, tool: string): CanvasNode => ({ id, type: 'workflowNode', position: at, data: { label: nameOf(tool), paramValues: {} } });
const line = (source: string, sourceHandle: string, target: string, targetHandle: string) => ({ id: `${source} ${target} ${targetHandle}`, source, sourceHandle, target, targetHandle });

// Three workflows: FASTA through a step, VCF through two, and a step with two outputs alone.
const canvas: Canvas = {
  nodes: [
    data('fasta', '>seq\nACGTACGT\n', 'genes.fa'),
    step('reverse', 'gto.fasta.reverse'),
    data('vcf', '##fileformat=VCFv4.2\n#CHROM\tPOS\tID\tREF\tALT\tQUAL\tFILTER\tINFO\nchr1\t1\t.\tA\tC\t.\t.\t.\n', 'calls.vcf'),
    step('view', 'bcftools.view'),
    step('query', 'bcftools.query'),
    step('split', 'gto.fasta.split.streams'),
  ],
  edges: [line('fasta', 'out', 'reverse', 'in'), line('vcf', 'out', 'view', 'in'), line('view', 'out', 'query', 'in')],
};

describe('where each tool of the catalogue can go on a canvas of three workflows', () => {
  const every = catalogue.map((tool) => ({ tool, places: placesFor(canvas, {}, { ...step('new', tool.id), id: '' }, rules) }));

  it('is only after a block whose output an input of the tool takes, as the canvas accepts a line', () => {
    for (const { tool, places } of every) {
      const added = { ...step('new', tool.id), id: '' };
      const [inputs] = handlesOf(added, rules);
      for (const place of places) {
        const from = canvas.nodes.find((node) => node.id === place.node);
        expect(inputs.some((input) => connectionFits(from, place.handle, added, input, rules)), `${tool.id} after ${place.label}`).toBe(true);
      }
    }
  });

  it('leaves out no block whose output an input of the tool takes', () => {
    for (const { tool, places } of every) {
      const added = { ...step('new', tool.id), id: '' };
      const [inputs] = handlesOf(added, rules);
      for (const node of canvas.nodes) {
        for (const handle of handlesOf(node, rules)[1]) {
          const fits = inputs.some((input) => connectionFits(node, handle, added, input, rules));
          expect(places.some((place) => place.node === node.id && place.handle === handle), `${tool.id} after ${node.id} ${handle}`).toBe(fits);
        }
      }
    }
  });

  it('is after the VCF and the step that gives VCF for a step that takes VCF, the last first', () => {
    const query = every.find(({ tool }) => tool.id === 'bcftools.query')!;
    expect(query.places.map((place) => place.node)).toEqual(['view', 'vcf']);
  });

  it('reads differently for each place, and some tools have places and some have none', () => {
    for (const { places } of every) expect(new Set(places.map((place) => place.label)).size).toBe(places.length);
    expect(every.filter(({ places }) => places.length > 0).length).toBeGreaterThan(0);
    expect(every.filter(({ places }) => places.length === 0).length).toBeGreaterThan(0);
    expect(catalogue).toHaveLength(255);
  });
});
