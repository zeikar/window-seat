/**
 * Pure frame clock: turns requestAnimationFrame timestamps into "draw this refresh with
 * this dt" or "skip it". Holds the dt cap, the fps cap and the stop/start (visibility)
 * logic so they can be tested with plain numbers.
 *
 * The fps cap keeps a grid of frame slots `1000 / fpsCap` ms apart. A refresh is drawn when
 * it reaches the next slot (minus a small tolerance for timestamp jitter), and the slot then
 * advances by one interval. Because slots advance by a fixed step, the average rate never
 * exceeds the cap on any display (120 Hz draws every other refresh, 144 Hz averages 60).
 * A drawn frame close to its slot re-anchors the grid on itself, so a 60 Hz display whose
 * timestamps arrive slightly early never drops a frame, and a slightly slow 120 Hz display
 * (119.88 Hz) never draws two refreshes in a row.
 */

/** Returned by {@link FrameClock.tick} for a refresh that should not be drawn. */
export const SKIP = -1;

export interface FrameClockOptions {
  /** Maximum frames per second. */
  readonly fpsCap: number;
  /** Largest dt returned, in seconds. */
  readonly maxDt: number;
  /** How early (ms) a refresh may arrive before its slot and still be drawn. */
  readonly earlyToleranceMs: number;
  /** A frame drawn within this many ms of its slot (early or late) re-anchors the slot grid on it. */
  readonly resyncMs: number;
}

export class FrameClock {
  private readonly intervalMs: number;
  private readonly maxDtMs: number;
  private readonly earlyToleranceMs: number;
  private readonly resyncMs: number;

  private running = true;
  /** True until the first drawn frame after construction or {@link start}. */
  private fresh = true;
  /** Timestamp of the last drawn frame. */
  private last = 0;
  /** Timestamp of the next frame slot. */
  private next = 0;

  constructor(options: FrameClockOptions) {
    this.intervalMs = 1000 / options.fpsCap;
    this.maxDtMs = options.maxDt * 1000;
    this.earlyToleranceMs = options.earlyToleranceMs;
    this.resyncMs = options.resyncMs;
  }

  /** Whether the clock is running (not stopped by {@link stop}). */
  get isRunning(): boolean {
    return this.running;
  }

  /**
   * Feed one refresh timestamp (ms, as passed to a requestAnimationFrame callback).
   * Returns the dt in seconds to draw this refresh with, or {@link SKIP}.
   */
  tick(now: number): number {
    if (!this.running) return SKIP;

    if (this.fresh) {
      // First frame after start: nothing elapsed yet, so the world does not move.
      this.fresh = false;
      this.last = now;
      this.next = now + this.intervalMs;
      return 0;
    }

    const early = this.next - now;
    if (early > this.earlyToleranceMs) return SKIP;

    const elapsed = now - this.last;
    this.last = now;
    if (early >= -this.resyncMs && early <= this.resyncMs) {
      // Close to the slot: re-anchor the grid here, so a display slightly faster than the cap
      // never drifts into a dropped frame, and one slightly slower than a multiple of the cap
      // (a 119.88 Hz "120 Hz" panel) never drifts until a skipped refresh lands inside the
      // early tolerance and is drawn back to back.
      this.next = now + this.intervalMs;
    } else {
      this.next += this.intervalMs;
      // Behind by a whole slot or more (a slow display or a stall): restart the grid.
      if (this.next <= now) this.next = now + this.intervalMs;
    }

    const dtMs = elapsed < 0 ? 0 : elapsed > this.maxDtMs ? this.maxDtMs : elapsed;
    return dtMs / 1000;
  }

  /** Stop the clock (tab hidden or paused). Ticks return {@link SKIP} until {@link start}. */
  stop(): void {
    this.running = false;
  }

  /** Restart the clock. The next tick is drawn with dt 0, so time spent stopped is skipped. */
  start(): void {
    if (this.running) return;
    this.running = true;
    this.fresh = true;
  }
}
