// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { Tool } from '../../services/registry/types';
import { StepList } from './StepList';

vi.mock('../../services/registry/catalog', () => ({}));

const tool = (name: string) => ({ id: name, name, description: `What ${name} does`, inputTypes: ['FASTA'], outputTypes: ['FASTA'] }) as unknown as Tool;

afterEach(cleanup);

it('empties the search once a step is added, since the list is then another', () => {
  const add = vi.fn();
  render(<StepList tools={[tool('Align (muscle)'), tool('Build Tree (FastTree)')]} context="Common steps." add={add} loading={[]} order={[]} />);
  const search = screen.getByLabelText<HTMLInputElement>('Find a step');
  fireEvent.change(search, { target: { value: 'muscle' } });
  expect(screen.queryByText('Build Tree (FastTree)')).toBeNull();
  fireEvent.click(screen.getByText('Align (muscle)'));
  expect(add).toHaveBeenCalledOnce();
  expect(search.value).toBe('');
  expect(screen.getByText('Build Tree (FastTree)')).toBeTruthy();
});
