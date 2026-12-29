import { beforeEach, describe, expect, it, vi } from 'vitest';

const reads = vi.hoisted(() => ({ count: 0 }));
vi.mock('./registry/catalog', () => ({ getTool: () => undefined }));
vi.mock('../core/types/detectDataType', () => ({
  detectAllDataTypes: () => {
    reads.count += 1;
    return ['FASTQ'];
  },
}));

import { workflowRules } from './workflowRules';

beforeEach(() => {
  reads.count = 0;
});

describe('the types of a value', () => {
  it('are read once, however often the canvas asks', () => {
    const value = { kind: 'text', data: '@r\nACGT\n+\nIIII\n' };
    for (let time = 0; time < 50; time += 1) expect(workflowRules.detectTypes(value)).toEqual(['FASTQ']);
    expect(reads.count).toBe(1);
  });

  it('are read again for another value, even with the same text', () => {
    workflowRules.detectTypes({ kind: 'text', data: 'a' });
    workflowRules.detectTypes({ kind: 'text', data: 'a' });
    expect(reads.count).toBe(2);
  });

  it('are none when there is no value', () => {
    expect(workflowRules.detectTypes(undefined)).toEqual([]);
    expect(reads.count).toBe(0);
  });
});
