// Pinch-zoom arithmetic for viewers. Points are measured from the centre of the viewport.
export type Zoom = { scale: number; x: number; y: number };
export type Point = { x: number; y: number };

export const NO_ZOOM: Zoom = { scale: 1, x: 0, y: 0 };
export const MAX_ZOOM = 6;

const clamp = (value: number, limit: number) => Math.min(limit, Math.max(-limit, value));

/** Keeps the picture covering the viewport. */
export function bounded(zoom: Zoom, width: number, height: number): Zoom {
  const scale = Math.min(MAX_ZOOM, Math.max(1, zoom.scale));
  return {
    scale,
    x: clamp(zoom.x, ((scale - 1) * width) / 2) || 0,
    y: clamp(zoom.y, ((scale - 1) * height) / 2) || 0,
  };
}

/**
 * New zoom for a gesture that started at `from` with the fingers around `start`
 * and now has them around `now`, spread by `ratio`. What was under the fingers
 * stays under them.
 */
export function pinch(from: Zoom, start: Point, now: Point, ratio: number, width: number, height: number): Zoom {
  const scale = Math.min(MAX_ZOOM, Math.max(1, from.scale * ratio));
  const k = scale / from.scale;
  return bounded({ scale, x: now.x - k * (start.x - from.x), y: now.y - k * (start.y - from.y) }, width, height);
}
