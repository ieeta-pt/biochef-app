import { describe, expect, it } from 'vitest';
import { fromFile, type WorkflowFile } from './file';
import type { InStudy } from './inStudy';
import { calledInList, isKept, sameKept, savedWords, toKeep, whoseWords } from './library';
import { exampleName, tryName } from './tryTool';
import type { CanvasNode, InputNode, ToolNode } from './types';

const VIEW = 'View (BCFtools)';
const rules = { toolOf: () => undefined };
const input = (id: string, data: Partial<InputNode['data']>, x = 0): InputNode => ({ id, type: 'inputWorkflowNode', position: { x, y: 0 }, data: { label: 'Input', ...data } });
const step = (id: string, x = 0, y = 100): ToolNode => ({ id, type: 'workflowNode', position: { x, y }, data: { label: VIEW, repo: 'biochef-plugins-bcftools.view', paramValues: { include: { enabled: true, value: 'INFO/DP>=20' } } } });
const typed = (text: string) => ({ outputs: { out: { kind: 'text', data: text } } });
const canvas = (nodes: CanvasNode[], names: Record<string, string> = {}): WorkflowFile => {
  const [data, ...steps] = nodes;
  return { nodes, edges: steps.map((each, i) => ({ id: `e${i}`, type: 'workflowEdge', source: i === 0 ? data.id : steps[i - 1].id, sourceHandle: 'out', target: each.id, targetHandle: 'in' })), names };
};
const opened = (file: string) => {
  const read = fromFile(file);
  if ('error' in read) throw new Error(read.error);
  return read.canvas;
};

describe('what is kept of a workflow', () => {
  it('has its name, what was typed and what each step has, and opens again as it was', () => {
    const kept = toKeep(canvas([input('input-1', typed('chr1\t101\n')), step('bcftools.view-1')], { 'input-1': 'Allele frequency' }), rules);
    expect(kept).toMatchObject({ name: 'Allele frequency', steps: [VIEW], files: [] });
    const again = opened(kept.file);
    expect((again.nodes[0] as InputNode).data.outputs).toEqual({ out: { kind: 'text', data: 'chr1\t101\n' } });
    expect((again.nodes[1] as ToolNode).data.paramValues).toEqual({ include: { enabled: true, value: 'INFO/DP>=20' } });
    expect(again.names).toEqual({ 'input-1': 'Allele frequency' });
  });

  it('never has a file, nor a long text, and says only the names of the files to choose again', () => {
    const file = input('input-1', { fileName: 'person_01.vcf', ...typed('chr1\tline_of_a\n'), moreFiles: [{ fileName: 'person_02.vcf', out: { kind: 'text', data: 'chr1\tline_of_b\n' } }] });
    const kept = toKeep(canvas([file, step('bcftools.view-1')]), rules);
    expect(kept.files).toEqual(['person_01.vcf', 'person_02.vcf']);
    expect(kept.file).not.toMatch(/line_of|person_0/);
    expect(toKeep(canvas([input('input-1', typed('A'.repeat(100001))), step('bcftools.view-1')]), rules).file).not.toContain('AAAA');
  });

  it('goes on saying which files to choose while a block of data is empty', () => {
    const empty = canvas([input('input-1', {}), step('bcftools.view-1')]);
    expect(toKeep(empty, rules, ['person_01.vcf']).files).toEqual(['person_01.vcf']);
    expect(toKeep(canvas([input('input-1', { fileName: 'new.vcf', ...typed('chr1\n') }), step('bcftools.view-1')]), rules, ['person_01.vcf']).files).toEqual(['new.vcf']);
  });

  it('is the same wherever the workflow is on the canvas, whichever block is chosen, and with a name the builder gave', () => {
    const here = toKeep(canvas([input('input-1', {}), step('bcftools.view-1')], { 'input-1': 'New workflow' }), rules);
    const there = canvas([input('input-1', {}, 640), step('bcftools.view-1', 640)], { 'input-1': 'Workflow 2' });
    expect(toKeep({ ...there, nodes: there.nodes.map((node) => ({ ...node, selected: true, measured: { width: 190, height: 62 } }) as CanvasNode) }, rules)).toEqual(here);
    expect(here.name).toBeNull();
  });

  it('is the same after it is opened, whose blocks have their keys in another order', () => {
    const made = canvas([input('input-1', typed('chr1\t101\n')), { ...step('bcftools.view-1'), data: { outputs: {}, label: VIEW, version: '1.21', paramValues: {}, repo: 'biochef-plugins-bcftools.view' } } as ToolNode]);
    const kept = toKeep(made, rules);
    const again = toKeep(opened(kept.file), rules);
    expect(again.file).not.toBe(kept.file);
    expect(sameKept(again, kept)).toBe(true);
    expect(sameKept({ ...again, name: 'Mine' }, kept)).toBe(false);
    expect(sameKept(toKeep(canvas([input('input-1', typed('chr1\t102\n')), made.nodes[1]]), rules), kept)).toBe(false);
  });

  it('is of a workflow with a step, and not of a tool being tried on its examples', () => {
    const data = canvas([input('input-1', typed('ACGT'))]);
    expect(isKept(data, ['input-1'], {})).toBe(false);
    const names = { 'input-1': tryName(VIEW) };
    const kept = (nodes: CanvasNode[], called: Record<string, string> = names) => isKept(canvas(nodes, called), nodes.map((node) => node.id), called);
    const example = input('input-1', { label: exampleName('VCF'), ...typed('ACGT') });
    expect(kept([example, step('bcftools.view-1')])).toBe(false);
    expect(kept([example, step('bcftools.view-1')], { 'input-1': 'Mine' })).toBe(true);
    // One more step, or data of the person, and it is theirs, though it still has the name of the try.
    expect(kept([example, step('bcftools.view-1'), step('bcftools.view-2')])).toBe(true);
    expect(kept([input('input-1', { ...typed('ACGT'), fileName: 'mine.vcf' }), step('bcftools.view-1')])).toBe(true);
  });
});

describe('how the list says it', () => {
  it('is by its name, or by its steps', () => {
    expect(calledInList({ name: 'Allele frequency', steps: [VIEW] })).toBe('Allele frequency');
    expect(calledInList({ name: null, steps: [VIEW, 'Query (BCFtools)'] })).toBe('View (BCFtools) and Query (BCFtools)');
  });

  it('is with the time today and yesterday, and with the day before that', () => {
    const now = new Date(2026, 11, 30, 23, 5);
    const at = (...date: [number, number, number, number, number]) => savedWords(new Date(...date).toISOString(), now);
    expect(at(2026, 11, 30, 9, 12)).toBe('Today, 09:12');
    expect(at(2026, 11, 29, 18, 20)).toBe('Yesterday, 18:20');
    expect(at(2026, 11, 12, 10, 0)).toBe('12 Dec');
    expect(at(2025, 11, 12, 10, 0)).toBe('12 Dec 2025');
    expect(savedWords(new Date(2026, 11, 31, 8, 5).toISOString(), new Date(2027, 0, 1, 0, 1))).toBe('Yesterday, 08:05');
  });

  it('is with the study and the version it is there, and whether it changed since', () => {
    const study = { name: 'Rare variants', version: 4, same: true } as InStudy;
    expect(whoseWords({ study })).toBe('version 4, in the study Rare variants');
    expect(whoseWords({ study: { ...study, same: false } })).toBe('changed since version 4, in the study Rare variants');
    expect(whoseWords({})).toBe('only yours');
  });
});
