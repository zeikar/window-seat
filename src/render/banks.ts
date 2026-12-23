import { FIELD_BANK } from '../config';
import type { GroundStrip } from '../world/generate';
import { GROUND_KIND, type GroundWriter } from './roads';

/*
 * The grassy banks along the fields' edges (world/farmland.ts, fieldBanks), in the middle band's one
 * ground mesh as the paddies' levees are (render/parcels.ts), in the levees' grass and rounded over
 * their width by the ground shader as those are, so they cost no draw call: a slope up from the near
 * edge, the crown behind it, and at each end a slope down along the line with its hip. Clipped to the chunk.
 */

/** The quads one bank is drawn with, and the most banks' a chunk draws (render/World.test.ts). */
export const QUADS_PER_BANK = 6;
export const MAX_BANK_QUADS = 24 * QUADS_PER_BANK;

/** How far back the bank's crown starts from its foot (m), at its near edge and at its ends. */
const SLOPE_M = 0.6;

export function writeBank(w: GroundWriter, s: GroundStrip, length: number): void {
  const { parcelX0: X0, parcelX1: X1, lateral0: l0, lateral1: l1, shade } = s;
  const high = FIELD_BANK.heightM;
  const back = l0 + SLOPE_M;
  // A piece from x0 to x1 and from a to b out, its heights at x0 (at a, at b) and at x1; the same frame across the bank for all.
  const piece = (x0: number, x1: number, a: number, b: number, h00: number, h01: number, h10: number, h11: number): void => {
    const c0 = Math.max(x0, 0);
    const c1 = Math.min(x1, length);
    if (c1 <= c0) return;
    const at = (from: number, to: number, x: number): number => from + ((to - from) * (x - x0)) / (x1 - x0);
    const near = at(h00, h10, c0);
    const far = at(h01, h11, c0);
    w.quad('up', c0, c1, a, b, near, far, GROUND_KIND.levee, shade, 0, a - l0, 0, b - a, 0, l1 - l0, false, at(h00, h10, c1) - near, at(h01, h11, c1) - far);
  };
  const m0 = X0 + SLOPE_M;
  const m1 = X1 - SLOPE_M;
  piece(m0, m1, l0, back, 0, high, 0, high);
  piece(m0, m1, back, l1, high, high, high, high);
  piece(X0, m0, l0, back, 0, 0, 0, high);
  piece(X0, m0, back, l1, 0, 0, high, high);
  piece(m1, X1, l0, back, 0, high, 0, 0);
  piece(m1, X1, back, l1, high, high, 0, 0);
}
