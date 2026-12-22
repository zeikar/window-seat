import { describe, expect, it } from 'vitest';
import { CHUNK_LENGTH, HAMLET_EDGE_MIN_M, HAMLET_HEDGE, HAMLET_OPENING_M, HAMLET_WALL } from '../config';
import { segmentStretches } from './biomes';
import { generateChunk } from './generate';
import { generateHamletEdges, type HamletEdge } from './hamletEdges';
import { landUseIn, type LandBox, type LandParcel } from './landuse';
import { crossingMachines, lotContent, vendingExtent } from './villages';

const EPS = 1e-6;
const overlap = (a: LandBox, b: LandBox): boolean => a.x0 < b.x1 - EPS && b.x0 < a.x1 - EPS && a.lateral0 < b.lateral1 - EPS && b.lateral0 < a.lateral1 - EPS;
const shifted = <T extends LandBox>(b: T, by: number): T => ({ ...b, x0: b.x0 + by, x1: b.x1 + by });

/** A village stretch of every seed (world m), and everything in it. */
const SEEDS = 220;
const samples = Array.from({ length: SEEDS }, (_, i) => {
  const seed = i * 7919 + 3;
  const { start, end } = segmentStretches(seed, i % 4).at(-1)!;
  return { seed, start, end, land: landUseIn(seed, start - 64, end + 64), edges: generateHamletEdges(seed, start, end).map((e) => shifted(e, start)) };
});

/** Every (edge, its lot) of the samples. */
function* edgesWithLots(): Generator<{ seed: number; e: HamletEdge; p: LandParcel; s: (typeof samples)[number] }> {
  for (const s of samples) {
    const lots = new Map(s.land.parcels.map((p) => [p.id, p]));
    for (const e of s.edges) yield { seed: s.seed, e, p: lots.get(e.lot) as LandParcel, s };
  }
}

describe('hamlet edges', () => {
  it('stand on their own lot, along one of its sides', () => {
    let count = 0;
    for (const { seed, e, p } of edgesWithLots()) {
      const where = `seed ${seed} lot ${e.lot} run ${e.run}`;
      expect(p?.lot, where).toBeDefined();
      expect(e.x0 >= p.x0 - EPS && e.x1 <= p.x1 + EPS && e.lateral0 >= p.lateral0 - EPS && e.lateral1 <= p.lateral1 + EPS, where).toBe(true);
      const thick = e.kind === 'wall' ? HAMLET_WALL.stripM : HAMLET_HEDGE.stripM;
      if (e.axis === 'along') {
        expect(Math.min(Math.abs(e.lateral0 - p.lateral0), Math.abs(e.lateral1 - p.lateral1)), where).toBeLessThan(EPS);
        expect(e.lateral1 - e.lateral0, where).toBeCloseTo(thick, 6);
        expect(e.x1 - e.x0, where).toBeGreaterThanOrEqual(HAMLET_EDGE_MIN_M - EPS);
      } else {
        expect(Math.min(Math.abs(e.x0 - p.x0), Math.abs(e.x1 - p.x1)), where).toBeLessThan(EPS);
        expect(e.x1 - e.x0, where).toBeCloseTo(thick, 6);
        expect(e.lateral1 - e.lateral0, where).toBeGreaterThanOrEqual(HAMLET_EDGE_MIN_M - EPS);
      }
      expect(e.height, where).toBeGreaterThan(0.95);
      expect(e.height, where).toBeLessThan(1.4);
      count++;
    }
    expect(count).toBeGreaterThan(SEEDS * 20);
  });

  it('never cross a lane, a road or a ditch', () => {
    for (const { seed, land, edges } of samples)
      for (const e of edges)
        for (const o of [...land.roads, ...land.ditches]) if (overlap(e, o)) expect.fail(`seed ${seed}: lot ${e.lot} run ${e.run} on ${JSON.stringify(o)}`);
  });

  it('leave a gap at each house’s entrance, and every built lot enclosed along its front', () => {
    let built = 0;
    let bounded = 0;
    for (const { seed, land, start, end, edges } of samples) {
      for (const p of land.parcels) {
        const lot = p.lot;
        if (!lot || p.x0 < start || p.x1 > end) continue;
        const { x, lateral } = lot.entrance;
        // The way in: as wide as the opening, from the lane to a metre behind the boundary.
        const half = HAMLET_OPENING_M / 2;
        const sideways = lot.front === '-x' || lot.front === '+x';
        const at = lot.front === '-x' ? p.x0 : lot.front === '+x' ? p.x1 : lot.front === '-lateral' ? p.lateral0 : p.lateral1;
        const way = sideways ? { x0: at - 1, x1: at + 1, lateral0: lateral - half, lateral1: lateral + half } : { x0: x - half, x1: x + half, lateral0: at - 1, lateral1: at + 1 };
        const own = edges.filter((e) => e.lot === p.id);
        for (const e of own) if (overlap(e, way)) expect.fail(`seed ${seed}: lot ${p.id} has its entrance shut`);
        if (!lot.built) continue;
        built++;
        const front = own.filter((e) => (sideways ? e.axis === 'across' && Math.min(Math.abs(e.x0 - at), Math.abs(e.x1 - at)) < EPS : e.axis === 'along' && Math.min(Math.abs(e.lateral0 - at), Math.abs(e.lateral1 - at)) < EPS));
        if (front.length > 0) bounded++;
      }
    }
    expect(built).toBeGreaterThan(SEEDS * 5);
    expect(bounded / built).toBeGreaterThan(0.99);
  });

  it('keep clear of the houses, the vending machines and each other', () => {
    for (const { seed, land, start, end, edges } of samples) {
      const boxes: LandBox[] = crossingMachines(seed, land, start, end).map((m) => {
        const { halfX, halfLateral } = vendingExtent(m.rotation);
        return { x0: start + m.x - halfX, x1: start + m.x + halfX, lateral0: m.lateral - halfLateral, lateral1: m.lateral + halfLateral };
      });
      for (const p of land.parcels) {
        if (!p.lot) continue;
        const own = lotContent(seed, p, p.lot);
        for (const h of own.houses) boxes.push({ x0: p.x0 + h.x - h.halfX, x1: p.x0 + h.x + h.halfX, lateral0: h.lateral - h.halfLateral, lateral1: h.lateral + h.halfLateral });
        for (const m of own.vendingMachines) {
          const { halfX, halfLateral } = vendingExtent(m.rotation);
          boxes.push({ x0: p.x0 + m.x - halfX, x1: p.x0 + m.x + halfX, lateral0: m.lateral - halfLateral, lateral1: m.lateral + halfLateral });
        }
      }
      for (const [i, e] of edges.entries()) {
        for (const b of boxes) if (overlap(e, b)) expect.fail(`seed ${seed}: lot ${e.lot} run ${e.run} in ${JSON.stringify(b)}`);
        for (const o of edges.slice(i + 1)) if (overlap(e, o)) expect.fail(`seed ${seed}: lots ${e.lot} and ${o.lot} overlap (runs ${e.run}, ${o.run})`);
      }
    }
  });

  it('vary: walls and hedges, and boundaries left open', () => {
    const all = samples.flatMap((s) => s.edges);
    const walls = all.filter((e) => e.kind === 'wall').length / all.length;
    expect(walls).toBeGreaterThan(0.3);
    expect(walls).toBeLessThan(0.7);
    // Few lots have a boundary on all four sides.
    expect(all.some((e) => e.posts[0]) && all.some((e) => e.posts[1])).toBe(true);
    expect(all.filter((e) => e.kind === 'hedge').every((e) => !e.posts[0] && !e.posts[1])).toBe(true);
  });

  it('are the same from either side of a chunk border', () => {
    let crossing = 0;
    for (const { seed, start } of samples.slice(0, 80)) {
      const k = Math.floor(start / CHUNK_LENGTH) + 1;
      const [a, b] = [generateChunk(seed, k), generateChunk(seed, k + 1)];
      const border = a.start + CHUNK_LENGTH;
      const key = (e: HamletEdge): string => `${e.lot}/${e.run}`;
      const others = new Map(b.middle.hamletEdges.map((e) => [key(e), shifted(e, b.start)]));
      for (const e of a.middle.hamletEdges.map((o) => shifted(o, a.start))) {
        if (e.x1 <= border + EPS) continue;
        const twin = others.get(key(e));
        expect(twin?.x0).toBeCloseTo(e.x0, 6);
        expect(twin?.x1).toBeCloseTo(e.x1, 6);
        expect({ ...twin, x0: 0, x1: 0 }).toEqual({ ...e, x0: 0, x1: 0 });
        crossing++;
      }
    }
    expect(crossing).toBeGreaterThan(40);
  });
});
