import { describe, expect, it } from 'vitest';
import { axisOf, barsOf, MOST_BARS } from './chart';
import type { Table } from './table';

const table = (rows: string[][], numeric: boolean[]): Table => ({ label: '', title: '', columns: numeric.map((_, at) => `c${at}`), rows, numeric });

describe('barsOf', () => {
  it('takes the first column of names and every column of numbers', () => {
    expect(barsOf(table([['1', 'a', '2', '3']], [true, false, true, true]))).toEqual({ names: 1, values: [0, 2, 3] });
  });
  it('gives no bars without names, without numbers, without rows or above the most rows', () => {
    expect(barsOf(table([['1', '2']], [true, true]))).toBeNull();
    expect(barsOf(table([['a', 'b']], [false, false]))).toBeNull();
    expect(barsOf(table([], [false, true]))).toBeNull();
    const many = Array.from({ length: MOST_BARS + 1 }, (_, at) => [`n${at}`, `${at}`]);
    expect(barsOf(table(many, [false, true]))).toBeNull();
    expect(barsOf(table(many.slice(0, MOST_BARS), [false, true]))).not.toBeNull();
  });
});

describe('axisOf', () => {
  it('starts at zero and steps by 1, 2 or 5 times a power of ten', () => {
    expect(axisOf([0.12, 0.3, 0.06])).toEqual({ low: 0, high: 0.3, ticks: [0, 0.1, 0.2, 0.3] });
    expect(axisOf([5, 40])).toEqual({ low: 0, high: 40, ticks: [0, 20, 40] });
    expect(axisOf([120, 96, 24]).low).toBe(0);
    expect(axisOf([50, 60]).ticks[0]).toBe(0);
  });
  it('goes below zero for values below zero, and gives an axis to values that are all zero', () => {
    expect(axisOf([-3, 4]).low).toBeLessThanOrEqual(-3);
    expect(axisOf([-3, 4]).ticks).toContain(0);
    expect(axisOf([0, 0])).toEqual({ low: 0, high: 1, ticks: [0, 1] });
  });
});
