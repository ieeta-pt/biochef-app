import { describe, expect, it } from 'vitest';
import { stepRun } from './run';

const text = (data: string) => ({ kind: 'text', data });

describe('how a step went', () => {
  it('failed when nothing came out and the tool said why', () => {
    expect(stepRun({ out: text('') }, ['error: no such option -q\n'])).toEqual({ failed: true, message: 'error: no such option -q', log: 'error: no such option -q\n' });
  });

  it('failed when a file is missing, and what the tool said of it comes first', () => {
    const missing = 'Output "out" did not produce the expected file "a.txt"';
    expect(stepRun({ out: text('') }, ['', missing])).toEqual({ failed: true, message: missing, log: '' });
    const said = 'samtools sort: failed to read header from "in.sam"\n';
    expect(stepRun({ out: text('') }, [said, missing])).toEqual({ failed: true, message: `${said}${missing}`, log: said });
  });

  it('says the last lines of a tool that wrote many, and the log keeps them all', () => {
    const lines = ['FastTree Version 2.2.0', 'Search: Normal', 'TopHits: 1.00', 'Model: Jones', 'CAT: 20', 'Wrong number of characters for B1', 'This sequence may be truncated'];
    const run = stepRun({ out: text('') }, [`${lines.join('\n')}\n`]);
    expect(run.message.split('\n')).toEqual(lines.slice(-5));
    expect(run.log.trimEnd().split('\n')).toEqual(lines);
  });

  it('did not fail when nothing came out and nothing was said, as when no line matches', () => {
    expect(stepRun({ out: text('') }, [''])).toEqual({ failed: false, message: '', log: '' });
    expect(stepRun({ out: { kind: 'binary', data: new Uint8Array() } }, undefined).failed).toBe(false);
  });

  it('did not fail when it gave something, whatever it said on the way', () => {
    expect(stepRun({ first: text(''), second: text('a\n') }, ['[M::main] done\n'])).toMatchObject({ failed: false, log: '[M::main] done\n' });
  });

  describe('with the code the tool ended with', () => {
    const missing = 'Output "out" did not produce the expected file "a.txt"';
    it('did not fail with 0, whatever it wrote, and the log keeps what it wrote', () => {
      expect(stepRun({ out: text('') }, ['0 98\n'], 0)).toEqual({ failed: false, message: '0 98', log: '0 98\n' });
    });
    it('failed with 1 and what it wrote, as before', () => {
      expect(stepRun({ out: text('') }, ['error: no such option -q\n'], 1).failed).toBe(true);
    });
    it('failed with 0 when a file did not come out, which the runner says', () => {
      expect(stepRun({ out: text('') }, ['0 98\n', missing], 0)).toMatchObject({ failed: true, message: `0 98\n${missing}` });
    });
    it('failed without a code and with what it wrote, as before', () => {
      expect(stepRun({ out: text('') }, ['0 98\n']).failed).toBe(true);
    });
  });
});
