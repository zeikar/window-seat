import { FORECOURT, TREE_SHAPES, WOOD_CARDS } from '../config';
import { hash01 } from '../sim/random';
import type { Tree } from './forests';
import { landUseIn } from './landuse';
import type { Knoll } from './knoll';
import type { StationLook } from './stationLooks';
import { vehicleLook, vehicleSize, type VehicleLook } from './vehicles';

/*
 * What lies behind a station's fence (#195), between the railway's bank and the lane that runs along the
 * line: now and then a forecourt, a patch of swept ground with a bicycle shed, a round post box, a parked
 * car or a palm, and trees by the barer platforms. Pure, in world distances along the line.
 *
 * The land's cross tracks come through here (world/landuse.ts). The forecourt keeps to the widest stretch
 * between two of them, and is not laid where that is too short.
 */

export const YARD_THINGS = ['bike-shed', 'post-box', 'car', 'palm'] as const;
export type YardThingKind = (typeof YARD_THINGS)[number];

export interface YardThing {
  readonly kind: YardThingKind;
  /** Its middle along the line and its near side across it, its size (m), and a roll for its looks. */
  readonly x: number;
  readonly lateral: number;
  readonly length: number;
  readonly depth: number;
  readonly height: number;
  readonly roll: number;
  readonly car: VehicleLook | null;
}

export interface Forecourt {
  /** Its ground along the line, or null for none (a station with trees alone). */
  readonly ground: { readonly x0: number; readonly x1: number } | null;
  readonly things: readonly YardThing[];
  readonly trees: readonly Tree[];
}

const SALT = 0x5f20;
/** Between a thing and the next, and the yard's end or a track's edge (m). */
const GAP_M = 0.7;
/** The makes with trees behind them. */
const SHADED = new Set<StationLook['make']>(['bare', 'old', 'garden', 'shelter', 'wagon']);

const NONE: Forecourt = { ground: null, things: [], trees: [] };

/** What is behind station `k` (its segment's number), whose stop is at `stop` (world m), beside the rise there is behind it, if any. */
export function forecourt(seed: number, k: number, stop: number, look: StationLook, knoll: Knoll | null = null): Forecourt {
  const shaded = SHADED.has(look.make);
  if (!look.forecourt && !shaded) return NONE;
  const roll = (n: number): number => hash01(seed, k, SALT + n);
  const reach = FORECOURT.to + 4;
  const tracks = landUseIn(seed, stop - reach, stop + reach).roads.filter((r) => r.lateral0 < FORECOURT.outerM);
  const rise = knoll ? [knoll.side > 0 ? { x0: stop + knoll.from, x1: stop + knoll.to } : { x0: stop - knoll.to, x1: stop - knoll.from }] : [];
  const free = freeSpans(stop - reach, stop + reach, [...tracks, ...rise]);
  const [a, b] = look.side > 0 ? [stop + FORECOURT.from, stop + FORECOURT.to] : [stop - FORECOURT.to, stop - FORECOURT.from];
  let ground: Forecourt['ground'] = null;
  if (look.forecourt) {
    for (const [from, to] of free) {
      const [x0, x1] = [Math.max(from + GAP_M, a), Math.min(to - GAP_M, b)];
      if (x1 - x0 >= FORECOURT.leastM && x1 - x0 > (ground ? ground.x1 - ground.x0 : 0)) ground = { x0, x1 };
    }
  }
  const things = ground ? furnish(ground, look.side, roll) : [];
  const trees: Tree[] = [];
  if (shaded) {
    // Beyond the yard's ends, or anywhere where there is no yard.
    for (let i = 0; i < 4; i++) {
      const x = stop + look.side * [-11.5, -5.2, 7.4, 13.8][i]! + (roll(40 + i) - 0.5) * 2;
      const height = TREE_SHAPES.broadleaf.minHeight * (0.8 + 0.25 * roll(44 + i));
      const crown = height * TREE_SHAPES.broadleaf.crown;
      // Its crown over the railway's ground alone: off the bank, the tracks and the lane.
      const lateral = FORECOURT.innerM + crown + (FORECOURT.outerM - FORECOURT.innerM - 2 * crown) * roll(48 + i);
      const clear = free.some(([from, to]) => x - crown > from && x + crown < to) && !(ground && x > ground.x0 - 0.5 && x < ground.x1 + 0.5);
      if (roll(52 + i) < 0.7 && clear) trees.push({ kind: 'broadleaf', x, lateral, height, crown, rotation: roll(56 + i) * 2 * Math.PI });
    }
  }
  return { ground, things, trees };
}

/** The stretches from `x0` to `x1` no track crosses. */
function freeSpans(x0: number, x1: number, tracks: readonly { readonly x0: number; readonly x1: number }[]): [number, number][] {
  const out: [number, number][] = [];
  let from = x0;
  for (const t of [...tracks].sort((p, q) => p.x0 - q.x0)) {
    if (t.x1 <= x0 || t.x0 >= x1) continue;
    if (t.x0 > from) out.push([from, t.x0]);
    from = Math.max(from, t.x1);
  }
  if (from < x1) out.push([from, x1]);
  return out;
}

/** Things on the ground, one after another from its end nearer the stop, in an order the seed has, for as long as there is room. */
function furnish(ground: { readonly x0: number; readonly x1: number }, side: 1 | -1, roll: (n: number) => number): YardThing[] {
  const kinds = [...YARD_THINGS].map((kind, i) => ({ kind, at: roll(i), roll: roll(10 + i) })).sort((p, q) => p.at - q.at);
  const out: YardThing[] = [];
  let used = GAP_M / 2;
  for (const { kind, at, roll: own } of kinds) {
    // Not all of them everywhere.
    if (at > 0.8 && out.length > 0) continue;
    const car = kind === 'car' ? vehicleLook(own) : null;
    const size = car ? vehicleSize(car) : null;
    const { shed, postBox, palm, carM } = FORECOURT;
    const [low, high] = WOOD_CARDS.palm.heightM;
    const [length, depth, height, lateral] = size
      ? [size.length, size.width, size.height, carM]
      : kind === 'bike-shed'
        ? [shed.length, shed.depth, shed.height, shed.frontM]
        : kind === 'post-box'
          ? [postBox.length, postBox.depth, postBox.height, postBox.frontM]
          : [palm.length, palm.depth, low + (high - low) * own, palm.frontM];
    if (used + length + GAP_M / 2 > ground.x1 - ground.x0) continue;
    const from = used + length / 2;
    out.push({ kind, x: side > 0 ? ground.x0 + from : ground.x1 - from, lateral, length, depth, height, roll: own, car });
    used += length + GAP_M * (1 + own);
  }
  return out;
}
