// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { blockOf, sharingOf, sideOf } from './BuilderPage';

describe('what a history entry has open on a phone', () => {
  it('reads the list or the panel', () => {
    expect(sideOf({ side: 'list' })).toBe('list');
    expect(sideOf({ side: 'panel' })).toBe('panel');
  });

  it('reads nothing from an entry it did not make', () => {
    expect(sideOf(null)).toBeNull();
    expect(sideOf(undefined)).toBeNull();
    expect(sideOf({ side: 'sheet' })).toBeNull();
    expect(sideOf('panel')).toBeNull();
  });
});

describe('the block an entry has open', () => {
  it('is kept with the panel, and only with it', () => {
    expect(blockOf({ side: 'panel', block: 'tool-1' })).toBe('tool-1');
    expect(blockOf({ side: 'list', block: 'tool-1' })).toBeNull();
    expect(blockOf({ side: 'panel' })).toBeNull();
    expect(blockOf({ side: 'panel', block: 3 })).toBeNull();
  });
});

describe('sharing on a phone', () => {
  it('is open only in the entry that opened it', () => {
    expect(sharingOf({ share: true })).toBe(true);
    expect(sharingOf({ share: 'yes' })).toBe(false);
    expect(sharingOf(null)).toBe(false);
  });
});
