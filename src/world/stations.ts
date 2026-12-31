import {
  BLOCK,
  FACING,
  FORECOURT,
  GREAT_TREE,
  HUT,
  KNOLL,
  KNOLL_GATE,
  LOOP_TRACK_SPACING_M,
  MAKE_LAMP_POSTS,
  PLATFORM_BACK_LATERAL_M,
  PLATFORM_COPING_M,
  PLATFORM_EDGE_LATERAL_M,
  PLATFORM_HEIGHT_M,
  PLATFORM_KERB_WIDTH_M,
  PLATFORM_LENGTH_MAX_M,
  PLATFORM_SLAB_M,
  PLATFORM_TACTILE_M,
  SHELTER,
  STATION_BACKS,
  STATION_BENCH_DEPTH_M,
  STATION_BENCH_HEIGHT_M,
  STATION_BENCH_LATERAL_M,
  STATION_BENCH_LENGTH_M,
  STATION_BENCH_OFFSET_M,
  STATION_BENCH_SEAT_M,
  STATION_BIN_DEPTH_M,
  STATION_BIN_HEIGHT_M,
  STATION_BIN_LATERAL_M,
  STATION_BIN_OFFSET_M,
  STATION_BIN_WIDTH_M,
  STATION_BOARD_BOTTOM_M,
  STATION_BOARD_HEIGHT_M,
  STATION_BOARD_LATERAL_M,
  STATION_BOARD_OFFSET_M,
  STATION_BOARD_POST_RADIUS_M,
  STATION_BOARD_SPACING_M,
  STATION_BOARD_THICKNESS_M,
  STATION_BOARD_WIDTH_M,
  STATION_CAT,
  STATION_EXIT_OFFSET_M,
  STATION_EXIT_WIDTH_M,
  STATION_HOUSE,
  STATION_LAMP_DROP_M,
  STATION_LAMP_HEIGHT_M,
  STATION_LAMP_LATERAL_M,
  STATION_LAMP_LENGTH_M,
  STATION_LAMP_POST_HEIGHT_M,
  STATION_LAMP_POST_LATERAL_M,
  STATION_LAMP_POST_OFFSET_M,
  STATION_LAMP_POST_RADIUS_M,
  STATION_LAMP_POST_REACH_M,
  STATION_LAMP_WIDTH_M,
  STATION_NOTICE_DEPTH_M,
  STATION_NOTICE_HEIGHT_M,
  STATION_NOTICE_LATERAL_M,
  STATION_NOTICE_OFFSET_M,
  STATION_NOTICE_WIDTH_M,
  STATION_PILLAR_LATERAL_M,
  STATION_PILLAR_OFFSET_M,
  STATION_PILLAR_RADIUS_M,
  STATION_PILLAR_SPACING_M,
  STATION_PILLARS,
  STATION_PIPE_RADIUS_M,
  STATION_PLANTER_DEPTH_M,
  STATION_PLANTER_HEIGHT_M,
  STATION_PLANTER_BEHIND_BOARD_M,
  STATION_PLANTER_LATERAL_M,
  STATION_PLANTER_LENGTH_M,
  STATION_PLANTER_OFFSET_M,
  STATION_POTS,
  STATION_POTS_ROW,
  STATION_PROP_MARGIN_M,
  STATION_RAFTER_DEPTH_M,
  STATION_RAILING_HEIGHT_M,
  STATION_RAILING_LATERAL_M,
  STATION_RAILING_SIZE_M,
  STATION_ROOF_BACK_HEIGHT_M,
  STATION_ROOF_FRONT_HEIGHT_M,
  STATION_ROOF_FRONT_LATERAL_M,
  STATION_ROOF_OVERHANG_M,
  STATION_ROOF_THICKNESS_M,
  STATION_SHEET_THICKNESS_M,
  STATION_WEED_HEIGHT_M,
  STATION_WEED_SHARE,
  STATION_WEED_WIDTH_M,
  VENDING_DEPTH_M,
  VENDING_HEIGHT_M,
  VENDING_LATERAL_M,
  VENDING_OFFSET_M,
  VENDING_WIDTH_M,
  WAGON,
  WOOD_CARDS,
} from '../config';
import { hash01 } from '../sim/random';
import { forecourt } from './forecourt';
import type { Tree } from './forests';
import { clumpTree, greatTree, type GreatTree, type TreeLimb } from './greatTree';
import type { FootprintSource } from './gauge';
import { knollOf, knollTrees, onKnoll, type Knoll } from './knoll';
import { featuresIn, ownsPoint, toChunkFeature, type ChunkFeature } from './line';
import { stationLook, treeBuild, type StationLook, type StationMake } from './stationLooks';
import { memoBySegment } from './memo';
import { stationName, type StationName } from './stationNames';
import type { VehicleLook } from './vehicles';

/*
 * Station props (PLAN §6 "Stations"): what stands on each station's platform, as plain boxes in
 * a chunk's frame. Pure; no Three.js. render/stations.ts draws them.
 *
 * A station's platform runs from its feature's `start` to `end` on the window side, its top just
 * below the carriage floor. Over the platform's middle, round the stop point, a roof falls
 * towards the back, held up by a row of pillars at the back; name boards face the track, one in
 * the window's wide pane at the stop and more every STATION_BOARD_SPACING_M along the platform,
 * so one passes as the train comes in; a bench, a vending machine with its bottle bin, a notice
 * board and a planter stand at the back, in the window at the stop; light fittings hang under the
 * roof and a lamp post stands either side beyond it; and a railing runs along the platform's back
 * edge, open at the exit, which a line of tactile guide blocks leads to (config.ts, "Stations").
 * Weeds grow in some of the slabs' joints along the back.
 *
 * Where a station's doors open on the left (world/line.ts, `doors`), its own platform is behind the
 * rider and is not made: the window looks across the passing loop (world/loop.ts) at the platform on
 * its far side. That one is the same platform further out (`across`), a barer one: boards, a waiting
 * hut on either side of the main board, a vending machine, benches, planters and lamp posts, open to
 * the sky (config.ts, `FACING` and `HUT`).
 *
 * That is a station of the makes `roof` and `hut` (world/stationLooks.ts). The others (#195) have the same
 * platform, board and exit, and in place of the roof or the hut a small shelter, a station house behind the
 * platform, an old goods wagon, a shelter of concrete, or nothing but the sky; along the back a railing,
 * pickets, a hedge or a bed of flowers in brick; and, behind some, a forecourt (world/forecourt.ts). Every
 * prop carries its station's look, which says how it is drawn. A look's `side` lays a station out in mirror image.
 *
 * A station across a chunk edge is in both chunks. The platform, the roof and the railing are
 * clipped to each chunk's [0, length); a single object (a pillar, a board, the bench, the guide
 * path) belongs to the one chunk that owns its middle (world/line.ts, `ownsPoint`), and its
 * box may run a little past that chunk's edge.
 */

export const STATION_PROP_KINDS = [
  'platform',
  'roof',
  'pillar',
  'board',
  'bench',
  'vending',
  'railing',
  'guide',
  'downpipe',
  'lamp',
  'lamp-post',
  'notice',
  'planter',
  'bin',
  'weeds',
  'hut',
  'house',
  'wagon',
  'block',
  'cat',
  'yard',
  'bike-shed',
  'post-box',
  'car',
  'tree',
  'boughs',
  'pots',
  'knoll',
] as const;
export type StationPropKind = (typeof STATION_PROP_KINDS)[number];

interface StationPropBase {
  /** The station's feature id (world/line.ts) and its station number (its segment). */
  station: number;
  segment: number;
  /** The station's stop point, chunk-local (m): the platform's middle, maybe outside the chunk. */
  stopX: number;
  /** How far out its platform's own track lies from the main line (m): 0, or a passing loop's spacing. */
  across: number;
  /** What its station looks like. */
  style: StationLook;
  /** Where a stair up a rise leaves its platform's back (world/knoll.ts), from the stop along the line (m), or null. */
  stair: number | null;
  /**
   * The prop's box: along the line, chunk-local (m), x0 < x1; lateral, window side positive
   * (m); heights above the ground datum (m). Its footprint is exactly this box.
   */
  x0: number;
  x1: number;
  lateral0: number;
  lateral1: number;
  bottom: number;
  top: number;
}

/** A name board, its panel facing the track: the station's name, and its neighbours' either side. */
export interface StationBoardProp extends StationPropBase {
  kind: 'board';
  /** This station's name: `stationName(seed, segment)`. */
  name: StationName;
  /** The previous station's name (back along the line, −x) and the next one's (+x). */
  previous: StationName;
  next: StationName;
}

/** A light fitting under a roof: how high the rods it hangs on reach (m above the ground datum). */
export interface StationLampProp extends StationPropBase {
  kind: 'lamp';
  hungFrom: number;
}

/** The paints a hut's roof may have. */
export const HUT_ROOFS = ['brown', 'green', 'blue'] as const;
/** A waiting hut's looks, from its station's hash. */
export interface HutLook {
  readonly roof: (typeof HUT_ROOFS)[number];
  /** Whether the half of its front away from the board is boarded, with a window; it is open to the track, or else all of it is. */
  readonly halfOpen: boolean;
  /** Which side of the board it stands on, along the line: towards the next station (1) or the previous one (−1). */
  readonly side: 1 | -1;
}

/** The waiting hut on the platform across a loop. */
export interface StationHutProp extends StationPropBase {
  kind: 'hut';
  look: HutLook;
}

/** A car parked on the forecourt, along the line; towards +x, or the other way. */
export interface StationCarProp extends StationPropBase {
  kind: 'car';
  car: VehicleLook;
  heading: 1 | -1;
}

/** A great old tree (world/greatTree.ts): its bed, trunk and roots, or the boughs above them, by the limbs they are drawn from. */
export interface StationTreeProp extends StationPropBase {
  kind: 'tree' | 'boughs';
  limbs: readonly TreeLimb[];
  /** Whether its trunk has a hollow, and which way along the line that is turned; 0 for none. */
  hollow: 1 | -1 | 0;
}

/** The rise behind a great tree, with its stair (world/knoll.ts). */
export interface StationKnollProp extends StationPropBase {
  kind: 'knoll';
  knoll: Knoll;
}

export interface StationPlainProp extends StationPropBase {
  kind: Exclude<StationPropKind, 'board' | 'lamp' | 'hut' | 'car' | 'tree' | 'boughs' | 'knoll'>;
}

export type StationProp = StationBoardProp | StationLampProp | StationHutProp | StationCarProp | StationTreeProp | StationKnollProp | StationPlainProp;

/** Most props of each kind one chunk can hold (a chunk holds at most one station). */
export const MAX_STATION_PROPS: Readonly<Record<StationPropKind, number>> = {
  platform: 1,
  roof: 1,
  pillar: STATION_PILLARS,
  board: 5,
  bench: 1,
  vending: 1,
  // Either side of the exit, and past what stands in its line.
  railing: 3,
  guide: 1,
  downpipe: Math.ceil(STATION_PILLARS / 2),
  lamp: STATION_PILLARS,
  'lamp-post': FACING.lampPostsAt.length,
  notice: 1,
  planter: 1,
  bin: 1,
  // A tuft at every joint of the longest platform, at most.
  weeds: Math.ceil(PLATFORM_LENGTH_MAX_M / PLATFORM_SLAB_M) + 1,
  hut: 1,
  house: 1,
  wagon: 1,
  block: 1,
  cat: 1,
  yard: 1,
  'bike-shed': 1,
  'post-box': 1,
  car: 1,
  tree: 1,
  boughs: 1,
  pots: 1,
  knoll: 1,
};

/** No other tree stands this near a great one along the line (m). */
const CLEAR_OF_GREAT_M = 6;
const WEED_SALT = 0x7eed;
const HUT_SALT = 0x7a11;

/** The looks of the waiting hut of segment `k`'s station, wherever it has one. Pure. */
export function hutLook(seed: number, k: number): HutLook {
  return {
    roof: HUT_ROOFS[Math.floor(hash01(seed, k, HUT_SALT) * HUT_ROOFS.length)]!,
    halfOpen: hash01(seed, k, HUT_SALT + 1) < HUT.halfOpen,
    side: hash01(seed, k, HUT_SALT + 2) < 0.5 ? -1 : 1,
  };
}

/** Offsets from the stop point of the light fittings' middles: in every other bay between the rafters. */
export function lampOffsets(): number[] {
  return pillarOffsets()
    .slice(0, -1)
    .map((offset) => offset + STATION_PILLAR_SPACING_M / 4);
}

/** Offsets from the stop point of each pillar's middle (m). */
export function pillarOffsets(): number[] {
  const out: number[] = [];
  for (let i = 0; i < STATION_PILLARS; i++) {
    out.push(STATION_PILLAR_OFFSET_M + (i - (STATION_PILLARS - 1) / 2) * STATION_PILLAR_SPACING_M);
  }
  return out;
}

/** The roof's extent along the line, from the stop point (m), of a station laid out this way round: past the end pillars by the overhang. */
export function roofSpan(side: 1 | -1 = 1): { from: number; to: number } {
  const offsets = pillarOffsets();
  const from = (offsets[0] ?? 0) - STATION_ROOF_OVERHANG_M;
  const to = (offsets[offsets.length - 1] ?? 0) + STATION_ROOF_OVERHANG_M;
  return side > 0 ? { from, to } : { from: -to, to: -from };
}

/** The height of the roof's top at a lateral distance (m): it falls linearly from front to back. */
export function roofTopAt(lateral: number): number {
  const t = (lateral - STATION_ROOF_FRONT_LATERAL_M) / (PLATFORM_BACK_LATERAL_M - STATION_ROOF_FRONT_LATERAL_M);
  return STATION_ROOF_FRONT_HEIGHT_M + (STATION_ROOF_BACK_HEIGHT_M - STATION_ROOF_FRONT_HEIGHT_M) * t;
}

/**
 * Offsets from the stop point of the middles of the boards a platform `half` long either side of
 * its stop holds: the main board, then every STATION_BOARD_SPACING_M either way while the board
 * stays STATION_PROP_MARGIN_M inside the platform's ends.
 */
export function boardOffsets(half: number): number[] {
  const out: number[] = [];
  const reach = half - STATION_PROP_MARGIN_M - STATION_BOARD_WIDTH_M / 2;
  for (let k = -2; k <= 2; k++) {
    const offset = STATION_BOARD_OFFSET_M + k * STATION_BOARD_SPACING_M;
    if (Math.abs(offset) <= reach) out.push(offset);
  }
  return out;
}

type Station = Extract<ChunkFeature, { kind: 'station' }>;

/** A station being laid out in one chunk: the station's own fields, and how to put a thing on its platform. */
interface Site {
  readonly seed: number;
  readonly f: Station;
  readonly start: number;
  readonly length: number;
  readonly out: StationProp[];
  readonly look: StationLook;
  readonly base: Pick<StationPropBase, 'station' | 'segment' | 'stopX' | 'across' | 'style' | 'stair'>;
  /** The rise behind its great tree, if there is one. */
  readonly knoll: Knoll | null;
}

type PlainKind = StationPlainProp['kind'];

/**
 * The box of a thing on the platform (or `raise` above it), its middle `offset` from the stop
 * (mirrored where the station is laid out the other way round) and its front at `lateral` from the platform's own track; null in every chunk but the one that owns
 * its middle.
 */
function boxAt(site: Site, offset: number, width: number, lateral: number, depth: number, height: number, raise = 0): StationPropBase | null {
  const x = site.f.stopX + site.look.side * offset;
  if (!ownsPoint(site, x)) return null;
  const { base } = site;
  return {
    ...base,
    x0: x - width / 2,
    x1: x + width / 2,
    lateral0: base.across + lateral,
    lateral1: base.across + lateral + depth,
    bottom: PLATFORM_HEIGHT_M + raise,
    top: PLATFORM_HEIGHT_M + raise + height,
  };
}

/** Put a plain thing on the platform: `boxAt`. */
function place(site: Site, kind: PlainKind, ...at: [offset: number, width: number, lateral: number, depth: number, height: number, raise?: number]): void {
  const box = boxAt(site, ...at);
  if (box) site.out.push({ ...box, kind });
}

/** Whether a thing `offset` from the stop stands clear of the platform's ends. */
const fits = (f: Station, offset: number, half: number): boolean => Math.abs(offset) + half <= (f.x1 - f.x0) / 2 - STATION_PROP_MARGIN_M;

/** The platform and its railing: what lies in this chunk. */
function pushPlatform({ f, length, out, base, look, knoll }: Site): void {
  const clip0 = Math.max(f.x0, 0);
  const clip1 = Math.min(f.x1, length);
  if (clip1 <= clip0) return;
  out.push({
    ...base,
    kind: 'platform',
    x0: clip0,
    x1: clip1,
    lateral0: base.across + PLATFORM_EDGE_LATERAL_M,
    lateral1: base.across + PLATFORM_BACK_LATERAL_M,
    bottom: 0,
    top: PLATFORM_HEIGHT_M,
  });
  // The railing (or what stands in its place), open at the exit and where something else stands in its line.
  const back = backBox(look);
  const gaps = backGaps(look, knoll).map(([from, to]) => (look.side > 0 ? [f.stopX + from, f.stopX + to] : [f.stopX - to, f.stopX - from]) as [number, number]);
  let from = clip0;
  for (const [gap0, gap1] of [...gaps.sort((p, q) => p[0] - q[0]), [Infinity, Infinity] as const]) {
    const to = Math.min(gap0, clip1);
    if (to > from) out.push({ ...base, kind: 'railing', x0: from, x1: to, lateral0: base.across + back.lateral0, lateral1: base.across + back.lateral1, bottom: back.bottom, top: back.top });
    from = Math.max(from, gap1);
  }
}

/** What runs along the platform's back: its box across the line. A hedge and a bed of flowers grow just past the platform's edge. */
function backBox({ back, flowers }: StationLook): Pick<StationPropBase, 'lateral0' | 'lateral1' | 'bottom' | 'top'> {
  const rail = STATION_RAILING_SIZE_M / 2;
  const { pickets, hedge, brick } = STATION_BACKS;
  const edge = PLATFORM_BACK_LATERAL_M;
  switch (back) {
    case 'rails':
      return { lateral0: STATION_RAILING_LATERAL_M - rail, lateral1: STATION_RAILING_LATERAL_M + rail, bottom: PLATFORM_HEIGHT_M, top: PLATFORM_HEIGHT_M + STATION_RAILING_HEIGHT_M };
    case 'pickets':
      return { lateral0: STATION_RAILING_LATERAL_M - rail, lateral1: STATION_RAILING_LATERAL_M + rail, bottom: PLATFORM_HEIGHT_M, top: PLATFORM_HEIGHT_M + pickets.heightM };
    case 'hedge':
      return { lateral0: edge, lateral1: edge + hedge.depthM, bottom: PLATFORM_HEIGHT_M + hedge.footM, top: PLATFORM_HEIGHT_M + hedge.heightM };
    case 'brick':
      return { lateral0: edge, lateral1: edge + brick.depthM, bottom: PLATFORM_HEIGHT_M + brick.footM, top: PLATFORM_HEIGHT_M + brick.plantsM[flowers] };
  }
}

/** Where the back is open, from and to, as offsets from the stop, none over another: at the exit, or along the station house it leads through, behind a wagon, and at the foot of a stair up the rise behind it. */
export function backGaps({ make, side }: StationLook, knoll: Knoll | null): [number, number][] {
  const half = STATION_EXIT_WIDTH_M / 2;
  const gaps: [number, number][] = [make === 'house' ? [STATION_HOUSE.from, STATION_HOUSE.to] : [STATION_EXIT_OFFSET_M - half, STATION_EXIT_OFFSET_M + half]];
  if (make === 'wagon') gaps.push([WAGON.offsetM - WAGON.lengthM / 2 - 0.15, WAGON.offsetM + WAGON.lengthM / 2 + 0.15]);
  if (knoll && knoll.side !== side) {
    const [from, to] = [-knoll.foot - half, -knoll.foot + half];
    const [first] = gaps;
    if (to > first![0]) first![0] = from;
    else gaps.push([from, to]);
  }
  return gaps;
}

/** The name boards along the platform, their faces at `lateral`. */
function pushBoards(site: Site, lateral: number): void {
  const { seed, f, out } = site;
  // The panel's face is at the board's lateral; its posts stand just behind the panel.
  const depth = STATION_BOARD_THICKNESS_M + 2 * STATION_BOARD_POST_RADIUS_M;
  for (const offset of boardOffsets((f.x1 - f.x0) / 2)) {
    const box = boxAt(site, offset, STATION_BOARD_WIDTH_M, lateral, depth, STATION_BOARD_BOTTOM_M + STATION_BOARD_HEIGHT_M);
    if (!box) continue;
    out.push({ ...box, kind: 'board', name: stationName(seed, f.segment), previous: stationName(seed, f.segment - 1), next: stationName(seed, f.segment + 1) });
  }
}

/** The guide path, from the paving along the edge to the exit: laid flush, so a surface. */
function pushGuide(site: Site): void {
  const pathStart = PLATFORM_EDGE_LATERAL_M + PLATFORM_COPING_M + PLATFORM_TACTILE_M;
  place(site, 'guide', STATION_EXIT_OFFSET_M, PLATFORM_TACTILE_M, pathStart, PLATFORM_BACK_LATERAL_M - pathStart, 0);
}

/** A light fitting under a roof whose underside is `hungFrom` over the platform there, its own top at `top` over it. */
function pushLamp(site: Site, offset: number, lateral: number, top: number, hungFrom: number): void {
  const box = boxAt(site, offset, STATION_LAMP_LENGTH_M, lateral - STATION_LAMP_WIDTH_M / 2, STATION_LAMP_WIDTH_M, STATION_LAMP_HEIGHT_M, top - STATION_LAMP_HEIGHT_M);
  if (box) site.out.push({ ...box, kind: 'lamp', hungFrom: PLATFORM_HEIGHT_M + hungFrom });
}

/** A lamp post `offset` from the stop, where the platform reaches that far. */
function pushLampPost(site: Site, offset: number): void {
  if (!fits(site.f, offset, 0)) return;
  const lateral = STATION_LAMP_POST_LATERAL_M + STATION_LAMP_POST_RADIUS_M - STATION_LAMP_POST_REACH_M;
  place(site, 'lamp-post', offset, 0.24, lateral, STATION_LAMP_POST_REACH_M, STATION_LAMP_POST_HEIGHT_M);
}

/** Weeds, in a `share` of the slabs' joints along the kerb (by world position), clear of what stands there. */
function pushWeeds(site: Site, share: number, taken: readonly (readonly [offset: number, half: number])[]): void {
  const { seed, f, start, look } = site;
  const w = STATION_WEED_WIDTH_M / 2;
  const kerb = PLATFORM_BACK_LATERAL_M - PLATFORM_KERB_WIDTH_M;
  for (let k = Math.ceil((start + Math.max(f.x0 + w, 0)) / PLATFORM_SLAB_M); ; k++) {
    const x = k * PLATFORM_SLAB_M - start;
    if (x > f.x1 - w || !ownsPoint(site, x)) break;
    if (hash01(seed, k, WEED_SALT) >= share) continue;
    if (taken.some(([offset, half]) => Math.abs(look.side * (x - f.stopX) - offset) < half + w)) continue;
    const size = 0.6 + 0.4 * hash01(seed, k, WEED_SALT + 1);
    place(site, 'weeds', look.side * (x - f.stopX), 2 * w * size, kerb - 0.12, 0.12, STATION_WEED_HEIGHT_M * size);
  }
}

/** A platform beside the train, its doors open on the right: a roof over its middle, and what stands under it. */
function pushRoofed(site: Site): void {
  const { f, length, out, base, look } = site;
  const stop = f.stopX;
  const roof = roofSpan(look.side);
  const roof0 = Math.max(stop + roof.from, f.x0, 0);
  const roof1 = Math.min(stop + roof.to, f.x1, length);
  if (roof1 > roof0) {
    out.push({
      ...base,
      kind: 'roof',
      x0: roof0,
      x1: roof1,
      lateral0: base.across + STATION_ROOF_FRONT_LATERAL_M,
      lateral1: base.across + PLATFORM_BACK_LATERAL_M,
      // Down to the rafters under its back edge.
      bottom: STATION_ROOF_BACK_HEIGHT_M - STATION_ROOF_THICKNESS_M - STATION_RAFTER_DEPTH_M,
      top: STATION_ROOF_FRONT_HEIGHT_M,
    });
  }
  // The pillars, up to the beam under the rafters.
  const pillar = STATION_PILLAR_RADIUS_M;
  const beam = roofTopAt(STATION_PILLAR_LATERAL_M) - STATION_ROOF_THICKNESS_M - PLATFORM_HEIGHT_M;
  for (const offset of pillarOffsets()) place(site, 'pillar', offset, 2 * pillar, STATION_PILLAR_LATERAL_M - pillar, 2 * pillar, beam - STATION_RAFTER_DEPTH_M);
  pushBoards(site, STATION_BOARD_LATERAL_M);
  pushBench(site, STATION_BENCH_OFFSET_M);
  if (look.machine) pushMachine(site, VENDING_OFFSET_M);
  if (look.notice) pushNotice(site, STATION_NOTICE_OFFSET_M);
  if (look.planter) pushPlanter(site, STATION_PLANTER_OFFSET_M);
  pushGuide(site);
  // A pipe from the gutter down the side of every other pillar.
  const pipe = STATION_PIPE_RADIUS_M;
  const pipes = pillarOffsets()
    .filter((_, i) => i % 2 === 0)
    .map((offset) => offset - pillar - 1.6 * pipe);
  for (const offset of pipes) place(site, 'downpipe', offset, 2 * pipe, STATION_PILLAR_LATERAL_M - pipe, PLATFORM_BACK_LATERAL_M - STATION_PILLAR_LATERAL_M + pipe, beam);
  // The light fittings: under the roof, and on a post either side beyond it.
  const under = roofTopAt(STATION_LAMP_LATERAL_M) - PLATFORM_HEIGHT_M;
  for (const offset of lampOffsets()) pushLamp(site, offset, STATION_LAMP_LATERAL_M, under - STATION_LAMP_DROP_M, under - STATION_SHEET_THICKNESS_M);
  for (const side of [-1, 1]) pushLampPost(site, side * STATION_LAMP_POST_OFFSET_M);
  pushWeeds(site, STATION_WEED_SHARE, [
    [STATION_EXIT_OFFSET_M, STATION_EXIT_WIDTH_M / 2],
    [VENDING_OFFSET_M, VENDING_WIDTH_M / 2],
    ...pillarOffsets().map((offset) => [offset, pillar + 4 * pipe] as const),
  ]);
}

/** A bench, and the cat asleep at one end of it. */
function pushBench(site: Site, offset: number): void {
  place(site, 'bench', offset, STATION_BENCH_LENGTH_M, STATION_BENCH_LATERAL_M, STATION_BENCH_DEPTH_M, STATION_BENCH_HEIGHT_M);
  if (site.look.cat) pushCat(site, offset + 0.48, STATION_BENCH_LATERAL_M + 0.09, STATION_BENCH_SEAT_M + 0.0225);
}

/** The cat, `height` over the platform. */
function pushCat(site: Site, offset: number, lateral: number, height: number): void {
  const { lengthM, depthM, heightM } = STATION_CAT;
  place(site, 'cat', offset, lengthM, lateral, depthM, heightM, height);
}

/** A vending machine with its bin, which stands on its `away` side. */
function pushMachine(site: Site, offset: number, away = 1): void {
  place(site, 'vending', offset, VENDING_WIDTH_M, VENDING_LATERAL_M, VENDING_DEPTH_M, VENDING_HEIGHT_M);
  place(site, 'bin', offset + away * (STATION_BIN_OFFSET_M - VENDING_OFFSET_M), STATION_BIN_WIDTH_M, STATION_BIN_LATERAL_M, STATION_BIN_DEPTH_M, STATION_BIN_HEIGHT_M);
}

function pushNotice(site: Site, offset: number): void {
  place(site, 'notice', offset, STATION_NOTICE_WIDTH_M, STATION_NOTICE_LATERAL_M, STATION_NOTICE_DEPTH_M, STATION_NOTICE_HEIGHT_M);
}

function pushPlanter(site: Site, offset: number, lateral: number = STATION_PLANTER_LATERAL_M): void {
  place(site, 'planter', offset, STATION_PLANTER_LENGTH_M, lateral, STATION_PLANTER_DEPTH_M, STATION_PLANTER_HEIGHT_M);
}

/** The platform across a passing loop, the doors open on the left: open to the sky, with a waiting hut on one side of the main board. */
function pushFacing(site: Site): void {
  const { seed, f, out } = site;
  const look = hutLook(seed, f.segment);
  // Along the line, away from the hut.
  const away = -look.side;
  const hut = boxAt(site, look.side * HUT.offsetM, HUT.widthM, HUT.frontM, HUT.backM - HUT.frontM, HUT.topM);
  if (hut) out.push({ ...hut, kind: 'hut', look });
  pushLamp(site, look.side * HUT.offsetM, HUT.frontM + HUT.lampM, HUT.lampTopM, HUT.eavesM);
  pushBoards(site, FACING.boardM);
  if (site.look.machine) pushMachine(site, away * FACING.vendingAt, away);
  if (site.look.notice) place(site, 'notice', away * FACING.noticeAt, STATION_NOTICE_WIDTH_M, FACING.noticeM, STATION_NOTICE_DEPTH_M, STATION_NOTICE_HEIGHT_M);
  place(site, 'bench', away * FACING.benchAt, STATION_BENCH_LENGTH_M, STATION_BENCH_LATERAL_M, STATION_BENCH_DEPTH_M, STATION_BENCH_HEIGHT_M);
  place(site, 'planter', FACING.planterAt, STATION_PLANTER_LENGTH_M, FACING.planterM, STATION_PLANTER_DEPTH_M, STATION_PLANTER_HEIGHT_M);
  pushGuide(site);
  for (const offset of FACING.lampPostsAt) pushLampPost(site, away * offset);
  pushWeeds(site, FACING.weedShare, [
    [STATION_EXIT_OFFSET_M, STATION_EXIT_WIDTH_M / 2],
    [away * FACING.vendingAt, VENDING_WIDTH_M / 2],
    [look.side * HUT.offsetM, HUT.widthM / 2],
    ...stairFoot(site),
  ]);
}

/** Where the bench, the machine, the notices and the planter of the makes below stand, as offsets from the stop, clear of the board, the exit and what shelters them; null where a make has none. */
const FURNITURE: Readonly<Record<'bare' | 'shelter' | 'house' | 'old' | 'wagon' | 'block' | 'garden', { bench: number | null; machine: number; notice: number; planter: number }>> = {
  bare: { bench: -3, machine: 0, notice: -4.75, planter: 5 },
  shelter: { bench: null, machine: 3.5, notice: 6.3, planter: 0 },
  house: { bench: 4.05, machine: -3.6, notice: -7, planter: 0 },
  old: { bench: -3.2, machine: 0, notice: -5, planter: 0 },
  wagon: { bench: 5.6, machine: 3.4, notice: 8.4, planter: 0 },
  block: { bench: null, machine: 3.6, notice: 6.4, planter: 0 },
  garden: { bench: -3.8, machine: -6.4, notice: 6.6, planter: 0 },
};

/** Where the bench and the pots stand instead at a make whose rise has its stair where they do: clear of it as the seat sees it. */
const BY_STAIR: Readonly<Partial<Record<StationMake, { bench: number; pots: number }>>> = {
  bare: { bench: 5, pots: 3.3 },
  old: { bench: 5, pots: -1.84 },
  garden: { bench: -2.9, pots: 3.3 },
};
/** The foot of its stair, where nothing grows. */
const stairFoot = ({ knoll, look }: Site): [number, number][] => (knoll ? [[look.side * knoll.side * knoll.foot, STATION_EXIT_WIDTH_M / 2]] : []);

/** The other makes (#195): the same platform and boards, and another shelter, or none, with the look's own fittings. */
function pushMade(site: Site, make: keyof typeof FURNITURE): void {
  const { f, look, out } = site;
  const by = site.knoll ? BY_STAIR[make] : undefined;
  const at = { ...FURNITURE[make], ...(by && { bench: by.bench }) };
  const boardM = f.doors === 'left' ? FACING.boardM : STATION_BOARD_LATERAL_M;
  pushBoards(site, boardM);
  /** What stands there already, and how far to either side, for the weeds. */
  const taken: (readonly [number, number])[] = [[STATION_EXIT_OFFSET_M, STATION_EXIT_WIDTH_M / 2], ...stairFoot(site)];
  if (make === 'shelter') {
    const { offsetM, widthM, frontM, backM } = SHELTER;
    const box = boxAt(site, offsetM, widthM, frontM, backM - frontM, HUT.topM);
    if (box) out.push({ ...box, kind: 'hut', look: { ...hutLook(site.seed, f.segment), halfOpen: false, side: look.side > 0 ? -1 : 1 } });
    pushLamp(site, offsetM, frontM + HUT.lampM, HUT.lampTopM, HUT.eavesM);
    if (look.cat) pushCat(site, offsetM + 0.85, backM - HUT.inset.back - 0.4, HUT.seat.height);
    taken.push([offsetM, widthM / 2]);
  }
  if (make === 'house') {
    const { from, to, eavesAtM, backM, eavesM, ridgeM } = STATION_HOUSE;
    const box = boxAt(site, (from + to) / 2, to - from, eavesAtM, backM - eavesAtM, ridgeM);
    // It stands on the ground.
    if (box) out.push({ ...box, kind: 'house', bottom: 0 });
    pushLamp(site, STATION_EXIT_OFFSET_M, eavesAtM + 0.55, eavesM - 0.12, eavesM + 0.1);
    taken.push([(from + to) / 2, (to - from) / 2]);
  }
  if (make === 'wagon') {
    const { offsetM, lengthM, frontM, backM, topM } = WAGON;
    place(site, 'wagon', offsetM, lengthM, frontM, backM - frontM, topM);
    taken.push([offsetM, lengthM / 2]);
  }
  if (make === 'block') {
    const { offsetM, widthM, frontM, backM, topM } = BLOCK;
    place(site, 'block', offsetM, widthM, frontM, backM - frontM, topM);
    pushLamp(site, offsetM, frontM + 0.7, topM - 0.32, topM - 0.2);
    if (look.cat) pushCat(site, offsetM + 1.95, backM - 0.5, 0);
    taken.push([offsetM, widthM / 2]);
  }
  if (look.pots) {
    // Under the shelter's own eaves, or beside what shelters or seats.
    const { frontM, up } = STATION_POTS[make];
    const offsetM = by?.pots ?? STATION_POTS[make].offsetM;
    const { lengthM, depthM, heightM, upM } = STATION_POTS_ROW;
    place(site, 'pots', offsetM, lengthM, frontM, depthM, look.climber ? upM[up] : heightM);
    taken.push([offsetM, lengthM / 2]);
  }
  if (at.bench !== null) pushBench(site, at.bench);
  if (look.machine) {
    pushMachine(site, at.machine, Math.sign(at.machine));
    taken.push([at.machine, VENDING_WIDTH_M / 2]);
  }
  // Before a concrete shelter's tree it is further on, past the trunk.
  if (look.notice) pushNotice(site, look.tree && make === 'block' ? 8 : at.notice);
  if (look.planter) pushPlanter(site, at.planter, at.planter === 0 ? boardM + STATION_PLANTER_BEHIND_BOARD_M : undefined);
  // No path of tactile blocks over bare earth.
  if (look.deck !== 'earth') pushGuide(site);
  for (const offset of MAKE_LAMP_POSTS[make]) pushLampPost(site, offset);
  pushWeeds(site, look.deck === 'earth' ? 0.8 : FACING.weedShare, taken);
}

/** The forecourt behind it: its ground, and what stands on it, from the ground up; as far out whichever platform is before it. */
function pushForecourt(site: Site): void {
  const { seed, f, start, look, out, base, knoll } = site;
  const { ground, things } = forecourt(seed, f.segment, start + f.stopX, look, knoll);
  if (!ground) return;
  const middle = (ground.x0 + ground.x1) / 2 - start;
  const { innerM, outerM } = FORECOURT;
  if (ownsPoint(site, middle)) out.push({ ...base, kind: 'yard', x0: ground.x0 - start, x1: ground.x1 - start, lateral0: innerM, lateral1: outerM, bottom: 0, top: 0.03 });
  for (const { kind, x, lateral, length, depth, height, roll, car } of things) {
    // A palm is a tree among the others (stationTrees).
    if (kind === 'palm' || !ownsPoint(site, x - start)) continue;
    const box = { ...base, x0: x - start - length / 2, x1: x - start + length / 2, lateral0: lateral, lateral1: lateral + depth, bottom: 0, top: height };
    if (kind === 'car') out.push({ ...box, kind, car: car!, heading: roll * 8 - Math.floor(roll * 8) < 0.5 ? 1 : -1 });
    else out.push({ ...box, kind });
  }
}

const treeAt = memoBySegment(8, (seed: number, k: number): GreatTree | null => {
  const { make, tree, side } = stationLook(seed, k);
  return tree && make !== 'roof' ? greatTree(seed, k, make, make === 'hut' ? hutLook(seed, k).side : side, treeBuild(seed, k)) : null;
});
/** The great tree behind station `k`, whose look is `look`, if one stands there (world/greatTree.ts): on the side away from a hut, which has its own. */
export const greatTreeOf = (seed: number, k: number, look: StationLook): GreatTree | null => (look.tree ? treeAt(seed, k) : null);

/** The great tree's bed and trunk, and over them its boughs, which hang clear of all that stands on the platform. */
function pushGreatTree(site: Site): void {
  const { seed, f, look, out, base } = site;
  const tree = greatTreeOf(seed, f.segment, look);
  if (!tree || !ownsPoint(site, f.stopX + tree.x)) return;
  const x = f.stopX + tree.x;
  const across = base.across + tree.lateral;
  const { bed, forkM } = GREAT_TREE;
  const { limbs } = tree;
  const hollow = tree.build === 'upright' ? tree.inward : 0;
  out.push({ ...base, kind: 'tree', limbs, hollow, x0: x - bed.halfM, x1: x + bed.halfM, lateral0: across - bed.deepM, lateral1: across + bed.deepM, bottom: 0, top: PLATFORM_HEIGHT_M + forkM });
  const points = limbs.filter((l) => l.kind === 'bough').flatMap((l) => l.points);
  out.push({
    ...base,
    kind: 'boughs',
    limbs,
    hollow,
    x0: f.stopX + Math.min(...points.map((p) => p.x - p.r)),
    x1: f.stopX + Math.max(...points.map((p) => p.x + p.r)),
    lateral0: base.across + Math.min(...points.map((p) => p.lateral - p.r)),
    lateral1: base.across + Math.max(...points.map((p) => p.lateral + p.r)),
    bottom: Math.min(...points.map((p) => p.y - p.r)),
    top: Math.max(...points.map((p) => p.y + p.r)),
  });
}

/** The rise behind the great tree of station `k`, whose stop is at `stop` (world m), if there is one. */
export function stationKnoll(seed: number, k: number, stop: number, look: StationLook): Knoll | null {
  const tree = greatTreeOf(seed, k, look);
  return tree && knollOf(seed, k, stop, look, tree.x > 0 ? 1 : -1);
}

/** The rise, with its stair: whole in the chunk its tree is in. */
function pushKnoll({ f, length, out, base, look, seed, knoll }: Site): void {
  const tree = greatTreeOf(seed, f.segment, look);
  if (!knoll || !tree || !ownsPoint({ length }, f.stopX + tree.x)) return;
  const [a, b] = knoll.side > 0 ? [knoll.from, knoll.to] : [-knoll.to, -knoll.from];
  out.push({ ...base, kind: 'knoll', knoll, x0: f.stopX + a, x1: f.stopX + b, lateral0: knoll.lateral0, lateral1: knoll.lateral1, bottom: 0, top: KNOLL.topM + 1 + KNOLL_GATE.highM });
}

/** The trees behind the stations among `features`, the palms of their yards, and the clumps of a great tree's leaves, for the chunk that starts at `start` and is `length` long: each in the one its trunk is in. */
export function stationTrees(seed: number, features: readonly ChunkFeature[], start: number, length: number): Tree[] {
  const out: Tree[] = [];
  for (const f of features) {
    if (f.kind !== 'station') continue;
    const look = stationLook(seed, f.segment);
    const great = greatTreeOf(seed, f.segment, look);
    const knoll = stationKnoll(seed, f.segment, start + f.stopX, look);
    const behind = forecourt(seed, f.segment, start + f.stopX, look, knoll);
    // Behind a great tree the sky is left open: a palm's fronds would stick out from its trunk.
    const hidden = (x: number): boolean => great !== null && Math.abs(x - start - f.stopX - great.x) < CLEAR_OF_GREAT_M;
    for (const { kind, x, lateral, depth, height } of behind.things) {
      if (kind !== 'palm' || hidden(x) || !ownsPoint({ length }, x - start)) continue;
      out.push({ kind: 'broadleaf', card: 'palm', x: x - start, lateral: lateral + depth / 2, height, crown: (height * WOOD_CARDS.palm.wide) / 2.12, rotation: 0 });
    }
    for (const t of behind.trees) {
      // On a rise only its own bushes stand.
      if (knoll && onKnoll(knoll, t.x - start - f.stopX, t.crown)) continue;
      if (hidden(t.x)) continue;
      if (ownsPoint({ length }, t.x - start)) out.push({ ...t, x: t.x - start });
    }
    // Its leaves are all in the one its trunk is in, as its wood is.
    if (great && ownsPoint({ length }, f.stopX + great.x)) {
      const across = f.doors === 'left' ? LOOP_TRACK_SPACING_M : 0;
      for (const c of great.clumps) out.push(clumpTree(c, f.stopX + c.x, across));
      if (knoll) out.push(...knollTrees(knoll, f.stopX));
    }
  }
  return out;
}

/** Push the props of one station in the chunk that starts at `start` and is `length` long. */
function pushStation(seed: number, f: Station, start: number, length: number, out: StationProp[]): void {
  const across = f.doors === 'left' ? LOOP_TRACK_SPACING_M : 0;
  const look = stationLook(seed, f.segment);
  const knoll = stationKnoll(seed, f.segment, start + f.stopX, look);
  const site: Site = { seed, f, start, length, out, look, knoll, base: { station: f.id, segment: f.segment, stopX: f.stopX, across, style: look, stair: knoll && knoll.side * knoll.foot } };
  pushPlatform(site);
  if (look.make === 'hut') pushFacing(site);
  else if (look.make === 'roof') pushRoofed(site);
  else pushMade(site, look.make);
  pushForecourt(site);
  pushGreatTree(site);
  pushKnoll(site);
}

/**
 * The station props of the chunk of `seed` that starts at `start` and is `length` long, in the
 * chunk's frame: for each station overlapping it, its platform, roof and railing clipped to the
 * chunk, then the single objects it owns. Pure and deterministic.
 */
export function stationProps(seed: number, features: readonly ChunkFeature[], start: number, length: number): StationProp[] {
  const out: StationProp[] = [];
  for (const f of features) if (f.kind === 'station') pushStation(seed, f, start, length, out);
  return out;
}

/** The station props of a chunk from its start and length (looks its features up). */
export function generateStations(seed: number, start: number, length: number): StationProp[] {
  return stationProps(
    seed,
    featuresIn(seed, start, start + length).map((f) => toChunkFeature(f, start)),
    start,
    length,
  );
}

/** The footprint of every station prop: its own box (world/gauge.ts, FOOTPRINT_SOURCES). */
export const stationFootprints: FootprintSource = (chunk, out) => {
  for (const p of chunk.near.stations) {
    out.push({
      source: 'near.stations',
      kind: `station-${p.kind}`,
      x0: p.x0,
      x1: p.x1,
      lateral0: p.lateral0,
      lateral1: p.lateral1,
      bottom: p.bottom,
      top: p.top,
    });
  }
};
