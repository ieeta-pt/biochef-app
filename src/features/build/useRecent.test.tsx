// @vitest-environment happy-dom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { useRecent } from './useRecent';

afterEach(cleanup);

describe('the workflow the person was last in', () => {
  it('is the one of the block chosen last, also after nothing is chosen', () => {
    const { result, rerender } = renderHook(({ chosen }: { chosen: string | null }) => useRecent(chosen), { initialProps: { chosen: null as string | null } });
    expect(result.current.current).toBeNull();
    rerender({ chosen: 'a' });
    rerender({ chosen: null });
    expect(result.current.current).toBe('a');
  });

  it('is what came in since, until another block is chosen', () => {
    const { result, rerender } = renderHook(({ chosen }: { chosen: string | null }) => useRecent(chosen), { initialProps: { chosen: 'a' as string | null } });
    result.current.current = 'new';
    rerender({ chosen: 'a' });
    rerender({ chosen: null });
    expect(result.current.current).toBe('new');
    rerender({ chosen: 'a' });
    expect(result.current.current).toBe('a');
  });
});
