// Pure movement rules: directions, positions and the plan of a reset.
import { PAN_STEPS, RESET_INTO_BOTTOM, RESET_INTO_LEFT, TILT_STEPS } from '../constants.ts';

export type Direction = 'up' | 'down' | 'left' | 'right';

export type Vector = [-1 | 0 | 1, -1 | 0 | 1];
export type Position = { x: number; y: number }; // steps from the left and bottom end stops

export const RANGE: Position = { x: PAN_STEPS, y: TILT_STEPS };

export const VECTOR: Record<Direction, Vector> = { up: [0, 1], down: [0, -1], left: [-1, 0], right: [1, 0] };
export const clamp = (value: number, max: number) => Math.min(max, Math.max(0, value));

/**
 * Commands that head for `home` from anywhere: into the bottom-left stop, then
 * count. There is no position feedback, so the result is only approximate: two
 * runs on this camera ended a few steps apart.
 */
export function resetPlan(home: Position): Vector[] {
  const x = clamp(home.x, RANGE.x);
  const y = clamp(home.y, RANGE.y);
  const repeat = (count: number, vector: Vector) => Array.from({ length: count }, () => vector);
  const both = Math.min(x, y);
  return [
    ...repeat(RESET_INTO_BOTTOM, [-1, -1]),
    ...repeat(RESET_INTO_LEFT - RESET_INTO_BOTTOM, [-1, 0]),
    ...repeat(both, [1, 1]),
    ...repeat(x - both, [1, 0]),
    ...repeat(y - both, [0, 1]),
  ];
}
