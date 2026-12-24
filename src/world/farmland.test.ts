import { describe, expect, it } from 'vitest';
import { FARMLAND, GREENHOUSE, HAMLET_HEDGE, HAMLET_WALL, LANDUSE_BLOCK_JITTER, LANDUSE_BLOCK_M, MIDDLE_BAND_MIN, STEAD_CEDAR } from '../config';
import { biomeWeights } from './biomes';
import { landReachOver } from './coast';
import { farmContent, farmEdges, greenhouseBox, thingBox } from './farmland';
import { footprints, gaugeIntrusion } from './gauge';
import { generateChunk } from './generate';
import { landUseIn, overlapsAny, type LandBox, type LandParcel } from './landuse';
import { featuresIn } from './line';
import { houseBox } from './villages';

/*
 * The farms out in the fields (#127): each whole on its own land along a farm track, clear of the line
 * and of all that crosses it, and seldom enough that the fields stay fields.
 */

const EPS = 1e-6;
const SEEDS = Array.from({ length: 30 }, (_, i) => i * 7919 + 3);
const LAST_M = 40_000;
type Farm = LandParcel & { farm: NonNullable<LandParcel['farm']> };
const LANDS = SEEDS.map((seed) => {
  const land = landUseIn(seed, 0, LAST_M);
  return { seed, land, farms: land.parcels.filter((p): p is Farm => p.farm !== undefined) };
});
const inside = (a: LandBox, b: LandBox): boolean => a.x0 >= b.x0 - EPS && a.x1 <= b.x1 + EPS && a.lateral0 >= b.lateral0 - EPS && a.lateral1 <= b.lateral1 + EPS;
const hits = (a: LandBox, b: LandBox): boolean => overlapsAny([a], b.x0, b.x1, b.lateral0, b.lateral1);

describe('the farms in the fields', () => {
  it('stand along a farm track, their yards open to it, in farmland and in no exclusion, from FARMLAND.nearM out', () => {
    let count = 0;
    for (const { seed, land, farms } of LANDS) {
      for (const p of farms) {
        count++;
        const where = `farm at ${p.x0}, seed ${seed}`;
        const road = land.roads.find((r) => r.id === p.farm.road);
        if (road) expect(Math.abs(road.x0 - p.x1), where).toBeLessThan(EPS);
        else expect(p.x1, where).toBeGreaterThan(LAST_M);
        expect(p.farm.yard.x1, where).toBeCloseTo(p.x1, 6);
        expect(inside(p.farm.yard, p), where).toBe(true);
        expect(p.lateral0, where).toBeGreaterThanOrEqual(FARMLAND.nearM);
        const w = biomeWeights(seed, (p.x0 + p.x1) / 2);
        // Or in a clearing in the woods (config.ts, CLEARING).
        expect(w.paddies + w.river + w.coast + w.forest + w.mountain, where).toBeGreaterThan(0);
        expect(featuresIn(seed, p.x0, p.x1).filter((f) => f.kind === 'tunnel' || f.kind === 'bridge'), where).toEqual([]);
        expect(land.roads.some((r) => hits(r, p)) || land.ditches.some((d) => hits(d, p)), where).toBe(false);
      }
    }
    expect(count).toBeGreaterThan(500);
  });

  it('hold each its houses, tunnels, trees, wall and what stands about, whole on its land and off each other', () => {
    const seen = { stead: 0, glass: 0, truck: 0, crates: 0, cedars: 0, edges: 0 };
    for (const { seed, farms } of LANDS) {
      for (const p of farms) {
        const where = `farm at ${p.x0}, seed ${seed}`;
        const { houses, trees, greenhouses, things } = farmContent(seed, p, p.farm);
        const edges = farmEdges(seed, p, p.farm);
        const boxes = [...houses.map(({ house }) => houseBox(house)), ...greenhouses.map(greenhouseBox), ...things.map(thingBox), ...edges];
        seen[p.farm.use]++;
        for (const t of things) seen[t.kind]++;
        seen.edges += edges.length;
        for (const [i, b] of boxes.entries()) {
          expect(inside(b, p), where).toBe(true);
          expect(boxes.slice(i + 1).some((o) => hits(b, o)), where).toBe(false);
        }
        for (const t of trees) {
          const box = { x0: t.x - t.crown, x1: t.x + t.crown, lateral0: t.lateral - t.crown, lateral1: t.lateral + t.crown };
          expect(inside(box, p), where).toBe(true);
          expect(boxes.some((o) => hits(box, o)), where).toBe(false);
        }
        if (p.farm.use === 'glass') {
          expect(houses.length + trees.length, where).toBe(0);
          expect(greenhouses.length, where).toBeGreaterThan(0);
          expect(greenhouses.length, where).toBeLessThanOrEqual(GREENHOUSE.odds.length);
          continue;
        }
        // A main house and its barn, behind them cedars well above the roofs, their boughs down to the ground.
        expect(houses.length, where).toBeGreaterThanOrEqual(2);
        for (const t of trees) {
          if (t.kind !== 'cedar') continue;
          seen.cedars++;
          expect(t.low, where).toBe(true);
          expect(t.height, where).toBeGreaterThanOrEqual(STEAD_CEDAR.minHeight);
          for (const { house } of houses) expect(t.lateral, where).toBeGreaterThan(house.lateral);
        }
        // The wall or the hedge closes part of the front, never the way in from the track.
        for (const e of edges) {
          expect(e.lot).toBe(p.id);
          expect(e.axis === 'along' ? e.lateral1 - e.lateral0 : e.x1 - e.x0).toBeCloseTo(e.kind === 'wall' ? HAMLET_WALL.stripM : HAMLET_HEDGE.stripM, 6);
          expect(e.x1, where).toBeLessThan(p.x1 - 5);
        }
      }
    }
    expect(seen.stead).toBeGreaterThan(200);
    expect(seen.glass).toBeGreaterThan(200);
    expect(seen.cedars).toBeGreaterThan(2 * seen.stead);
    for (const n of Object.values(seen)) expect(n).toBeGreaterThan(50);
  });

  it('leave over half of the views of open land without one, and stand in no more than FARMLAND.most blocks running', () => {
    let views = 0;
    let none = 0;
    let longest = 0;
    for (const { seed, land, farms } of LANDS) {
      const closed = land.parcels.filter((p) => p.lot || p.kind === 'forest' || p.kind === 'grove');
      for (let d = 200; d < LAST_M - 200; d += 100) {
        if (closed.some((p) => p.x1 > d - 60 && p.x0 < d + 60) || featuresIn(seed, d - 90, d + 90).some((f) => f.kind !== 'crossing') || landReachOver(seed, d - 80, d + 80) < 150) continue;
        views++;
        // Within the window, some 0.72 m to either side per metre out.
        if (!farms.some((p) => Math.abs((p.x0 + p.x1) / 2 - d) < 0.72 * p.lateral0 + (p.x1 - p.x0) / 4)) none++;
      }
      // Farms in neighbouring blocks: a block is 110 m, a quarter more or less, so with one left out between them they are further apart.
      let run = 0;
      let last = -Infinity;
      for (const p of [...farms].sort((a, b) => a.x1 - b.x1)) {
        run = p.x1 - last < 2 * LANDUSE_BLOCK_M * (1 - LANDUSE_BLOCK_JITTER) ? run + 1 : 1;
        last = p.x1;
        longest = Math.max(longest, run);
      }
    }
    expect(none / views).toBeGreaterThan(0.5);
    expect(none / views).toBeLessThan(0.65);
    expect(longest).toBeGreaterThan(1);
    expect(longest).toBeLessThanOrEqual(FARMLAND.most);
  });

  it('keep out of the gauge and the near band, and are in the footprints, over many seeds', () => {
    const kinds = new Set<string>();
    for (const seed of SEEDS.slice(0, 12)) {
      for (let k = 0; k < 80; k++) {
        const chunk = generateChunk(seed, k);
        for (const f of footprints(chunk)) {
          if (f.source !== 'middle.greenhouses' && f.source !== 'middle.farmThings') continue;
          kinds.add(f.kind);
          expect(gaugeIntrusion(f, chunk.start)).toBeNull();
          expect(f.lateral0).toBeGreaterThan(MIDDLE_BAND_MIN);
        }
      }
    }
    expect([...kinds].sort()).toEqual(['farm-crates', 'farm-truck', 'greenhouse']);
  });
});
