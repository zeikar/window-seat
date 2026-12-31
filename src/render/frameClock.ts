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
 *
 * Where the refresh is no multiple of the cap, that grid holds pictures for uneven numbers of refreshes, and a view sliding
 * sideways stutters. There a slot is a whole number of refreshes (#276). The refresh is only ever measured while the page has
 * nothing to do ({@link FrameClock.measure}): some browsers stamp a callback when it starts, not at the refresh, so after work
 * the stamps tell of the work. Whatever doesn't fit the number measured (another display, one that saves power, a load too heavy)
 * brings the cap's grid back, until it is measured again.
 */

import { FPS_MAX, FPS_MIN, FRAME_RESYNC_MS, HOLD_DOUBTS, HOLD_NEAR, HOLD_OFF, REFRESH_AGREE_MS, REFRESH_CALLBACKS, REFRESH_NEAR, REFRESH_WAIT_MS } from '../config';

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

/** The display's refresh period (ms) by the stamps of idle callbacks; NaN unless three in four of their gaps agree. */
function idleRefresh(stamps: readonly number[]): number {
  const gaps = stamps.slice(1).map((stamp, i) => stamp - (stamps[i] as number));
  const middle = [...gaps].sort((a, b) => a - b)[gaps.length >> 1] as number;
  const like = gaps.filter((gap) => Math.abs(gap - middle) <= REFRESH_AGREE_MS);
  return middle > 0 && like.length > 0.75 * (REFRESH_CALLBACKS - 1) ? like.reduce((sum, gap) => sum + gap, 0) / like.length : Number.NaN;
}

/** How many refreshes at `hz` a picture is held for; 0 where the cap's own grid is as even, or safer. */
function refreshesHeld(hz: number, fpsCap: number): number {
  const multiple = Math.max(1, Math.round(hz / fpsCap)) * fpsCap;
  if (!(hz > fpsCap) || Math.abs(hz / multiple - 1) <= REFRESH_NEAR) return 0;
  // A 75 Hz display measured at 75.5 is one still.
  const held = Math.ceil(hz / FPS_MAX - REFRESH_NEAR);
  return hz / held < FPS_MIN ? 0 : held;
}

/**
 * How long (ms) every picture is due to be shown for on a display of `hz`: the refreshes it is held for, each refresh of a display
 * slower than the cap, or the cap's slot where it is a whole number of refreshes. 0 where the cap's grid draws unevenly, however
 * light the frame: also at 62 or 125 Hz, whose refreshes gain on the slot faster than the grid re-anchors, so it skips one now and then.
 */
export function pictureMs(hz: number, held: number, fpsCap: number): number {
  const refresh = 1000 / hz;
  if (held > 0) return held * refresh;
  if (hz <= fpsCap) return refresh;
  const slot = 1000 / fpsCap;
  const shown = Math.round(hz / fpsCap) * refresh;
  // (A third, as the stamps' own jitter comes on top.)
  if (!(slot - shown <= FRAME_RESYNC_MS / 3 && shown / slot - 1 <= REFRESH_NEAR)) return 0;
  return Math.max(shown, slot);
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

  /** The stamps of a measurement under way, and whether one is wanted. */
  private stamps: number[] | null = null;
  private unsure = true;
  /** The refresh period last measured (ms; NaN for unknown), and the refreshes a picture is held for (0 on the cap's grid). */
  private refresh = Number.NaN;
  private held = 0;
  /** {@link dueMs}. */
  private due = 0;
  /** While holding: the last callback's stamp and whether it was drawn, how far the callbacks are ahead of the refresh (ms), and the pictures that broke the hold. */
  private seen = 0;
  private drew = false;
  private ahead = 0;
  private doubts = 0;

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

  /** How long (ms) a picture is held where that is a whole number of refreshes; 0 on the cap's grid. */
  get heldMs(): number {
    return this.held === 0 ? 0 : this.held * this.refresh;
  }

  /**
   * How long (ms) a picture is due to be shown for by the display last measured ({@link pictureMs}); 0 for unknown, or uneven. It
   * stays where late pictures broke a hold: they were due by it.
   */
  get dueMs(): number {
    return this.due;
  }

  /** The refresh last measured (Hz; NaN for unknown), and the refreshes a picture is held for (0 on the cap's grid). */
  get pacing(): { readonly hz: number; readonly held: number } {
    return { hz: 1000 / this.refresh, held: this.held };
  }

  /** Whether callbacks go to {@link listen}, and nothing is drawn. */
  get measuring(): boolean {
    return this.stamps !== null;
  }

  /** Measure the refresh, where it is in doubt, over the next callbacks: only for a page with nothing else to do. */
  measure(): void {
    if (this.unsure) this.stamps = [];
  }

  /** A callback of the measurement: true while it wants more, which it does until the last few agree or its time is up; false at its last, which is drawn as ever. */
  listen(now: number): boolean {
    const stamps = (this.stamps ??= []);
    stamps.push(now);
    this.refresh = stamps.length < REFRESH_CALLBACKS ? Number.NaN : idleRefresh(stamps.slice(-REFRESH_CALLBACKS));
    this.unsure = Number.isNaN(this.refresh);
    if (this.unsure && now - (stamps[0] as number) < REFRESH_WAIT_MS) return true;
    this.stamps = null;
    this.hold(refreshesHeld(1000 / this.refresh, 1000 / this.intervalMs));
    this.due = this.unsure ? 0 : pictureMs(1000 / this.refresh, this.held, 1000 / this.intervalMs);
    return false;
  }

  /** The display may be another now: the cap's grid at once, until it is measured again. */
  doubt(): void {
    this.giveUp();
    this.due = 0;
  }

  private giveUp(): void {
    this.unsure = true;
    this.stamps = null;
    this.hold(0);
  }

  private hold(refreshes: number): void {
    if (refreshes === this.held) return;
    this.held = refreshes;
    this.next = this.last + (this.heldMs || this.intervalMs);
    this.ahead = this.doubts = 0;
  }

  /**
   * Feed one refresh timestamp (ms, as passed to a requestAnimationFrame callback).
   * Returns the dt in seconds to draw this refresh with, or {@link SKIP}.
   */
  tick(now: number): number {
    if (!this.running) return SKIP;
    if (this.held === 0) return this.slot(now);

    const { fresh, last, seen, drew, held, refresh } = this;
    const dt = this.slot(now);
    this.seen = now;
    this.drew = dt !== SKIP;
    if (fresh) return dt;
    // More callbacks than refreshes: a faster display. A late one and the next on time are up to a refresh too close.
    this.ahead = Math.max(0, this.ahead + (1 - REFRESH_NEAR) * refresh - (now - seen));
    if (this.drew) {
      // A picture keeps the hold if it comes no later than that after the last (stamps may be in whole ms), and either no sooner
      // or a refresh after a callback left undrawn: with no work before it, that one tells of the display. Where every refresh is
      // to be drawn, none may be left out.
      const off = HOLD_OFF * refresh;
      const late = now - last - held * refresh;
      const kept = held === 1 ? drew : late <= Math.max(1, off) && (late >= -off || (!drew && now - seen <= refresh + off));
      this.doubts = kept ? Math.max(0, this.doubts - 0.25) : this.doubts + 1;
    }
    if (this.ahead > 1.5 * refresh) this.doubt();
    else if (this.doubts > HOLD_DOUBTS) this.giveUp();
    return dt;
  }

  /** The grid of slots: the dt to draw this refresh with, or {@link SKIP}. */
  private slot(now: number): number {
    const { held, refresh } = this;
    const slotMs = this.heldMs || this.intervalMs;
    const earlyMs = held > 0 ? HOLD_NEAR * refresh : this.earlyToleranceMs;
    const resyncMs = held > 0 ? earlyMs : this.resyncMs;
    if (this.fresh) {
      // First frame after start: nothing elapsed yet, so the world does not move.
      this.fresh = false;
      this.last = now;
      this.next = now + slotMs;
      return 0;
    }

    const early = this.next - now;
    if (early > earlyMs) return SKIP;

    const elapsed = now - this.last;
    this.last = now;
    if (early >= -resyncMs && early <= resyncMs) {
      // Close to the slot: re-anchor the grid here, so a display slightly faster than the cap
      // never drifts into a dropped frame, and one slightly slower than a multiple of the cap
      // (a 119.88 Hz "120 Hz" panel) never drifts until a skipped refresh lands inside the
      // early tolerance and is drawn back to back.
      this.next = now + slotMs;
    } else {
      this.next += slotMs;
      // Behind by a whole slot or more (a slow display or a stall): restart the grid.
      if (this.next <= now) this.next = now + slotMs;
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
