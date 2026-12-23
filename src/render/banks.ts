import { FIELD_BANK, LEVEE_HEIGHT_M } from '../config';
import type { GroundStrip } from '../world/generate';
import { ownsPoint } from '../world/line';
import { GROUND_KIND, type GroundWriter } from './roads';

/*
 * The grassy banks along the fields' edges (world/farmland.ts, fieldBanks), in the middle band's one
 * ground mesh as the paddies' levees are (render/parcels.ts), in the levees' grass, so they cost no
 * draw call: a low outer step, the bank's top behind it and its ends. Drawn where they lie in the chunk; an
 * end by the chunk that holds it.
 */

/** The quads one bank is drawn with, and the most banks' a chunk draws (render/World.test.ts). */
export const QUADS_PER_BANK = 6;
export const MAX_BANK_QUADS = 24 * QUADS_PER_BANK;

/** How far back the bank's top is from its foot (m): the outer step's width. */
const STEP_M = 0.5;

export function writeBank(w: GroundWriter, s: GroundStrip, length: number): void {
  const k = GROUND_KIND.levee;
  const a = Math.max(s.parcelX0, 0);
  const b = Math.min(s.parcelX1, length);
  if (b <= a) return;
  const { lateral0: l0, lateral1: l1, shade } = s;
  const low = LEVEE_HEIGHT_M;
  const high = FIELD_BANK.heightM;
  const back = l0 + STEP_M;
  w.quad('-lateral', a, b, l0, l0, 0, low, k, shade, 0, 0, 0, 0, 0, 0);
  w.quad('up', a, b, l0, back, low, low, k, shade, 0, 0, 0, 0, 0, 0);
  w.quad('-lateral', a, b, back, back, low, high, k, shade, 0, 0, 0, 0, 0, 0);
  w.quad('up', a, b, back, l1, high, high, k, shade, 0, 0, 0, 0, 0, 0);
  for (const [x, facing] of [[s.parcelX0, '-x'], [s.parcelX1, '+x']] as const) {
    if (ownsPoint({ length }, x)) w.quad(facing, x, x, back, l1, 0, high, k, shade, 0, 0, 0, 0, 0, 0);
  }
}
