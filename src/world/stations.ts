import {
  PLATFORM_BACK_LATERAL_M,
  PLATFORM_EDGE_LATERAL_M,
  PLATFORM_HEIGHT_M,
  STATION_BENCH_DEPTH_M,
  STATION_BENCH_HEIGHT_M,
  STATION_BENCH_LATERAL_M,
  STATION_BENCH_LENGTH_M,
  STATION_BENCH_OFFSET_M,
  STATION_BOARD_BOTTOM_M,
  STATION_BOARD_HEIGHT_M,
  STATION_BOARD_LATERAL_M,
  STATION_BOARD_OFFSET_M,
  STATION_BOARD_POST_RADIUS_M,
  STATION_BOARD_SPACING_M,
  STATION_BOARD_THICKNESS_M,
  STATION_BOARD_WIDTH_M,
  STATION_PILLAR_LATERAL_M,
  STATION_PILLAR_OFFSET_M,
  STATION_PILLAR_RADIUS_M,
  STATION_PILLAR_SPACING_M,
  STATION_PILLARS,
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
  VENDING_DEPTH_M,
  VENDING_HEIGHT_M,
  VENDING_LATERAL_M,
  VENDING_OFFSET_M,
  VENDING_WIDTH_M,
} from '../config';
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
 * so one passes as the train comes in; a bench and a vending machine stand at the back, in the
 * window at the stop; and a railing runs along the platform's back edge (config.ts, "Stations").
 *
 * A station across a chunk edge is in both chunks. The platform, the roof and the railing are
 * clipped to each chunk's [0, length); a single object (a pillar, a board, the bench, the vending
 * machine) belongs to the one chunk that owns its middle (world/line.ts, `ownsPoint`), and its
 * box may run a little past that chunk's edge.
 */

export const STATION_PROP_KINDS = ['platform', 'roof', 'pillar', 'board', 'bench', 'vending', 'railing'] as const;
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
  railing: 1,
};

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

/** Push the props of one station in a chunk `length` long. */
function pushStation(seed: number, f: Station, length: number, out: StationProp[]): void {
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
    out.push({
      ...base,
      kind: 'railing',
      x0: clip0,
      x1: clip1,
      lateral0: STATION_RAILING_LATERAL_M - STATION_RAILING_SIZE_M / 2,
      lateral1: STATION_RAILING_LATERAL_M + STATION_RAILING_SIZE_M / 2,
      bottom: PLATFORM_HEIGHT_M,
      top: PLATFORM_HEIGHT_M + STATION_RAILING_HEIGHT_M,
    });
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
  const bench = stop + STATION_BENCH_OFFSET_M;
  if (ownsPoint({ length }, bench)) {
    out.push({
      ...base,
      kind: 'bench',
      x0: bench - STATION_BENCH_LENGTH_M / 2,
      x1: bench + STATION_BENCH_LENGTH_M / 2,
      lateral0: STATION_BENCH_LATERAL_M,
      lateral1: STATION_BENCH_LATERAL_M + STATION_BENCH_DEPTH_M,
      bottom: PLATFORM_HEIGHT_M,
      top: PLATFORM_HEIGHT_M + STATION_BENCH_HEIGHT_M,
    });
  }
  const vending = stop + VENDING_OFFSET_M;
  if (ownsPoint({ length }, vending)) {
    out.push({
      ...base,
      kind: 'vending',
      x0: vending - VENDING_WIDTH_M / 2,
      x1: vending + VENDING_WIDTH_M / 2,
      lateral0: VENDING_LATERAL_M,
      lateral1: VENDING_LATERAL_M + VENDING_DEPTH_M,
      bottom: PLATFORM_HEIGHT_M,
      top: PLATFORM_HEIGHT_M + VENDING_HEIGHT_M,
    });
  }
}

/**
 * The station props of the chunk of `seed` that starts at `start` and is `length` long, in the
 * chunk's frame: for each station overlapping it, its platform, roof and railing clipped to the
 * chunk, then the pillars, boards, bench and vending machine it owns. Pure and deterministic.
 */
export function stationProps(seed: number, features: readonly ChunkFeature[], length: number): StationProp[] {
  const out: StationProp[] = [];
  for (const f of features) if (f.kind === 'station') pushStation(seed, f, length, out);
  return out;
}

/** The station props of a chunk from its start and length (looks its features up). */
export function generateStations(seed: number, start: number, length: number): StationProp[] {
  return stationProps(
    seed,
    featuresIn(seed, start, start + length).map((f) => toChunkFeature(f, start)),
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
