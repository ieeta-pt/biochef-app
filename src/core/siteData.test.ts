import { describe, expect, it } from 'vitest';
import { countText, dayText, nodeLetter, searchNodes, sizeText } from './siteData';

describe('what the nodes publish', () => {
  it('counts datasets and nodes in words', () => {
    expect(countText(5, 3)).toBe('5 datasets in 3 nodes');
    expect(countText(1, 1)).toBe('1 dataset in 1 node');
    expect(countText(1200, 12)).toBe('1,200 datasets in 12 nodes');
  });

  it('writes a size as the range it is', () => {
    expect(sizeText({ unit: 'people', from: 100, to: 1000 })).toBe('100 to 1,000 people');
    expect(sizeText({ unit: 'samples', from: 1, to: 10 })).toBe('1 to 10 samples');
    expect(sizeText({ unit: 'records', from: 1000, to: 10000 })).toBe('1,000 to 10,000 records');
  });

  it('takes the letter of a node from the last part of its name', () => {
    expect(nodeLetter('silo-a')).toBe('A');
    expect(nodeLetter('node_b')).toBe('B');
    expect(nodeLetter('Node C')).toBe('C');
    expect(nodeLetter('hospital')).toBe('H');
  });

  it('writes a day, with the year only when it is not this one', () => {
    const now = new Date('2026-12-27T12:00:00Z');
    expect(dayText('2026-01-03T00:00:00Z', now)).toBe('3 January');
    expect(dayText('2027-01-03T23:00:00Z', now)).toBe('3 January 2027');
  });

  it('finds every word in a dataset or in the name of its node', () => {
    const nodes = [
      { node: 'silo-a', datasets: [{ id: 'a1', title: 'Exomes', references: ['GRCh38'], use_conditions: [{ label: 'General research use', code: 'DUO:0000042' }] }, { id: 'a2', title: 'Glucose' }] },
      { node: 'silo-b', datasets: [{ id: 'b1', title: 'Reads', data_type: 'FASTQ', description: 'Short reads' }] },
    ];
    expect(searchNodes(nodes, '')).toBe(nodes);
    expect(searchNodes(nodes, 'grch38 exomes').map((n) => n.datasets.map((d) => d.id))).toEqual([['a1']]);
    expect(searchNodes(nodes, 'duo:0000042')[0].datasets[0].id).toBe('a1');
    expect(searchNodes(nodes, 'fastq short')[0].node).toBe('silo-b');
    expect(searchNodes(nodes, 'silo-a').flatMap((n) => n.datasets.map((d) => d.id))).toEqual(['a1', 'a2']);
    expect(searchNodes(nodes, 'exomes reads')).toEqual([]);
  });
});
