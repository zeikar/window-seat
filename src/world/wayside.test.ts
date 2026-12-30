import { describe, expect, it } from 'vitest';
import { CAMERA_ACROSS_AISLE, CAMERA_HEIGHT, CHUNK_LENGTH, NEAR_GROUND_OUTER, VERGE, WAYSIDE, WAYSIDE_GROWN, WAYSIDE_PLANTS, WAYSIDE_TRACK } from '../config';
import type { Tree } from './forests';
import { landUseIn, overlapsAny } from './landuse';
import { trackRise } from './rise';
import { generateLinePosts, hedges, inTheWay, vergeAt } from './verge';
import { generateWayside, MAX_WAYSIDE_HALF, thickness, trackRuts, WAYSIDE_KINDS } from './wayside';

const SEEDS = [1, 7, 11, 42];
const STARTS = Array.from({ length: 60 }, (_, i) => i * CHUNK_LENGTH);
const grow = (seed: number, start: number, end: number): Tree[] => generateWayside(seed, start, end, generateLinePosts(seed, start, end));
const each = (check: (seed: number, start: number, plants: Tree[]) => void): void => {
  for (const seed of SEEDS) for (const start of STARTS) check(seed, start, grow(seed, start, start + CHUNK_LENGTH));
};

describe('what grows wild on the verge (#302)', () => {
  it('is the same however the line is cut', () => {
    const at = (start: number, end: number): string[] => grow(7, start, end).map((t) => `${(start + t.x).toFixed(6)} ${t.verge} ${t.height.toFixed(6)}`);
    expect([400, 600, 800].flatMap((start) => at(start, start + 200)).sort()).toEqual(at(400, 1000).sort());
  });

  it('keeps clear of the line’s features, its roads and its hedges, on the verge and within the pools', () => {
    let most = 0;
    let tufts = 0;
    each((seed, start, plants) => {
      const ditches = landUseIn(seed, start, start + CHUNK_LENGTH).ditches.filter((d) => d.axis === 'across');
      const kept = inTheWay(seed, start, start + CHUNK_LENGTH, 0.2);
      const boxes = kept.filter((b) => !b.track);
      // A farm track is of grass itself: they are off its wheel ruts, and hang over them by no more than their tips.
      const ruts = trackRuts(kept.flatMap((b) => (b.track ? [b.track] : [])));
      const beds = hedges(seed, start, start + CHUNK_LENGTH);
      for (const t of plants) {
        const x = start + t.x;
        expect(t.lateral).toBeGreaterThan(WAYSIDE.from);
        // Beyond the verge only what hides the mouth of a ditch, close before it.
        if (t.lateral >= VERGE.outer) expect(ditches.some((d) => x > d.x0 && x < d.x1 && Math.max(d.lateral0, NEAR_GROUND_OUTER) - t.lateral < 0.5)).toBe(true);
        expect(overlapsAny(boxes, x - t.crown, x + t.crown, t.lateral - 0.1, t.lateral + 0.1)).toBe(false);
        expect(overlapsAny(ruts, x - t.crown + WAYSIDE_TRACK.overM, x + t.crown - WAYSIDE_TRACK.overM, t.lateral - 0.1, t.lateral + 0.1)).toBe(false);
        expect(t.lateral < 15.2 && beds.some(([x0, x1]) => x > x0 && x < x1)).toBe(false);
      }
      tufts += plants.filter((t) => overlapsAny(kept.filter((b) => b.track), start + t.x - 0.1, start + t.x + 0.1, t.lateral - 0.1, t.lateral + 0.1)).length;
      const first = plants.filter((t) => t.x < CHUNK_LENGTH / 2).length;
      most = Math.max(most, first, plants.length - first);
    });
    expect(tufts).toBeGreaterThan(100);
    expect(most).toBeGreaterThan(MAX_WAYSIDE_HALF / 2);
    expect(most).toBeLessThan(MAX_WAYSIDE_HALF);
  });

  it('stays under the view: from as high up as the line has climbed, no top comes above the lower third of the window', () => {
    // As the verge's other plants (verge.test.ts): the sight line to there falls 0.077 m a metre, from the eye.
    each((seed, start, plants) => {
      for (const t of plants) expect(t.height, t.verge).toBeLessThan(CAMERA_HEIGHT + trackRise(seed, start + t.x) - 0.077 * (t.lateral + CAMERA_ACROSS_AISLE));
    });
  });

  it('leaves the line’s posts to be read', () => {
    let posts = 0;
    each((seed, start, plants) => {
      for (const p of generateLinePosts(seed, start, start + CHUNK_LENGTH)) {
        posts++;
        for (const t of plants) if (t.lateral < p.lateral && Math.abs(t.x - p.x) < t.crown) expect(t.height).toBeLessThanOrEqual(WAYSIDE.beforePostsM);
      }
    });
    expect(posts).toBeGreaterThan(20);
  });

  it('grows thick for a way and then thin, down to nothing', () => {
    const thick = thickness(7, 2);
    const at = Array.from({ length: 4000 }, (_, i) => thick(i * 3));
    // Asked out of order it is the same.
    expect(thick(300)).toBe(at[100]);
    expect(at.filter((t) => t === 0).length / at.length).toBeGreaterThan(0.03);
    expect(at.filter((t) => t === 1).length / at.length).toBeGreaterThan(0.4);
    expect(at.filter((t) => t > 0 && t < 1).length / at.length).toBeGreaterThan(0.15);
  });

  it('is of every kind somewhere, and no two hundred metres are like the next two', () => {
    const seen = new Set<string>();
    let alike = 0;
    let pairs = 0;
    for (const seed of SEEDS) {
      let was: number[] | null = null;
      for (const start of STARTS) {
        const plants = grow(seed, start, start + CHUNK_LENGTH);
        plants.forEach((t) => seen.add(t.verge!));
        const mix = plants.length < 150 ? null : WAYSIDE_KINDS.map((k) => plants.filter((t) => t.verge === k).length / plants.length);
        if (mix && was) {
          pairs++;
          // How much of the one would have to be other plants to be the other.
          if (mix.reduce((sum, m, i) => sum + Math.abs(m - was![i]!) / 2, 0) < 0.08) alike++;
        }
        was = mix;
      }
    }
    expect([...seen].sort()).toEqual([...WAYSIDE_KINDS, 'hydrangea'].sort());
    expect(pairs).toBeGreaterThan(100);
    expect(alike / pairs).toBeLessThan(0.03);
  });

  it('is low where the verge is mown, starts beyond a shoulder’s stones, and has goldenrod only from high up', () => {
    each((seed, start, plants) => {
      for (const t of plants) {
        const { kind } = vergeAt(seed, start + t.x);
        if (t.verge === 'grasses' && kind === 'mown') expect(t.height).toBeLessThanOrEqual(WAYSIDE_PLANTS.grasses.heightM[1] * WAYSIDE_GROWN.mown.tall * WAYSIDE.nearer[1]);
        if (kind === 'gravel') expect(t.lateral).toBeGreaterThanOrEqual(WAYSIDE_GROWN.gravel.from);
        if (t.verge === 'goldenrod') expect(trackRise(seed, start + t.x)).toBeGreaterThan(WAYSIDE.raisedM[0] - 0.3);
      }
    });
  });
});
