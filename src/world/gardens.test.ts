import { describe, expect, it } from 'vitest';
import { GARDEN_BEDS, KITCHEN_GARDEN, YARD_CROPS } from '../config';
import { bedRow, gardenBeds, isDug, type GardenBed, LOW, TALL } from './gardens';
import type { HamletLot } from './hamlets';
import { landUseIn, type LandParcel } from './landuse';

/** Every lot near the line over some kilometres of a few worlds, with its garden's beds. */
const GARDENS = [3, 7, 11, 42, 77007].flatMap((seed) =>
  landUseIn(seed, 0, 12000).parcels.flatMap((p): { seed: number; p: LandParcel; lot: HamletLot; beds: GardenBed[] }[] => (p.lot && p.lateral0 < 60 ? [{ seed, p, lot: p.lot, beds: gardenBeds(seed, p, p.lot, []) }] : [])),
);
const EPS = 1e-6;

describe('the gardens of a hamlet (#350)', () => {
  it('are dug in beds, apart by a path to walk on, and some are left to grass', () => {
    const mown = GARDENS.filter(({ seed, p, lot }) => !isDug(seed, p, lot));
    expect(GARDENS.length).toBeGreaterThan(300);
    expect(mown.length / GARDENS.length).toBeGreaterThan(0.08);
    expect(mown.length / GARDENS.length).toBeLessThan(0.45);
    const path = Math.min(GARDEN_BEDS.pathM[0], GARDEN_BEDS.gapM[0]);
    for (const { p, lot, beds } of GARDENS) {
      const g = lot.garden;
      for (const [i, b] of beds.entries()) {
        const where = `lot ${p.id}`;
        expect(b.x0, where).toBeGreaterThan(g.x0 + KITCHEN_GARDEN.openM - EPS);
        expect(b.x1, where).toBeLessThan(g.x1 - KITCHEN_GARDEN.openM + EPS);
        expect(b.lateral0, where).toBeGreaterThan(g.lateral0 + KITCHEN_GARDEN.openM - EPS);
        expect(b.lateral1, where).toBeLessThan(g.lateral1 - KITCHEN_GARDEN.openM + EPS);
        // Never one sheet: no bed as long or as deep as a garden of any size.
        // (Out where the low ones are only painted on the ground they lie broader, for their two triangles each.)
        const broad = b.lateral0 < KITCHEN_GARDEN.lowM ? 1 : GARDEN_BEDS.broad[b.lateral0 < KITCHEN_GARDEN.farM ? 0 : 1];
        expect(b.x1 - b.x0, where).toBeLessThan(GARDEN_BEDS.lengthM[1] * 2 * broad);
        expect(b.lateral1 - b.lateral0, where).toBeLessThan((GARDEN_BEDS.depthM[1] + 0.31) * broad);
        for (const c of beds.slice(i + 1)) {
          const apart = Math.max(b.x0 - c.x1, c.x0 - b.x1, b.lateral0 - c.lateral1, c.lateral0 - b.lateral1);
          expect(apart, where).toBeGreaterThan(path - EPS);
        }
      }
    }
  });

  it('are never dug and left without a bed, however little of the lot its yard leaves', () => {
    const narrow = GARDENS.filter(({ lot }) => lot.garden.x1 - lot.garden.x0 < 4);
    expect(narrow.length).toBeGreaterThan(5);
    for (const { seed, p, lot, beds } of GARDENS) expect(beds.length > 0, `lot ${p.id} of ${seed}`).toBe(isDug(seed, p, lot));
  });

  it('differ from bed to bed and from garden to garden', () => {
    const sown = GARDENS.filter(({ beds }) => beds.length >= 4);
    expect(sown.length).toBeGreaterThan(80);
    for (const { beds } of sown) expect(new Set(beds.map((b) => b.crop)).size).toBeGreaterThan(1);
    expect(new Set(sown.map(({ beds }) => beds.map((b) => b.crop ?? '-').join())).size).toBeGreaterThan(0.95 * sown.length);
    const grown = new Set(sown.flatMap(({ beds }) => beds.map((b) => b.crop)));
    for (const crop of [null, ...LOW, ...TALL, 'himawari'] as const) expect(grown.has(crop), `${crop}`).toBe(true);
  });

  it('have each bed’s plants in the bed and the low ones on the ground’s own green far out', () => {
    for (const { beds } of GARDENS) {
      for (const b of beds) {
        const row = bedRow(b);
        if (!row) {
          expect(b.crop === null || b.lateral1 >= KITCHEN_GARDEN.lowM).toBe(true);
          continue;
        }
        // A tall crop's row stands towards the back; a low one's ranks lie over most of the bed, its earth seen before and behind them.
        if (row.deep === undefined) expect(row.lateral).toBeGreaterThan((b.lateral0 + b.lateral1) / 2 - EPS);
        else {
          expect(row.lateral).toBeGreaterThan(b.lateral0 + GARDEN_BEDS.earthM[0] - EPS);
          expect(row.lateral).toBeLessThan((b.lateral0 + b.lateral1) / 2);
          expect(row.deep).toBeGreaterThan(0.15);
        }
        expect(row.lateral + (row.deep ?? 0)).toBeLessThan(b.lateral1 - 0.3);
        expect(row.x0).toBeGreaterThan(b.x0);
        expect(row.x1).toBeLessThan(b.x1);
        expect(YARD_CROPS[row.crop].heightM[0]).toBeGreaterThan(0);
      }
    }
  });
});
