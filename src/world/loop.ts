import { LOOP_LEAD_M, LOOP_TRACK_SPACING_M, TRACK_BED_HEIGHT, TRACK_GAUGE_M, type GaugePart } from '../config';
import { segmentIndexAt } from './biomes';
import { gaugeIntrusionAt, type Footprint } from './gauge';
import { segmentFeatures, type StationFeature } from './line';
import { freezeAll, memoBySegment } from './memo';

/*
 * The passing loop of a station whose doors open on the left (world/line.ts, `loop`): the second
 * track on the window side, between the main line and the platform across it. It leaves the main
 * line over a turnout LOOP_LEAD_M before the platform, runs beside it LOOP_TRACK_SPACING_M away
 * for the platform's whole length, and joins it again as far beyond. The ride's own track stays
 * straight. Pure; no Three.js.
 *
 * From the seat the bench hides the ground nearer than about 9 m, the loop and its bank with it
 * (docs/PLAN.md §6, "Stations"), so its rails are not drawn; its place is kept free, for a train
 * that waits there.
 */

/** A height `v`'s smooth rise from 0 to 1, level at both ends. */
const smooth = (v: number): number => {
  const t = Math.min(Math.max(v, 0), 1);
  return t * t * (3 - 2 * t);
};

/**
 * How far a station's loop lies from the main line (m, window side positive) at a world distance:
 * 0 at its turnouts, LOOP_TRACK_SPACING_M all along the platform; null off the loop, and where
 * the station has none.
 */
export function loopLateral(station: StationFeature, distance: number): number | null {
  const { loop } = station;
  if (!loop || distance < loop.start || distance > loop.end) return null;
  return LOOP_TRACK_SPACING_M * smooth(Math.min(distance - loop.start, loop.end - distance) / LOOP_LEAD_M);
}

/** {@link loopLateral} of the loop there is at a distance along a seed's line, or null. A loop lies within its station's segment. */
export function loopLateralAt(seed: number, distance: number): number | null {
  const features = segmentFeatures(seed, segmentIndexAt(seed, distance));
  for (let i = 0; i < features.length; i++) {
    const f = features[i]!;
    if (f.kind === 'station') return loopLateral(f, distance);
  }
  return null;
}

/** Step the loop's gauge is checked at (m): its track goes sideways by at most 0.2 m between two. */
const GAUGE_STEP_M = 1;

/**
 * The part of the structure gauge round a station's loop that a footprint enters, or null when it
 * stays clear of it (as `gaugeIntrusion` says of the main line's). `chunkStart` is the world
 * distance of the box's chunk.
 */
export function loopIntrusion(box: Footprint, chunkStart: number, station: StationFeature): GaugePart | null {
  const { loop } = station;
  if (!loop) return null;
  const from = Math.max(chunkStart + box.x0, loop.start);
  const to = Math.min(chunkStart + box.x1, loop.end);
  for (let at = from; at <= to; at = at < to ? Math.min(at + GAUGE_STEP_M, to) : Infinity) {
    const part = gaugeIntrusionAt(box, { lateral: loopLateral(station, at) ?? 0, height: TRACK_BED_HEIGHT });
    if (part) return part;
  }
  return null;
}

/**
 * A place in a turnout that every wheel strikes, though the train keeps to the straight way: the tips of the
 * blades, and the frog, the gap where the loop's rail crosses ours.
 */
export interface Strike {
  readonly kind: 'blades' | 'frog';
  /** Its distance along the line (m). */
  readonly at: number;
}

/** From the blades to the frog (m): where the loop's track has come TRACK_GAUGE_M away. */
export const FROG_FROM_BLADES_M = (() => {
  let [near, far] = [0, LOOP_LEAD_M];
  for (let i = 0; i < 40; i++) {
    const middle = (near + far) / 2;
    if (LOOP_TRACK_SPACING_M * smooth(middle / LOOP_LEAD_M) < TRACK_GAUGE_M) near = middle;
    else far = middle;
  }
  return near;
})();

const NO_STRIKES: readonly Strike[] = Object.freeze([]);

/** What the wheels strike at a station, in order along the line: the turnouts at both ends of its loop; nothing where it has none. */
export function strikesOf({ loop }: StationFeature): readonly Strike[] {
  if (!loop) return NO_STRIKES;
  return freezeAll([
    { kind: 'blades', at: loop.start },
    { kind: 'frog', at: loop.start + FROG_FROM_BLADES_M },
    { kind: 'frog', at: loop.end - FROG_FROM_BLADES_M },
    { kind: 'blades', at: loop.end },
  ]);
}

const segmentStrikes = memoBySegment(4, (seed, k) => {
  const station = segmentFeatures(seed, k).find((f) => f.kind === 'station');
  return station ? strikesOf(station) : NO_STRIKES;
});

/**
 * {@link strikesOf} the station of the segment a distance lies in. A loop is far inside its segment, so no part of the
 * train is at a strike of another. Allocates nothing once found.
 */
export function strikesNear(seed: number, distance: number): readonly Strike[] {
  return segmentStrikes(seed, segmentIndexAt(seed, distance));
}
