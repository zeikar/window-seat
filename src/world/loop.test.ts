import { describe, expect, it } from 'vitest';
import {
  CHUNK_LENGTH,
  EMBANKMENT_CREST_HALF_WIDTH,
  EMBANKMENT_SAMPLE_STEP,
  FEATURE_SPACING_M,
  GAUGE_BODY_HALF_WIDTH,
  LANDUSE_TRACK_INNER_M,
  LOOP_LEAD_M,
  LOOP_TRACK_SPACING_M,
  TRACK_GAUGE_M,
  PLATFORM_EDGE_LATERAL_M,
  STATION_DOORS_BLOCK,
  STATION_DOORS_LEFT,
} from '../config';
import { REFERENCE_SEED } from '../referenceViews';
import { footprints } from './gauge';
import { generateChunk, type ChunkDescription } from './generate';
import { doorSide, featuresIn, nextStop, segmentFeatures, type StationFeature } from './line';
import { FROG_FROM_BLADES_M, loopIntrusion, loopLateral, loopLateralAt, strikesNear, strikesOf } from './loop';

// The side a station's doors open on, the platform the window sees there, and the passing loop of
// a station with its doors on the left (#168).

const SEEDS = Array.from({ length: 200 }, (_, i) => (i * 2246822519 + 7) >>> 0);

const stationOf = (seed: number, k: number): StationFeature => segmentFeatures(seed, k).find((f) => f.kind === 'station') as StationFeature;
/** The first station with its doors on the left at or after segment `k`. */
function leftStation(seed: number, k = 0): StationFeature {
  for (let at = k; ; at++) if (doorSide(seed, at) === 'left') return stationOf(seed, at);
}
const chunksOver = (seed: number, from: number, to: number): ChunkDescription[] => {
  const out: ChunkDescription[] = [];
  for (let i = Math.floor(from / CHUNK_LENGTH); i * CHUNK_LENGTH < to; i++) out.push(generateChunk(seed, i));
  return out;
};

describe('the side a station’s doors open on', () => {
  it('is a pure function of the seed and the station, and its feature says so', () => {
    for (const seed of SEEDS.slice(0, 40)) {
      const sides = Array.from({ length: 30 }, (_, i) => doorSide(seed, i - 10));
      for (let i = 29; i >= 0; i--) {
        expect(doorSide(seed, i - 10)).toBe(sides[i]);
        expect(stationOf(seed, i - 10).doors).toBe(sides[i]);
      }
    }
    // It differs from seed to seed.
    expect(new Set(SEEDS.map((seed) => Array.from({ length: 15 }, (_, k) => doorSide(seed, k)[0]).join(''))).size).toBeGreaterThan(60);
  });

  it('is the left at two stations in five, and never the same at more than three in a row, for 200 seeds', () => {
    let left = 0;
    let stations = 0;
    let longest = 0;
    for (const seed of SEEDS) {
      let run = 0;
      let last = '';
      for (let k = -40; k < 160; k++) {
        const side = doorSide(seed, k);
        run = side === last ? run + 1 : 1;
        last = side;
        longest = Math.max(longest, run);
        if (side === 'left') left++;
        stations++;
      }
    }
    expect(longest).toBe(3);
    expect(left / stations).toBeCloseTo(STATION_DOORS_LEFT / STATION_DOORS_BLOCK, 9);
    expect(STATION_DOORS_LEFT / STATION_DOORS_BLOCK).toBe(0.4);
  });

  it('is the right at the reference station, whose picture stays', () => {
    expect(nextStop(REFERENCE_SEED, 0).doors).toBe('right');
  });

  it('agrees with the platform the window sees, for 200 seeds', () => {
    for (const seed of SEEDS) {
      // The first of each side.
      for (const side of ['left', 'right'] as const) {
        const k = Array.from({ length: 5 }, (_, i) => i).find((i) => doorSide(seed, i) === side)!;
        const f = stationOf(seed, k);
        const props = generateChunk(seed, Math.floor(f.stop / CHUNK_LENGTH)).near.stations;
        const platform = props.find((p) => p.kind === 'platform')!;
        const where = `station ${f.id} of seed ${seed}`;
        // Beside the train on the right; across the second track on the left, with its hut or none of the roof.
        expect(platform.lateral0, where).toBeCloseTo(PLATFORM_EDGE_LATERAL_M + (side === 'left' ? LOOP_TRACK_SPACING_M : 0), 9);
        for (const p of props) {
          expect(p.across, where).toBe(side === 'left' ? LOOP_TRACK_SPACING_M : 0);
          if (p.kind === 'hut') expect(p.style.make, where).toBe(side === 'left' ? 'hut' : 'shelter');
          if (p.kind === 'block') expect(side, where).toBe('left');
          if (p.kind === 'house' || p.kind === 'wagon') expect(side, where).toBe('right');
          if (p.kind === 'roof' || p.kind === 'pillar') expect(side, where).toBe('right');
        }
        expect(f.loop !== null, where).toBe(side === 'left');
      }
    }
  });
});

describe('the passing loop', () => {
  it('leaves the main line before the platform, runs beside it its whole length, and joins it again after', () => {
    for (const seed of SEEDS.slice(0, 50)) {
      const f = leftStation(seed);
      const loop = f.loop!;
      expect([f.start - loop.start, loop.end - f.end]).toEqual([expect.closeTo(LOOP_LEAD_M, 9), expect.closeTo(LOOP_LEAD_M, 9)]);
      expect(loopLateral(f, loop.start)).toBe(0);
      expect(loopLateral(f, loop.end)).toBe(0);
      expect(loopLateral(f, loop.start - 0.01)).toBeNull();
      expect(loopLateral(f, loop.end + 0.01)).toBeNull();
      for (let d = f.start; d <= f.end; d += 1) expect(loopLateral(f, d)).toBeCloseTo(LOOP_TRACK_SPACING_M, 9);
      // Out and back without a step, always on the window side.
      let last = 0;
      for (let d = loop.start; d < loop.end; d += 0.5) {
        const lateral = loopLateral(f, d)!;
        expect(Math.abs(lateral - last)).toBeLessThan(0.11);
        expect(lateral).toBeGreaterThanOrEqual(0);
        expect(loopLateralAt(seed, d)).toBe(lateral);
        last = lateral;
      }
    }
    // Two trains pass on it: their gauges stay apart along the platform.
    expect(LOOP_TRACK_SPACING_M).toBeGreaterThan(2 * GAUGE_BODY_HALF_WIDTH);
  });

  it('is there only at a station with its doors on the left', () => {
    for (const seed of SEEDS.slice(0, 20)) {
      for (let k = 0; k < 10; k++) {
        const f = stationOf(seed, k);
        if (f.doors === 'right') expect([f.loop, loopLateral(f, f.stop), loopLateralAt(seed, f.stop)]).toEqual([null, null, null]);
      }
    }
  });

  it('is cut by no crossing, tunnel or bridge, for 200 seeds', () => {
    expect(LOOP_LEAD_M).toBeLessThanOrEqual(FEATURE_SPACING_M);
    let loops = 0;
    for (const seed of SEEDS) {
      for (let k = 0; k < 15; k++) {
        const f = stationOf(seed, k);
        if (!f.loop) continue;
        loops++;
        expect(featuresIn(seed, f.loop.start, f.loop.end).map((o) => o.kind), `station ${f.id} of seed ${seed}`).toEqual(['station']);
      }
    }
    expect(loops).toBe(SEEDS.length * 6);
  });

  it('has nothing standing on it or in its gauge: poles, fence, land, the platform across it and all that stands there', () => {
    const problems: string[] = [];
    let checked = 0;
    for (const seed of SEEDS.slice(0, 60)) {
      const f = leftStation(seed, seed % 4);
      for (const chunk of chunksOver(seed, f.loop!.start, f.loop!.end)) {
        for (const box of footprints(chunk)) {
          const part = loopIntrusion(box, chunk.start, f);
          if (part) problems.push(`${box.kind} at station ${f.id} of seed ${seed}: enters the ${part.name}`);
          checked++;
        }
      }
    }
    expect(problems).toEqual([]);
    expect(checked).toBeGreaterThan(5000);
    // A thing in its way is caught, and one off its ends or beside it is not.
    const f = leftStation(7);
    const box = (x: number, lateral: number) => ({ source: 'test', kind: 'test', x0: x, x1: x + 1, lateral0: lateral, lateral1: lateral + 0.5, bottom: 0, top: 3 });
    expect(loopIntrusion(box(f.stop, LOOP_TRACK_SPACING_M), 0, f)).not.toBeNull();
    expect(loopIntrusion(box(f.loop!.start + 5, 0), 0, f)).not.toBeNull();
    expect(loopIntrusion(box(f.loop!.start - 5, 0), 0, f)).toBeNull();
    expect(loopIntrusion(box(f.loop!.start + 5, LOOP_TRACK_SPACING_M), 0, f)).toBeNull();
    expect(loopIntrusion(box(f.stop, LOOP_TRACK_SPACING_M + GAUGE_BODY_HALF_WIDTH), 0, f)).toBeNull();
    // A long thing that only meets it in its middle.
    expect(loopIntrusion({ ...box(f.loop!.start - 50, LOOP_TRACK_SPACING_M), x1: f.loop!.end + 50 }, 0, f)).not.toBeNull();
  });

  it('lies on the line’s bank, which widens under it and joins across chunk edges, short of the land', () => {
    for (const seed of SEEDS.slice(0, 20)) {
      const f = leftStation(seed);
      const chunks = chunksOver(seed, f.loop!.start - CHUNK_LENGTH, f.loop!.end + CHUNK_LENGTH);
      chunks.forEach((chunk, i) => {
        const next = chunks[i + 1]?.near.embankment[0];
        const last = chunk.near.embankment.at(-1)!;
        if (next) expect([last.crestHalfWidth, last.toeHalfWidth]).toEqual([next.crestHalfWidth, next.toeHalfWidth]);
        for (const s of chunk.near.embankment) {
          const lateral = loopLateral(f, chunk.start + s.x);
          expect(s.crestHalfWidth).toBeCloseTo(EMBANKMENT_CREST_HALF_WIDTH + (lateral ?? 0), 9);
          expect(s.centre + s.toeHalfWidth).toBeLessThan(LANDUSE_TRACK_INNER_M);
        }
      });
    }
    expect(LOOP_LEAD_M % EMBANKMENT_SAMPLE_STEP).toBe(0);
  });
});

describe('what the wheels strike in a loop’s turnouts', () => {
  it('is the blades and the frog at each end, the frog where the loop’s rail crosses ours', () => {
    const station = leftStation(REFERENCE_SEED);
    const { start, end } = station.loop!;
    const strikes = strikesOf(station);
    expect(strikes.map(({ kind }) => kind)).toEqual(['blades', 'frog', 'frog', 'blades']);
    expect(strikes[0]!.at).toBe(start);
    expect(strikes[3]!.at).toBe(end);
    for (const { at } of [strikes[1]!, strikes[2]!]) expect(loopLateral(station, at)).toBeCloseTo(TRACK_GAUGE_M, 6);
    expect(FROG_FROM_BLADES_M).toBeGreaterThan(5);
    expect(FROG_FROM_BLADES_M).toBeLessThan(LOOP_LEAD_M / 2);
  });

  it('is there at stations with a loop only, and the same wherever in the segment it is asked', () => {
    for (const seed of SEEDS.slice(0, 20)) {
      for (let k = 0; k < 10; k++) {
        const station = stationOf(seed, k);
        const strikes = strikesNear(seed, station.stop);
        expect(strikes).toHaveLength(station.doors === 'left' ? 4 : 0);
        expect(strikes).toEqual(strikesOf(station));
        // From well before the first axle is there until well after the last has gone.
        for (const { at } of strikes) for (const d of [at - 60, at + 60]) expect(strikesNear(seed, d)).toBe(strikes);
      }
    }
  });
});
