// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { ReactFlow } from '@xyflow/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Canvas } from '../../core/workflow/types';
import { Frames } from './Frames';

vi.mock('../../services/registry/catalog', () => ({ getTool: () => undefined }));

const nodes = [{ id: 'data', type: 'inputWorkflowNode', position: { x: 10, y: 20 }, data: { label: 'Data', fileName: 'a.fa' }, measured: { width: 150, height: 62 } }];
const moveBy = vi.fn();
const find = (name: string) => document.querySelector<HTMLElement>(`[${name}]`)!;
const touch = { pointerId: 5, pointerType: 'touch', button: 0, buttons: 1 };
const mouse = { pointerId: 1, pointerType: 'mouse', button: 0, buttons: 1 };

beforeEach(async () => {
  moveBy.mockClear();
  HTMLElement.prototype.setPointerCapture = () => {};
  render(
    <ReactFlow nodes={[]} edges={[]}>
      <Frames canvas={{ nodes, edges: [] } as unknown as Canvas} names={{}} setNames={() => {}} run={() => {}} stop={() => {}} running={null} canJoin={() => false} join={() => {}} moveBy={moveBy} />
    </ReactFlow>,
  );
  await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
});
afterEach(cleanup);

describe('taking a workflow by its box', () => {
  it('moves it by as much as the pointer moved, and lets go of it when the button comes up', () => {
    fireEvent.pointerDown(find('data-box'), { ...mouse, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(find('data-box'), { ...mouse, clientX: 130, clientY: 90 });
    expect(moveBy).toHaveBeenLastCalledWith(['data'], new Map([['data', { x: 10, y: 20 }]]), 30, -10);
    fireEvent.pointerUp(find('data-box'), { ...mouse, buttons: 0, clientX: 130, clientY: 90 });
    expect(moveBy).toHaveBeenLastCalledWith(['data'], null, 0, 0);
  });

  it('lets go of it when the phone takes the touch for itself', () => {
    fireEvent.pointerDown(find('data-box-head'), { ...touch, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(find('data-box-head'), { ...touch, clientX: 130, clientY: 100 });
    fireEvent.pointerCancel(find('data-box-head'), { ...touch, buttons: 0 });
    expect(moveBy).toHaveBeenLastCalledWith(['data'], null, 0, 0);
  });

  it('lets go of it when the button came up where the page did not hear of it', () => {
    fireEvent.pointerDown(find('data-box'), { ...mouse, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(find('data-box'), { ...mouse, buttons: 0, clientX: 160, clientY: 100 });
    fireEvent.pointerMove(find('data-box'), { ...mouse, clientX: 200, clientY: 100 });
    expect(moveBy).not.toHaveBeenCalled();
  });

  it('follows only the finger that took it', () => {
    fireEvent.pointerDown(find('data-box-head'), { ...touch, clientX: 100, clientY: 100 });
    fireEvent.pointerDown(find('data-box-head'), { ...touch, pointerId: 6, clientX: 300, clientY: 100 });
    fireEvent.pointerMove(find('data-box-head'), { ...touch, pointerId: 6, clientX: 380, clientY: 100 });
    expect(moveBy).not.toHaveBeenCalled();
    fireEvent.pointerMove(find('data-box-head'), { ...touch, clientX: 120, clientY: 100 });
    expect(moveBy).toHaveBeenLastCalledWith(['data'], expect.any(Map), 20, 0);
  });

  it('lets the pointer through to the canvas while Shift is down', () => {
    const lets = () => find('data-box').className.includes('pointer-events-none');
    expect(lets()).toBe(false);
    act(() => void document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift', code: 'ShiftLeft', shiftKey: true })));
    expect(lets()).toBe(true);
    act(() => void document.dispatchEvent(new KeyboardEvent('keyup', { key: 'Shift', code: 'ShiftLeft' })));
    expect(lets()).toBe(false);
  });
});
