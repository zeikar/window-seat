import {
  FENCE_POST_LEAN_M,
  FENCE_POST_RADIUS,
  FENCE_POST_SHORTEN,
  FENCE_POST_SPACING,
  FENCE_RAIL_HEIGHTS,
  FENCE_RAIL_SAG_M,
  FENCE_RAIL_SIZE,
  FENCE_POST_HEIGHT,
  POLE_CROSSARM_LENGTH,
  POLE_RADIUS,
  RIDGE_FOOT_M,
  STRUCTURE_GAUGE,
  WIRE_RADII,
  type GaugePart,
} from '../config';
import { streetLampFootprints } from './lamps';
import { shoreFootprints } from './coast';
import { coastPartFootprints, pineFootprints } from './coastFeatures';
import { farmThingFootprints, greenhouseFootprints } from './farmland';
import { treeFootprints } from './forests';
import { hillWoodFootprints } from './hillWoods';
import { hamletEdgeFootprints } from './hamletEdges';
import { crossingFootprints } from './crossings';
import { landDitchFootprints, landParcelFootprints, landRoadFootprints } from './landuse';
import type { ChunkDescription } from './generate';
import { poleFittingFootprints } from './poles';
import { propFootprints } from './props';
import { bridgeFootprints, riverFootprints } from './river';
import { shrineFootprints } from './shrine';
import { stationFootprints } from './stations';
import { trackCentreline, type TrackPoint } from './track';
import { houseFootprints, vendingFootprints } from './villages';
import { tunnelHillFootprints, tunnelLampFootprints, tunnelPortalFootprints, tunnelWallFootprints } from './tunnel';

/*
 * Footprints and the structure gauge (config.ts, "Structure gauge"). Pure; no Three.js.
 *
 * `footprints(chunk)` lists an axis-aligned box round every object a chunk description makes,
 * and `gaugeIntrusion` says whether a box enters the gauge, the space the train sweeps. A test
 * checks every footprint of many chunks against the gauge, and that every object array of the
 * description has footprints, so a new kind of object must add its own here: write a function
 * that pushes its boxes and add it to FOOTPRINT_SOURCES.
 */

/** An axis-aligned box round one generated object. */
export interface Footprint {
  /** The description array the object comes from, e.g. `near.poles`. */
  source: string;
  /** What it is, e.g. `pole`, `wire`, `fence-rail`. */
  kind: string;
  /** Along the line, chunk-local (m), x0 ≤ x1. */
  x0: number;
  x1: number;
  /** Across the line, lateral (window side positive, m), lateral0 ≤ lateral1. */
  lateral0: number;
  lateral1: number;
  /** Heights above the ground datum (m), bottom ≤ top. */
  bottom: number;
  top: number;
  /**
   * A surface laid on the track bed, its top no higher than the rail top (a crossing road's
   * deck): it may enter the gauge's bed, and nothing else.
   */
  onTrackBed?: boolean;
}

/** Pushes the footprints of one kind of object in a chunk. */
export type FootprintSource = (chunk: ChunkDescription, out: Footprint[]) => void;

/** Description arrays that are the track itself, not objects beside it, so have no footprint. */
export const TRACK_STRUCTURE = ['near.embankment'] as const;

const poles: FootprintSource = (chunk, out) => {
  const arm = POLE_CROSSARM_LENGTH / 2;
  for (const p of chunk.near.poles) {
    out.push({
      source: 'near.poles',
      kind: 'pole',
      x0: p.x - POLE_RADIUS,
      x1: p.x + POLE_RADIUS,
      lateral0: p.lateral - Math.max(POLE_RADIUS, arm),
      lateral1: p.lateral + Math.max(POLE_RADIUS, arm),
      bottom: 0,
      top: p.height,
    });
  }
};

const wires: FootprintSource = (chunk, out) => {
  for (const s of chunk.near.wireSpans) {
    const radius = WIRE_RADII[s.wire] ?? 0;
    out.push({
      source: 'near.wireSpans',
      kind: 'wire',
      x0: Math.min(s.from.x, s.to.x),
      x1: Math.max(s.from.x, s.to.x),
      lateral0: Math.min(s.from.lateral, s.to.lateral) - radius,
      lateral1: Math.max(s.from.lateral, s.to.lateral) + radius,
      bottom: Math.min(s.from.height, s.to.height) - s.sag - radius,
      top: Math.max(s.from.height, s.to.height) + radius,
    });
  }
};

const fence: FootprintSource = (chunk, out) => {
  for (const p of chunk.near.fencePosts) {
    out.push({
      source: 'near.fencePosts',
      kind: 'fence-post',
      x0: p.x - FENCE_POST_RADIUS - FENCE_POST_LEAN_M,
      x1: p.x + FENCE_POST_RADIUS + FENCE_POST_LEAN_M,
      lateral0: p.lateral - FENCE_POST_RADIUS,
      lateral1: p.lateral + FENCE_POST_RADIUS,
      bottom: 0,
      top: p.height,
    });
    if (!p.railToNext) continue;
    const scale = p.height / FENCE_POST_HEIGHT;
    for (const h of FENCE_RAIL_HEIGHTS) {
      out.push({
        source: 'near.fencePosts',
        kind: 'fence-rail',
        x0: p.x,
        x1: p.x + FENCE_POST_SPACING,
        lateral0: p.lateral - FENCE_RAIL_SIZE / 2,
        lateral1: p.lateral + FENCE_RAIL_SIZE / 2,
        bottom: h * scale * (1 - FENCE_POST_SHORTEN) - FENCE_RAIL_SIZE / 2 - FENCE_RAIL_SAG_M,
        top: h * scale + FENCE_RAIL_SIZE / 2,
      });
    }
  }
};

const ground: FootprintSource = (chunk, out) => {
  for (const s of chunk.middle.groundStrips) {
    out.push({
      source: 'middle.groundStrips',
      kind: `ground-${s.cover}`,
      x0: s.x0,
      x1: s.x1,
      lateral0: s.lateral0,
      lateral1: s.lateral1,
      bottom: 0,
      top: 0,
    });
  }
};

const ridges: FootprintSource = (chunk, out) => {
  for (const r of chunk.far.ridges) {
    out.push({
      source: 'far.ridges',
      kind: 'ridge',
      x0: 0,
      x1: (r.heights.length - 1) * r.step,
      lateral0: r.depth,
      lateral1: r.depth,
      bottom: -RIDGE_FOOT_M,
      top: Math.max(...r.heights),
    });
  }
};

/** Every footprint source, one per kind of generated object. Append one line for yours. */
export const FOOTPRINT_SOURCES: readonly FootprintSource[] = [
  poles,
  poleFittingFootprints,
  wires,
  fence,
  ground,
  ridges,
  houseFootprints,
  greenhouseFootprints,
  farmThingFootprints,
  vendingFootprints,
  streetLampFootprints,
  treeFootprints,
  propFootprints,
  hamletEdgeFootprints,
  shrineFootprints,
  crossingFootprints,
  bridgeFootprints,
  riverFootprints,
  shoreFootprints,
  coastPartFootprints,
  pineFootprints,
  stationFootprints,
  tunnelWallFootprints,
  tunnelLampFootprints,
  tunnelPortalFootprints,
  tunnelHillFootprints,
  hillWoodFootprints,
  landRoadFootprints,
  landDitchFootprints,
  landParcelFootprints,
];

/** A box round every object the chunk description makes (at full pole density). */
export function footprints(chunk: ChunkDescription): Footprint[] {
  const out: Footprint[] = [];
  for (const source of FOOTPRINT_SOURCES) source(chunk, out);
  return out;
}

/**
 * The part of the structure gauge a footprint enters, or null when it stays clear. Boxes may
 * touch the gauge's faces but not cross them. The gauge follows the track centreline (checked
 * at both ends of the box; the line is straight). `chunkStart` is the world distance of the
 * box's chunk. A loop's track has a gauge too: world/loop.ts, `loopIntrusion`.
 */
export function gaugeIntrusion(box: Footprint, chunkStart: number): GaugePart | null {
  return gaugeIntrusionAt(box, trackCentreline(chunkStart + box.x0)) ?? gaugeIntrusionAt(box, trackCentreline(chunkStart + box.x1));
}

/** The part of the structure gauge round one point of a track that a footprint's section across the line enters, or null. */
export function gaugeIntrusionAt(box: Footprint, track: TrackPoint): GaugePart | null {
  const l0 = box.lateral0 - track.lateral;
  const l1 = box.lateral1 - track.lateral;
  const h0 = box.bottom - track.height;
  const h1 = box.top - track.height;
  for (const part of STRUCTURE_GAUGE) {
    if (part.name === 'bed' && box.onTrackBed && h1 <= 0) continue;
    if (l0 < part.halfWidth && l1 > -part.halfWidth && h0 < part.top && h1 > part.bottom) return part;
  }
  return null;
}
