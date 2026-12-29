// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react';
import { ReactFlowProvider } from '@xyflow/react';
import type { NodeProps } from '@xyflow/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Tool } from '../../services/registry/types';
import { StepBlock } from './Blocks';

const registry = vi.hoisted(() => ({ tools: [] as Tool[] }));
vi.mock('../../services/registry/catalog', () => ({
  getTool: (name: string) => registry.tools.find((tool) => tool.name === name),
  getAllTools: () => registry.tools,
  catalogueTools: () => [],
}));
registry.tools = [
  { name: 'Join', io: { inputs: [{ name: 'left', types: ['TEXT'] }, { name: 'right', types: ['TEXT'] }], outputs: [{ name: 'out', types: ['TEXT'] }] } },
  { name: 'Sort', io: { inputs: [{ name: 'in', types: ['TEXT'] }], outputs: [{ name: 'out', types: ['TEXT'] }] } },
] as unknown as Tool[];

afterEach(cleanup);

const block = (label: string) =>
  render(
    <ReactFlowProvider>
      <StepBlock {...({ id: 'a', data: { label, version: '1.0' }, selected: false } as unknown as NodeProps)} />
    </ReactFlowProvider>,
  ).container;

describe('the names of the ports of a block', () => {
  it('are at 10 px in a row of their own, inside the block, over the title, when there is more than one', () => {
    const shown = block('Join');
    const row = shown.querySelector('[data-port-names="top"]')!;
    expect([...row.querySelectorAll('span')].map((name) => name.textContent)).toEqual(['left', 'right']);
    expect(row.querySelector('span')!.className).toContain('text-[10px]');
    // In the flow of the block, before the title, so the block grows by it and the title moves down.
    expect(row.className).not.toMatch(/(^| )absolute( |$)/);
    expect(row.nextElementSibling!.textContent).toBe('Join');
    expect(row.className).toContain('mb-1');
    expect(shown.querySelector('[data-port-names="bottom"]')).toBeNull();
  });

  it('are not there with one port on each side, so the block keeps its size', () => {
    expect(block('Sort').querySelector('[data-port-names]')).toBeNull();
  });
});
