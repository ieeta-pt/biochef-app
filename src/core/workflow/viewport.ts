// A box on the canvas, or the room it is shown in.
export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Viewport {
  x: number;
  y: number;
  zoom: number;
}

export const LEAST_PHONE_ZOOM = 0.8;

// Where a phone opens the canvas: all of it when that can still be read, and never smaller than
// `least`. What does not fit starts at its beginning, the top, and the left when it is too wide.
export function phoneViewport(content: Box, room: { width: number; height: number }, { least = LEAST_PHONE_ZOOM, most = 1, margin = 16 } = {}): Viewport {
  const width = Math.max(room.width - margin * 2, 1);
  const height = Math.max(room.height - margin * 2, 1);
  // An empty canvas divides by zero, and Infinity leaves it at `most`.
  const fit = Math.min(width / content.width, height / content.height);
  const zoom = Math.min(most, Math.max(least, fit));
  const along = (start: number, size: number, space: number, whole: number) =>
    size * zoom <= space ? (whole - size * zoom) / 2 - start * zoom : margin - start * zoom;
  return { x: along(content.x, content.width, width, room.width), y: along(content.y, content.height, height, room.height), zoom };
}
