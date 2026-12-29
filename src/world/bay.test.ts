import { describe, expect, it } from 'vitest';
import { CAMERA_HEIGHT, FAR_CHUNK_SPAN, CHUNK_LENGTH, MIDDLE_BAND_MAX, RIDGE_LAYERS } from '../config';
import { bayIn, HEADLAND_BRINK, HEADLAND_COLUMNS, HEADLAND_ROWS, headlandCrowns, headlandFoot, headlandOf, headlandRocks } from './bay';
import { ridgeScale, shoreLateral, waterlineOf } from './coast';
import { type CoastFeature, coastFeaturesIn } from './coastFeatures';

// A bay's headland (#301). That its harbour stands where it should is coastFeatures.test.ts's.

const SEEDS = [1, 2, 7, 11, 42, 0xdeadbeef];
const bays = SEEDS.flatMap((seed) => coastFeaturesIn(seed, 0, 120_000).filter((f) => f.kind === 'bay').map((f) => ({ seed, f })));
/** Metres into the bay from the end its headland stands at. */
const into = (f: CoastFeature, x: number): number => f.side * (x - (f.side > 0 ? f.core[0] : f.core[1]));

describe('a bay’s headland (#301)', () => {
  it('is met at both ends of a coast', () => {
    expect(bays.length).toBeGreaterThan(10);
    expect(new Set(bays.map(({ f }) => f.side))).toEqual(new Set([1, -1]));
  });

  it('stands with its foot in the sea or on the land and rises from there to its crest, beyond the middle band', () => {
    for (const { seed, f } of bays) {
      const head = headlandOf(seed, f);
      expect(head.columns).toHaveLength(HEADLAND_COLUMNS);
      for (const [c, column] of head.columns.entries()) {
        expect(column).toHaveLength(HEADLAND_ROWS);
        // Nothing of it ends in the air: its lowest row lies under the ground and the water.
        expect(column[0]!.y).toBeLessThanOrEqual(0);
        for (let k = 1; k < HEADLAND_ROWS; k++) expect(column[k]!.y).toBeGreaterThan(column[k - 1]!.y - 4);
        for (const p of column) expect(p.lateral).toBeGreaterThan(MIDDLE_BAND_MAX - 40);
        // Where its foot is in the water there is water.
        const { x, lateral } = column[0]!;
        const shore = shoreLateral(seed, x);
        if (head.wet[c]) expect(shore === null ? Infinity : waterlineOf({ shore, bay: 1 }), `seed ${seed} column ${c}`).toBeLessThan(lateral + 12);
      }
      // A cliff somewhere, and a hill over it that stands well above the horizon.
      expect(Math.max(...head.columns.map((column) => column[HEADLAND_BRINK]!.y))).toBeGreaterThan(8);
      const crest = Math.max(...head.columns.map((column) => column[HEADLAND_ROWS - 1]!.y));
      expect(crest).toBeGreaterThan(CAMERA_HEIGHT + 25);
      expect(crest).toBeLessThan(90);
      // It comes down to a low point out at sea.
      const point = head.columns.reduce((a, b) => (into(f, a[0]!.x) > into(f, b[0]!.x) ? a : b));
      expect(point[HEADLAND_ROWS - 1]!.y).toBeLessThan(crest / 2);
      expect(headlandFoot(head).length).toBeGreaterThan(20);
    }
  });

  it('has its woods on its slopes, the nearest first, thinner by the preset’s way, and its rocks along its foot', () => {
    for (const { seed, f } of bays) {
      const head = headlandOf(seed, f);
      const crowns = headlandCrowns(seed, head);
      expect(crowns).toEqual(headlandCrowns(seed, head));
      expect(crowns.length).toBeGreaterThan(600);
      expect(headlandCrowns(seed, head, 1.35).length).toBeLessThan(0.65 * crowns.length);
      for (let i = 1; i < crowns.length; i++) expect(crowns[i]!.lateral).toBeGreaterThanOrEqual(crowns[i - 1]!.lateral);
      const top = Math.max(...head.columns.flat().map((p) => p.y));
      for (const c of crowns) {
        expect(c.y).toBeGreaterThanOrEqual(0);
        expect(c.y).toBeLessThanOrEqual(top);
        expect(c.height).toBeGreaterThan(1);
        expect(c.height).toBeLessThan(18);
      }
      // Clumps of light and of shade, neither most of it.
      const dark = crowns.filter((c) => c.dark).length / crowns.length;
      expect(dark).toBeGreaterThan(0);
      expect(dark).toBeLessThan(0.6);
      for (const rock of headlandRocks(seed, head)) expect(rock.y).toBeLessThanOrEqual(0.5);
    }
  });

  it('lies in one far chunk alone, by where the end it stands at lies', () => {
    const long = FAR_CHUNK_SPAN * CHUNK_LENGTH;
    for (const seed of SEEDS) {
      const met: CoastFeature[] = [];
      for (let start = 0; start < 60_000; start += long) {
        const bay = bayIn(seed, start, start + long);
        if (bay) met.push(bay);
      }
      const all = coastFeaturesIn(seed, 0, 60_000).filter((f) => f.kind === 'bay' && (f.side > 0 ? f.core[0] : f.core[1]) < Math.floor(60_000 / long) * long);
      expect(met).toEqual(all);
    }
  });

  it('has farther capes behind it, long and low, out over the sea and back into it before the other end', () => {
    for (const { seed, f } of bays) {
      const at = (u: number): number => (f.side > 0 ? f.core[0] : f.core[1]) + f.side * u;
      const last = RIDGE_LAYERS.length - 1;
      expect(ridgeScale(seed, at(200), last)).toBeGreaterThan(0.2);
      for (const layer of [0, 1]) expect(ridgeScale(seed, at(170), layer)).toBe(0);
      // Nowhere a cliff in them.
      for (const layer of [last - 1, last]) {
        for (let u = -600; u < 2200; u += 4) expect(Math.abs(ridgeScale(seed, at(u + 4), layer) - ridgeScale(seed, at(u), layer)), `seed ${seed} layer ${layer} at ${u}`).toBeLessThan(0.08);
      }
    }
  });
});
