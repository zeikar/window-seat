import { describe, expect, it } from 'vitest';
import {
  CHUNK_LENGTH,
  CRUISE_SPEED,
  FEATURE_SPACING_M,
  OPENING_STOP_BY_S,
  OPENING_STOP_RESERVE_S,
  OPENING_STRETCH_M,
  STATION_SPACING_MAX_M,
  STATION_SPACING_MIN_M,
  TRAIN_LENGTH_M,
} from '../config';
import { hash01, MAX_SEED } from '../sim/random';
import { biomeWeights, segmentIndexAt, segmentStart, type Biome } from './biomes';
import {
  FEATURE_KINDS,
  featureAt,
  featuresIn,
  nextFeature,
  nextStop,
  openingStation,
  ownsPoint,
  segmentFeatures,
  toChunkFeature,
  type LineFeature,
} from './line';

const SEEDS = Array.from({ length: 30 }, (_, i) => (i * 2654435761) >>> 0);
/** Half the window's span along the line (m): the whole window must lie within the platform. */
const WINDOW_HALF_SPAN = 2.05;

/** Every feature of a seed over [from, to), in order. */
const line = (seed: number, from = -20_000, to = 100_000): LineFeature[] => featuresIn(seed, from, to);

describe('feature schedule', () => {
  it('is deep-equal for the same seed whatever the query order or window', () => {
    for (const seed of SEEDS.slice(0, 8)) {
      const whole = line(seed, 0, 62_000);
      const byId = new Map<number, LineFeature>();
      // Random windows in a shuffled order, with other seeds asked in between.
      const windows = Array.from({ length: 300 }, (_, i) => {
        const from = hash01(seed, i, 1) * 60_000;
        return [from, from + hash01(seed, i, 2) * 3000] as const;
      });
      for (const [from, to] of windows) {
        featuresIn(seed + 1, from, to);
        for (const f of featuresIn(seed, from, to)) {
          expect(f.end).toBeGreaterThan(from);
          expect(f.start).toBeLessThan(to);
          const earlier = byId.get(f.id);
          if (earlier) expect(f).toEqual(earlier);
          byId.set(f.id, f);
        }
      }
      for (const f of whole) if (byId.has(f.id)) expect(byId.get(f.id)).toEqual(f);
      // Point by point, the same features again.
      for (let d = 0; d < 60_000; d += 997) {
        expect(featuresIn(seed, d, d + 1500)).toEqual(whole.filter((f) => f.end > d && f.start < d + 1500));
      }
    }
  });

  it('never overlaps features and keeps their spacing, with unique ids', () => {
    for (const seed of SEEDS) {
      const features = line(seed);
      const ids = new Set<number>();
      features.forEach((f, i) => {
        expect(f.end).toBeGreaterThan(f.start);
        expect(ids.has(f.id)).toBe(false);
        ids.add(f.id);
        expect(f.segment).toBe(segmentIndexAt(seed, f.start));
        const next = features[i + 1];
        if (next) expect(next.start - f.end, `${f.kind} ${f.id} → ${next.kind} ${next.id}`).toBeGreaterThanOrEqual(FEATURE_SPACING_M);
      });
    }
  });

  it('places stations in village stretches, tunnels in mountain stretches and bridges in river valleys', () => {
    const home: Partial<Record<LineFeature['kind'], Biome>> = { station: 'village', tunnel: 'mountain', bridge: 'river' };
    const counts = { station: 0, tunnel: 0, bridge: 0, crossing: 0 };
    for (const seed of SEEDS) {
      for (const f of line(seed)) {
        counts[f.kind]++;
        const biome = home[f.kind];
        if (biome) {
          for (let i = 0; i <= 8; i++) {
            const d = f.start + ((f.end - f.start) * i) / 8;
            expect(biomeWeights(seed, d)[biome], `${f.kind} ${f.id} at ${d}`).toBe(1);
          }
        } else {
          // Crossings are never in a mountain or river valley core.
          const w = biomeWeights(seed, (f.start + f.end) / 2);
          expect(w.mountain + w.river).toBeLessThan(1);
        }
      }
    }
    for (const n of Object.values(counts)) expect(n).toBeGreaterThan(50);
  });

  it('puts no crossing inside a tunnel, station or bridge', () => {
    for (const seed of SEEDS) {
      const features = line(seed);
      // The schedule is in order of start; when every feature ends before the next one starts,
      // no two features overlap at all, so no crossing overlaps a tunnel, station or bridge.
      // Checking neighbours is enough.
      let crossings = 0;
      features.forEach((f, i) => {
        const next = features[i + 1];
        if (next) expect(f.end <= next.start, `${f.kind} ${f.id} runs into ${next.kind} ${next.id}`).toBe(true);
        if (f.kind !== 'crossing') return;
        crossings++;
        // Its road lies within its extent.
        expect(f.roadStart).toBeGreaterThan(f.start);
        expect(f.roadEnd).toBeLessThan(f.end);
      });
      expect(crossings).toBeGreaterThan(0);
    }
  });

  it('gives every station a platform longer than the train, with the whole window inside it at the stop', () => {
    for (const seed of SEEDS) {
      for (const f of line(seed)) {
        if (f.kind !== 'station') continue;
        expect(f.end - f.start).toBeGreaterThan(TRAIN_LENGTH_M);
        expect(f.stop).toBeCloseTo((f.start + f.end) / 2, 9);
        expect(f.stop - WINDOW_HALF_SPAN).toBeGreaterThan(f.start);
        expect(f.stop + WINDOW_HALF_SPAN).toBeLessThan(f.end);
      }
    }
  });

  it('answers nextStop, nextFeature and featureAt from the same schedule', () => {
    for (const seed of SEEDS.slice(0, 10)) {
      const features = line(seed, -5000, 400_000);
      for (let d = -3000; d < 30_000; d += 431) {
        const stop = nextStop(seed, d);
        expect(stop).toEqual(features.find((f) => f.kind === 'station' && f.stop > d));
        for (const kind of FEATURE_KINDS) {
          expect(nextFeature(seed, kind, d)).toEqual(features.find((f) => f.kind === kind && f.start >= d) ?? null);
        }
        expect(featureAt(seed, d)).toEqual(features.find((f) => f.start <= d && d < f.end) ?? null);
      }
      // At the stop itself, the next stop is the following station.
      const first = nextStop(seed, 0);
      expect(nextStop(seed, first.stop).stop).toBeGreaterThan(first.stop);
      expect(featureAt(seed, first.stop)).toEqual(first);
    }
  });

  it('keeps every feature inside its segment, half the spacing in from its ends', () => {
    for (const seed of SEEDS.slice(0, 10)) {
      for (let k = -20; k < 20; k++) {
        for (const f of segmentFeatures(seed, k)) {
          expect(f.start - segmentStart(seed, k)).toBeGreaterThanOrEqual(FEATURE_SPACING_M / 2);
          expect(segmentStart(seed, k + 1) - f.end).toBeGreaterThanOrEqual(FEATURE_SPACING_M / 2);
        }
        expect(segmentFeatures(seed, k).filter((f) => f.kind === 'station')).toHaveLength(1);
      }
    }
  });

  it('gives each single point of a feature, a stop or a road centre, to exactly one chunk', () => {
    for (const seed of SEEDS.slice(0, 6)) {
      for (const f of line(seed, 0, 30_000)) {
        const point = f.kind === 'station' ? f.stop : f.kind === 'crossing' ? (f.roadStart + f.roadEnd) / 2 : f.start;
        const owners: number[] = [];
        for (let index = Math.floor(f.start / CHUNK_LENGTH) - 1; index <= Math.ceil(f.end / CHUNK_LENGTH); index++) {
          const local = toChunkFeature(f, index * CHUNK_LENGTH);
          if (local.x1 <= 0 || local.x0 >= CHUNK_LENGTH) continue;
          if (ownsPoint({ length: CHUNK_LENGTH }, point - index * CHUNK_LENGTH)) owners.push(index);
        }
        expect(owners, `${f.kind} ${f.id}`).toEqual([Math.floor(point / CHUNK_LENGTH)]);
      }
    }
  });

  it('converts a feature to chunk-local positions, keeping its id', () => {
    const f = nextStop(5, 0);
    const local = toChunkFeature(f, 2000);
    expect(local).toEqual({ id: f.id, segment: f.segment, kind: 'station', x0: f.start - 2000, x1: f.end - 2000, stopX: f.stop - 2000, doors: f.doors });
  });
});

describe('opening stretch', () => {
  // Small and big: half of all seeds have the top bit set.
  const OPENINGS = Array.from({ length: 1000 }, (_, i) => (i < 200 ? i : i < 400 ? MAX_SEED + 200 - i : (i * 2246822519) >>> 0));

  it('begins each ride at the last station before distance 0', () => {
    for (const seed of OPENINGS) {
      const opening = openingStation(seed);
      expect(opening.segment).toBe(-1);
      expect(opening.end).toBeLessThan(0);
      // The next one is the first beyond 0: segment 0's, whose layout is the opening's.
      expect(nextStop(seed, opening.stop)).toBe(nextStop(seed, 0));
      expect(nextStop(seed, 0).segment).toBe(0);
    }
  });

  it('has a crossing, a tunnel and a village between the station a ride begins at and the next, near enough, for 1000 seeds small and big (#279)', () => {
    for (const seed of OPENINGS) {
      const opening = openingStation(seed);
      const next = nextStop(seed, opening.stop);
      expect(next.stop - opening.stop, `seed ${seed}`).toBeLessThanOrEqual(OPENING_STRETCH_M);
      const ahead = featuresIn(seed, opening.end, next.start);
      expect(ahead.some((f) => f.kind === 'crossing'), `seed ${seed}: a crossing`).toBe(true);
      expect(ahead.some((f) => f.kind === 'tunnel'), `seed ${seed}: a tunnel`).toBe(true);
      expect(biomeWeights(seed, next.start).village).toBe(1);
    }
  });

  it('is the distance the stop must come by at cruise speed, less the time kept for braking and dwell', () => {
    expect(OPENING_STRETCH_M / CRUISE_SPEED + OPENING_STOP_RESERVE_S).toBeCloseTo(OPENING_STOP_BY_S, 9);
    expect(OPENING_STRETCH_M).toBeLessThanOrEqual(5000);
  });

  it('holds a crossing, a village stretch, a tunnel and a station from 0 m, for 200 seeds', () => {
    for (let seed = 0; seed < 200; seed++) {
      const s = (seed * 2246822519) >>> 0;
      const stop = nextStop(s, 0);
      expect(stop.stop, `seed ${s}`).toBeLessThanOrEqual(OPENING_STRETCH_M);
      expect(stop.start).toBeGreaterThan(0);
      const before = featuresIn(s, 0, stop.start).filter((f) => f.start >= 0 && f.end <= stop.start);
      expect(before.some((f) => f.kind === 'crossing'), `seed ${s}: a crossing`).toBe(true);
      expect(before.some((f) => f.kind === 'tunnel'), `seed ${s}: a tunnel`).toBe(true);
      // The village the station stands in is passed on the way to the stop.
      expect(biomeWeights(s, stop.start).village).toBe(1);
    }
  });

  it('spaces stations 2–4 km apart over 100 km, for 200 seeds', () => {
    for (let seed = 0; seed < 200; seed++) {
      const s = (seed * 3266489917) >>> 0;
      let previous = nextStop(s, -5000);
      let stations = 0;
      while (previous.stop < 100_000) {
        const next = nextStop(s, previous.stop);
        const gap = next.stop - previous.stop;
        expect(gap, `seed ${s} after ${previous.stop}`).toBeGreaterThanOrEqual(STATION_SPACING_MIN_M);
        expect(gap, `seed ${s} after ${previous.stop}`).toBeLessThanOrEqual(STATION_SPACING_MAX_M);
        previous = next;
        stations++;
      }
      expect(stations).toBeGreaterThan(25);
    }
  });
});
