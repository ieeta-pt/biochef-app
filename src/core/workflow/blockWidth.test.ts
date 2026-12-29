import { describe, expect, it } from 'vitest';
import { blockWidth } from './blockWidth';

describe('the width of a block', () => {
  it('stays the same with one port on each side', () => {
    expect(blockWidth([{ name: 'a_very_long_input_name' }], [{ name: 'out' }])).toBe(150);
  });

  it('grows so the names of several ports fit', () => {
    const inputs = [{ name: 'reference_genome' }, { name: 'reads' }, { name: 'annotations' }];
    expect(blockWidth(inputs, [])).toBe(4 * 16 * 6);
    expect(blockWidth([], [{ name: 'a' }, { name: 'b' }])).toBe(150);
  });
});
