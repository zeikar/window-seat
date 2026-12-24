import { describe, expect, it } from 'vitest';
import { crossingSignal } from '../../world/crossings';
import { landUseAt } from '../../world/landuse';
import { featuresIn } from '../../world/line';
import { cover, sceneryBetween, type Perches } from './scenery';

const SEEDS = [1, 2, 7, 11977];

describe('sceneryBetween', () => {
  it('is what the line has there, each thing at its own place', () => {
    for (const seed of SEEDS) {
      const { crossings, tunnels, bridges, platforms } = sceneryBetween(seed, 3000, 6000);
      const line = featuresIn(seed, 2750, 6250);
      const of = (kind: string): unknown[] => line.filter((f) => f.kind === kind).map(({ start, end }) => ({ start, end }));
      expect(tunnels).toEqual(of('tunnel'));
      expect(bridges).toEqual(of('bridge'));
      expect(platforms).toEqual(of('station'));
      expect(crossings.map(({ post }) => post)).toEqual(line.flatMap((f) => (f.kind === 'crossing' ? [crossingSignal(f.roadStart, f.roadEnd).postX] : [])));
    }
  });

  it('has a frog in a paddy only, a cicada where there are trees, the same ones however it is asked', () => {
    let frogs = 0;
    let cicadas = 0;
    for (const seed of SEEDS) {
      const all = sceneryBetween(seed, 4000, 6000);
      const each = ({ along, out }: Perches, see: (kind: string | undefined) => void): number => {
        along.forEach((x, i) => Number.isNaN(x) || see(landUseAt(seed, x, out[i]!)?.kind));
        return along.filter((x) => !Number.isNaN(x)).length;
      };
      frogs += each(all.frogs, (kind) => expect(kind).toBe('paddy'));
      cicadas += each(all.cicadas, (kind) => expect(['grove', 'forest', 'orchard', 'hamlet']).toContain(kind));
      const part = sceneryBetween(seed, 4800, 5000).frogs;
      part.along.forEach((x, i) => expect(x).toBe(all.frogs.along[part.first + i - all.frogs.first]));
    }
    expect(frogs).toBeGreaterThan(20);
    expect(cicadas).toBeGreaterThan(20);
  });
});

describe('cover', () => {
  it('is all of it well inside, none well outside, and half at an end', () => {
    const span = { start: 100, end: 300 };
    expect([50, 100, 200, 300, 350].map((at) => cover(span, at, 7))).toEqual([0, 0.5, 1, 0.5, 0]);
  });
});
