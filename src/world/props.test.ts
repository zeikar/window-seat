import { describe, expect, it } from 'vitest';
import { LANDUSE_VERGE, MIDDLE_BAND_MIN, VERGE_INSET_M, VILLAGE_VENDING_EDGE_M } from '../config';
import { greenhouseBox, thingBox } from './farmland';
import { type Tree, treeDepth } from './forests';
import { gaugeIntrusion, type Footprint } from './gauge';
import { generateChunk, type ChunkDescription } from './generate';
import { hamletEdgeFootprints } from './hamletEdges';
import { frontsRoad, landUseIn, overlapsAny, standsOnOpenField, type LandBox, type LandItem, type LandParcel, type LandRoad } from './landuse';
import { ownsPoint } from './line';
import { PROP_KINDS, propBox, propFootprints } from './props';
import { shrineFootprints } from './shrine';
import { houseBox, vendingBox, vendingExtent } from './villages';

/*
 * The placement rules (PLAN §9, "The place"; its Done when: "No house, tree or vending machine
 * stands on open field cover"), over what chunks really hold.
 */

const EPS = 1e-6;
/** 240 seeds in four parts, each its own test, and the chunks each is swept over. */
const PARTS = [0, 1, 2, 3] as const;
const SEEDS_PER_PART = 60;
const CHUNKS = 32;

/** What the rules read of a chunk's middle band. */
const READ = ['houses', 'vendingMachines', 'trees', 'props', 'greenhouses', 'farmThings', 'roads', 'ditches', 'parcels', 'hamletEdges', 'shrines'] as const;
type Placed = Pick<ChunkDescription, 'seed' | 'index' | 'start' | 'length'> & { middle: Pick<ChunkDescription['middle'], (typeof READ)[number]> };

const swept = new Map<number, Placed[]>();

/** A part's chunks, made once for all the tests that read them (making them is most of the time), and of each only what is read. */
function chunksOf(part: number): readonly Placed[] {
  const made = swept.get(part);
  if (made) return made;
  const chunks: Placed[] = [];
  for (let i = 0; i < SEEDS_PER_PART; i++) {
    const n = part * SEEDS_PER_PART + i;
    // Each seed from a place of its own along the line, some before its start.
    const from = n * 7 - 60;
    for (let k = from; k < from + CHUNKS; k++) {
      const { seed, index, start, length, middle } = generateChunk((Math.imul(n + 1, 0x9e3779b1) >>> 0) % 0xffffffff, k);
      chunks.push({ seed, index, start, length, middle: Object.fromEntries(READ.map((key) => [key, middle[key]])) as Placed['middle'] });
    }
  }
  swept.set(part, chunks);
  return chunks;
}

const crown = (t: Tree): LandBox => ({ x0: t.x - t.crown, x1: t.x + t.crown, lateral0: t.lateral - treeDepth(t), lateral1: t.lateral + treeDepth(t) });
const inside = (a: LandBox, b: LandBox): boolean => a.x0 >= b.x0 - EPS && a.x1 <= b.x1 + EPS && a.lateral0 >= b.lateral0 - EPS && a.lateral1 <= b.lateral1 + EPS;
const overlap = (a: LandBox, b: LandBox): boolean => overlapsAny([a], b.x0, b.x1, b.lateral0, b.lateral1);

interface Standing {
  what: 'house' | 'machine' | 'tree' | 'prop' | 'farm';
  box: LandBox;
}

/** Everything the chunk stands on the land. */
function standing({ middle }: Placed): Standing[] {
  return [
    ...middle.houses.map((h) => ({ what: 'house' as const, box: houseBox(h) })),
    ...middle.vendingMachines.map((m) => ({ what: 'machine' as const, box: vendingBox(m) })),
    ...middle.trees.map((t) => ({ what: 'tree' as const, box: crown(t) })),
    ...middle.props.map((p) => ({ what: 'prop' as const, box: propBox(p) })),
    ...middle.greenhouses.map((g) => ({ what: 'farm' as const, box: greenhouseBox(g) })),
    ...middle.farmThings.map((t) => ({ what: 'farm' as const, box: thingBox(t) })),
  ];
}

/** Why a parcel is no place for a thing, or null where it is one. */
function misplaced({ what, box }: Standing, p: LandParcel): string | null {
  switch (p.kind) {
    case 'forest':
    case 'orchard':
    case 'grove':
      return what === 'tree' ? null : `on a ${p.kind}`;
    case 'verge':
      return what === 'tree' || what === 'prop' ? null : 'on a verge plot';
    case 'farm':
      // A farm's trees stand anywhere on its land, all else in its yard.
      if (!p.farm || what === 'machine' || what === 'prop') return 'on a farm';
      return what === 'tree' || inside(box, p.farm.yard) ? null : 'out of the farm’s yard';
    case 'hamlet': {
      if (p.shrine) return what === 'tree' ? null : 'in the shrine grove';
      if (!p.lot) return 'on hamlet land without a lot';
      if (what === 'house') return p.lot.yard && inside(box, p.lot.yard) ? null : 'out of its yard';
      if (what !== 'tree' || inside(box, p.lot.garden)) return null;
      // Out of the garden, a tree stands only at the street corner its lot has.
      const { corner } = p.lot;
      if (!corner) return 'in a yard';
      const offX = corner.x === '-x' ? box.x0 - p.x0 : p.x1 - box.x1;
      const offL = corner.lateral === '-lateral' ? box.lateral0 - p.lateral0 : p.lateral1 - box.lateral1;
      return offX < 1 && offL < 1 ? null : 'in a yard, off its corner';
    }
    default:
      return `on a ${p.kind}`;
  }
}

/** A part's houses, trees, machines and props all stand where a rule may put them, on nothing else. */
function expectPlaced(part: (typeof PARTS)[number]): void {
  const problems: string[] = [];
  const seen = { house: 0, machine: 0, tree: 0, prop: 0, farm: 0 };
  for (const chunk of chunksOf(part)) {
    const { roads, ditches, parcels } = chunk.middle;
    const items: LandItem[] = [...roads, ...ditches, ...parcels];
    // What isn't a house's, a tree's or a prop's place, to test against once.
    const surfaces: LandBox[] = [...roads, ...ditches];
    const fields = items.filter((i) => i.kind === 'paddy' || i.kind === 'field');
    for (const s of standing(chunk)) {
      seen[s.what]++;
      const { box } = s;
      const where = `${s.what} at ${chunk.start + box.x0}, ${box.lateral0}, seed ${chunk.seed}`;
      if (standsOnOpenField(fields, box)) problems.push(`${where}: on open field cover`);
      if (overlapsAny(surfaces, box.x0, box.x1, box.lateral0, box.lateral1)) problems.push(`${where}: on a road, track or ditch`);
      const place = parcels.find((p) => inside(box, p));
      const why = place ? misplaced(s, place) : 'in no parcel';
      if (why) problems.push(`${where}: ${why}`);
    }
  }
  expect(problems).toEqual([]);
  expect(seen.house).toBeGreaterThan(1000);
  expect(seen.machine).toBeGreaterThan(100);
  expect(seen.tree).toBeGreaterThan(20_000);
  expect(seen.prop).toBeGreaterThan(100);
  expect(seen.farm).toBeGreaterThan(100);
}

describe('placement by rule', () => {
  // Literal titles, one a part: docs/VERIFICATION.md cites them, and it can't cite a computed one.
  it('stands no house, tree, vending machine, prop or greenhouse on open field cover, a road, a track or a ditch: each lies whole in a lot, a garden, a wood, the shrine grove, a verge plot or a farm (60 seeds × 32 chunks, part 1 of 4)', () => expectPlaced(0));
  it('stands no house, tree, vending machine, prop or greenhouse on open field cover, a road, a track or a ditch: each lies whole in a lot, a garden, a wood, the shrine grove, a verge plot or a farm (60 seeds × 32 chunks, part 2 of 4)', () => expectPlaced(1));
  it('stands no house, tree, vending machine, prop or greenhouse on open field cover, a road, a track or a ditch: each lies whole in a lot, a garden, a wood, the shrine grove, a verge plot or a farm (60 seeds × 32 chunks, part 3 of 4)', () => expectPlaced(2));
  it('stands no house, tree, vending machine, prop or greenhouse on open field cover, a road, a track or a ditch: each lies whole in a lot, a garden, a wood, the shrine grove, a verge plot or a farm (60 seeds × 32 chunks, part 4 of 4)', () => expectPlaced(3));

  for (const part of PARTS) {
    it(`keeps machines, props, houses, shrines, greenhouses, walls and hedges off each other, no tree in a house, a machine, a greenhouse or a prop, and every prop out of the gauge (60 seeds × 32 chunks, part ${part + 1} of 4)`, () => {
      const problems: string[] = [];
      for (const chunk of chunksOf(part)) {
        const { houses, vendingMachines, props, greenhouses, farmThings } = chunk.middle;
        if (houses.length + props.length + greenhouses.length === 0) continue;
        const boxes = (list: Footprint[]): { what: string; box: LandBox }[] => list.map((f) => ({ what: f.kind, box: f }));
        // These read no more of it than is kept.
        const whole = chunk as ChunkDescription;
        const edges: Footprint[] = [];
        hamletEdgeFootprints(whole, edges);
        const shrines: Footprint[] = [];
        shrineFootprints(whole, shrines);
        const stones: Footprint[] = [];
        propFootprints(whole, stones);
        for (const f of stones) if (gaugeIntrusion(f, chunk.start) || f.lateral0 < MIDDLE_BAND_MIN) problems.push(`${f.kind} at ${chunk.start + f.x0}, seed ${chunk.seed}: by the track`);
        const placed = [...houses.map((h) => ({ what: 'house', box: houseBox(h) })), ...vendingMachines.map((m) => ({ what: 'machine', box: vendingBox(m) })), ...boxes(stones), ...boxes(shrines), ...greenhouses.map((g) => ({ what: 'greenhouse', box: greenhouseBox(g) })), ...farmThings.map((t) => ({ what: t.kind, box: thingBox(t) }))];
        const trees = chunk.middle.trees.map((t) => ({ what: 'tree', box: crown(t) }));
        placed.forEach((a, i) => {
          for (const b of [...placed.slice(i + 1), ...boxes(edges), ...trees]) {
            // A shrine's cedars reach over its gate's path, never its hall (world/shrine.test.ts).
            if (a.what === 'shrine-gate' && b.what === 'tree') continue;
            if (overlap(a.box, b.box)) problems.push(`${a.what} at ${chunk.start + a.box.x0}, ${a.box.lateral0} and ${b.what} at ${b.box.lateral0}, seed ${chunk.seed}`);
          }
        });
      }
      expect(problems).toEqual([]);
    });
  }

  it('faces every vending machine squarely to the road it stands by, a crossing’s to its own road, and puts them before houses, at street corners and by crossings', () => {
    const problems: string[] = [];
    const at = { crossing: 0, corner: 0, house: 0 };
    let crossings = 0;
    for (const part of PARTS.slice(0, 2)) {
      for (const chunk of chunksOf(part)) {
        const { parcels, vendingMachines } = chunk.middle;
        if (!parcels.some((p) => p.lot)) continue;
        // The roads a little past the chunk's ends too: a lot at one may lie along the next chunk's.
        const roads = landUseIn(chunk.seed, chunk.start - 20, chunk.start + chunk.length + 20).roads.map((r) => ({ ...r, x0: r.x0 - chunk.start, x1: r.x1 - chunk.start }));
        for (const m of vendingMachines) {
          const where = `machine at ${chunk.start + m.x}, ${m.lateral}, seed ${chunk.seed}`;
          const { halfX, halfLateral } = vendingExtent(m.rotation);
          const turned = Math.abs(Math.sin(m.rotation)) > 0.5;
          const back = turned ? halfX : halfLateral;
          const front = { x: m.x + Math.sin(m.rotation) * back, lateral: m.lateral - Math.cos(m.rotation) * back, halfWidth: turned ? halfLateral : halfX, rotation: m.rotation };
          // Its whole front along one road, no further off than a machine stands from its edge.
          const road = frontsRoad(roads, front, VILLAGE_VENDING_EDGE_M + 0.01, 0.01);
          const lot = parcels.find((p) => inside(vendingBox(m), p))?.lot;
          if (!road || !lot) {
            problems.push(`${where}: by no road`);
            continue;
          }
          const corner = lot.corner;
          if (corner?.crossing && lot.road === road.id && m.lateral < MIDDLE_BAND_MIN + 9) at.crossing++;
          else if (lot.road === road.id && !corner) at.house++;
          else if (corner) at.corner++;
        }
        // Each crossing whose road and front lane have lots at their corner, most with machines facing its road.
        for (const p of parcels) {
          if (!p.lot?.corner?.crossing || !ownsPoint(chunk, (p.x0 + p.x1) / 2)) continue;
          const lane = roads.find((r) => r.crossing !== null && Math.abs(p.lot?.corner?.x === '-x' ? r.x1 - p.x0 : r.x0 - p.x1) < EPS);
          if (!lane) problems.push(`lot ${p.id}, seed ${chunk.seed}: at no crossing`);
          crossings++;
        }
      }
    }
    expect(problems).toEqual([]);
    expect(at.house).toBeGreaterThan(50);
    expect(at.corner).toBeGreaterThan(50);
    expect(crossings).toBeGreaterThan(30);
    expect(at.crossing).toBeGreaterThan(0.7 * crossings);
  });

  it('puts each shed and stone by the road it faces, a stone where two roads meet, and few of either', () => {
    const problems: string[] = [];
    const count = { shed: 0, marker: 0 };
    let plots = 0;
    let chunks = 0;
    let withCorner = 0;
    for (const chunk of chunksOf(0)) {
      chunks++;
      const { roads, parcels, props } = chunk.middle;
      if (props.some((p) => p.lateral < 60)) withCorner++;
      for (const p of parcels) {
        if (p.kind !== 'verge') continue;
        plots++;
        const road = roads.find((r) => r.id === p.plot?.road);
        // Along its road, which may lie just past the chunk's end.
        if (road ? Math.abs(road.x0 - p.x1) > EPS || road.lateral0 > p.lateral0 + EPS || road.lateral1 < p.lateral1 - EPS : p.x1 < chunk.length - 1) problems.push(`plot ${p.id}, seed ${chunk.seed}: off its road`);
        expect(p.x1 - p.x0).toBeCloseTo(LANDUSE_VERGE.widthM, 6);
      }
      for (const p of props) {
        count[p.kind]++;
        const box = propBox(p);
        const where = `${p.kind} at ${chunk.start + p.x}, ${p.lateral}, seed ${chunk.seed}`;
        const near = (r: LandRoad, m: number): boolean => overlapsAny([r], box.x0 - m, box.x1 + m, box.lateral0 - m, box.lateral1 + m);
        const place = parcels.find((q) => inside(box, q));
        if (place?.plot ? p.rotation !== Math.PI / 2 || place.x1 - box.x1 > VERGE_INSET_M + EPS : p.kind === 'shed') problems.push(`${where}: off its road`);
        // Both roads of its junction, but for one past the chunk's end.
        const by = roads.filter((r) => near(r, 1.1)).length;
        if (p.kind === 'marker' && by < 2 && box.x1 + 1.1 < chunk.length && box.x0 > 1.1) problems.push(`${where}: at no junction`);
      }
    }
    expect(problems).toEqual([]);
    expect(PROP_KINDS.every((k) => count[k] > 100)).toBe(true);
    expect(plots).toBeGreaterThanOrEqual(count.shed);
    // Sparse: under one of each a chunk, and most of the line without one near it.
    expect(count.shed / chunks).toBeLessThan(0.8);
    expect(count.marker / chunks).toBeLessThan(0.8);
    expect(withCorner / chunks).toBeLessThan(0.6);
  });
});
