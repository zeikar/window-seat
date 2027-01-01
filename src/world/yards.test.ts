import { describe, expect, it } from 'vitest';
import { CHUNK_LENGTH, HEDGE_CARDS, KITCHEN_GARDEN, YARD_ROOM, YARD_THINGS } from '../config';
import { type Tree, treeDepth } from './forests';
import { FLOWERS, LOW, standsIn } from './gardens';
import { generateChunk, type ChunkDescription } from './generate';
import { generateHamletEdges, hedgeLook } from './hamletEdges';
import { landUseIn, overlapsAny, type LandBox } from './landuse';
import { propBox } from './props';
import { houseBox, lotContent, spotBox, vendingBox } from './villages';
import { generateYards, lotYard, wallGrass, YARD_THING_KINDS, yardPlantBox, yardThingBox } from './yards';

/*
 * What stands in a hamlet's yards (#222): nothing in a house, a road, a wall, a hedge or another thing, over
 * what chunks really hold.
 */

const EPS = 1e-6;
/** 200 seeds in eight parts, each its own test, and the chunks each is swept over. */
const PARTS = [0, 1, 2, 3, 4, 5, 6, 7] as const;
const SEEDS_PER_PART = 25;
const CHUNKS = 32;

/** Each chunk with the one before it and the one after. */
function* chunksOf(part: number): Generator<readonly [ChunkDescription, ChunkDescription, ChunkDescription]> {
  for (let i = 0; i < SEEDS_PER_PART; i++) {
    const n = part * SEEDS_PER_PART + i;
    const from = n * 7 - 60;
    const at = (k: number): ChunkDescription => generateChunk((Math.imul(n + 1, 0x9e3779b1) >>> 0) % 0xffffffff, k);
    let [before, here] = [at(from - 1), at(from)];
    for (let k = from; k < from + CHUNKS; k++) {
      const after = at(k + 1);
      yield [before, here, after];
      [before, here] = [here, after];
    }
  }
}

const inside = (a: LandBox, b: LandBox): boolean => a.x0 >= b.x0 - EPS && a.x1 <= b.x1 + EPS && a.lateral0 >= b.lateral0 - EPS && a.lateral1 <= b.lateral1 + EPS;
const overlap = (a: LandBox, b: LandBox): boolean => overlapsAny([a], b.x0 + EPS, b.x1 - EPS, b.lateral0 + EPS, b.lateral1 - EPS);
const shift = (b: LandBox, by: number): LandBox => ({ ...b, x0: b.x0 + by, x1: b.x1 + by });
const treeBox = (t: Tree): LandBox => ({ x0: t.x - t.crown, x1: t.x + t.crown, lateral0: t.lateral - treeDepth(t), lateral1: t.lateral + treeDepth(t) });

describe('the yards of a hamlet (#222)', () => {
  it.each(PARTS)('stand on their own lots, clear of everything there, over many seeds (part %i)', (part) => {
    let things = 0;
    let plants = 0;
    for (const near of chunksOf(part)) {
      const chunk = near[1];
      const { seed, start, length, middle } = chunk;
      const own = [
        ...middle.yardThings.map((t) => ({ what: t.kind as string, box: yardThingBox(t) })),
        ...middle.yardPlants.filter((t) => !t.hedge && t.crop !== 'tuft').map((t) => ({ what: `plant ${t.crop ?? t.kind}`, box: yardPlantBox(t) })),
      ];
      if (own.length === 0) continue;
      things += middle.yardThings.length;
      plants += own.length - middle.yardThings.length;
      const about = landUseIn(seed, start - 60, start + length + 60);
      // What stands just over the chunk's edge counts too.
      const others = near.flatMap(({ middle: m }, i) => {
        const by = (i - 1) * CHUNK_LENGTH;
        return [
          ...m.houses.flatMap((h) => [
            { what: 'house', box: houseBox(h) },
            ...(h.look.porch ? [{ what: 'porch', box: spotBox(h, h.look.porch) }] : []),
            ...(h.laundry ? [{ what: 'washing', box: spotBox(h, h.laundry) }] : []),
          ]),
          ...m.vendingMachines.map((v) => ({ what: 'machine', box: vendingBox(v) })),
          ...m.trees.map((t) => ({ what: 'tree', box: treeBox(t) })),
          ...m.props.map((p) => ({ what: 'prop', box: propBox(p) })),
          ...m.hamletEdges.map((e) => ({ what: e.kind, box: e })),
        ].map((o) => ({ ...o, box: shift(o.box, by) }));
      });
      const beyond = near.flatMap(({ middle: m }, i) => (i === 1 ? [] : [...m.yardThings.map(yardThingBox), ...m.yardPlants.filter((t) => !t.hedge && t.crop !== 'tuft').map(yardPlantBox)].map((b) => shift(b, (i - 1) * CHUNK_LENGTH))));
      own.forEach(({ what, box }, i) => {
        const at = `seed ${seed} chunk ${chunk.index}: ${what} at ${((box.x0 + box.x1) / 2).toFixed(1)}, ${((box.lateral0 + box.lateral1) / 2).toFixed(1)}`;
        const world = shift(box, start);
        const parcel = about.parcels.find((p) => p.lot && inside(world, p));
        expect(parcel, `${at} on no lot`).toBeDefined();
        for (const road of about.roads) expect(overlap(world, road), `${at} on a road`).toBe(false);
        for (const o of others) if (overlap(box, o.box)) expect.fail(`${at} in a ${o.what}`);
        for (const o of own.slice(i + 1)) if (overlap(box, o.box)) expect.fail(`${at} in ${o.what}`);
        for (const b of beyond) if (overlap(box, b)) expect.fail(`${at} in one of the next chunk’s`);
      });
    }
    expect(things).toBeGreaterThan(150);
    expect(plants).toBeGreaterThan(500);
  });

  it('have something in most lots that face the window, not the same in each, and some have nothing', () => {
    let lots = 0;
    let bare = 0;
    const kinds = new Map<string, number>();
    for (let seed = 1; seed <= 40; seed++) {
      for (const p of landUseIn(seed * 7919, 0, 6000).parcels) {
        if (!p.lot || p.lateral0 > YARD_ROOM.farM) continue;
        const yard = lotYard(seed * 7919, p, p.lot, lotContent(seed * 7919, p, p.lot));
        lots++;
        const has = new Set([...yard.yardThings.map((t) => t.kind as string), ...yard.yardPlants.map((t) => t.crop ?? t.kind)]);
        if (has.size === 0) bare++;
        for (const k of has) kinds.set(k, (kinds.get(k) ?? 0) + 1);
        // One of each thing at the most, and never two vehicles.
        expect(new Set(yard.yardThings.map((t) => t.kind)).size).toBe(yard.yardThings.length);
        expect(yard.yardThings.filter((t) => t.kind === 'truck' || t.kind === 'van').length).toBeLessThanOrEqual(1);
      }
    }
    expect(lots).toBeGreaterThan(300);
    expect(bare / lots).toBeGreaterThan(0.04);
    expect(bare / lots).toBeLessThan(0.35);
    for (const k of [...YARD_THING_KINDS, 'corn', 'cucumber', 'tomato', 'aubergine', 'taro', 'greens', 'imo', 'negi', 'himawari', 'ajisai', 'hana', 'potted', 'glory', 'cedar', 'bush']) {
      const share = (kinds.get(k) ?? 0) / lots;
      expect(share, k).toBeGreaterThan(0.02);
      expect(share, k).toBeLessThan(0.5);
    }
  });

  it('are the same whatever stretch is asked for, each thing in one chunk only', () => {
    for (const seed of [7, 11, 42]) {
      const whole = (['yardThings', 'yardPlants'] as const).map((k) => {
        const { [k]: found } = generateYards(seed, 9000, 9000 + CHUNK_LENGTH * 4, []);
        return found.map((t) => `${(t.x + 9000).toFixed(3)} ${t.lateral.toFixed(3)}`).sort();
      });
      const parts = (['yardThings', 'yardPlants'] as const).map((k) => [0, 1, 2, 3].flatMap((i) => {
        const start = 9000 + i * CHUNK_LENGTH;
        return generateYards(seed, start, start + CHUNK_LENGTH, [])[k].map((t) => `${(t.x + start).toFixed(3)} ${t.lateral.toFixed(3)}`);
      }).sort());
      expect(parts).toEqual(whole);
    }
  });

  it('have their crops in the beds of their garden, each bed of one crop, the low before the tall, and its flowers in the bed by the wall', () => {
    const low = new Set<string>(LOW);
    const flowers = new Set<string>(FLOWERS);
    let gardens = 0;
    let shaded = 0;
    for (let seed = 1; seed <= 12; seed++) {
      for (const p of landUseIn(seed, 0, 6000).parcels) {
        if (!p.lot || p.lateral0 > KITCHEN_GARDEN.farM) continue;
        const { yardPlants, yardGround } = lotYard(seed, p, p.lot, lotContent(seed, p, p.lot));
        const beds = yardGround.filter((g) => g.kind === 'bed');
        const crops = yardPlants.filter((t) => t.crop && t.crop !== 'glory' && t.crop !== 'potted');
        if (crops.length > 0) gardens++;
        // Where a tree leaves no room for a bed's plants, its ground is green instead of bare.
        for (const b of beds) {
          if (b.crop && !crops.some((t) => t.x > b.x0 && t.x < b.x1 && t.lateral > b.lateral0 && t.lateral < b.lateral1)) expect(standsIn(b), `bed at ${b.x0}, ${b.lateral0}`).toBe(false);
          if (b.painted) shaded++;
        }
        for (const t of crops) {
          const bed = beds.find((b) => t.x > b.x0 && t.x < b.x1 && t.lateral > b.lateral0 && t.lateral < b.lateral1);
          expect(bed, `${t.crop} at ${t.x}, ${t.lateral}`).toBeDefined();
          expect(bed!.crop).toBe(flowers.has(t.crop!) ? null : t.crop);
          for (const u of crops) if (low.has(t.crop!) && !low.has(u.crop!) && !flowers.has(u.crop!)) expect(t.lateral).toBeLessThan(u.lateral);
        }
      }
    }
    expect(gardens).toBeGreaterThan(50);
    expect(shaded).toBeGreaterThan(5);
  });

  it('have a worn way from the gate to the door of every house near the line, over its own yard (#350)', () => {
    let ways = 0;
    let stones = 0;
    for (const seed of [7, 11, 42, 77007]) {
      for (const p of landUseIn(seed, 0, 12000).parcels) {
        if (!p.lot?.yard || p.lateral0 > YARD_ROOM.farM) continue;
        const own = lotContent(seed, p, p.lot);
        const house = own.houses[0];
        if (!house) continue;
        const way = lotYard(seed, p, p.lot, own).yardGround.find((g) => g.kind === 'way');
        if (!way) continue;
        ways++;
        if (way.stones) stones++;
        expect([way.x0, way.lateral0]).toEqual([p.lot.entrance.x, p.lot.entrance.lateral]);
        // It ends at the house.
        const box = houseBox(house);
        expect(way.x1).toBeGreaterThan(box.x0 - 1);
        expect(way.x1).toBeLessThan(box.x1 + 1);
        expect(way.lateral1).toBeGreaterThan(box.lateral0 - 1);
        expect(way.lateral1).toBeLessThan(box.lateral1 + 1);
      }
    }
    expect(ways).toBeGreaterThan(60);
    expect(stones / ways).toBeGreaterThan(0.25);
    expect(stones / ways).toBeLessThan(0.65);
  });

  it('have grass along the feet of the walls on the side the train sees, on the wall’s own strip, and not along all of it (#350)', () => {
    let tufts = 0;
    let bare = 0;
    for (const seed of [7, 11, 77007]) {
      const edges = generateHamletEdges(seed, 0, 6000);
      const walls = edges.filter((e) => e.kind === 'wall' && e.axis === 'along');
      const grass = wallGrass(seed, edges, 6000);
      for (const t of grass) {
        const box = yardPlantBox(t);
        expect(walls.some((e) => box.x0 > e.x0 - 0.05 && box.x1 < e.x1 + 0.05 && t.lateral >= e.lateral0 && t.lateral < e.lateral0 + 0.1), `tuft at ${t.x}, ${t.lateral}`).toBe(true);
      }
      tufts += grass.length;
      for (const e of walls) if (e.x1 - e.x0 > 8 && !grass.some((t) => t.x > e.x0 && t.x < e.x1)) bare++;
    }
    expect(tufts).toBeGreaterThan(100);
    expect(bare).toBeGreaterThan(5);
  });
});

describe('the leaves of a hedge (#222)', () => {
  it('cover each hedge from end to end and stand on its own strip, the same from both chunks of one that crosses', () => {
    let along = 0;
    let across = 0;
    for (const seed of [3, 7, 11, 42]) {
      for (let k = 0; k < 40; k++) {
        const start = k * CHUNK_LENGTH;
        // From a little before to a little after, so that every hedge met is whole.
        const edges = generateHamletEdges(seed, start - 100, start + CHUNK_LENGTH + 100).filter((e) => e.kind === 'hedge');
        const leaves = generateYards(seed, start - 100, start + CHUNK_LENGTH + 100, edges).yardPlants.filter((t) => t.hedge);
        for (const t of leaves) {
          const e = edges.find((h) => t.x > h.x0 - EPS && t.x < h.x1 + EPS && t.lateral > h.lateral0 && t.lateral < h.lateral1);
          expect(e, `seed ${seed}: leaves at ${start - 100 + t.x}, ${t.lateral}`).toBeDefined();
          // As tall as the hedge, leaves standing out of it a little.
          const high = e!.height * hedgeLook(seed, e!.lot).taller;
          expect(t.height * HEDGE_CARDS[t.hedge!].top).toBeGreaterThan(high * 0.88);
          expect(t.height * HEDGE_CARDS[t.hedge!].top).toBeLessThan(high * 1.12);
        }
        for (const e of edges) {
          if (e.x0 < 0 || e.x1 > CHUNK_LENGTH + 200) continue;
          const own = leaves.filter((t) => t.x > e.x0 - EPS && t.x < e.x1 + EPS && t.lateral > e.lateral0 && t.lateral < e.lateral1);
          expect(own.length).toBeGreaterThan(0);
          if (e.axis === 'along') {
            // Half a card's width past its middle, and no gap between two.
            const spans = own.map((t) => [t.x - t.crown * 1.06, t.x + t.crown * 1.06] as const).sort((a, b) => a[0] - b[0]);
            let to = e.x0 + 0.02;
            for (const [a, b] of spans) {
              expect(a).toBeLessThanOrEqual(to);
              to = Math.max(to, b);
            }
            expect(to).toBeGreaterThan(e.x1 - 0.02);
            along++;
          } else {
            const at = own.map((t) => t.lateral);
            expect(Math.min(...at)).toBeLessThan(e.lateral0 + 0.3);
            expect(Math.max(...at)).toBeGreaterThan(e.lateral1 - 0.3);
            across++;
          }
        }
      }
    }
    expect(along).toBeGreaterThan(100);
    expect(across).toBeGreaterThan(100);
  });

  it('are clipped on some lots and let go on others, the let go taller', () => {
    const looks = Array.from({ length: 400 }, (_, i) => hedgeLook(11, i));
    const grown = looks.filter((l) => l.grown);
    expect(grown.length).toBeGreaterThan(80);
    expect(grown.length).toBeLessThan(200);
    for (const l of looks) l.grown ? expect(l.taller).toBeGreaterThan(1.15) : expect(l.taller).toBe(1);
  });
});

it('a yard’s thing takes the ground its shape does, turned or not', () => {
  for (const kind of YARD_THING_KINDS) {
    const { length, width } = YARD_THINGS[kind];
    const thing = { kind, x: 5, lateral: 40, look: 0 };
    expect(yardThingBox({ ...thing, rotation: 0 })).toEqual({ x0: 5 - length / 2, x1: 5 + length / 2, lateral0: 40 - width / 2, lateral1: 40 + width / 2 });
    const turned = yardThingBox({ ...thing, rotation: Math.PI / 2 });
    expect(turned.x1 - turned.x0).toBeCloseTo(width, 9);
    expect(turned.lateral1 - turned.lateral0).toBeCloseTo(length, 9);
  }
});
