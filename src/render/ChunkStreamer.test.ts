import { describe, expect, it } from 'vitest';
import { createRandom } from '../sim/random';
import { ChunkStreamer, indexRange, poolSize, reaches, type BandSpec } from './ChunkStreamer';
import { FAR_BAND, MIDDLE_BAND, NEAR_BAND } from './World';

interface Slot {
  id: number;
  index: number;
  visible: boolean;
  offset: number;
}

type Event = { kind: 'build' | 'release'; slot: number; index: number };

function harness(spec: BandSpec, slots = poolSize(spec)) {
  const events: Event[] = [];
  const pool: Slot[] = Array.from({ length: slots }, (_, id) => ({ id, index: Number.NaN, visible: false, offset: 0 }));
  const streamer = new ChunkStreamer<Slot>(spec, pool, {
    build(slot, index) {
      events.push({ kind: 'build', slot: slot.id, index });
      slot.index = index;
      slot.visible = true;
    },
    release(slot) {
      if (slot.visible) events.push({ kind: 'release', slot: slot.id, index: slot.index });
      slot.visible = false;
    },
    place(slot, offset) {
      slot.offset = offset;
    },
  });
  /** Chunks whose content reaches the view at `d`. */
  const inView = (d: number): number[] => {
    const [first, last] = indexRange(spec, d - spec.view, d + spec.view);
    const out: number[] = [];
    for (let k = first; k <= last; k++) if (reaches(spec, k, d - spec.view, d + spec.view)) out.push(k);
    return out;
  };
  const shown = (): Map<number, Slot> => new Map(pool.filter((s) => s.visible).map((s) => [s.index, s]));
  return { streamer, pool, events, inView, shown };
}

const BANDS: [string, BandSpec][] = [
  ['near', NEAR_BAND],
  ['middle', MIDDLE_BAND],
  ['far', FAR_BAND],
];

describe('chunk streaming', () => {
  for (const [name, spec] of BANDS) {
    describe(`${name} band`, () => {
      it('shows every chunk whose content reaches the view, after every update', () => {
        const { streamer, inView, shown } = harness(spec);
        const rng = createRandom(11);
        let d = -3000;
        for (let i = 0; i < 3000; i++) {
          d += rng.range(0, 6);
          streamer.update(d, 1);
          const visible = shown();
          for (const k of inView(d)) {
            expect(visible.has(k), `chunk ${k} at ${d}`).toBe(true);
            // Placed camera-relative: chunk start minus the train's distance.
            expect(visible.get(k)?.offset).toBe(k * spec.length - d);
          }
        }
      });

      it('building chunk N+1 never removes or rebuilds content still in view', () => {
        const { streamer, events, inView } = harness(spec);
        streamer.update(0, Number.POSITIVE_INFINITY);
        events.length = 0;
        const builtOnce = new Set<number>();
        let d = 0;
        // Forward at up to 3 m a frame (180 m/s at 60 fps), for 20 km.
        const rng = createRandom(3);
        while (d < 20_000) {
          d += rng.range(0, 3);
          const before = events.length;
          streamer.update(d, 1);
          const view = new Set(inView(d));
          for (const e of events.slice(before)) {
            if (e.kind === 'release') {
              // Only content wholly behind the view (by the keep margin) is recycled.
              expect(view.has(e.index), `released chunk ${e.index} in view at ${d}`).toBe(false);
              expect(reaches(spec, e.index, d - spec.view - spec.keepBehind, Number.POSITIVE_INFINITY)).toBe(false);
            } else {
              // Each chunk is built once while the train passes it, and before it comes into view.
              expect(builtOnce.has(e.index), `chunk ${e.index} rebuilt at ${d}`).toBe(false);
              builtOnce.add(e.index);
              expect(view.has(e.index), `chunk ${e.index} built only once in view, at ${d}`).toBe(false);
            }
          }
        }
        expect(builtOnce.size).toBeGreaterThan(20_000 / spec.length - 2);
      });

      it('never takes a slot from a shown chunk', () => {
        const { streamer, events } = harness(spec);
        const holder = new Map<number, number>();
        let d = 0;
        const rng = createRandom(5);
        for (let i = 0; i < 2000; i++) {
          d += rng.range(0, 40);
          const before = events.length;
          streamer.update(d, 1);
          for (const e of events.slice(before)) {
            if (e.kind === 'release') holder.delete(e.slot);
            else {
              expect(holder.has(e.slot), `slot ${e.slot} reused while showing ${holder.get(e.slot)}`).toBe(false);
              holder.set(e.slot, e.index);
            }
          }
        }
      });

      it('spreads building across frames: at most the budget per update once primed', () => {
        const { streamer } = harness(spec);
        streamer.update(0, Number.POSITIVE_INFINITY);
        let d = 0;
        for (let i = 0; i < 20_000; i++) {
          d += 1;
          expect(streamer.update(d, 1)).toBeLessThanOrEqual(1);
        }
      });

      it('never runs out of slots, through jumps forwards and backwards', () => {
        const { streamer, inView, shown } = harness(spec);
        const rng = createRandom(9);
        let d = 0;
        for (let i = 0; i < 3000; i++) {
          const r = rng.next();
          d += r < 0.1 ? rng.range(-50_000, 50_000) : r < 0.2 ? rng.range(-spec.length, spec.length) : rng.range(0, 30);
          expect(() => streamer.update(d, rng.int(0, 4))).not.toThrow();
          const visible = shown();
          for (const k of inView(d)) expect(visible.has(k)).toBe(true);
          expect(streamer.activeCount).toBeLessThanOrEqual(poolSize(spec));
        }
      });

      it('places chunks at small offsets however far along the line', () => {
        const { streamer, pool } = harness(spec);
        for (const d of [0, 1e6 + 0.25, 1e9 + 0.5, 2e11 + 0.75]) {
          streamer.update(d, Number.POSITIVE_INFINITY);
          for (const slot of pool.filter((s) => s.visible)) {
            expect(Math.abs(slot.offset)).toBeLessThan(spec.view + spec.ahead + spec.keepBehind + 2 * spec.length + spec.reachAfter);
            // The float64 subtraction happens before anything small is added.
            expect(slot.offset).toBe(slot.index * spec.length - d);
          }
        }
      });
    });
  }

  it('rejects a pool smaller than the band needs', () => {
    expect(() => harness(NEAR_BAND, poolSize(NEAR_BAND) - 1)).toThrow(RangeError);
  });

  it('builds the far band ahead over the whole far view, so ridges never pop in', () => {
    // The far band sees as far along the line as the far plain's outer edge allows at the widest view.
    expect(FAR_BAND.view).toBeGreaterThan(2400);
    const { streamer, shown } = harness(FAR_BAND);
    streamer.update(0, Number.POSITIVE_INFINITY);
    const visible = shown();
    for (let x = -FAR_BAND.view; x <= FAR_BAND.view + FAR_BAND.ahead - 1; x += 100) {
      expect(visible.has(Math.floor(x / FAR_BAND.length)), `far content at ${x}`).toBe(true);
    }
  });

  it('rebuilds every held chunk in place, and reset frees them all', () => {
    const { streamer, events, pool } = harness(MIDDLE_BAND);
    streamer.update(500, Number.POSITIVE_INFINITY);
    const held = pool.filter((s) => s.visible).map((s) => [s.id, s.index]);
    events.length = 0;
    streamer.rebuild();
    expect(events.map((e) => [e.slot, e.index])).toEqual(held);
    streamer.reset();
    expect(streamer.activeCount).toBe(0);
    expect(pool.every((s) => !s.visible)).toBe(true);
  });
});
