// One command in flight, nothing queued: overlapping moves stall the camera.
import { MAX_STEPS_PER_TOUCH, MOVE_RETRY_MS, RESET_PERIOD_MS } from '../constants.ts';
import { clamp, RANGE, resetPlan, VECTOR, type Direction, type Position, type Vector } from '../domain/motion.ts';
import { sleep } from './ports.ts';

export class Ptz {
  /** Unknown until a reset; moves made by other apps are not seen. */
  position: Position | null = null;
  private direction: Direction | null = null;
  private queued: Direction | null = null;
  private left = 0;
  private busy = false;
  private plan = 0; // changes whenever a running reset must give up

  private move: (vector: Vector) => Promise<void>;
  private log: (line: string) => void;
  private resetPeriodMs: number;

  constructor(move: (vector: Vector) => Promise<void>, log: (line: string) => void = () => {}, resetPeriodMs = RESET_PERIOD_MS) {
    this.move = move;
    this.log = log;
    this.resetPeriodMs = resetPeriodMs;
  }

  /** Holds a direction (null releases); each new one moves at least `steps` times. */
  set(direction: Direction | null, steps = 1): void {
    if (direction) this.plan++; // touching the controls cancels a reset
    if (direction && direction !== this.direction) {
      this.queued = direction;
      this.left = Math.min(Math.max(1, steps), MAX_STEPS_PER_TOUCH);
    }
    this.direction = direction;
    this.run();
  }

  /** Drops the remaining steps and any reset; the move in flight still finishes. */
  halt(): void {
    this.plan++;
    this.direction = this.queued = null;
    this.left = 0;
  }

  /** Heads for `home` via the end stops (approximate). Takes about two minutes. */
  async reset(home: Position, progress: (done: number, total: number) => void = () => {}): Promise<boolean> {
    this.halt();
    const mine = this.plan;
    while (this.busy) await sleep(50);
    if (mine !== this.plan) return false;
    this.busy = true;
    this.position = null;
    const plan = resetPlan(home);
    let failures = 0;
    try {
      for (let i = 0; i < plan.length; ) {
        if (mine !== this.plan) return false;
        try {
          const started = Date.now();
          await this.move(plan[i]);
          failures = 0;
          progress(++i, plan.length);
          const rest = this.resetPeriodMs - (Date.now() - started);
          if (rest > 0) await sleep(rest);
        } catch (error) {
          if (++failures >= 3) {
            this.log(`reset failed: ${error instanceof Error ? error.message : String(error)}`);
            return false;
          }
          await sleep(MOVE_RETRY_MS);
        }
      }
      this.position = { x: clamp(home.x, RANGE.x), y: clamp(home.y, RANGE.y) };
      return true;
    } finally {
      this.busy = false;
      this.run(); // a direction pressed during the reset
    }
  }

  private async run(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    for (;;) {
      const next = this.left > 0 ? this.queued : this.direction;
      if (!next) break;
      this.left--;
      const started = Date.now();
      try {
        await this.move(VECTOR[next]);
        const [x, y] = VECTOR[next];
        if (this.position) this.position = { x: clamp(this.position.x + x, RANGE.x), y: clamp(this.position.y + y, RANGE.y) };
        this.log(`ptz ${next}: ${Date.now() - started} ms`);
      } catch (error) {
        this.log(`ptz ${next} failed: ${error instanceof Error ? error.message : String(error)}`);
        await sleep(MOVE_RETRY_MS);
      }
    }
    this.busy = false;
  }
}
