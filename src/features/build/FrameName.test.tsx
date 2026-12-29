// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { NAME_LIMIT, Name } from './Frames';

vi.mock('../../services/registry/catalog', () => ({ getTool: () => undefined, getAllTools: () => [], catalogueTools: () => [] }));
afterEach(cleanup);

it('takes up to 80 letters when it is typed, and leaves a longer name that is there as it is', () => {
  const save = vi.fn();
  const long = 'x'.repeat(120);
  render(<Name name={long} save={save} />);
  const shown = screen.getByRole('button', { name: `${long}. Rename it` });
  // The name is cut in the box, and the whole of it is in the title.
  expect(shown.className).toContain('truncate');
  expect(shown.getAttribute('title')).toBe(long);
  act(() => fireEvent.click(shown));
  const field = screen.getByLabelText('Name of the workflow') as HTMLInputElement;
  expect(NAME_LIMIT).toBe(80);
  expect(field.maxLength).toBe(80);
  expect(field.value).toBe(long);
  act(() => fireEvent.keyDown(field, { key: 'Enter' }));
  expect(save).toHaveBeenLastCalledWith(long);
});
