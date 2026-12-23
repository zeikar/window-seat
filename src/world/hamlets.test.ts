import { describe, expect, it } from 'vitest';
import {
  HAMLET_GARDEN_MIN_M,
  HAMLET_LANE_WIDTH_M,
  HAMLET_LOT_MIN_DEPTH_M,
  HAMLET_YARD_DEPTH_M,
  HOUSE_LOT_M,
  HOUSE_ROTATION_JITTER_DEG,
  HOUSE_SETBACK_MAX_M,
  HOUSE_SHAPES,
  LANDUSE_FRONT_SETBACK_M,
  LANDUSE_TRACK_WIDTH_M,
} from '../config';
import { segmentStretches } from './biomes';
import { FRONT_ROTATION, LOT_FRONTS, lotBox, lotPoint, lotSize, type HamletLot, type LotFront } from './hamlets';
import { frontsRoad, landUseIn, type LandBox, type LandItem, type LandParcel, type LandRoad, type LandUse } from './landuse';
import { generateVillage, vendingExtent, type House, type VillageContent } from './villages';

/** 200 seeds spread over the uint32 range. */
const SEEDS = Array.from({ length: 200 }, (_, i) => (Math.imul(i + 1, 0x9e3779b1) >>> 0) % 0xffffffff);
const EPS = 1e-6;

type Lot = LandParcel & { lot: HamletLot };

/** A village of a seed, a transition either side: its land use and what stands on it, in world distances. */
interface Village {
  seed: number;
  land: LandUse;
  lots: Lot[];
  content: VillageContent;
}

/** Each seed's first two villages past the opening segment (computed once: every test reads them). */
const VILLAGES: Village[] = SEEDS.flatMap((seed) => {
  const found: { start: number; end: number }[] = [];
  for (let k = 1; found.length < 2 && k < 20; k++) for (const s of segmentStretches(seed, k)) if (s.biome === 'village' && found.length < 2) found.push(s);
  return found.map(({ start, end }) => {
    const from = start - 100;
    const to = end + 100;
    const content = generateVillage(seed, from, to);
    for (const o of [...content.houses, ...content.vendingMachines, ...content.trees]) o.x += from;
    // Wider than the content, so what lies beside the outermost houses is there too.
    const land = landUseIn(seed, from - 100, to + 100);
    return { seed, land, lots: land.parcels.filter((p): p is Lot => p.lot !== undefined), content };
  });
});

const overlap = (a: LandBox, b: LandBox, by = EPS): boolean =>
  Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) > by && Math.min(a.lateral1, b.lateral1) - Math.max(a.lateral0, b.lateral0) > by;
const inside = (a: LandBox, b: LandBox): boolean =>
  a.x0 >= b.x0 - EPS && a.x1 <= b.x1 + EPS && a.lateral0 >= b.lateral0 - EPS && a.lateral1 <= b.lateral1 + EPS;
const area = (b: LandBox): number => (b.x1 - b.x0) * (b.lateral1 - b.lateral0);
const items = (l: LandUse): LandItem[] => [...l.roads, ...l.ditches, ...l.parcels];

function houseBox(h: House): LandBox {
  return { x0: h.x - h.halfX, x1: h.x + h.halfX, lateral0: h.lateral - h.halfLateral, lateral1: h.lateral + h.halfLateral };
}

/** The house's front edge: the middle of its front wall, and half its length (landuse.ts, frontsRoad). */
function frontOf(h: House): { x: number; lateral: number; halfWidth: number; rotation: number } {
  const shape = HOUSE_SHAPES[h.type];
  const back = (shape.depth / 2) * h.scale;
  return { x: h.x + Math.sin(h.rotation) * back, lateral: h.lateral - Math.cos(h.rotation) * back, halfWidth: (shape.width / 2) * h.scale, rotation: h.rotation };
}

/** The road running along a lot's front for its whole length, or undefined. */
function roadAlong(land: LandUse, p: LandBox, front: LotFront): LandRoad | undefined {
  return land.roads.find((r) => {
    switch (front) {
      case '-x':
        return Math.abs(r.x1 - p.x0) < EPS && r.lateral0 <= p.lateral0 + EPS && r.lateral1 >= p.lateral1 - EPS;
      case '+x':
        return Math.abs(r.x0 - p.x1) < EPS && r.lateral0 <= p.lateral0 + EPS && r.lateral1 >= p.lateral1 - EPS;
      case '-lateral':
        return Math.abs(r.lateral1 - p.lateral0) < EPS && r.x0 <= p.x0 + EPS && r.x1 >= p.x1 - EPS;
      case '+lateral':
        return Math.abs(r.lateral0 - p.lateral1) < EPS && r.x0 <= p.x0 + EPS && r.x1 >= p.x1 - EPS;
    }
  });
}

describe("a hamlet's lots", () => {
  it('each lie along the road they front, a lane or a farm track, for their whole front (200 seeds)', () => {
    const problems: string[] = [];
    const fronts = new Map<string, number>();
    const onLanes = { lane: 0, track: 0 };
    for (const { seed, land, lots } of VILLAGES) {
      for (const p of lots) {
        const road = roadAlong(land, p, p.lot.front);
        const where = `lot ${p.id} at ${p.x0}, ${p.lateral0}, seed ${seed}`;
        if (road?.id !== p.lot.road) problems.push(`${where}: fronts ${p.lot.road}, beside ${road?.id}`);
        else onLanes[road.kind]++;
        fronts.set(p.lot.front, (fronts.get(p.lot.front) ?? 0) + 1);
      }
    }
    expect(problems).toEqual([]);
    // Lots turned all four ways, most of them on a lane.
    for (const f of LOT_FRONTS) expect(fronts.get(f), f).toBeGreaterThan(500);
    expect(onLanes.lane).toBeGreaterThan(3 * onLanes.track);
  });

  it('are at least a lot long and deep enough for a house in its yard, tiled by their yard and garden, their entrance on the front (200 seeds)', () => {
    const problems: string[] = [];
    let built = 0;
    let beside = 0;
    let empty = 0;
    for (const { seed, lots } of VILLAGES) {
      for (const p of lots) {
        const { front, yard, garden, entrance } = p.lot;
        const where = `lot ${p.id}, seed ${seed}`;
        const { width, depth } = lotSize(p, front);
        if (width < HOUSE_LOT_M - EPS || depth < HAMLET_LOT_MIN_DEPTH_M - EPS) problems.push(`${where}: ${width} × ${depth}`);
        const at = front === '-x' ? p.x0 : front === '+x' ? p.x1 : front === '-lateral' ? p.lateral0 : p.lateral1;
        const along = front === '-x' || front === '+x' ? entrance.x : entrance.lateral;
        if (Math.abs(along - at) > EPS || !inside({ x0: entrance.x, x1: entrance.x, lateral0: entrance.lateral, lateral1: entrance.lateral }, yard ?? p)) problems.push(`${where}: entrance off its front`);
        if ((yard !== null) !== p.lot.built) problems.push(`${where}: yard and house disagree`);
        if (!yard) {
          empty++;
          if (area(garden) !== area(p)) problems.push(`${where}: garden is not the whole lot`);
          continue;
        }
        built++;
        if (!inside(yard, p) || !inside(garden, p) || overlap(yard, garden) || Math.abs(area(yard) + area(garden) - area(p)) > 1e-3) problems.push(`${where}: yard and garden don't tile it`);
        // The yard reaches the road, at least as deep as a house needs.
        const y = lotSize(yard, front);
        if (y.width < HOUSE_LOT_M - EPS || y.depth < HAMLET_YARD_DEPTH_M - EPS) problems.push(`${where}: yard ${y.width} × ${y.depth}`);
        if (overlap(lotBox(p, front, 0, width, 0, 0.5), yard) === false) problems.push(`${where}: its yard is off the road`);
        if (y.depth > depth - EPS) {
          beside++;
          if (width - y.width < HAMLET_GARDEN_MIN_M - EPS) problems.push(`${where}: a garden ${width - y.width} wide beside it`);
        }
      }
    }
    expect(problems).toEqual([]);
    expect(built).toBeGreaterThan(5000);
    expect(empty).toBeGreaterThan(500);
    // Gardens behind the yard and beside it.
    expect(beside).toBeGreaterThan(200);
    expect(beside).toBeLessThan(built / 2);
  });

  it('are drawn from a frame along their front: `u` along it, `v` back from the road, on every side', () => {
    const lot: LandBox = { x0: 10, x1: 40, lateral0: 100, lateral1: 120 };
    expect(lotSize(lot, '-x')).toEqual({ width: 20, depth: 30 });
    expect(lotSize(lot, '+lateral')).toEqual({ width: 30, depth: 20 });
    expect(lotPoint(lot, '-x', 5, 2)).toEqual({ x: 12, lateral: 105 });
    expect(lotPoint(lot, '+x', 5, 2)).toEqual({ x: 38, lateral: 105 });
    expect(lotPoint(lot, '-lateral', 5, 2)).toEqual({ x: 15, lateral: 102 });
    expect(lotPoint(lot, '+lateral', 5, 2)).toEqual({ x: 15, lateral: 118 });
    // The front faces from the lot out to its road: (sin r, −cos r) in (x, lateral).
    const facing: Record<LotFront, [number, number]> = { '-x': [-1, 0], '+x': [1, 0], '-lateral': [0, -1], '+lateral': [0, 1] };
    for (const f of LOT_FRONTS) {
      expect(Math.sin(FRONT_ROTATION[f])).toBeCloseTo(facing[f][0], 12);
      expect(-Math.cos(FRONT_ROTATION[f])).toBeCloseTo(facing[f][1], 12);
    }
  });
});

describe("a hamlet's lanes", () => {
  it('each meet another road, and are lined with lots on both sides, or on one beside the band’s edge, a track or a ditch’s field (200 seeds)', () => {
    const problems: string[] = [];
    let lanes = 0;
    let both = 0;
    for (const { seed, land, lots } of VILLAGES) {
      const from = Math.min(...lots.map((p) => p.x0));
      const to = Math.max(...lots.map((p) => p.x1));
      for (const r of land.roads) {
        if (r.kind !== 'lane' || r.crossing !== null || r.x0 < from || r.x1 > to) continue;
        lanes++;
        const width = r.axis === 'across' ? r.x1 - r.x0 : r.lateral1 - r.lateral0;
        // Its own width, or the cross track's it is paved over.
        if (Math.abs(width - HAMLET_LANE_WIDTH_M) > EPS && Math.abs(width - LANDUSE_TRACK_WIDTH_M) > EPS) problems.push(`lane ${r.id}, seed ${seed}: ${width} wide`);
        const met = land.roads.some((o) => {
          if (o === r) return false;
          const dx = Math.min(o.x1, r.x1) - Math.max(o.x0, r.x0);
          const dl = Math.min(o.lateral1, r.lateral1) - Math.max(o.lateral0, r.lateral0);
          return (Math.abs(dx) < EPS && dl > 1) || (Math.abs(dl) < EPS && dx > 1);
        });
        if (!met) problems.push(`lane ${r.id} at ${r.x0}, ${r.lateral0}, seed ${seed}: meets no road`);
        const sides = new Set(lots.filter((p) => p.lot.road === r.id).map((p) => p.lot.front));
        if (sides.size === 2) both++;
      }
    }
    expect(problems).toEqual([]);
    expect(lanes).toBeGreaterThan(1000);
    // The front lane, at the band's near edge, and shallow rows' have lots beyond them only.
    expect(both).toBeGreaterThan(0.4 * lanes);
  });
});

describe("a hamlet's houses", () => {
  it('each front a lane or a farm track within the setback, the front parallel to its edge and facing it, on the lot’s own road (200 seeds)', () => {
    const problems: string[] = [];
    let houses = 0;
    for (const { seed, land, lots, content } of VILLAGES) {
      const all = items(land);
      for (const h of content.houses) {
        // A farmstead's stand out in the fields (world/farmland.test.ts).
        if (land.parcels.some((p) => p.farm && inside(houseBox(h), p))) continue;
        houses++;
        const where = `${h.type} at ${h.x}, ${h.lateral}, seed ${seed}`;
        const lot = lots.find((p) => inside(houseBox(h), p));
        if (!lot) {
          problems.push(`${where}: in no lot`);
          continue;
        }
        if (!lot.lot.yard || !inside(houseBox(h), lot.lot.yard)) problems.push(`${where}: not in its yard`);
        const road = frontsRoad(all, frontOf(h), LANDUSE_FRONT_SETBACK_M, HOUSE_ROTATION_JITTER_DEG);
        if (!road) problems.push(`${where}: fronts no road`);
        else if (road.id !== lot.lot.road) problems.push(`${where}: fronts ${road.id}, its lot ${lot.lot.road}`);
      }
    }
    expect(problems).toEqual([]);
    expect(houses).toBeGreaterThan(5000);
    // The config's setback, with a jittered corner's reach, is within the invariant's.
    expect(HOUSE_SETBACK_MAX_M).toBeLessThan(LANDUSE_FRONT_SETBACK_M);
  });

  it('never overlap each other, a road, a lane or a ditch, one to a lot; nor do the machines before them, turned to the same road (200 seeds)', () => {
    const problems: string[] = [];
    let machines = 0;
    const turned = new Set<number>();
    for (const { seed, land, lots, content } of VILLAGES) {
      const surfaces = [...land.roads, ...land.ditches];
      const boxes = [
        ...content.houses.map((h) => ({ what: 'house', ...houseBox(h) })),
        ...content.vendingMachines.map((m) => {
          const { halfX, halfLateral } = vendingExtent(m.rotation);
          return { what: 'machine', x0: m.x - halfX, x1: m.x + halfX, lateral0: m.lateral - halfLateral, lateral1: m.lateral + halfLateral };
        }),
      ].sort((a, b) => a.x0 - b.x0);
      boxes.forEach((a, i) => {
        for (let j = i + 1; j < boxes.length && (boxes[j]?.x0 ?? 0) < a.x1; j++) {
          const b = boxes[j]!;
          if (overlap(a, b)) problems.push(`${a.what} at ${a.x0} and ${b.what} at ${b.x0}, seed ${seed}`);
        }
        const on = surfaces.find((s) => overlap(a, s));
        if (on) problems.push(`${a.what} at ${a.x0}, seed ${seed}: on ${on.kind} ${on.id}`);
      });
      for (const p of lots) {
        const here = content.houses.filter((h) => inside(houseBox(h), p)).length;
        if (here > 1) problems.push(`lot ${p.id}, seed ${seed}: ${here} houses`);
      }
      for (const m of content.vendingMachines) {
        machines++;
        turned.add(m.rotation);
        const lot = lots.find((p) => m.x > p.x0 && m.x < p.x1 && m.lateral > p.lateral0 && m.lateral < p.lateral1);
        // At a street corner they may face the other road there (world/villages.ts, furnishCorner).
        const corner = lot?.lot.corner;
        const roads = lot ? [FRONT_ROTATION[lot.lot.front], ...(corner ? [FRONT_ROTATION[corner.x], FRONT_ROTATION[corner.lateral]] : [])] : [];
        if (!roads.includes(m.rotation)) problems.push(`machine at ${m.x}, seed ${seed}: turned ${m.rotation} on a ${lot?.lot.front} lot`);
      }
    }
    expect(problems).toEqual([]);
    expect(machines).toBeGreaterThan(1000);
    expect([...turned].sort((a, b) => a - b)).toEqual([-Math.PI / 2, 0, Math.PI / 2, Math.PI]);
  });
});
