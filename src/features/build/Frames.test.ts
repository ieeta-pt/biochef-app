import { describe, expect, it, vi } from 'vitest';
import { frameAround } from './Frames';

vi.mock('../../services/registry/catalog', () => ({ toolHasNoInputs: () => false, getTool: () => undefined }));

describe('the frame around a workflow', () => {
  it('leaves 24 px around the blocks, and more above them for its head', () => {
    expect(frameAround({ x: 0, y: 0, width: 400, height: 200 }, false)).toEqual({ x: -24, y: -52, width: 448, height: 276 });
    expect(frameAround({ x: 0, y: 0, width: 400, height: 200 }, true)).toEqual({ x: -24, y: -84, width: 448, height: 308 });
  });

  it('has room for its play button and the words beside it, with a narrow block in the middle', () => {
    expect(frameAround({ x: 0, y: 0, width: 150, height: 62 }, false)).toMatchObject({ x: -27, width: 204 });
    expect(frameAround({ x: 0, y: 0, width: 150, height: 62 }, true)).toMatchObject({ x: -41, width: 232 });
  });
});
