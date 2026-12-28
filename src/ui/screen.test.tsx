// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NARROW_WIDTH, useNarrow } from './screen';

function At({ width }: { width: number }) {
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query) =>
      ({
        matches: Number(/min-width: (\d+)px/.exec(query)?.[1] ?? 0) <= width,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      }) as unknown as MediaQueryList,
  );
  return <Shown />;
}
function Shown() {
  return <p>{useNarrow() ? 'phone' : 'wider'}</p>;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('the width of a phone', () => {
  it('is 760 px and below', () => {
    expect(NARROW_WIDTH).toBe(760);
    render(<At width={760} />);
    expect(screen.getByText('phone')).toBeTruthy();
  });

  it('is the same in the CSS', () => {
    expect(readFileSync('src/ui/theme.css', 'utf8')).toContain(`@custom-variant narrow (@media (max-width: ${NARROW_WIDTH}px));`);
  });

  it('is not 761 px', () => {
    render(<At width={761} />);
    expect(screen.getByText('wider')).toBeTruthy();
  });
});
