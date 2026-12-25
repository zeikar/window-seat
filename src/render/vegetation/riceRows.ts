import type { IUniform } from 'three';
import { BEANS, RICE } from '../../config';

// The rice's rows (#126; PLAN §6, "Vegetation"): the one rule by which both the blades (grass.ts,
// from Medium up) and the ground's painted rows (render/worldMaterials.ts) place a paddy's plants.
//
// A field's rows run away from the line, RICE.rowM apart along it, each through
// x = parcelX0 + (k + ½) · rowM + offset(lateral): all of a field's leaning alike, by its hash (its
// parcel's shade), and a few centimetres off straight. From the seat one looks along them, and sees
// the water between: rows along the line hide it behind one another. They sweep past, so
// their spacing keeps the step of a frame well under half a row (RICE.rowM; riceRows.test.ts).

const f = (x: number): string => (Number.isInteger(x) ? x.toFixed(1) : String(x));
const TAU = 6.283185307;
/** How long the rice in a just planted and in a full field has grown, 0–1: the least and the most of each. */
const YOUNG = [0.1, 0.35] as const;
const FULL = [0.75, 1] as const;

/**
 * - `riceOffset(l, field)`: how far a field's rows have moved along the line `l` metres out;
 * - `riceGrowth(field)`: how far its rice has grown, 0 (still open water) to 1 (full).
 * - `beanField(field)`: whether a dry field is under soybeans (#223), which stand in the same rows: 1 or 0.
 * `field` is the parcel's shade.
 */
export const RICE_ROWS_GLSL = /* glsl */ `
float riceOffset(float l, float field) {
  return (fract(field * 17.0) * 2.0 - 1.0) * ${f(RICE.lean)} * l + ${f(RICE.swayM)} * sin(${f(TAU / RICE.swayLengthM)} * l + ${f(TAU)} * field);
}
float riceGrowth(float field) {
  float stage = fract(field * ${f(RICE.stages)});
  float within = fract(field * 29.0);
  return stage < ${f(RICE.openShare)} ? 0.0 : stage < ${f(RICE.openShare + RICE.youngShare)} ? mix(${f(YOUNG[0])}, ${f(YOUNG[1])}, within) : mix(${f(FULL[0])}, ${f(FULL[1])}, within);
}
float beanField(float field) {
  return step(fract(field * 19.0), ${f(BEANS.share)});
}
`;

const fract = (x: number): number => x - Math.floor(x);

/** `riceOffset` on the CPU. */
export function riceOffset(l: number, field: number): number {
  return (fract(field * 17) * 2 - 1) * RICE.lean * l + RICE.swayM * Math.sin((TAU / RICE.swayLengthM) * l + TAU * field);
}

/** `riceGrowth` on the CPU. */
export function riceGrowth(field: number): number {
  const stage = fract(field * RICE.stages);
  if (stage < RICE.openShare) return 0;
  const [least, most] = stage < RICE.openShare + RICE.youngShare ? YOUNG : FULL;
  return least + (most - least) * fract(field * 29);
}

/** `beanField` on the CPU. */
export function beanField(field: number): boolean {
  return fract(field * 19) <= BEANS.share;
}

const ranges = new WeakMap<object, IUniform<number>>();

/** How far out (m, lateral) a look's rice blades stand, 0 without any: past it the ground paints the plants. */
export function riceRange(look: object): IUniform<number> {
  let range = ranges.get(look);
  if (!range) {
    range = { value: 0 };
    ranges.set(look, range);
  }
  return range;
}
