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

it('finds every step when a block is chosen: the ones that fit first, and the others under what they do not take', () => {
  const add = vi.fn();
  const beside = vi.fn();
  const others = { tools: [tool('Randbase (SEQTK)'), tool('Sort (coreutils)')], heading: 'These do not take TEXT', add: beside };
  render(<StepList tools={[tool('Grep'), tool('Randomise (gawk)')]} context="Can come after Notes, they take TEXT" add={add} loading={[]} order={[]} others={others} />);
  // With nothing typed, the list is the steps that fit.
  expect(screen.queryByText('Randbase (SEQTK)')).toBeNull();
  const search = screen.getByLabelText<HTMLInputElement>('Find a step');
  fireEvent.change(search, { target: { value: 'rand' } });
  const names = screen.getAllByText(/^(Randomise \(gawk\)|These do not take TEXT|Randbase \(SEQTK\))$/).map((each) => each.textContent);
  expect(names).toEqual(['Randomise (gawk)', 'These do not take TEXT', 'Randbase (SEQTK)']);
  fireEvent.click(screen.getByText('Randbase (SEQTK)'));
  expect(beside).toHaveBeenCalledOnce();
  expect(add).not.toHaveBeenCalled();
  expect(search.value).toBe('');
});
