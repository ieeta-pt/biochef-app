import { describe, expect, it } from 'vitest';
import { phoneViewport } from './viewport';

const phone = { width: 390, height: 600 };

describe('where a phone opens the canvas', () => {
  it('shows a small workflow whole, in the middle, at no more than its size', () => {
    expect(phoneViewport({ x: 0, y: 0, width: 200, height: 100 }, phone)).toEqual({ x: 95, y: 250, zoom: 1 });
  });

  it('shrinks a wider workflow to fit, while it can still be read', () => {
    const { zoom, x } = phoneViewport({ x: 0, y: 0, width: 424, height: 100 }, phone);
    expect(zoom).toBeCloseTo(358 / 424);
    expect(x).toBeCloseTo(16);
  });

  it('never goes below 0.8, and starts at the left of one too wide', () => {
    const view = phoneViewport({ x: 100, y: 0, width: 1000, height: 100 }, phone);
    expect(view.zoom).toBe(0.8);
    expect(view.x).toBe(16 - 100 * 0.8);
  });

  it('starts at the top of one too tall, and keeps it in the middle across', () => {
    const view = phoneViewport({ x: 0, y: 50, width: 300, height: 2000 }, phone);
    expect(view.zoom).toBe(0.8);
    expect(view.y).toBe(16 - 50 * 0.8);
    expect(view.x).toBe((390 - 300 * 0.8) / 2);
  });

  it('takes an empty canvas without dividing by zero', () => {
    expect(phoneViewport({ x: 0, y: 0, width: 0, height: 0 }, phone)).toEqual({ x: 195, y: 300, zoom: 1 });
  });
});
