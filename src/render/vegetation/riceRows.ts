import type { IUniform } from 'three';
import { DRY_CROPS, RICE } from '../../config';
import { dryCrop } from '../../world/crops';

// The rice's rows (#126; PLAN §6, "Vegetation"): the one rule by which both the blades (grass.ts,
// from Medium up) and the ground's painted rows (render/worldMaterials.ts) place a paddy's plants.
//
// A field's rows run away from the line, RICE.rowM apart along it, each through
// x = parcelX0 + (k + ½) · rowM + offset(lateral): all of a field's leaning alike, by its hash (its
// parcel's shade), and a few centimetres off straight. From the seat one looks along them, and sees
// the water between: rows along the line hide it behind one another. They sweep past, so
// their spacing keeps the step of a frame well under half a row (RICE.rowM; riceRows.test.ts).
//
// In a share of the fields (RICE.along, #302) they run nearly along the line instead, wider apart, as rows seen from
// the side: the train runs along them, so they never strobe. Row k there lies at
// l = (k + ½) · along.rowM + lean · x, `x` and `l` from the parcel's own corner.

const f = (x: number): string => (Number.isInteger(x) ? x.toFixed(1) : String(x));
const TAU = 6.283185307;
/** How long the rice in a just planted and in a full field has grown, 0–1: the least and the most of each. */
const YOUNG = [0.1, 0.35] as const;
const FULL = [0.75, 1] as const;

/**
 * - `riceOffset(l, field)`: how far a field's rows have moved along the line `l` metres out;
 * - `riceAlong(field)`: whether its rows run along the line; `riceAlongLean(field)`: how far (m) they come out a metre along it;
 * - `riceTone(field)`: where its green lies between a deep field's and a lit one's (materials.ts, RICE_TONES), 0-1;
 * - `riceGrowth(field)`: how far its rice has grown, 0 (still open water) to 1 (full).
 * - `rowCrop(field)`: which crop a dry field has in the same rows (world/crops.ts, dryCrop): 1 soybeans (#223), 2 sweet potatoes (#238), else 0;
 * - `sunflowerField(field)`: whether it is under sunflowers: 1 or 0.
 * `field` is the parcel's shade.
 */
export const RICE_ROWS_GLSL = /* glsl */ `
float riceOffset(float l, float field) {
  return (fract(field * 17.0) * 2.0 - 1.0) * ${f(RICE.lean)} * l + ${f(RICE.swayM)} * sin(${f(TAU / RICE.swayLengthM)} * l + ${f(TAU)} * field);
}
bool riceAlong(float field) {
  return fract(field * 23.0) < ${f(RICE.along.share)};
}
float riceAlongLean(float field) {
  return (fract(field * 37.0) * 2.0 - 1.0) * ${f(RICE.along.lean)};
}
float riceTone(float field) {
  return fract(field * 31.0);
}
float riceGrowth(float field) {
  float stage = fract(field * ${f(RICE.stages)});
  float within = fract(field * 29.0);
  return stage < ${f(RICE.openShare)} ? 0.0 : stage < ${f(RICE.openShare + RICE.youngShare)} ? mix(${f(YOUNG[0])}, ${f(YOUNG[1])}, within) : mix(${f(FULL[0])}, ${f(FULL[1])}, within);
}
float rowCrop(float field) {
  float turn = fract(field * 13.0);
  return fract(field * 19.0) <= ${f(DRY_CROPS.beans)} ? 1.0 : turn >= ${f(DRY_CROPS.sunflowers)} && turn < ${f(DRY_CROPS.sunflowers + DRY_CROPS.potatoes)} ? 2.0 : 0.0;
}
float sunflowerField(float field) {
  return fract(field * 19.0) > ${f(DRY_CROPS.beans)} && fract(field * 13.0) < ${f(DRY_CROPS.sunflowers)} ? 1.0 : 0.0;
}
`;

const fract = (x: number): number => x - Math.floor(x);

/** `riceOffset` on the CPU. */
export function riceOffset(l: number, field: number): number {
  return (fract(field * 17) * 2 - 1) * RICE.lean * l + RICE.swayM * Math.sin((TAU / RICE.swayLengthM) * l + TAU * field);
}

/** `riceAlong` on the CPU. */
export const riceAlong = (field: number): boolean => fract(field * 23) < RICE.along.share;
/** `riceAlongLean` on the CPU. */
export const riceAlongLean = (field: number): number => (fract(field * 37) * 2 - 1) * RICE.along.lean;

/** `riceGrowth` on the CPU. */
export function riceGrowth(field: number): number {
  const stage = fract(field * RICE.stages);
  if (stage < RICE.openShare) return 0;
  const [least, most] = stage < RICE.openShare + RICE.youngShare ? YOUNG : FULL;
  return least + (most - least) * fract(field * 29);
}

/** Whether a dry field has a crop in the rice's rows: `rowCrop` on the CPU. */
export function rowCrop(field: number): boolean {
  const crop = dryCrop(field);
  return crop === 'beans' || crop === 'potatoes';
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
