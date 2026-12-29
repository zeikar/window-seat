import { describe, expect, it } from 'vitest';
import { crossingSignal } from '../../world/crossings';
import { shoreLateral } from '../../world/coast';
import { landUseAt } from '../../world/landuse';
import { featuresIn, openingStation, type DoorSide } from '../../world/line';
import { strikesOf } from '../../world/loop';
import { stationLook } from '../../world/stationLooks';
import { cover, shoreAt, type Perches } from './scenery';
import { sceneryBetween } from './survey';

const SEEDS = [1, 2, 7, 11977];

describe('sceneryBetween', () => {
  it('is what the line has there, each thing at its own place', () => {
    for (const seed of SEEDS) {
      const { crossings, tunnels, bridges, platforms, facing, strikes } = sceneryBetween(seed, 3000, 6000);
      const line = featuresIn(seed, 2750, 6250);
      const of = (kind: string): unknown[] => line.filter((f) => f.kind === kind).map(({ start, end }) => ({ start, end }));
      expect(tunnels).toEqual(of('tunnel'));
      expect(bridges).toEqual(of('bridge'));
      const stations = (doors: DoorSide): unknown[] => line.flatMap((f) => (f.kind === 'station' && f.doors === doors ? [{ start: f.start, end: f.end }] : []));
      // Each with whether it is open to the sky, as its look says.
      expect(platforms).toEqual(line.flatMap((f) => (f.kind === 'station' && f.doors === 'right' ? [{ start: f.start, end: f.end, open: !stationLook(seed, f.segment).roofed }] : [])));
      expect(facing).toEqual(stations('left'));
      expect(strikes).toEqual(line.flatMap((f) => (f.kind === 'station' ? strikesOf(f) : [])));
      expect(crossings.map(({ post }) => post)).toEqual(line.flatMap((f) => (f.kind === 'crossing' ? [crossingSignal(f.roadStart, f.roadEnd).postX] : [])));
    }
  });

  it('has a frog in a paddy only, a cicada where there are trees, the same ones however it is asked', () => {
    let frogs = 0;
    let cicadas = 0;
    for (const seed of SEEDS) {
      const all = sceneryBetween(seed, 4000, 6000);
      // A station's yard has singers of its own (station.test.ts).
      const inYard = (x: number): boolean => [...all.platforms, ...all.facing].some(({ start, end }) => x > start && x < end);
      const each = ({ along, out }: Perches, see: (kind: string | undefined) => void): number => {
        along.forEach((x, i) => Number.isNaN(x) || inYard(x) || see(landUseAt(seed, x, out[i]!)?.kind));
        return along.filter((x) => !Number.isNaN(x)).length;
      };
      frogs += each(all.frogs, (kind) => expect(kind).toBe('paddy'));
      cicadas += each(all.trees, (kind) => expect(['grove', 'forest', 'orchard', 'hamlet']).toContain(kind));
      const part = sceneryBetween(seed, 4800, 5000).frogs;
      part.along.forEach((x, i) => expect(x).toBe(all.frogs.along[part.first + i - all.frogs.first]));
    }
    expect(frogs).toBeGreaterThan(20);
    expect(cicadas).toBeGreaterThan(20);
  });
});

describe('round the station the ride opens at (#279)', () => {
  const seeds = Array.from({ length: 24 }, (_, i) => i + 1);

  it('hears the line before distance 0 as it does the rest: its platform, its crossing, its turnouts and its singers', () => {
    let [frogs, trees] = [0, 0];
    for (const seed of seeds) {
      const station = openingStation(seed);
      const { platforms, facing, crossings, strikes, crickets, ...heard } = sceneryBetween(seed, station.stop - 40, station.stop + 900);
      expect([...platforms, ...facing]).toContainEqual(expect.objectContaining({ start: station.start, end: station.end }));
      expect(strikes).toEqual(expect.arrayContaining([...strikesOf(station)]));
      const near = featuresIn(seed, station.stop - 40, 0).filter((f) => f.kind === 'crossing');
      expect(crossings.map(({ post }) => post)).toEqual(expect.arrayContaining(near.map((f) => crossingSignal(f.roadStart, f.roadEnd).postX)));
      const before = ({ along }: Perches): number => along.filter((x) => x < 0).length;
      // The insects of its own yard, all along the platform.
      expect(before(crickets), `seed ${seed}`).toBeGreaterThan(3);
      frogs += before(heard.frogs);
      trees += before(heard.trees);
    }
    expect(frogs).toBeGreaterThan(10);
    expect(trees).toBeGreaterThan(10);
  });

  it('hears the sea there, where the line comes from the coast', () => {
    let seas = 0;
    for (const seed of seeds) {
      const scenery = sceneryBetween(seed, -3000, 0);
      for (let at = -2995; at < 0; at += 37) {
        const [heard, seen] = [shoreAt(scenery, at), shoreLateral(seed, at)];
        if (Number.isNaN(heard) || seen === null) continue;
        expect(Math.abs(heard - seen)).toBeLessThan(2.5);
        seas++;
      }
    }
    expect(seas).toBeGreaterThan(20);
  });
});

describe('shoreAt', () => {
  it('is the waterline the window shows, and no sea where there is none', () => {
    let seas = 0;
    for (const seed of [1, 2, 3, 4, 7, 11977]) {
      const scenery = sceneryBetween(seed, 3000, 9000);
      for (let at = 3005; at < 9000; at += 37) {
        const [heard, seen] = [shoreAt(scenery, at), shoreLateral(seed, at)];
        // Where the sea has just begun, far out, the two may differ by a step.
        if (Number.isNaN(heard)) expect(seen === null || shoreLateral(seed, at + 10) === null || shoreLateral(seed, at - 10) === null).toBe(true);
        else {
          expect(Math.abs(heard - seen!)).toBeLessThan(2.5);
          seas++;
        }
      }
      expect(shoreAt(scenery, 20000)).toBeNaN();
    }
    expect(seas).toBeGreaterThan(20);
  });
});

describe('cover', () => {
  it('is all of it well inside, none well outside, and half at an end', () => {
    const span = { start: 100, end: 300 };
    expect([50, 100, 200, 300, 350].map((at) => cover(span, at, 7))).toEqual([0, 0.5, 1, 0.5, 0]);
  });
});
