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

/**
 * The tufts Low paints on a paddy's flat water, where no blades stand, so that they seem to stand up in the rows (#324; m unless it says otherwise,
 * pairs just planted and full):
 * - `deepM`: how far one stands behind the next in a row that runs away from the line, and `deepOff` how far nearer or farther than that;
 * - `along`: in a row along the line, one to each so many, and the `sway` (how far, radians a metre) that crowds them here and thins them there: even ones, passing at
 *   60 km/h at 30 frames a second, would pair up with their neighbours and seem to run back;
 * - `aside`: how far out of its place along the line each stands; `tall`, and the `least` one's share of it; `foot`, `head`: half as wide as it is there;
 * - `blades`: how many it has, the outer ones `lower` by that share, and `notch`: over what share of its height a blade tapers;
 * - `lines`: how many rows (or tufts of one) deep the tallest may hide what is behind it: the shader looks no farther;
 * - `mirror`: how strong it stands in the water at its foot;
 * - `thin`: from and to how large a share of its height a pixel is it goes over into the field's average, and `farM` between which distances out.
 */
export const RICE_TUFTS = {
  deepM: [0.95, 1.3],
  deepOff: 0.16,
  along: { everyM: 0.64, sway: [0.2, 1.7] },
  aside: 0.07,
  tall: [0.34, 0.75],
  least: 0.66,
  foot: [0.05, 0.11],
  head: [0.24, 0.42],
  blades: 4,
  lower: 0.5,
  notch: 0.75,
  lines: [1.7, 2.7],
  mirror: 0.34,
  thin: [0.12, 0.32],
  farM: [40, 62],
} as const;

const pair = (of: readonly [number, number]): string => of.map(f).join(', ');

/**
 * `riceTufts(place, size, eye, high, field, growth, px, stir)`: how much a tuft covers the water at `place` (0-1), and how light it is there (0 its foot, 1 its
 * tips). `place`, `size`: the place in the parcel and the parcel's size; `eye`: how far the place lies from the eye, along the line and out, and `high`
 * how far under it; `px`: how wide a pixel is there; `stir`: how far aside the waves push what the water mirrors. All in metres.
 *
 * A tuft is drawn where it would hide the water if it stood there. The ray from the eye to the water passes over a row of feet before the place at the height
 * `high * t`, `t` being the share of the way back from the place to the eye, so that is the height at which it meets a tuft of that row; and as far behind the place as
 * the next row lies, it meets, mirrored in the water, that row's tufts upside down. So each is fixed to its own foot, and passes as a thing that stands
 * there does. Three rows are looked at, the nearest first: two before the place and the one behind it, or, in a full field's rows
 * away from the line, whose tufts hide one another's feet, three before it.
 */
export const RICE_TUFTS_GLSL = /* glsl */ `
vec2 riceTufts(vec2 place, vec2 size, vec2 eye, float high, float field, float growth, float px, float stir) {
  bool along = riceAlong(field);
  bool close = !along && growth > 0.5;
  float lean = along ? riceAlongLean(field) : 0.0;
  float deep = along ? ${f(RICE.along.rowM)} : close ? ${f(RICE_TUFTS.deepM[1])} : ${f(RICE_TUFTS.deepM[0])};
  float cell = along ? ${f(RICE_TUFTS.along.everyM)} : ${f(RICE.rowM)};
  float foot = mix(${pair(RICE_TUFTS.foot)}, growth);
  float head = min(mix(${pair(RICE_TUFTS.head)}, growth), 0.5 * cell);
  float tall = mix(${pair(RICE_TUFTS.tall)}, growth);
  float lines = close ? ${f(RICE_TUFTS.lines[1])} : ${f(RICE_TUFTS.lines[0])};
  float from = place.y - lean * place.x;
  float way = eye.y - lean * eye.x;
  float last = floor(from / deep + (close ? ${f(RICE_TUFTS.deepOff / RICE_TUFTS.deepM[1] - 0.5)} : 0.5));
  float cover = 0.0;
  float light = 0.0;
  for (int i = 2; i >= 0; i--) {
    float k = last - float(i);
    float at = (k + 0.5) * deep;
    float t = (from - at) / way;
    // No taller than the rows looked at reach.
    float most = min(tall, high * lines * deep / (way * (1.0 - t)));
    if (high * abs(t) > most + ${f(RICE_TUFTS.deepOff)} * high / way) continue;
    float x = place.x - t * eye.x;
    float moved = along ? 0.618 * cell * k + ${f(RICE_TUFTS.along.sway[0])} * sin(${f(RICE_TUFTS.along.sway[1])} * x + 2.4 * k) : riceOffset(at, field);
    float column = floor((x - moved) / cell);
    vec3 dice = fract(vec3(column, k, column) * 0.1031);
    dice += dot(dice, dice.yzx + 33.33);
    float odd = fract((dice.x + dice.y) * dice.z);
    float other = fract(odd * 57.0);
    if (!along) {
      at += (odd * 2.0 - 1.0) * ${f(RICE_TUFTS.deepOff)};
      t = (from - at) / way;
      x = place.x - t * eye.x;
    }
    // None on the levees.
    vec2 stands = vec2((column + 0.5) * cell + moved, at + lean * place.x);
    vec2 inside = min(stands, size - stands);
    x -= stands.x + (other * 2.0 - 1.0) * ${f(RICE_TUFTS.aside)};
    // Its foot is round: its sides stand a little farther off.
    float z = high * t - min(0.1 * x * x / foot, 0.05);
    float s = abs(z) / (most * mix(${f(RICE_TUFTS.least)}, 1.0, fract(odd * 131.0)));
    if (s > 1.0 || min(inside.x, inside.y) < uLeveeWidth + 0.15) continue;
    // Its blades fan out from the foot, each tapering to its own tip; where they are as thin as a pixel, all of them are one.
    float wide = mix(foot, head * mix(0.8, 1.1, other), s * (0.75 + 0.25 * s));
    float u = (x - 0.24 * (odd - 0.5) * s * s + (z < 0.0 ? stir : 0.0)) / wide;
    float blade = clamp(floor((u * 0.5 + 0.5) * ${f(RICE_TUFTS.blades)}), 0.0, ${f(RICE_TUFTS.blades - 1)});
    float mid = (blade + 0.5) * ${f(2 / RICE_TUFTS.blades)} - 1.0;
    float narrow = wide * ${f(1 / RICE_TUFTS.blades)};
    float fine = 1.0 - smoothstep(0.5, 1.0, 0.5 * px / narrow);
    float own = mix(0.5, fract(odd * (17.0 + 23.0 * blade)), fine);
    float tip = (1.0 - ${f(RICE_TUFTS.lower)} * mix(min(u * u, 1.0), mid * mid, fine)) * mix(0.62, 1.0, own);
    float body = clamp((1.0 - s / tip) * ${f(1 / RICE_TUFTS.notch)}, 0.0, 1.15);
    float off = abs(u - mid) * ${f(RICE_TUFTS.blades)};
    float one = min(body, 1.0) * clamp((1.0 - abs(u)) * wide / px + 0.5, 0.0, 1.0);
    float each = clamp((body - off) * narrow / px + 0.5, 0.0, 1.0) * min(2.0 * body * narrow / px, 1.0);
    float here = (1.0 - cover) * mix(one, each, fine);
    if (z < 0.0) {
      here *= ${f(RICE_TUFTS.mirror)} * (1.0 - s);
    } else {
      light += here * clamp(1.2 * s + 0.6 * (own - 0.5) * clamp(2.0 - 2.5 * px / narrow, 0.0, 1.0) * max(1.0 - off * off, 0.0), 0.0, 1.0);
    }
    cover += here;
    if (cover > 0.98) break;
  }
  return vec2(cover, light / max(cover, 1e-3));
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
