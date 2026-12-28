import { describe, expect, it, vi } from 'vitest';
import { goToRun, runInLabel } from './runIn';

const login = vi.hoisted(() => ({ started: [] as unknown[] }));
vi.mock('../../services/login/login', () => ({ startLogin: async (options: unknown) => void login.started.push(options) }));
vi.mock('../../services/share', () => ({ RUN: 'run' }));

describe('running in a study from the builder', () => {
  it('offers it when signed in, a sign-in first when not, and nothing without studies', () => {
    expect(runInLabel({ studies: true, signedIn: true })).toBe('Run in a study');
    expect(runInLabel({ studies: true, signedIn: false })).toBe('Sign in to run in a study');
    expect(runInLabel({ studies: false, signedIn: true })).toBeNull();
    expect(runInLabel({ studies: false, signedIn: false })).toBeNull();
  });

  it('takes the block chosen on the canvas to the page that runs it, also through a sign-in', async () => {
    const went: unknown[] = [];
    const navigate = (to: string, options: unknown) => void went.push([to, options]);
    await goToRun(true, 'bcftools.view-1', navigate);
    expect(went).toEqual([['/build/run', { state: { block: 'bcftools.view-1' } }]]);
    await goToRun(false, 'bcftools.view-1', navigate);
    expect(went).toHaveLength(1);
    expect(login.started).toEqual([{ returnTo: '/build/run', then: { kind: 'run', block: 'bcftools.view-1' } }]);
  });
});
