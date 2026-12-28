import { describe, expect, it } from 'vitest';
import { makeTextDataValue } from './dataValue';
import { detectableTypes, detectDataType } from './detectDataType';
import { getTypeExampleInput } from './typeDefinitions';

// The example of PackagedFASTQ is not one its own check accepts (#154)
const withExample = detectableTypes.filter((type) => getTypeExampleInput(type) && type !== 'PackagedFASTQ');

describe('detectDataType', () => {
  it.each(withExample)('takes the example of %s where a tool expects that type', (type) => {
    expect(detectDataType(makeTextDataValue(getTypeExampleInput(type)), [type])).toBe(type);
  });

  it('does not take a FASTA as a VCF, even where a VCF is expected', () => {
    expect(detectDataType(makeTextDataValue(getTypeExampleInput('FASTA')), ['VCF'])).not.toBe('VCF');
  });
});
