import { LEVEE_HEIGHT_M, LEVEE_WIDTH_M } from '../config';
import type { GroundStrip } from '../world/generate';
import { GROUND_KIND, type GroundKind, type GroundWriter } from './roads';

/*
 * The parcels' ground (world/generate.ts, groundStrips; world/landuse.ts), drawn into the middle
 * band's ground (render/ChunkBuilder.ts, MiddleSlot) in the same dynamic mesh and the same ground
 * material as the lanes, farm tracks and ditches (render/roads.ts), refilled per chunk, so they
 * add no draw call and no program on any preset.
 *
 * - A strip is one flat quad, with `local` its place within the whole parcel (from the parcel's
 *   real start along the line, even where a chunk edge cuts it) and `size` the parcel's, so the
 *   ground shader paints the levee band round the parcel where it really ends.
 * - A paddy block has levees on all four sides: low grassy ridges LEVEE_WIDTH_M wide and
 *   LEVEE_HEIGHT_M high on its painted band, each a box: its top, the face it turns to the line
 *   (along the line) and its faces across the line (round the parcel's ends, the outer end
 *   faces covering the long levees' ends). Faces turned away from the line (+lateral) are left
 *   out: the camera is always nearer the line than any of them. Like the strip, a levee follows
 *   the parcel's whole extent: its tops and the faces along the line are clipped to the chunk,
 *   and a face across the line at `x` is drawn by the chunk that holds `x`, so neighbouring
 *   chunks meet with no gap and no face twice.
 */

/** The most quads one paddy's levees are drawn with. */
export const QUADS_PER_PADDY = 10;
/**
 * The most paddies' levees a chunk draws: every parcel a paddy would be the land use's
 * MAX_LAND_PARCELS_PER_CHUNK, but paddies are farmland's PADDY_SHARE of a few rows (at most 19
 * in a chunk over 300 seeds × 300 chunks), so the pool is sized from that with headroom
 * (render/World.test.ts checks a sample of chunks stays within 80% of it). A chunk beyond it
 * would drop the extra levees, not fail.
 */
export const MAX_LEVEED_PADDIES = 32;
/** The most quads a chunk's levees are drawn with. */
export const MAX_LEVEE_QUADS = MAX_LEVEED_PADDIES * QUADS_PER_PADDY;

/** Whether a face across the line at chunk-local `x` is the chunk's to draw (world/line.ts, ownsPoint). */
const owns = (length: number, x: number): boolean => x >= 0 && x < length;

/** A strip: one flat quad of `kind`, its levee frame the whole parcel's. */
export function writeStrip(w: GroundWriter, s: GroundStrip, kind: GroundKind): void {
  const dx = s.parcelX1 - s.parcelX0;
  const dl = s.lateral1 - s.lateral0;
  w.quad('up', s.x0, s.x1, s.lateral0, s.lateral1, 0, 0, kind, s.shade, s.x0 - s.parcelX0, 0, s.x1 - s.x0, dl, dx, dl);
}

/**
 * A paddy block's levees, within a chunk `length` long. A parcel narrower than two levees
 * either way is all levee along that way: its levees there are the whole parcel.
 */
export function writeLevees(w: GroundWriter, s: GroundStrip, length: number): void {
  const k = GROUND_KIND.levee;
  const h = LEVEE_HEIGHT_M;
  const X0 = s.parcelX0;
  const X1 = s.parcelX1;
  const L0 = s.lateral0;
  const L1 = s.lateral1;
  const wx = Math.min(LEVEE_WIDTH_M, (X1 - X0) / 2);
  const wl = Math.min(LEVEE_WIDTH_M, (L1 - L0) / 2);
  const a = Math.max(X0, 0);
  const b = Math.min(X1, length);
  if (b <= a) return;
  // A levee's top, with its place across its own width in `local` and that width in `size`, for the
  // shader to round it over; the side along it is 0, no slope that way.
  const top = (x0: number, x1: number, l0: number, l1: number, axis: 'along' | 'across'): void => {
    const c0 = Math.max(x0, a);
    const c1 = Math.min(x1, b);
    if (c1 <= c0 || l1 <= l0) return;
    if (axis === 'along') w.quad('up', c0, c1, l0, l1, h, h, k, s.shade, 0, 0, 0, l1 - l0, 0, l1 - l0);
    else w.quad('up', c0, c1, l0, l1, h, h, k, s.shade, c0 - x0, 0, c1 - c0, 0, x1 - x0, 0);
  };
  const front = (x0: number, x1: number, l: number): void => {
    const c0 = Math.max(x0, a);
    const c1 = Math.min(x1, b);
    if (c1 > c0) w.quad('-lateral', c0, c1, l, l, 0, h, k, s.shade, 0, 0, 0, 0, 0, 0);
  };
  const end = (x: number, facing: '+x' | '-x', l0: number, l1: number): void => {
    if (owns(length, x) && l1 > l0) w.quad(facing, x, x, l0, l1, 0, h, k, s.shade, 0, 0, 0, 0, 0, 0);
  };
  // The long levees along the line, at the parcel's near and far edges: their tops, and the
  // faces they turn to the line (the far one's between the levees across the line).
  top(X0, X1, L0, L0 + wl, 'along');
  top(X0, X1, L1 - wl, L1, 'along');
  front(X0, X1, L0);
  front(X0 + wx, X1 - wx, L1 - wl);
  // The levees across the line at its ends, between the long ones: their tops, the parcel's
  // end faces (covering the long levees' ends too) and their inner faces over the water.
  top(X0, X0 + wx, L0 + wl, L1 - wl, 'across');
  top(X1 - wx, X1, L0 + wl, L1 - wl, 'across');
  end(X0, '-x', L0, L1);
  end(X1, '+x', L0, L1);
  end(X0 + wx, '+x', L0 + wl, L1 - wl);
  end(X1 - wx, '-x', L0 + wl, L1 - wl);
}
