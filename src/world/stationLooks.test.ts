import { describe, expect, it } from 'vitest';
import { doorSide } from './line';
import { FAR_MAKES, MAKE_FAMILY, NEAR_MAKES, stationLook, stationMake, type StationMake } from './stationLooks';

// What each station looks like (#195): no two neighbours alike, over many seeds and both ways along the line.

const SEEDS = Array.from({ length: 200 }, (_, i) => (i * 2654435761 + 7) >>> 0);
const [FROM, TO] = [-25, 45];

describe('station looks', () => {
  it('never stand two stations alike next to one another, and bring no make back two stations on', () => {
    for (const seed of SEEDS) {
      const line = Array.from({ length: TO - FROM }, (_, i) => stationMake(seed, FROM + i));
      line.forEach((make, i) => {
        const where = `seed ${seed}, station ${FROM + i}: ${line.slice(Math.max(i - 2, 0), i + 1).join(', ')}`;
        if (i > 0) expect(MAKE_FAMILY[make] === MAKE_FAMILY[line[i - 1]!], where).toBe(false);
        if (i > 1) expect(make === line[i - 2], where).toBe(false);
      });
    }
  });

  it('come to every make, each on its own side of the train, about as often as the others there', () => {
    const count = new Map<StationMake, number>();
    for (const seed of SEEDS) {
      for (let k = FROM; k < TO; k++) {
        const make = stationMake(seed, k);
        expect((doorSide(seed, k) === 'left' ? FAR_MAKES : NEAR_MAKES) as readonly StationMake[]).toContain(make);
        count.set(make, (count.get(make) ?? 0) + 1);
      }
      // A rider sees them all within the first twenty stations.
      expect(new Set(Array.from({ length: 20 }, (_, k) => stationMake(seed, k))).size).toBe(NEAR_MAKES.length + FAR_MAKES.length);
    }
    for (const makes of [NEAR_MAKES, FAR_MAKES] as const) {
      const counts = makes.map((make) => count.get(make)!);
      expect(Math.max(...counts) / Math.min(...counts), makes.join()).toBeLessThan(1.2);
    }
  });

  it('are pure in the seed and the station, whatever was asked before', () => {
    const first = Array.from({ length: 30 }, (_, k) => stationLook(99, k - 10));
    for (let k = 29; k >= 0; k--) expect(stationLook(99, k - 10)).toEqual(first[k]);
  });

  it('vary what a make is fitted with, say which have a roof over the platform, and put a cat at a few', () => {
    const looks = new Map<StationMake, Set<string>>();
    let [cats, all] = [0, 0];
    for (const seed of SEEDS) {
      for (let k = 0; k < 20; k++) {
        const look = stationLook(seed, k);
        expect(look.roofed).toBe(look.make === 'roof');
        all++;
        if (look.cat) cats++;
        const { frame, deck, back, bench, machine, side, stripe } = look;
        looks.set(look.make, (looks.get(look.make) ?? new Set()).add([frame, deck, back, bench, machine, side, stripe].join()));
      }
    }
    for (const [make, seen] of looks) expect(seen.size, make).toBeGreaterThan(15);
    expect(cats / all).toBeGreaterThan(0.1);
    expect(cats / all).toBeLessThan(0.25);
  });

  it('are of every age, a great tree’s never kept neat, and only an old one has pots, some with something that climbs', () => {
    const ages = new Map<StationMake, Set<number>>();
    let [all, neat, pots, climbers, blue] = [0, 0, 0, 0, 0];
    for (const seed of SEEDS) {
      for (let k = 0; k < 20; k++) {
        const { make, age, tree, slope, climber, clock, benchPaint, ...look } = stationLook(seed, k);
        ages.set(make, (ages.get(make) ?? new Set()).add(age));
        if (tree) expect(age).toBeGreaterThan(0);
        if (slope) expect(tree).toBe(true);
        if (climber) expect(look.pots).toBe(true);
        if (look.pots) expect(age).toBeGreaterThan(0);
        if (clock) expect(['shelter', 'block']).toContain(make);
        all++;
        if (age === 0) neat++;
        if (look.pots) pots++;
        if (climber) climbers++;
        if (benchPaint === 'blue') blue++;
      }
    }
    for (const make of ['roof', 'hut', 'block'] as const) expect(ages.get(make)).toContain(0);
    expect(ages.get('old')).toEqual(new Set([2]));
    for (const [n, low, high] of [[neat, 0.15, 0.35], [pots, 0.35, 0.65], [climbers, 0.2, 0.45], [blue, 0.55, 0.75]] as const) {
      expect(n / all).toBeGreaterThan(low);
      expect(n / all).toBeLessThan(high);
    }
  });

  it('keep the test seed’s first two stations as the reference views show them', () => {
    expect(stationLook(7, 0)).toMatchObject({ make: 'roof', side: 1, frame: 'cream', ceiling: 'sheets', bench: 'slats', machine: 'blue', notice: true, planter: true, stripe: 'green', cat: null, forecourt: false, age: 0, pots: false });
    expect(stationLook(7, 1)).toMatchObject({ make: 'hut', side: 1, bench: 'slats', machine: 'blue', stripe: 'green', cat: null, forecourt: false, age: 0, pots: false });
  });
});
