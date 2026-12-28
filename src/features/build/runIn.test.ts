import { describe, expect, it } from 'vitest';
import { runInLabel } from './runIn';

describe('running in a study from the builder', () => {
  it('offers it when signed in, a sign-in first when not, and nothing without studies', () => {
    expect(runInLabel({ studies: true, signedIn: true })).toBe('Run in a study');
    expect(runInLabel({ studies: true, signedIn: false })).toBe('Sign in to run in a study');
    expect(runInLabel({ studies: false, signedIn: true })).toBeNull();
    expect(runInLabel({ studies: false, signedIn: false })).toBeNull();
  });
});
