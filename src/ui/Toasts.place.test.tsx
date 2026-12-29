// @vitest-environment happy-dom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { Toasts, toast } from './Toasts';

afterEach(cleanup);

it('stand next to the bar, and next to the list of steps when a page says how wide it is', async () => {
  render(<Toasts />);
  act(() => void toast({ title: 'Saved' }));
  const viewport = screen.getByText('Saved').closest('[class*="fixed"]')!;
  expect(viewport.className).toContain('left-[calc(var(--bar-width,0px)+var(--list-width,0px)+24px)]');
  // On a phone they stay at the edges.
  expect(viewport.className).toContain('narrow:left-4');
});
