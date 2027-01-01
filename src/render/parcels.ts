import { CHUNK_LENGTH, LEVEE_HEIGHT_M, LEVEE_LUMPS, LEVEE_WIDTH_M } from '../config';
import { standsIn, type YardGround } from '../world/gardens';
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
 * - A paddy block has levees on all four sides: low grassy banks LEVEE_WIDTH_M wide on its painted
 *   band, each two slopes that meet LEVEE_HEIGHT_M up along its middle. The two along the line run
 *   between the middles of the two across it, which run between theirs, and a hip closes each of the
 *   near corners. Those nearest the line are uneven along the top (LEVEE_LUMPS). Their
 *   normals point up, so the ground shader rounds a levee over its whole width, and no slope of
 *   it falls in the shadow band as an upright face would. Like the strip, a levee follows the
 *   parcel's whole extent and is clipped to the chunk, so neighbouring chunks meet with no gap.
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
/** The most quads more that a chunk's nearest levees take for their uneven tops: the row nearest the line, however it is cut. */
export const MAX_LUMP_QUADS = 2 * (Math.ceil(CHUNK_LENGTH / LEVEE_LUMPS.stepM) + 6);
/** The most quads a chunk's levees are drawn with. */
export const MAX_LEVEE_QUADS = MAX_LEVEED_PADDIES * QUADS_PER_PADDY + MAX_LUMP_QUADS;

/** A strip: one flat quad of `kind`, its levee frame the whole parcel's. */
export function writeStrip(w: GroundWriter, s: GroundStrip, kind: GroundKind): void {
  const dx = s.parcelX1 - s.parcelX0;
  const dl = s.lateral1 - s.lateral0;
  w.quad('up', s.x0, s.x1, s.lateral0, s.lateral1, 0, 0, kind, s.shade, s.x0 - s.parcelX0, 0, s.x1 - s.x0, dl, dx, dl);
}

/** The most beds and worn ways of a chunk's gardens and yards, a quad each (#350): the most over 180 seeds × 200 chunks is 238, and render/World.test.ts holds a sample to 80% of it. */
export const MAX_YARD_QUADS = 320;
/** How far over the yard's own ground they lie (m): enough to be told from it as far out as one is seen. */
const YARD_LIFT_M = 0.035;

/**
 * The beds of the gardens and the ways worn over the yards (world/gardens.ts), each a quad over its lot's own ground in the same kind, told from it by its `shade`:
 * below 0 a bed's, −3 for its earth and, out where no plant of it stands, −1 less its greens' tone; and a way's −1 less its yard's shade, −3 less it with stones.
 */
export function writeYardGround(w: GroundWriter, ground: readonly YardGround[]): void {
  for (const g of ground) {
    if (g.kind === 'bed') {
      const [dx, dl] = [g.x1 - g.x0, g.lateral1 - g.lateral0];
      w.quad('up', g.x0, g.x1, g.lateral0, g.lateral1, YARD_LIFT_M, YARD_LIFT_M, GROUND_KIND.garden, g.crop && !standsIn(g) ? -1 - g.tone : -3, 0, 0, dx, dl, dx, dl);
      continue;
    }
    const long = Math.hypot(g.x1 - g.x0, g.lateral1 - g.lateral0);
    const [ax, al] = [((g.lateral1 - g.lateral0) / long) * (g.wide / 2), (-(g.x1 - g.x0) / long) * (g.wide / 2)];
    w.top([[g.x0 - ax, g.lateral0 - al], [g.x0 + ax, g.lateral0 + al], [g.x1 + ax, g.lateral1 + al], [g.x1 - ax, g.lateral1 - al]], YARD_LIFT_M / 2, GROUND_KIND.yard, (g.stones ? -3 : -1) - g.shade, [[0, 0], [g.wide, 0], [g.wide, long], [0, long]], [g.wide, long]);
  }
}

/** How much higher (m) than the rest a levee along the line stands at its step `k`; whole steps are fixed to the parcel. */
function lump(s: GroundStrip, k: number): number {
  const h = Math.sin(k * 12.9898 + s.shade * 78.233) * 43758.5453;
  return LEVEE_LUMPS.riseM * (h - Math.floor(h));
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
  // A slope of a levee from x0 to x1 and l0 to l1, its heights at its corners (at x0: h00 at l0,
  // h01 at l1; at x1: h10, h11), clipped to the chunk. The shader rounds the levee over its width:
  // `local` is the place across it, `size` that width; the side along it is 0.
  const slope = (x0: number, x1: number, l0: number, l1: number, h00: number, h01: number, h10: number, h11: number, axis: 'along' | 'across', from: number): void => {
    const a = Math.max(x0, 0);
    const b = Math.min(x1, length);
    if (b <= a || l1 <= l0) return;
    const p = (a - x0) / (x1 - x0);
    const q = (b - x0) / (x1 - x0);
    const near = h00 + (h10 - h00) * p;
    const far = h01 + (h11 - h01) * p;
    const rise0 = (h10 - h00) * (q - p);
    const rise1 = (h11 - h01) * (q - p);
    if (axis === 'along') w.quad('up', a, b, l0, l1, near, far, k, s.shade, 0, from, 0, l1 - l0, 0, wl, false, rise0, rise1);
    else w.quad('up', a, b, l0, l1, near, far, k, s.shade, from + (a - x0), 0, b - a, 0, wx, 0, false, rise0, rise1);
  };
  const mx = wx / 2;
  const ml = wl / 2;
  // The long levees along the line, at the parcel's near and far edges.
  const along = (l0: number, uneven: boolean): void => {
    const x0 = X0 + mx;
    const x1 = X1 - mx;
    let k0 = 0;
    for (let a = x0; a < x1; ) {
      const b = uneven && x0 + (k0 + 1.5) * LEVEE_LUMPS.stepM < x1 ? x0 + (k0 + 1) * LEVEE_LUMPS.stepM : x1;
      // Its ends meet the levees across the line at their height.
      const ha = h + (uneven && a > x0 ? lump(s, k0) : 0);
      const hb = h + (uneven && b < x1 ? lump(s, k0 + 1) : 0);
      slope(a, b, l0, l0 + ml, 0, ha, 0, hb, 'along', 0);
      slope(a, b, l0 + ml, l0 + wl, ha, 0, hb, 0, 'along', ml);
      a = b;
      k0++;
    }
  };
  along(L0, L0 < LEVEE_LUMPS.toM);
  along(L1 - wl, false);
  // The levees across the line at its ends, and the hips at the near corners.
  const l0 = L0 + ml;
  const l1 = L1 - ml;
  slope(X0, X0 + mx, l0, l1, 0, 0, h, h, 'across', 0);
  slope(X0 + mx, X0 + wx, l0, l1, h, h, 0, 0, 'across', mx);
  slope(X1 - wx, X1 - mx, l0, l1, 0, 0, h, h, 'across', 0);
  slope(X1 - mx, X1, l0, l1, h, h, 0, 0, 'across', mx);
  slope(X0, X0 + mx, L0, l0, 0, 0, 0, h, 'along', 0);
  slope(X1 - mx, X1, L0, l0, 0, h, 0, 0, 'along', 0);
}
