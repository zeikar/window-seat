import { SKIP, type FrameClock } from '../render/frameClock';

// A display and a page for the frame clock's tests (#276): when callbacks come, and how they are stamped.

/**
 * What a browser does with a callback the page was too busy for: `wait`, it comes at the next refresh, stamped with that
 * (Chromium, waiting for the GPU); `late`, as soon as the page is free, stamped with the refresh before (Chromium's own
 * thread); `start`, as soon, stamped with that time in whole ms (Safari).
 */
export type Stamps = 'wait' | 'late' | 'start';
export const STAMPS: readonly Stamps[] = ['wait', 'late', 'start'];

/** 0 to 1, the same series for a seed (mulberry32). */
export function chance(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), s | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface Picture {
  /** The refresh it was drawn at, counted from the start, and when that was (ms). */
  readonly refresh: number;
  readonly at: number;
  readonly dt: number;
}

export interface DisplayOptions {
  /** The refresh rate (Hz) at a time (ms). */
  readonly hz: number | ((at: number) => number);
  readonly seconds: number;
  readonly stamps?: Stamps;
  /** How long (ms) the `i`th picture keeps the page busy. */
  readonly work?: (i: number, at: number) => number;
  /** Whether a refresh gets no callback. */
  readonly missed?: () => boolean;
  /** How far the stamps lie off the refresh (ms). */
  readonly jitter?: () => number;
  /** Before each refresh, by its time (ms): hides, shows. */
  readonly before?: (at: number) => void;
}

/** The pictures a clock draws on such a display, driven as render/Engine.ts drives it. */
export function watch(clock: Pick<FrameClock, 'tick'> & Partial<Pick<FrameClock, 'measuring' | 'listen'>>, options: DisplayOptions): Picture[] {
  const { hz, seconds, stamps = 'wait', work = () => 3, missed = () => false, jitter = () => 0, before } = options;
  const pictures: Picture[] = [];
  let busy = 0;
  for (let at = 0, refresh = 0; at < seconds * 1000; refresh++) {
    const next = at + 1000 / (typeof hz === 'number' ? hz : hz(at));
    before?.(at);
    let start = at;
    let called = true;
    if (busy > at + 1e-6) {
      if (stamps === 'wait' || busy >= next - 1e-6) called = false;
      else start = busy;
    }
    if (called && !missed()) {
      busy = start;
      const now = 5000 + (stamps === 'start' ? Math.floor(start) : at + jitter());
      const dt = clock.measuring && clock.listen!(now) ? SKIP : clock.tick(now);
      if (dt !== SKIP) {
        busy = start + work(pictures.length, at);
        pictures.push({ refresh, at, dt });
      }
    }
    at = next;
  }
  return pictures;
}

/** How many refreshes each picture was held for. */
export const holds = (pictures: readonly Picture[]): number[] => pictures.slice(1).map(({ refresh }, i) => refresh - pictures[i]!.refresh);
