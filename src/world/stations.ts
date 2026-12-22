import {
  PLATFORM_BACK_LATERAL_M,
  PLATFORM_COPING_M,
  PLATFORM_EDGE_LATERAL_M,
  PLATFORM_HEIGHT_M,
  PLATFORM_KERB_WIDTH_M,
  PLATFORM_LENGTH_MAX_M,
  PLATFORM_SLAB_M,
  PLATFORM_TACTILE_M,
  STATION_BENCH_DEPTH_M,
  STATION_BENCH_HEIGHT_M,
  STATION_BENCH_LATERAL_M,
  STATION_BENCH_LENGTH_M,
  STATION_BENCH_OFFSET_M,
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
  STATION_EXIT_OFFSET_M,
  STATION_EXIT_WIDTH_M,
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
  STATION_PLANTER_LATERAL_M,
  STATION_PLANTER_LENGTH_M,
  STATION_PLANTER_OFFSET_M,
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
  STATION_WEED_HEIGHT_M,
  STATION_WEED_SHARE,
  STATION_WEED_WIDTH_M,
  VENDING_DEPTH_M,
  VENDING_HEIGHT_M,
  VENDING_LATERAL_M,
  VENDING_OFFSET_M,
  VENDING_WIDTH_M,
} from '../config';
import { hash01 } from '../sim/random';
import type { FootprintSource } from './gauge';
import { featuresIn, ownsPoint, toChunkFeature, type ChunkFeature } from './line';
import { stationName, type StationName } from './stationNames';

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
] as const;
export type StationPropKind = (typeof STATION_PROP_KINDS)[number];

interface StationPropBase {
  /** The station's feature id (world/line.ts) and its station number (its segment). */
  station: number;
  segment: number;
  /** The station's stop point, chunk-local (m): the platform's middle, maybe outside the chunk. */
  stopX: number;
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

export interface StationPlainProp extends StationPropBase {
  kind: Exclude<StationPropKind, 'board'>;
}

export type StationProp = StationBoardProp | StationPlainProp;

/** Most props of each kind one chunk can hold (a chunk holds at most one station). */
export const MAX_STATION_PROPS: Readonly<Record<StationPropKind, number>> = {
  platform: 1,
  roof: 1,
  pillar: STATION_PILLARS,
  board: 5,
  bench: 1,
  vending: 1,
  // Either side of the exit.
  railing: 2,
  guide: 1,
  downpipe: Math.ceil(STATION_PILLARS / 2),
  lamp: STATION_PILLARS,
  'lamp-post': 2,
  notice: 1,
  planter: 1,
  bin: 1,
  // A tuft at every joint of the longest platform, at most.
  weeds: Math.ceil(PLATFORM_LENGTH_MAX_M / PLATFORM_SLAB_M) + 1,
};

const WEED_SALT = 0x7eed;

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

/** The roof's extent along the line, from the stop point (m): past the end pillars by the overhang. */
export function roofSpan(): { from: number; to: number } {
  const offsets = pillarOffsets();
  return {
    from: (offsets[0] ?? 0) - STATION_ROOF_OVERHANG_M,
    to: (offsets[offsets.length - 1] ?? 0) + STATION_ROOF_OVERHANG_M,
  };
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

/** Push the props of one station in the chunk that starts at `start` and is `length` long. */
function pushStation(seed: number, f: Station, start: number, length: number, out: StationProp[]): void {
  const base = { station: f.id, segment: f.segment, stopX: f.stopX };
  const stop = f.stopX;
  const clip0 = Math.max(f.x0, 0);
  const clip1 = Math.min(f.x1, length);
  // The platform, its roof and its railing: what lies in this chunk.
  if (clip1 > clip0) {
    out.push({
      ...base,
      kind: 'platform',
      x0: clip0,
      x1: clip1,
      lateral0: PLATFORM_EDGE_LATERAL_M,
      lateral1: PLATFORM_BACK_LATERAL_M,
      bottom: 0,
      top: PLATFORM_HEIGHT_M,
    });
    // The railing, either side of the exit's gap.
    const exit0 = stop + STATION_EXIT_OFFSET_M - STATION_EXIT_WIDTH_M / 2;
    const exit1 = exit0 + STATION_EXIT_WIDTH_M;
    for (const [from, to] of [
      [clip0, Math.min(clip1, exit0)],
      [Math.max(clip0, exit1), clip1],
    ] as const) {
      if (to <= from) continue;
      out.push({
        ...base,
        kind: 'railing',
        x0: from,
        x1: to,
        lateral0: STATION_RAILING_LATERAL_M - STATION_RAILING_SIZE_M / 2,
        lateral1: STATION_RAILING_LATERAL_M + STATION_RAILING_SIZE_M / 2,
        bottom: PLATFORM_HEIGHT_M,
        top: PLATFORM_HEIGHT_M + STATION_RAILING_HEIGHT_M,
      });
    }
  }
  const roof = roofSpan();
  const roof0 = Math.max(stop + roof.from, f.x0, 0);
  const roof1 = Math.min(stop + roof.to, f.x1, length);
  if (roof1 > roof0) {
    out.push({
      ...base,
      kind: 'roof',
      x0: roof0,
      x1: roof1,
      lateral0: STATION_ROOF_FRONT_LATERAL_M,
      lateral1: PLATFORM_BACK_LATERAL_M,
      // Down to the rafters under its back edge.
      bottom: STATION_ROOF_BACK_HEIGHT_M - STATION_ROOF_THICKNESS_M - STATION_RAFTER_DEPTH_M,
      top: STATION_ROOF_FRONT_HEIGHT_M,
    });
  }

  // Single objects, each in the chunk that owns its middle.
  for (const offset of pillarOffsets()) {
    const x = stop + offset;
    if (!ownsPoint({ length }, x)) continue;
    out.push({
      ...base,
      kind: 'pillar',
      x0: x - STATION_PILLAR_RADIUS_M,
      x1: x + STATION_PILLAR_RADIUS_M,
      lateral0: STATION_PILLAR_LATERAL_M - STATION_PILLAR_RADIUS_M,
      lateral1: STATION_PILLAR_LATERAL_M + STATION_PILLAR_RADIUS_M,
      bottom: PLATFORM_HEIGHT_M,
      // Up to the beam under the rafters.
      top: roofTopAt(STATION_PILLAR_LATERAL_M) - STATION_ROOF_THICKNESS_M - STATION_RAFTER_DEPTH_M,
    });
  }
  const boards = boardOffsets((f.x1 - f.x0) / 2).filter((offset) => ownsPoint({ length }, stop + offset));
  if (boards.length > 0) {
    const name = stationName(seed, f.segment);
    const previous = stationName(seed, f.segment - 1);
    const next = stationName(seed, f.segment + 1);
    for (const offset of boards) {
      const x = stop + offset;
      out.push({
        ...base,
        kind: 'board',
        name,
        previous,
        next,
        x0: x - STATION_BOARD_WIDTH_M / 2,
        x1: x + STATION_BOARD_WIDTH_M / 2,
        // The panel's face is at the board's lateral; its posts stand just behind the panel.
        lateral0: STATION_BOARD_LATERAL_M,
        lateral1: STATION_BOARD_LATERAL_M + STATION_BOARD_THICKNESS_M + 2 * STATION_BOARD_POST_RADIUS_M,
        bottom: PLATFORM_HEIGHT_M,
        top: PLATFORM_HEIGHT_M + STATION_BOARD_BOTTOM_M + STATION_BOARD_HEIGHT_M,
      });
    }
  }
  /** A box on the platform (or `raise` above it), its middle `offset` from the stop, in the chunk that owns that. */
  const place = (
    kind: Exclude<StationPropKind, 'board'>,
    offset: number,
    width: number,
    lateral: number,
    depth: number,
    height: number,
    raise = 0,
  ): void => {
    const x = stop + offset;
    if (!ownsPoint({ length }, x)) return;
    out.push({
      ...base,
      kind,
      x0: x - width / 2,
      x1: x + width / 2,
      lateral0: lateral,
      lateral1: lateral + depth,
      bottom: PLATFORM_HEIGHT_M + raise,
      top: PLATFORM_HEIGHT_M + raise + height,
    });
  };
  place('bench', STATION_BENCH_OFFSET_M, STATION_BENCH_LENGTH_M, STATION_BENCH_LATERAL_M, STATION_BENCH_DEPTH_M, STATION_BENCH_HEIGHT_M);
  place('vending', VENDING_OFFSET_M, VENDING_WIDTH_M, VENDING_LATERAL_M, VENDING_DEPTH_M, VENDING_HEIGHT_M);
  place('bin', STATION_BIN_OFFSET_M, STATION_BIN_WIDTH_M, STATION_BIN_LATERAL_M, STATION_BIN_DEPTH_M, STATION_BIN_HEIGHT_M);
  place('notice', STATION_NOTICE_OFFSET_M, STATION_NOTICE_WIDTH_M, STATION_NOTICE_LATERAL_M, STATION_NOTICE_DEPTH_M, STATION_NOTICE_HEIGHT_M);
  place('planter', STATION_PLANTER_OFFSET_M, STATION_PLANTER_LENGTH_M, STATION_PLANTER_LATERAL_M, STATION_PLANTER_DEPTH_M, STATION_PLANTER_HEIGHT_M);
  // The guide path, from the paving along the edge to the exit: laid flush, so a surface.
  const pathStart = PLATFORM_EDGE_LATERAL_M + PLATFORM_COPING_M + PLATFORM_TACTILE_M;
  place('guide', STATION_EXIT_OFFSET_M, PLATFORM_TACTILE_M, pathStart, PLATFORM_BACK_LATERAL_M - pathStart, 0);
  // A pipe from the gutter down the side of every other pillar.
  const pipe = STATION_PIPE_RADIUS_M;
  const pipes = pillarOffsets()
    .filter((_, i) => i % 2 === 0)
    .map((offset) => offset - STATION_PILLAR_RADIUS_M - 1.6 * pipe);
  for (const offset of pipes) {
    const top = roofTopAt(STATION_PILLAR_LATERAL_M) - STATION_ROOF_THICKNESS_M - PLATFORM_HEIGHT_M;
    place('downpipe', offset, 2 * pipe, STATION_PILLAR_LATERAL_M - pipe, PLATFORM_BACK_LATERAL_M - STATION_PILLAR_LATERAL_M + pipe, top);
  }
  // The light fittings: under the roof, and on a post either side beyond it.
  const lampTop = roofTopAt(STATION_LAMP_LATERAL_M) - STATION_LAMP_DROP_M - PLATFORM_HEIGHT_M;
  for (const offset of lampOffsets()) {
    place('lamp', offset, STATION_LAMP_LENGTH_M, STATION_LAMP_LATERAL_M - STATION_LAMP_WIDTH_M / 2, STATION_LAMP_WIDTH_M, STATION_LAMP_HEIGHT_M, lampTop - STATION_LAMP_HEIGHT_M);
  }
  for (const side of [-1, 1]) {
    const offset = side * STATION_LAMP_POST_OFFSET_M;
    if (Math.abs(offset) > (f.x1 - f.x0) / 2 - STATION_PROP_MARGIN_M) continue;
    const r = STATION_LAMP_POST_RADIUS_M;
    place('lamp-post', offset, 0.24, STATION_LAMP_POST_LATERAL_M + r - STATION_LAMP_POST_REACH_M, STATION_LAMP_POST_REACH_M, STATION_LAMP_POST_HEIGHT_M);
  }
  // Weeds, in some of the slabs' joints along the kerb (by world position), clear of what stands there.
  const w = STATION_WEED_WIDTH_M / 2;
  const taken: (readonly [offset: number, half: number])[] = [
    [STATION_EXIT_OFFSET_M, STATION_EXIT_WIDTH_M / 2],
    [VENDING_OFFSET_M, VENDING_WIDTH_M / 2],
    ...pillarOffsets().map((offset) => [offset, STATION_PILLAR_RADIUS_M + 4 * pipe] as const),
  ];
  const kerb = PLATFORM_BACK_LATERAL_M - PLATFORM_KERB_WIDTH_M;
  for (let k = Math.ceil((start + Math.max(f.x0 + w, 0)) / PLATFORM_SLAB_M); ; k++) {
    const x = k * PLATFORM_SLAB_M - start;
    if (x > f.x1 - w || !ownsPoint({ length }, x)) break;
    if (hash01(seed, k, WEED_SALT) >= STATION_WEED_SHARE) continue;
    if (taken.some(([offset, half]) => Math.abs(x - stop - offset) < half + w)) continue;
    const size = 0.6 + 0.4 * hash01(seed, k, WEED_SALT + 1);
    place('weeds', x - stop, 2 * w * size, kerb - 0.12, 0.12, STATION_WEED_HEIGHT_M * size);
  }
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
