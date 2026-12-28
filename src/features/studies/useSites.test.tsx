// @vitest-environment happy-dom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { settle } from './settle';
import { useSites } from './useSites';

const asked = vi.hoisted(() => ({ times: 0 }));
vi.mock('../../services/coordinator', () => ({
  coordinator: () => ({ GET: async () => (asked.times++, { data: [{ node: 'node-a', status: 'online' }] }) }),
}));

afterEach(() => {
  cleanup();
  asked.times = 0;
});

describe('who is online', () => {
  it('is not asked before the page has read, and is asked once when it has', async () => {
    const { result, rerender } = renderHook(({ again }: { again: unknown }) => useSites(again), { initialProps: { again: undefined as unknown } });
    await settle();
    expect([asked.times, result.current]).toEqual([0, null]);

    rerender({ again: 1 });
    await settle();
    expect(asked.times).toBe(1);
    expect(result.current && [...result.current]).toEqual([['node-a', 'online']]);
  });
});
