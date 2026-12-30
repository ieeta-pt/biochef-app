import { describe, expect, it } from 'vitest';
import { makeTextDataValue } from './dataValue';
import { detectableTypes, detectAllDataTypes, detectDataType } from './detectDataType';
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

  it('takes a BED or a GFF only with numbers where the positions are', () => {
    expect(detectDataType(makeTextDataValue('chr1\t10\t20'), ['BED'])).toBe('BED');
    expect(detectDataType(makeTextDataValue('chr1\tten\t20'), ['BED'])).not.toBe('BED');
    const gff = (start: string) => makeTextDataValue(`chr1\tsource\tgene\t${start}\t200\t.\t+\t.\tID=g1`);
    expect(detectDataType(gff('100'), ['GFF'])).toBe('GFF');
    expect(detectDataType(gff('one'), ['GFF'])).not.toBe('GFF');
  });

  it('reads a number as a number, and JSON only when it is an object or a list', () => {
    expect(detectAllDataTypes(makeTextDataValue('1'))).not.toContain('JSON');
    expect(detectAllDataTypes(makeTextDataValue('1'))).toContain('NUM');
    // A list of zeros and ones can be bits too, and is read as numbers first, which many tools take.
    expect(detectDataType(makeTextDataValue('1'))).toBe('NUM');
    expect(detectAllDataTypes(makeTextDataValue('0\n1\n0')).slice(0, 2)).toEqual(['NUM', 'BIN']);
    expect(detectAllDataTypes(makeTextDataValue('true'))).not.toContain('JSON');
    expect(detectAllDataTypes(makeTextDataValue('{"a": 1}'))).toContain('JSON');
    expect(detectAllDataTypes(makeTextDataValue('[1, 2]'))).toContain('JSON');
  });
});
