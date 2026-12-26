import {
  GARDEN_ROW_M,
  HAMLET_OPENING_M,
  HEDGE_ACROSS,
  HEDGE_CARDS,
  HEDGE_FAR,
  HEDGE_JOIN,
  HOUSE_SHAPES,
  KITCHEN_GARDEN,
  YARD_CROPS,
  YARD_ROOM,
  YARD_THINGS,
  YARD_TREES,
} from '../config';
import { hash01 } from '../sim/random';
import type { HedgeCard, Tree, YardCrop } from './forests';
import type { FootprintSource } from './gauge';
import { hedgeLook, type HamletEdge } from './hamletEdges';
import { FRONT_ROTATION, lotBox, lotPoint, lotSize, lotSpan, type HamletLot } from './hamlets';
import { doorX } from './houseLooks';
import { landUseIn, lotCharacter, overlapsAny, type LandBox, type LandParcel } from './landuse';
import { propBox } from './props';
import { houseBox, lotContent, spotBox, vendingBox, type House, type VillageContent } from './villages';

/*
 * What a hamlet's lots have about their houses: the leaves of their hedges, a kitchen garden, and the
 * things of a yard. Pure functions of (seed, world position), no Three.js, from random streams of their
 * own, and all of it gives way to what stands there already, so nothing else of the world moves.
 *
 * - A hedge (world/hamletEdges.ts) has its leaves on painted cards that face the line, as the trees have:
 *   side by side where it runs along the line, one behind another where it runs across.
 * - A kitchen garden is a few rows along the line, as the garden's soil is drawn, a crop to a row, all of
 *   midsummer: low ones before the tall, so each is seen over the one before it. Not every garden has one.
 * - In a yard stand a kei truck or a van, a storage shed, a bicycle, a water butt, drying poles where the
 *   house has no washing out, a trained pine, clipped shrubs, and morning glory by the door: a few to a
 *   house, by its lot's hash, each in the first of its usual places that is free.
 *
 * All keep inside their lot, off its walls and hedges, its house, its trees and its entrance, and off each other.
 */

export const YARD_THING_KINDS = ['truck', 'van', 'shed', 'poles', 'bicycle', 'butt'] as const satisfies readonly (keyof typeof YARD_THINGS)[];
export type YardThingKind = (typeof YARD_THING_KINDS)[number];

export interface YardThing {
  kind: YardThingKind;
  /** Its middle, along the line and across it (m). */
  x: number;
  lateral: number;
  /** As House.rotation: at 0 its front, a long side, faces the line. A quarter turn. */
  rotation: number;
  /** Its paint and its small differences (0–1). */
  look: number;
}

/** What a chunk's yards hold. */
export interface YardContent {
  yardThings: YardThing[];
  /** Its hedges' leaves, its gardens' crops, and the pines and shrubs of its yards. */
  yardPlants: Tree[];
}

const SALT_THING = 0x13001;
const SALT_PLACE = 0x13041;
const SALT_TREES = 0x13081;
const SALT_GARDEN = 0x130c1;
const SALT_ROWS = 0x13101;
const SALT_CROP = 0x13141;
const SALT_LEAVES = 0x13201;

/** What a card is wide against the crown it is drawn with (render/vegetation/treeCards.ts). */
const CARD_WIDE = 2.12;
/** Half the depth a crop's row or a pot takes (m). */
const POT_HALF_M = 0.25;

const between = ([a, b]: readonly [number, number], r: number): number => a + (b - a) * r;
const clearOf = (taken: readonly LandBox[], b: LandBox, gap: number): boolean => !overlapsAny(taken, b.x0 - gap, b.x1 + gap, b.lateral0 - gap, b.lateral1 + gap);

/** The box round a thing in a yard, as it is turned. */
export function yardThingBox(t: YardThing): LandBox {
  const { length, width } = YARD_THINGS[t.kind];
  const turned = Math.abs(Math.sin(t.rotation)) > 0.5;
  const hx = (turned ? width : length) / 2;
  const hl = (turned ? length : width) / 2;
  return { x0: t.x - hx, x1: t.x + hx, lateral0: t.lateral - hl, lateral1: t.lateral + hl };
}

/** Half the ground a plant takes across the line: a tree's is as deep as it is wide, a row's and a hedge's are not. */
const depthOf = (t: Tree): number => (t.crop === 'glory' ? POT_HALF_M : t.crop ? KITCHEN_GARDEN.halfM : t.crown);

/** The box round a plant of a garden or a yard. */
export function yardPlantBox(t: Tree): LandBox {
  const half = t.crop ? (t.crown * CARD_WIDE) / 2 : t.crown;
  return { x0: t.x - half, x1: t.x + half, lateral0: t.lateral - depthOf(t), lateral1: t.lateral + depthOf(t) };
}

/** What stands on a lot's own ground, in its parcel's frame. */
export function lotYard(seed: number, p: LandParcel, lot: HamletLot, own: VillageContent): YardContent {
  const out: YardContent = { yardThings: [], yardPlants: [] };
  const taken: LandBox[] = [
    ...own.houses.flatMap((h) => aboutHouse(h)),
    ...own.vendingMachines.map(vendingBox),
    ...own.props.map(propBox),
    ...own.trees.map((t) => ({ x0: t.x - t.crown, x1: t.x + t.crown, lateral0: t.lateral - t.crown, lateral1: t.lateral + t.crown })),
    ...wayIn(p, lot, own),
  ];
  const house = own.houses[0];
  if (house && p.lateral0 < YARD_ROOM.farM) furnish(seed, p, lot, house, taken, out);
  if (p.lateral0 < KITCHEN_GARDEN.farM) plant(seed, p, lot, taken, out);
  return out;
}

/** A house, its porch, its washing, and the ground before its door. */
function aboutHouse(h: House): LandBox[] {
  const out = [houseBox(h)];
  if (h.look.porch) out.push(spotBox(h, h.look.porch));
  if (h.laundry) out.push(spotBox(h, h.laundry));
  const door = doorX(h.type, h.look.form, h.look.flip);
  if (door !== null) out.push(spotBox(h, { x: door, z: HOUSE_SHAPES[h.type].depth / 2 + 1, halfWidth: 1.1, halfDepth: 1 }));
  return out;
}

/** The way from a lot's entrance to its house, kept clear: on a lot without one, a few steps in. */
function wayIn(p: LandParcel, lot: HamletLot, own: VillageContent): LandBox[] {
  const across = lot.front === '-x' || lot.front === '+x';
  const u = across ? lot.entrance.lateral - p.lateral0 : lot.entrance.x - p.x0;
  const house = own.houses[0];
  const deep = house ? Math.max(lotSpan(p, lot.front, houseBox(house)).v0, HAMLET_OPENING_M) : HAMLET_OPENING_M;
  const half = HAMLET_OPENING_M / 2;
  return [lotBox(p, lot.front, u - half, u + half, 0, HAMLET_OPENING_M), lotBox(p, lot.front, u - 0.8, u + 0.8, 0, deep)];
}

type Place = readonly [turned: boolean, u: number, v: number];

/** The things and the trees about a house. */
function furnish(seed: number, p: LandParcel, lot: HamletLot, h: House, taken: LandBox[], out: YardContent): void {
  const r = (salt: number): number => hash01(seed, p.id, salt);
  const { width, depth } = lotSize(p, lot.front);
  const { gapM, edgeM } = YARD_ROOM;
  const at = lotSpan(p, lot.front, houseBox(h));
  const home = h.type !== 'storehouse';
  const across = lot.front === '-x' || lot.front === '+x';
  const door = across ? lot.entrance.lateral - p.lateral0 : lot.entrance.x - p.x0;
  const inside = (b: LandBox): boolean => b.x0 >= p.x0 + edgeM && b.x1 <= p.x1 - edgeM && b.lateral0 >= p.lateral0 + edgeM && b.lateral1 <= p.lateral1 - edgeM;
  const put = (kind: YardThingKind, k: number, places: readonly Place[]): boolean => {
    if (r(SALT_THING + k) >= YARD_THINGS[kind].share) return false;
    for (const [turned, u, v] of places) {
      const thing: YardThing = { kind, ...lotPoint(p, lot.front, u, v), rotation: FRONT_ROTATION[lot.front] + (turned ? Math.PI / 2 : 0), look: r(SALT_THING + 16 + k) };
      const box = yardThingBox(thing);
      if (!inside(box) || !clearOf(taken, box, gapM)) continue;
      out.yardThings.push(thing);
      taken.push(box);
      return true;
    }
    return false;
  };
  /** The two ends of something along the front, the hash's first. */
  const ends = (k: number, a: number, b: number): readonly number[] => (r(SALT_PLACE + k) < 0.5 ? [a, b] : [b, a]);
  const reach = gapM + 0.02;

  // A vehicle beside the house, its nose to the road, or drawn up across the front.
  const { length, width: wide } = YARD_THINGS.truck;
  const beside = ends(0, at.u0 - reach - wide / 2, at.u1 + reach + wide / 2);
  const front = edgeM + 0.05;
  const parked: Place[] = [];
  for (const back of [0.3, 1.8, 3.6, 5.6]) for (const u of beside) parked.push([true, u, front + back + length / 2]);
  for (const u of [door + 1.6 + length / 2, door - 1.6 - length / 2, ...ends(1, front + length / 2, width - front - length / 2)]) parked.push([false, u, front + wide / 2]);
  if (!put('truck', 0, parked) && home) put('van', 1, parked);

  // A storage shed by the lot's side or its back, its doors to the road.
  const shed = YARD_THINGS.shed;
  const sides = ends(2, front + shed.length / 2, width - front - shed.length / 2);
  const stored: Place[] = [];
  for (const v of [at.v0 + 1.2, at.v0 + 3.5, at.v1 + reach + shed.width / 2, depth - front - shed.width / 2, front + shed.width / 2]) for (const u of sides) stored.push([false, u, v]);
  put('shed', 2, stored);

  if (home) {
    // Drying poles, empty, where no washing hangs.
    if (!h.laundry) {
      const { width: deep, length: long } = YARD_THINGS.poles;
      const v = at.v0 - reach - deep / 2;
      const mid = (at.u0 + at.u1) / 2;
      const places: Place[] = ends(3, mid - 2.6, mid + 2.6).map((u) => [false, u, v]);
      for (const u of ends(3, at.u0 - reach - deep / 2 - 0.3, at.u1 + reach + deep / 2 + 0.3)) places.push([true, u, at.v0 + 2 + long / 2]);
      put('poles', 3, [...places, [false, mid, at.v1 + reach + deep / 2]]);
    }
    // A bicycle against the front of the house, or its end.
    const bike = YARD_THINGS.bicycle;
    const leant: Place[] = ends(4, at.u0 + 1.4, at.u1 - 1.4).map((u) => [false, u, at.v0 - reach - bike.width / 2]);
    for (const u of ends(4, at.u0 - reach - bike.width / 2, at.u1 + reach + bike.width / 2)) leant.push([true, u, at.v0 + 1.6]);
    put('bicycle', 4, leant);
  }
  // A butt under a corner's downpipe.
  const { length: round } = YARD_THINGS.butt;
  put('butt', 5, ends(5, at.u0 - reach - round / 2, at.u1 + reach + round / 2).flatMap((u): Place[] => [[false, u, at.v0 + 0.5], [false, u, at.v1 - 0.6]]));

  const tree = (t: Omit<Tree, 'x' | 'lateral' | 'rotation'>, u: number, v: number, k: number): boolean => {
    const grown: Tree = { ...t, ...lotPoint(p, lot.front, u, v), rotation: r(SALT_TREES + 40 + k) * Math.PI * 2 };
    const box = yardPlantBox(grown);
    if (!inside(box) || !clearOf(taken, box, gapM)) return false;
    out.yardPlants.push(grown);
    taken.push(box);
    return true;
  };
  if (home) {
    // Morning glory up its canes, in a pot beside the door.
    const own = doorX(h.type, h.look.form, h.look.flip);
    if (own !== null && r(SALT_TREES) < YARD_TREES.glory) {
      const { heightM, wide: slim } = YARD_CROPS.glory;
      const height = between(heightM, r(SALT_TREES + 1));
      const step = spotBox(h, { x: own, z: HOUSE_SHAPES[h.type].depth / 2, halfWidth: 1.25, halfDepth: 0 });
      const s = lotSpan(p, lot.front, step);
      const crop = { kind: 'bush', height, crown: (height * slim) / CARD_WIDE, crop: 'glory' } as const;
      let n = 0;
      for (const u of [0.5, 1.15, 1.8].flatMap((by) => ends(6, s.u0 - by, s.u1 + by))) if (tree(crop, u, at.v0 - reach - 0.35, n) && ++n > 1) break;
    }
    // A pine, trained and clipped for years, before the house or by its end.
    if (r(SALT_TREES + 2) < YARD_TREES.pine) {
      const height = between(YARD_TREES.pineM, r(SALT_TREES + 3));
      const crown = height * 0.42;
      const v = edgeM + crown + 0.05;
      const pine = { kind: 'cedar', height, crown, pine: r(SALT_TREES + 4) < 0.5 ? 1 : 4 } as const;
      [...ends(7, front + crown, width - front - crown), at.u0 - reach - crown, at.u1 + reach + crown].some((u) => tree(pine, u, v, 2) || tree(pine, u, v + 1.4, 2));
    }
    // Round shrubs, clipped, by the entrance and along the house.
    if (r(SALT_TREES + 5) < YARD_TREES.shrubs) {
      const count = 1 + Math.floor(r(SALT_TREES + 6) * YARD_TREES.most);
      for (let i = 0; i < count; i++) {
        const s = (k: number): number => r(SALT_TREES + 8 + i * 4 + k);
        const height = between(YARD_TREES.shrubM, s(0));
        const crown = height * 0.56;
        const spots = [door + (i % 2 ? -1 : 1) * (1.75 + crown), edgeM + crown + s(1) * (width - 2 * (edgeM + crown)), at.u0 + s(2) * (at.u1 - at.u0)];
        spots.some((u) => tree({ kind: 'bush', height, crown }, u, edgeM + crown + 0.05, 3 + i));
      }
    }
  }
}

/** The tall crops and the low ones, and how often each is grown. */
const TALL = ['corn', 'cucumber', 'cucumber', 'tomato', 'tomato', 'corn'] as const satisfies readonly YardCrop[];
const LOW = ['aubergine', 'taro', 'aubergine'] as const satisfies readonly YardCrop[];

/** A lot's kitchen garden, maybe: rows along the line on the garden's own (GARDEN_ROW_M), and a few sunflowers at its back. */
function plant(seed: number, p: LandParcel, lot: HamletLot, taken: LandBox[], out: YardContent): void {
  const r = (salt: number): number => hash01(seed, p.id, salt);
  const { share, rows, lengthM, edgeM, sunflowers } = KITCHEN_GARDEN;
  const g = lot.garden;
  if (r(SALT_GARDEN) >= share[lot.built ? 0 : 1]! * lotCharacter(seed, p.id).rows) return;
  const [least, most] = lengthM;
  const x0 = g.x0 + edgeM;
  const x1 = g.x1 - edgeM;
  if (x1 - x0 < least) return;
  const lines = Math.floor((g.lateral1 - g.lateral0) / GARDEN_ROW_M);
  const row = (k: number): number => g.lateral0 + (k + 0.5) * GARDEN_ROW_M;
  /** A row of one crop from `a` to `b`: as many plants' cards as fill it, each where there is room. */
  const sow = (crop: YardCrop, lateral: number, a: number, b: number, line: number): number => {
    const { wide, heightM } = YARD_CROPS[crop];
    const tall = between(heightM, r(SALT_ROWS + line));
    if (lateral - KITCHEN_GARDEN.halfM < p.lateral0 + edgeM - 0.1 || lateral + KITCHEN_GARDEN.halfM > p.lateral1 - edgeM + 0.1) return 0;
    const n = Math.max(1, Math.round((b - a) / (tall * wide * 0.95)));
    const step = (b - a) / n;
    let sown = 0;
    for (let i = 0; i < n; i++) {
      const height = tall * (0.93 + 0.12 * hash01(seed, p.id, SALT_CROP + line * 32 + i));
      const t: Tree = { kind: 'bush', x: a + (i + 0.5) * step, lateral, height, crown: step / CARD_WIDE, rotation: 0, crop, tone: r(SALT_ROWS + 16 + line) };
      if (!clearOf(taken, yardPlantBox(t), 0.05)) continue;
      out.yardPlants.push(t);
      sown++;
    }
    return sown;
  };
  // Its length and where along the garden it lies.
  const long = Math.min(x1 - x0, between([lot.built ? 5 : 7, most], r(SALT_GARDEN + 1)));
  const a = x0 + r(SALT_GARDEN + 2) * (x1 - x0 - long);
  const count = Math.round(between(rows, r(SALT_GARDEN + 3)));
  // The low rows before the tall, all from a little in on the side nearer the line; none under the garden's trees.
  const low = Math.floor(r(SALT_GARDEN + 4) * Math.min(count, 3));
  let line = Math.ceil((edgeM + KITCHEN_GARDEN.halfM - 0.1) / GARDEN_ROW_M - 0.5);
  line += Math.floor(r(SALT_GARDEN + 5) * Math.max(0, Math.min(lines - line - count - 2, 5)));
  for (let i = 0; i < count && line < lines; i++, line++) {
    const from: readonly YardCrop[] = i < low ? LOW : TALL;
    const crop = from[Math.floor(r(SALT_ROWS + 32 + i) * from.length)]!;
    // No two rows quite of a length.
    const short = i === 0 ? 0 : r(SALT_ROWS + 48 + i) * 0.3 * long;
    sow(crop, row(line), a, a + long - short, i);
    // A path between the tall ones.
    if (i >= low && r(SALT_ROWS + 64 + i) < 0.5) line++;
  }
  if (r(SALT_GARDEN + 6) < sunflowers) {
    const n = 2 + Math.floor(r(SALT_GARDEN + 7) * 3);
    const wide = YARD_CROPS.himawari.wide * YARD_CROPS.himawari.heightM[0] * n;
    const from = r(SALT_GARDEN + 8) < 0.5 ? x0 : x1 - wide;
    if (line < lines && wide <= x1 - x0) sow('himawari', row(line), from, from + wide, 8);
  }
}

/** The leaves of the hedges among `edges` (chunk-local) that belong to the chunk [0, length). */
export function hedgeLeaves(seed: number, edges: readonly HamletEdge[], length: number): Tree[] {
  const out: Tree[] = [];
  for (const e of edges) {
    if (e.kind !== 'hedge') continue;
    const look = hedgeLook(seed, e.lot);
    const along = e.axis === 'along';
    const { overlap, overM } = HEDGE_JOIN;
    const from = e.x0 - overM;
    const run = along ? e.x1 - e.x0 + 2 * overM : e.lateral1 - e.lateral0;
    const high = e.height * look.taller;
    const r = (i: number): number => hash01(seed, e.lot, SALT_LEAVES + e.run * 0x1000 + i);
    const put = (hedge: HedgeCard, x: number, lateral: number, wide: number, i: number): void => {
      if (x < 0 || x >= length) return;
      const { top } = HEDGE_CARDS[hedge];
      const height = (high / top) * (look.grown ? 0.9 + 0.2 * r(i) : 0.975 + 0.05 * r(i));
      out.push({ kind: look.dark ? 'cedar' : 'broadleaf', x, lateral, height, crown: wide / CARD_WIDE, rotation: 0, hedge, tone: look.tone });
    };
    const whole = look.grown ? 'grown' : 'trim';
    const end = look.grown ? 'grownEnd' : 'trimEnd';
    const pitch = Math.max(HEDGE_ACROSS.pitchM, e.lateral0 * HEDGE_ACROSS.perLateral);
    const own = high * HEDGE_CARDS[end].wide;
    const slim = Math.min(Math.max(own, pitch), own * HEDGE_FAR.across);
    if (along) {
      const wide = high * HEDGE_CARDS[whole].wide * Math.min(Math.max(e.lateral0 / HEDGE_FAR.fromM, 1), HEDGE_FAR.along);
      const n = Math.max(1, Math.round((run / wide - overlap) / (1 - overlap)));
      const each = run / (n * (1 - overlap) + overlap);
      // A short run is one end's leaves, spread as wide.
      if (each < 0.55 * wide) put(end, (e.x0 + e.x1) / 2, e.lateral0 + 0.2, run, 0);
      // Each a little before or behind the next, so that where they cover each other neither cuts the other.
      else for (let i = 0; i < n; i++) put(whole, from + each / 2 + i * each * (1 - overlap), e.lateral0 + 0.12 + 0.08 * (i % 2), each, i);
      continue;
    }
    const n = Math.max(1, Math.round((run - 0.3) / pitch));
    const x = (e.x0 + e.x1) / 2;
    for (let i = 0; i <= n; i++) put(end, x + (r(64 + i) - 0.5) * 0.12, e.lateral0 + 0.15 + ((run - 0.3) * i) / n, slim * (0.94 + 0.12 * r(128 + i)), i);
  }
  return out;
}

/** What the yards and gardens whose middles lie in [start, end) (world m) hold, chunk-local to `start`, with the leaves of its hedges among `edges`. */
export function generateYards(seed: number, start: number, end: number, edges: readonly HamletEdge[]): YardContent {
  const out: YardContent = { yardThings: [], yardPlants: hedgeLeaves(seed, edges, end - start) };
  const keep = <T extends { x: number }>(from: readonly T[], to: T[]): void => {
    for (const o of from) if (o.x >= start && o.x < end) to.push({ ...o, x: o.x - start });
  };
  for (const p of landUseIn(seed, start, end).parcels) {
    if (!p.lot) continue;
    const own = lotYard(seed, p, p.lot, lotContent(seed, p, p.lot));
    keep(own.yardThings, out.yardThings);
    keep(own.yardPlants, out.yardPlants);
  }
  return out;
}

/** The yards' footprints: each thing's box, and each plant's from the ground to its top; a hedge's leaves lie in its own (world/hamletEdges.ts). */
export const yardFootprints: FootprintSource = (chunk, out) => {
  for (const t of chunk.middle.yardThings) out.push({ source: 'middle.yardThings', kind: `yard-${t.kind}`, ...yardThingBox(t), bottom: 0, top: YARD_THINGS[t.kind].height });
};
export const yardPlantFootprints: FootprintSource = (chunk, out) => {
  for (const t of chunk.middle.yardPlants) out.push({ source: 'middle.yardPlants', kind: `yard-${t.hedge ?? t.crop ?? t.kind}`, ...yardPlantBox(t), bottom: 0, top: t.height });
};
