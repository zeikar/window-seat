import type { Random } from '../../sim/random';
import { clamp, mix, type Stroke } from './treePlan';

/*
 * What the pictures a wood is closed with are made of (standPictures.ts, mixedPictures.ts): bark, and a wood's inside
 * in its one scale from the shade at the eye's side to the light at its far edge.
 */

/** Bark's long fibres along an upright trunk: darker and lighter runs, by how the light takes them. */
export function fibres(out: Stroke[], x: number, w: number, y0: number, y1: number, n: number, dim: number, z: number, rng: Random): void {
  for (let i = 0; i < n; i++) {
    const u = rng.range(-0.8, 0.8);
    const long = rng.range(0.02, 0.05);
    out.push({ x: x + u * w, y: mix(y0 + long, y1 - long, rng.next()), hl: long, hw: w * rng.range(0.1, 0.22), turn: Math.PI / 2, nx: clamp(0.5 * u + rng.range(-0.35, 0.35), -0.9, 0.9), ny: -dim, tone: rng.range(0.02, 0.1), z });
  }
}

/**
 * A wood's inside is painted in one step from its trunks' shade to the light between them (palette.ts,
 * `woodLight` and `caneLight`): `deep` 0 stands at the eye's side, 1 is the open light at the wood's far edge. `lit` makes it brighter
 * or darker than its height has it (0.5: as it is). A dab under WOOD_TONE in a wall's picture is read so (treeCards.ts).
 */
export const inside = (deep: number, lit = 0.5): Pick<Stroke, 'nx' | 'ny' | 'tone'> => ({ nx: deep * 2 - 1, ny: lit * 2 - 1, tone: 0.04 });

/** An upright run of paint from `y0` to `y1`, `w0` wide at its foot and `w1` at its head, in dabs short enough to stay inside a picture `half` wide either way. */
export function upright(out: Stroke[], x: number, y0: number, y1: number, w0: number, w1: number, half: number, paint: Pick<Stroke, 'nx' | 'ny' | 'tone'>, z: number, rooted = false): void {
  const long = Math.min((y1 - y0) / 3, 0.13, half - Math.abs(x) - 0.012);
  if (long < 0.01) return;
  // Short ones, by a picture's side, lie closer: their ends would notch the edge that shows before the next card, and it would glitter going by.
  const n = Math.ceil((y1 - y0 - 2 * long) / (long * (long < 0.07 ? 0.3 : 0.7)));
  for (let i = 0; i <= n; i++) out.push({ x, y: mix(y0 + long, y1 - long, i / n), hl: long, hw: mix(w0, w1, i / n), turn: Math.PI / 2, ...paint, z });
  if (rooted) out.push({ x, y: y0 + long * 0.4, hl: long, hw: w0, turn: Math.PI / 2, ...paint, z, rooted });
}

/** Undergrowth inside a wood: a low mound of leaves against the light, `r` half as wide and `high`. */
export function scrub(out: Stroke[], x: number, y: number, r: number, high: number, deep: number, z: number, half: number, rng: Random): void {
  const n = 26;
  for (let i = 0; i < n; i++) {
    const u = ((i + 0.5) / n) * 2 - 1;
    const top = high * (1 - u * u) ** 0.6 * rng.range(0.75, 1.1) + 0.006;
    out.push({ x: clamp(x + u * r, -half + 0.05, half - 0.05), y: y + top * 0.45, hl: top * 0.62, hw: Math.max(r * 0.16, 0.008), turn: Math.PI / 2 - u * 0.4, ...inside(deep), z, rooted: true });
    out.push({ x: clamp(x + u * r, -half + 0.05, half - 0.05), y: y + top, hl: rng.range(0.009, 0.016), hw: rng.range(0.006, 0.01), turn: rng.range(-0.8, 0.8), ...inside(deep), z });
  }
}

/** Sprays of leaves hanging into the light from the crowns, `y` their middle: soft ones, `deep` in. */
export function sprays(out: Stroke[], x: number, y: number, r: number, deep: number, z: number, half: number, rng: Random): void {
  const n = 18;
  for (let i = 0; i < n; i++) {
    const u = rng.range(-1, 1);
    const v = rng.range(-1, 1) * Math.sqrt(1 - u * u);
    const side = u < 0 ? -1 : 1;
    out.push({ x: clamp(x + u * r, -half + 0.05, half - 0.05), y: y + v * r * 0.6, hl: rng.range(0.016, 0.03), hw: rng.range(0.006, 0.01), turn: side * rng.range(-1.35, -0.75), ...inside(deep + rng.range(-0.06, 0.06)), z: z + 0.0001 * i });
  }
}
