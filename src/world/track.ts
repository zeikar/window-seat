import { TRACK_BED_HEIGHT } from '../config';

/** The track centreline at a distance along the line, in world units (m). */
export interface TrackPoint {
  /** Lateral offset of the centreline from the line's reference axis. */
  readonly lateral: number;
  /** Height of the running surface above the ground datum. */
  readonly height: number;
}

const STRAIGHT: TrackPoint = Object.freeze({ lateral: 0, height: TRACK_BED_HEIGHT });

/**
 * The track centreline as a function of distance along the line. Phase 1's line is straight
 * and level wherever anything is built to it; between, it rises and falls (world/rise.ts). Curves would change only this function.
 */
export function trackCentreline(_distance: number): TrackPoint {
  return STRAIGHT;
}

/**
 * Offset of a chunk's origin from the train, `chunk start - train distance`. Both inputs are
 * float64 and may be huge; the result is small near the visible window, so a chunk placed at
 * it (with content at chunk-local `x`) never hands float32 a large value.
 */
export function chunkOffset(chunkStart: number, trainDistance: number): number {
  return chunkStart - trainDistance;
}

/**
 * Camera-relative along-line position of a point stored chunk-locally: the subtraction of the
 * two large values happens first, in float64, and only then is the small local `x` added.
 */
export function cameraRelative(chunkStart: number, localX: number, trainDistance: number): number {
  return chunkOffset(chunkStart, trainDistance) + localX;
}
