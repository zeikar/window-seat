import { describe, expect, it } from 'vitest';
import {
  CHUNK_LENGTH,
  CROSSING_APRON_M,
  CROSSING_BLINK_PERIOD_S,
  CROSSING_MACHINE_LATERAL,
  CROSSING_POST_OFFSET_M,
  CROSSING_ROAD_WIDTH_M,
  CROSSING_TRAIN_REACH_M,
  CROSSING_WARNING_M,
  CRUISE_SPEED,
  FENCE_LATERAL,
  SPEED_MAX,
  SPEED_MIN,
} from '../config';
import { CROSSING } from '../palette';
import { Ride } from '../sim/Ride';
import {
  CROSSING_ARM_LENGTH,
  createCrossingState,
  crossingCar,
  crossingFootprints,
  crossingLayouts,
  crossingRoadHeight,
  crossingSignal,
  crossingState,
  type CrossingState,
} from './crossings';
import { generateChunk } from './generate';
import { footprints, gaugeIntrusion, type Footprint } from './gauge';
import { featuresIn, nextFeature, type CrossingFeature, type LineFeature } from './line';
import { trackCentreline } from './track';
import { VEHICLE_LOOKS } from './vehicles';

const SEEDS = Array.from({ length: 40 }, (_, i) => (i * 2654435761 + 7) >>> 0);
const HALF_PERIOD = CROSSING_BLINK_PERIOD_S / 2;

/** The crossings of a seed up to `to` (m). */
const crossings = (seed: number, to = 30_000): CrossingFeature[] =>
  featuresIn(seed, 0, to).filter((f): f is CrossingFeature => f.kind === 'crossing');

const centre = (f: CrossingFeature): number => (f.roadStart + f.roadEnd) / 2;

/**
 * A ride from `from` (m) at the cruise speed for `seconds`, stepped at `hz` as the frame loop
 * steps it (distance from Ride.update, ride time summed frame by frame, as World.update sums
 * it); the state of a crossing at `x` after every frame.
 */
function ride(x: number, from: number, seconds: number, hz: number, speed = CRUISE_SPEED): { distance: number; time: number; state: CrossingState }[] {
  const r = new Ride({ distance: from, targetSpeed: speed });
  const out: { distance: number; time: number; state: CrossingState }[] = [];
  let time = 0;
  const frames = Math.round(seconds * hz);
  for (let i = 0; i < frames; i++) {
    const dt = 1 / hz;
    r.update(dt);
    time += dt;
    out.push({ distance: r.distance, time, state: crossingState(x, r.distance, time) });
  }
  return out;
}

/** Whether the train (CROSSING_TRAIN_REACH_M either side of the seat) is on the crossing's road. */
const onRoad = (x: number, distance: number): boolean =>
  distance + CROSSING_TRAIN_REACH_M >= x - CROSSING_ROAD_WIDTH_M / 2 && distance - CROSSING_TRAIN_REACH_M <= x + CROSSING_ROAD_WIDTH_M / 2;

describe('crossing signal state', () => {
  const X = 5000.37;

  it('keeps the lights off far from the crossing and on within the warning distance until the train has passed', () => {
    for (const time of [0, 0.2, 7.9, 1234.5]) {
      // Far before, and long after.
      expect(crossingState(X, X - 5000, time).active).toBe(false);
      expect(crossingState(X, X - CROSSING_TRAIN_REACH_M - CROSSING_WARNING_M - 1, time)).toEqual({ active: false, lamp: -1, down: 0 });
      expect(crossingState(X, X + 2000, time)).toEqual({ active: false, lamp: -1, down: 0 });
      // From the warning distance before the train's front, through the passage, until its rear clears the road.
      for (let d = X - CROSSING_TRAIN_REACH_M - CROSSING_WARNING_M + 0.5; d < X + CROSSING_TRAIN_REACH_M + CROSSING_ROAD_WIDTH_M / 2; d += 1.7) {
        const s = crossingState(X, d, time);
        expect(s.active, `at ${d - X} m`).toBe(true);
        expect([0, 1]).toContain(s.lamp);
      }
      // Off once the rear has cleared the road.
      expect(crossingState(X, X + CROSSING_TRAIN_REACH_M + CROSSING_ROAD_WIDTH_M / 2 + 0.01, time).active).toBe(false);
    }
  });

  it('alternates the two lamps, never both lit, each flashing well under 3 Hz', () => {
    const frames = ride(X, X - CROSSING_TRAIN_REACH_M - CROSSING_WARNING_M + 1, 22, 60);
    const active = frames.filter((f) => f.state.active);
    expect(active.length).toBeGreaterThan(60 * 20);
    // One lamp at a time: the state names a single lit lamp.
    for (const f of active) expect([0, 1]).toContain(f.state.lamp);
    // Lit lamps alternate, each run of one lamp lasting half a period.
    const runs: { lamp: number; start: number; end: number }[] = [];
    for (const f of active) {
      const last = runs.at(-1);
      if (last && last.lamp === f.state.lamp) last.end = f.time;
      else runs.push({ lamp: f.state.lamp, start: f.time, end: f.time });
    }
    expect(runs.length).toBeGreaterThan(30);
    for (let i = 1; i < runs.length; i++) expect(runs[i]!.lamp).not.toBe(runs[i - 1]!.lamp);
    for (const r of runs.slice(1, -1)) {
      expect(r.end - r.start + 1 / 60).toBeCloseTo(HALF_PERIOD, 6);
    }
    // Each lamp lights at most this often (per second), under the 3 Hz flash limit.
    const span = active.at(-1)!.time - active[0]!.time;
    for (const lamp of [0, 1]) {
      const flashes = runs.filter((r) => r.lamp === lamp).length;
      expect(flashes / span).toBeLessThanOrEqual(1 / CROSSING_BLINK_PERIOD_S + 0.1);
      expect(flashes / span).toBeLessThan(3);
    }
    expect(CROSSING_BLINK_PERIOD_S).toBeGreaterThanOrEqual(0.8);
    expect(CROSSING_BLINK_PERIOD_S).toBeLessThanOrEqual(1.25);
  });

  it('has the barrier down for the whole passage of the train, then raises it', () => {
    for (const speed of [SPEED_MIN, CRUISE_SPEED, SPEED_MAX]) {
      const frames = ride(X, X - 600, 1200 / speed, 60, speed);
      const passing = frames.filter((f) => onRoad(X, f.distance));
      expect(passing.length).toBeGreaterThan(10);
      for (const f of passing) expect(f.state.down, `at ${f.distance - X} m`).toBe(1);
      // Up before the warning, and up again once the train is well past.
      expect(frames[0]!.state.down).toBe(0);
      expect(frames.at(-1)!.state.down).toBe(0);
      // Lowered before the lights' warning has run its course; it never jumps.
      for (let i = 1; i < frames.length; i++) expect(Math.abs(frames[i]!.state.down - frames[i - 1]!.state.down)).toBeLessThan(0.1);
    }
    // At rest on the crossing (a stop held there), it stays down.
    for (let t = 0; t < 100; t += 7.3) expect(crossingState(X, X, t).down).toBe(1);
  });

  it('is the same at 60 Hz and 120 Hz', () => {
    for (const from of [X - CROSSING_TRAIN_REACH_M - CROSSING_WARNING_M - 20, X - 80.123]) {
      const at60 = ride(X, from, 30, 60);
      const at120 = ride(X, from, 30, 120);
      let compared = 0;
      for (let i = 0; i < at60.length; i++) {
        const a = at60[i]!;
        const b = at120[2 * i + 1]!;
        expect(b.distance).toBeCloseTo(a.distance, 6);
        expect(b.state.active, `frame ${i}`).toBe(a.state.active);
        expect(b.state.lamp, `frame ${i}`).toBe(a.state.lamp);
        expect(b.state.down).toBeCloseTo(a.state.down, 9);
        compared++;
      }
      expect(compared).toBe(30 * 60);
    }
  });

  it('holds still while ride time and distance hold (frozen), and writes into a given state', () => {
    const out = createCrossingState();
    const first = { ...crossingState(X, X - 3.7, 0, out) };
    for (let i = 0; i < 10; i++) expect(crossingState(X, X - 3.7, 0, out)).toEqual(first);
    expect(crossingState(X, X - 3.7, 0, out)).toBe(out);
    expect(first.lamp).toBe(0);
    expect(crossingState(X, X - 3.7, HALF_PERIOD).lamp).toBe(1);
    expect(crossingState(X, X - 3.7, 2 * HALF_PERIOD).lamp).toBe(0);
  });
});

describe('crossing layout', () => {
  it('gives each crossing its road in every chunk it crosses and its signal in exactly the chunk owning its road centre', () => {
    for (const seed of SEEDS.slice(0, 10)) {
      for (const f of crossings(seed, 20_000)) {
        const first = Math.floor(f.start / CHUNK_LENGTH) - 1;
        let signals = 0;
        let road = 0;
        for (let k = first; k <= first + 2; k++) {
          const chunk = generateChunk(seed, k);
          const layout = chunk.near.crossings.find((c) => c.id === f.id);
          const crossesChunk = f.roadEnd > chunk.start && f.roadStart < chunk.start + chunk.length;
          expect(Boolean(layout), `seed ${seed}, crossing ${f.id}, chunk ${k}`).toBe(crossesChunk);
          if (!layout) continue;
          expect(layout.roadX0 + chunk.start).toBeCloseTo(f.roadStart, 9);
          expect(layout.roadX1 + chunk.start).toBeCloseTo(f.roadEnd, 9);
          road += Math.min(layout.roadX1, chunk.length) - Math.max(layout.roadX0, 0);
          if (layout.signal) {
            signals++;
            expect(layout.signal.centreX + chunk.start).toBeCloseTo(centre(f), 9);
            expect(layout.signal.postX + chunk.start).toBeCloseTo(crossingSignal(f.roadStart, f.roadEnd).postX, 9);
          }
        }
        expect(signals).toBe(1);
        expect(road).toBeCloseTo(CROSSING_ROAD_WIDTH_M, 9);
      }
    }
  });

  it('stands the signal post and barrier inside the crossing, out at the fence line, on the road’s −x side, with the arm across the road', () => {
    const s = crossingSignal(100, 100 + CROSSING_ROAD_WIDTH_M);
    expect(s.centreX).toBe(100 + CROSSING_ROAD_WIDTH_M / 2);
    // The post beyond the road's −x edge (drawn mirrored, its screen-right edge: the left of
    // traffic coming towards the track), the pivot beside it towards the road, and the arm,
    // down, across the road to just short of its +x edge.
    expect(s.postX).toBe(100 - CROSSING_POST_OFFSET_M);
    expect(s.pivotX).toBeGreaterThan(s.postX);
    expect(s.pivotX).toBeLessThan(100);
    expect(s.tipX).toBe(s.pivotX + CROSSING_ARM_LENGTH);
    expect(s.tipX).toBeLessThan(100 + CROSSING_ROAD_WIDTH_M);
    expect(s.tipX).toBeGreaterThan(100 + CROSSING_ROAD_WIDTH_M - 0.5);
    // Its footprints stay within the crossing's extent (the road and its aprons), the arm's
    // box across the road.
    const chunk = generateChunk(1, 0);
    const boxes: Footprint[] = [];
    crossingFootprints({ ...chunk, near: { ...chunk.near, crossings: [{ id: 0, roadX0: 100, roadX1: 100 + CROSSING_ROAD_WIDTH_M, signal: s, car: null }] } }, boxes);
    const mine = boxes.filter((b) => b.kind === 'crossing-signal' || b.kind.startsWith('crossing-barrier'));
    expect(mine).toHaveLength(3);
    for (const b of mine) {
      expect(b.x0, b.kind).toBeGreaterThanOrEqual(100 - CROSSING_APRON_M);
      expect(b.x1, b.kind).toBeLessThanOrEqual(100 + CROSSING_ROAD_WIDTH_M + CROSSING_APRON_M);
    }
    const arm = mine.find((b) => b.kind === 'crossing-barrier-arm')!;
    expect(arm.x0).toBeLessThan(100);
    expect(arm.x1).toBeGreaterThan(s.tipX);
    expect(s.postLateral).toBeGreaterThanOrEqual(FENCE_LATERAL);
    expect(s.armLateral).toBeGreaterThanOrEqual(FENCE_LATERAL);
    // The road runs from the rail top down the ramp to just above the ground.
    expect(crossingRoadHeight(0)).toBe(trackCentreline(0).height);
    expect(crossingRoadHeight(-3)).toBe(trackCentreline(0).height);
    expect(crossingRoadHeight(FENCE_LATERAL)).toBeLessThan(0.1);
    expect(crossingRoadHeight(100)).toBeLessThan(0.1);
  });

  it('keeps every crossing footprint out of the structure gauge, over many seeds', () => {
    const problems: string[] = [];
    const kinds = new Set<string>();
    let checked = 0;
    for (const seed of SEEDS) {
      for (const f of crossings(seed, 25_000)) {
        const k = Math.floor(centre(f) / CHUNK_LENGTH);
        for (const index of [k - 1, k, k + 1]) {
          const chunk = generateChunk(seed, index);
          const boxes: Footprint[] = [];
          crossingFootprints(chunk, boxes);
          for (const box of boxes) {
            kinds.add(box.kind);
            if (!(box.x1 >= box.x0 && box.lateral1 >= box.lateral0 && box.top >= box.bottom)) problems.push(`${box.kind} inverted`);
            const part = gaugeIntrusion(box, chunk.start);
            if (part) problems.push(`seed ${seed} chunk ${index}: ${box.kind} enters the ${part.name}`);
            checked++;
          }
        }
      }
    }
    expect(problems).toEqual([]);
    expect(checked).toBeGreaterThan(2000);
    expect([...kinds].sort()).toEqual(
      ['crossing-barrier-arm', 'crossing-barrier-machine', 'crossing-car', 'crossing-deck', 'crossing-ramp', 'crossing-road', 'crossing-signal'].sort(),
    );
    // Only the deck lies on the track bed, flush with the rail top; without that leave it would not pass.
    const chunk = generateChunk(7, Math.floor(centre(crossings(7)[0]!) / CHUNK_LENGTH));
    const deck = footprints(chunk).find((b) => b.kind === 'crossing-deck')!;
    expect(deck.top).toBe(trackCentreline(0).height);
    expect(gaugeIntrusion({ ...deck, onTrackBed: false }, chunk.start)?.name).toBe('bed');
  });

  it.each([0, 1, 2, 3])('puts no crossing inside a tunnel, station or bridge, and leaves its signal clear of poles and the fence (seeds, part %i of 0–3)', (part) => {
    let seen = 0;
    for (const seed of SEEDS.filter((_, i) => i % 4 === part)) {
      const all = featuresIn(seed, 0, 25_000);
      const others = all.filter((f): f is Exclude<LineFeature, CrossingFeature> => f.kind !== 'crossing');
      for (const f of crossings(seed, 25_000)) {
        seen++;
        for (const o of others) expect(f.end <= o.start || f.start >= o.end, `seed ${seed}: crossing ${f.id} in ${o.kind} ${o.id}`).toBe(true);
        // Nothing else of the chunk stands in the crossing's signal post or barrier.
        const index = Math.floor(centre(f) / CHUNK_LENGTH);
        const chunk = generateChunk(seed, index);
        const boxes = footprints(chunk);
        const cars = boxes.filter((b) => b.kind === 'crossing-car');
        const mine = [...boxes.filter((b) => b.kind === 'crossing-signal' || b.kind.startsWith('crossing-barrier')), ...cars];
        expect((mine.length - cars.length) % 3).toBe(0);
        expect(mine.length - cars.length).toBeGreaterThanOrEqual(3);
        for (const b of boxes) {
          if (b.source === 'near.crossings' || b.source === 'middle.groundStrips') continue;
          for (const m of mine) {
            const overlaps = b.x0 < m.x1 && b.x1 > m.x0 && b.lateral0 < m.lateral1 && b.lateral1 > m.lateral0 && b.bottom < m.top && b.top > m.bottom;
            expect(overlaps, `seed ${seed}: ${b.kind} in the ${m.kind}`).toBe(false);
          }
        }
      }
    }
    expect(seen).toBeGreaterThan(25);
    expect(nextFeature(7, 'crossing', 0)?.kind).toBe('crossing');
  });

  it('lists only crossings whose road meets the chunk', () => {
    const feature = { id: 3, segment: 0, x0: 195, x1: 206, kind: 'crossing' as const, roadX0: 198, roadX1: 203 };
    expect(crossingLayouts(7, [feature], 200)).toEqual([{ id: 3, roadX0: 198, roadX1: 203, signal: null, car: null }]);
    expect(crossingLayouts(7, [{ ...feature, x0: -5, x1: 6, roadX0: -2, roadX1: 3 }], 200)[0]?.signal?.centreX).toBe(0.5);
    expect(crossingLayouts(7, [{ ...feature, x0: -6, x1: 5, roadX0: -3, roadX1: 2 }], 200)[0]?.signal).toBeNull();
    expect(crossingLayouts(7, [{ ...feature, x0: -10, x1: 1, roadX0: -7, roadX1: -2 }], 200)).toEqual([]);
    expect(crossingLayouts(7, [{ id: 1, segment: 0, x0: 10, x1: 90, kind: 'tunnel' }], 200)).toEqual([]);
  });

  it('has a car waiting at about half of them, behind the barrier on the left half of the road, clear of all that stands there', () => {
    const looks = new Set<string>();
    let [all, waiting] = [0, 0];
    for (const seed of SEEDS) {
      for (const f of crossings(seed, 25_000)) {
        all++;
        const car = crossingCar(seed, f.id, f.roadStart);
        expect(crossingCar(seed, f.id, f.roadStart)).toEqual(car);
        if (!car) continue;
        waiting++;
        looks.add(`${car.look.kind} ${car.look.paint}`);
        const s = crossingSignal(f.roadStart, f.roadEnd);
        // On the asphalt, all of it, on the signal's side of the middle: the left of a road that comes to the track.
        expect(car.x - car.halfWidth).toBeGreaterThan(f.roadStart);
        expect(car.x + car.halfWidth).toBeLessThan(s.centreX);
        // Behind the arm and its machine, where the road is level.
        expect(car.lateral - car.halfLength).toBeGreaterThan(Math.max(s.armLateral, CROSSING_MACHINE_LATERAL) + 0.8);
        expect(crossingRoadHeight(car.lateral - car.halfLength)).toBe(crossingRoadHeight(car.lateral + car.halfLength));
        const chunk = generateChunk(seed, Math.floor(centre(f) / CHUNK_LENGTH));
        const layout = chunk.near.crossings.find((c) => c.id === f.id)!;
        expect(layout.car!.x + chunk.start).toBeCloseTo(car.x, 6);
        expect(layout.car!.look).toBe(car.look);
      }
    }
    expect(all).toBeGreaterThan(100);
    expect(waiting / all).toBeGreaterThan(0.4);
    expect(waiting / all).toBeLessThan(0.6);
    expect(looks.size).toBe(VEHICLE_LOOKS.length);
    // The test seed's first crossing, whose lamps the browser tests look at, has none.
    const first = crossings(7)[0]!;
    expect(crossingCar(7, first.id, first.roadStart)).toBeNull();
  });

  it('takes its colours from the palette', () => {
    for (const [name, c] of Object.entries(CROSSING)) expect(Number.isInteger(c) && c >= 0 && c <= 0xffffff, name).toBe(true);
  });
});
