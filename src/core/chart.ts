import type { Table } from './table';

// A bar chart needs a column of names, a column of numbers, and few enough rows to read.
export const MOST_BARS = 30;

export interface Bars {
  // The column that names the bars.
  names: number;
  // The columns of numbers the bars can show.
  values: number[];
}

export function barsOf(table: Table): Bars | null {
  if (!table.rows.length || table.rows.length > MOST_BARS) return null;
  const names = table.numeric.findIndex((numeric) => !numeric);
  const values = table.numeric.flatMap((numeric, column) => (numeric ? [column] : []));
  if (names === -1 || !values.length) return null;
  return { names, values };
}

// The marks of the axis, from zero, or from the lowest value when there are values below zero,
// in steps of 1, 2 or 5 times a power of ten.
export function axisOf(numbers: number[]): { low: number; high: number; ticks: number[] } {
  const low = Math.min(0, ...numbers);
  const top = Math.max(0, ...numbers);
  if (low === top) return { low: 0, high: 1, ticks: [0, 1] };
  const rough = (top - low) / 3;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((times) => times * power).find((size) => size >= rough) ?? 10 * power;
  const round = (value: number) => Number(value.toPrecision(12));
  const first = round(Math.floor(round(low / step)) * step);
  const high = round(Math.ceil(round(top / step)) * step);
  const ticks: number[] = [];
  for (let at = first; at <= high + step / 2; at += step) ticks.push(round(at));
  return { low: first, high, ticks };
}
