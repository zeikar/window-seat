import type { IUniform } from 'three';
import { DRY_CROPS, RICE, SEASON_FIELDS } from '../../config';
import type { Season } from '../../sim/season';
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
 * - `riceGrowth(field)`: how far its rice has grown in the season there is (seasonLook.ts, uFieldSeason), 0 (open water, or cut) to 1 (full).
 * - `riceSway(growth)`: its share of the waves the wind sends over it (wind.ts): they pale the green, and would turn a ripe field's gold to sand;
 * - `rowCrop(field)`: which crop a dry field has in the same rows (world/crops.ts, dryCrop): 1 soybeans (#223), 2 sweet potatoes (#238), else 0;
 * - `sunflowerField(field)`: whether it is under sunflowers: 1 or 0. Neither is any but in summer;
 * - `fallowField(field)`: whether its crop is out of season, and it lies dug: 1 or 0.
 * `field` is the parcel's shade.
 */
export const RICE_ROWS_GLSL = /* glsl */ `
uniform vec4 uFieldSeason;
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
  if (stage < ${f(RICE.openShare)}) return 0.0;
  return (stage < ${f(RICE.openShare + RICE.youngShare)} ? mix(${f(YOUNG[0])}, ${f(YOUNG[1])}, within) : mix(${f(FULL[0])}, ${f(FULL[1])}, within)) * uFieldSeason.x + uFieldSeason.y;
}
float riceSway(float growth) {
  return growth * (1.0 - 0.6 * uFieldSeason.y);
}
float rowCrop(float field) {
  if (uFieldSeason.w < 0.5) return 0.0;
  float turn = fract(field * 13.0);
  return fract(field * 19.0) <= ${f(DRY_CROPS.beans)} ? 1.0 : turn >= ${f(DRY_CROPS.sunflowers)} && turn < ${f(DRY_CROPS.sunflowers + DRY_CROPS.potatoes)} ? 2.0 : 0.0;
}
float fallowField(float field) {
  return uFieldSeason.w < 0.5 && (fract(field * 19.0) <= ${f(DRY_CROPS.beans)} || fract(field * 13.0) < ${f(DRY_CROPS.sunflowers + DRY_CROPS.potatoes)}) ? 1.0 : 0.0;
}
float sunflowerField(float field) {
  return uFieldSeason.w > 0.5 && fract(field * 19.0) > ${f(DRY_CROPS.beans)} && fract(field * 13.0) < ${f(DRY_CROPS.sunflowers)} ? 1.0 : 0.0;
}
`;

/**
 * The tufts Low paints on a paddy's flat water, where no blades stand, so that they seem to stand up in the rows (#324; m unless it says otherwise,
 * pairs just planted and full):
 * - `deepM`: how far one stands behind the next in a row that runs away from the line, and `deepOff` how far nearer or farther than that;
 * - `along`: in a row along the line, one to each so many, and the `sway` (how far, radians a metre) that crowds them here and thins them there: even ones, passing at
 *   60 km/h at 30 frames a second, would pair up with their neighbours and seem to run back;
 * - `aside`: how far out of its place along the line each stands; `tall`, and the `least` one's share of it; `foot`, `head`: half as wide as it is there;
 * - `blades`: how many it has, the outer ones `lower` by that share, and `notch`: over what share of its height a blade tapers. Both of these go over to their second,
 *   blunter value, and its edges grow `soft` by that share, as a pixel grows from the one to the other share of `head` in `coarse`: on a phone held sideways, where a
 *   tuft is five pixels high, fine tips would be lost and leave a dot;
 * - `lines`: how many rows (or tufts of one) deep the tallest may hide what is behind it: the shader looks no farther;
 * - `room`: one near a levee is no taller than the water seen behind it, on which it is painted, and it is gone where that is the first of these shares of its height;
 * - `mirror`: how strong it stands in the water at its foot;
 * - `merge`: where one row (or tuft of one) lies fewer pixels behind the next than the first number of `px`, down to the second, they run together, in a row away
 *   from the line into a stroke, half as wide as `wide` says and as strong as `cover`, and in rows along it into their average;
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
  blades: 3,
  lower: [0.5, 0.1],
  notch: [0.75, 0.4],
  coarse: [0.1, 0.28],
  soft: 0.25,
  lines: [1.7, 2.7],
  room: [0.25, 0.5],
  mirror: 0.34,
  merge: { px: { young: [2.6, 1.1], full: [3.8, 1.9] }, wide: [0.07, 0.2], cover: 0.7 },
  thin: [0.3, 0.6],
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
 * away from the line, whose tufts hide one another's feet, three before it, and nothing mirrored.
 */
export const RICE_TUFTS_GLSL = /* glsl */ `
// A row away from the line whose tufts run together: a stroke as wide as they are, and as far as they stand up before the water behind (\`up\`, as a share of the height of the eye).
vec2 riceStroke(vec2 place, vec2 eye, float high, float field, float growth, float px, float up) {
  float wide = mix(${pair(RICE_TUFTS.merge.wide)}, growth);
  // How far it runs aside on the way out to the place.
  float slant = eye.x - eye.y * (riceOffset(place.y + 0.5, field) - riceOffset(place.y - 0.5, field));
  float over = clamp(up * slant, ${f(-0.4 * RICE.rowM)}, ${f(0.4 * RICE.rowM)});
  float off = abs(fract((place.x - 0.5 * over - riceOffset(place.y, field)) * ${f(1 / RICE.rowM)}) - 0.5) * ${f(RICE.rowM)};
  float soft = px * length(vec2(1.0, slant / high));
  float stroke = clamp((wide + 0.5 * abs(over) - off) / soft + 0.5, 0.0, 1.0) * min(2.0 * wide / soft, 1.0);
  // Its average where the strokes are too close to draw.
  stroke = mix(stroke, (1.4 * wide + 0.7 * abs(over)) * ${f(1 / RICE.rowM)}, smoothstep(${f(0.35 * RICE.rowM)}, ${f(0.7 * RICE.rowM)}, soft));
  return vec2(${f(RICE_TUFTS.merge.cover)} * stroke, 0.4);
}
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
  // Where they run together, by how many pixels one lies behind the next.
  float merged = 1.0 - smoothstep(mix(${pair([RICE_TUFTS.merge.px.young[1], RICE_TUFTS.merge.px.full[1]])}, growth), mix(${pair([RICE_TUFTS.merge.px.young[0], RICE_TUFTS.merge.px.full[0]])}, growth), deep * high / (way * px));
  vec2 together = vec2(0.0);
  if (merged > 0.0) {
    together = along ? vec2(head / cell * min(tall * way / (high * deep), 1.0), 0.6) : riceStroke(place, eye, high, field, growth, px, min(tall / high, lines * deep / way));
    if (merged == 1.0) return together;
  }
  float coarse = smoothstep(${pair(RICE_TUFTS.coarse)}, px / head);
  float lower = mix(${pair(RICE_TUFTS.lower)}, coarse);
  float taper = mix(${pair([1 / RICE_TUFTS.notch[0], 1 / RICE_TUFTS.notch[1]])}, coarse);
  px *= 1.0 + ${f(RICE_TUFTS.soft)} * coarse;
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
    // Its foot is round: its sides stand a little farther off.
    vec2 stands = vec2((column + 0.5) * cell + moved, at + lean * place.x);
    x -= stands.x + (other * 2.0 - 1.0) * ${f(RICE_TUFTS.aside)};
    float z = high * t - min(0.1 * x * x / foot, 0.05);
    vec2 inside = min(stands, size - stands);
    if (min(inside.x, inside.y) < uLeveeWidth + 0.15 || (close && z < 0.0)) continue;
    // None on the levees, nor taller than the water behind it, seen from the eye, reaches.
    vec2 past = stands - place + eye;
    vec2 water = (mix(stands, size - stands, step(0.0, past)) - uLeveeWidth) / max(abs(past), 1e-3);
    float behind = min(water.x, water.y);
    float height = most * mix(${f(RICE_TUFTS.least)}, 1.0, fract(odd * 131.0));
    float room = high * behind / ((1.0 + behind) * height);
    float left = min(room, 1.0);
    float s = abs(z) / (height * left);
    if (s > 1.0 || room < ${f(RICE_TUFTS.room[0])}) continue;
    // Its blades fan out from the foot, each tapering to its own tip; where they are as thin as a pixel, all of them are one.
    float wide = mix(foot, head * mix(0.8, 1.1, other), s * (0.75 + 0.25 * s)) * mix(0.3, 1.0, left);
    float u = (x - 0.24 * (odd - 0.5) * s * s + (z < 0.0 ? stir : 0.0)) / wide;
    float blade = clamp(floor((u * 0.5 + 0.5) * ${f(RICE_TUFTS.blades)}), 0.0, ${f(RICE_TUFTS.blades - 1)});
    float mid = (blade + 0.5) * ${f(2 / RICE_TUFTS.blades)} - 1.0;
    float narrow = wide * ${f(1 / RICE_TUFTS.blades)};
    float fine = 1.0 - smoothstep(0.5, 1.0, 0.5 * px / narrow);
    float own = mix(0.5, fract(odd * (17.0 + 23.0 * blade)), fine);
    float tip = (1.0 - lower * mix(min(u * u, 1.0), mid * mid, fine)) * mix(0.62, 1.0, own);
    float body = clamp((1.0 - s / tip) * taper, 0.0, 1.15);
    float off = abs(u - mid) * ${f(RICE_TUFTS.blades)};
    float one = min(body, 1.0) * clamp((1.0 - abs(u)) * wide / px + 0.5, 0.0, 1.0);
    float each = clamp((body - off) * narrow / px + 0.5, 0.0, 1.0) * min(2.0 * body * narrow / px, 1.0);
    float here = (1.0 - cover) * mix(one, each, fine) * smoothstep(${pair(RICE_TUFTS.room)}, room);
    if (z < 0.0) {
      here *= ${f(RICE_TUFTS.mirror)} * (1.0 - s);
    } else {
      light += here * clamp(1.2 * s + 0.6 * (own - 0.5) * clamp(2.0 - 2.5 * px / narrow, 0.0, 1.0) * max(1.0 - off * off, 0.0), 0.0, 1.0);
    }
    cover += here;
    if (cover > 0.98) break;
  }
  return mix(vec2(cover, light / max(cover, 1e-3)), together, merged);
}
`;

/**
 * What the harvest left (#362), on every preset: `everyM` along a row a tuft of straw, each so `tall` and `wide` to either side (m), and between two rows a weaker one. None
 * hides more than `most` of the way to the next one's foot, so that they stay dots in a row; and where those would lie fewer pixels apart than `px` (from, to) they pass into their average.
 */
export const STUBBLE = { everyM: 0.74, tall: 0.26, wide: 0.16, most: 0.75, px: [2.2, 1.1] } as const;
/**
 * The ripe rice as Low paints it, which has no blades (#362): a closed field of bowed tufts, one line of them before the next, `deep` of its distance out apart, so
 * that they lie as close on the screen near by as far off. Each is `wide` (m), crowded and thinned along the line as the rows along it are (`along` above), up to `off` lines
 * behind its own and as many lines tall as between the two numbers of `tall`, of which the shader looks at `lines`. It has so many `ears`, each ending in a point, the outer ones
 * by `bow` of its height lower. Where the ears, and then the lines, are too fine for the pixels (`earPx`, `px`: how many to one, from and to) they pass into their average, `even`.
 */
export const RIPE_TUFTS = { wide: 0.95, deep: 0.055, off: 0.6, tall: [1.5, 2.4], lines: 3, ears: 6, bow: 0.3, earPx: [2.6, 1.3], px: [3.2, 1.6], even: 0.55 } as const;

/**
 * What stands on a paddy's dry ground (#362), by the same rule as {@link RICE_TUFTS_GLSL}'s: drawn where it would hide the ground if it stood there, fixed to its own foot.
 * - `riceStubble(place, eye, high, field, px)`: how much of the ground a tuft of stubble covers (0-1), and how light it is there;
 * - `ripeRice(place, out, size, eye, high, px)`: how light a field of ripe rice is, from the shade between its stems (0) to an ear in the light (1); `out` is how far out from the line the place is.
 */
export const DRY_ROWS_GLSL = /* glsl */ `
float dryHash(vec2 at) {
  return fract(sin(dot(at, vec2(12.9898, 78.233))) * 43758.5453);
}
vec2 riceStubble(vec2 place, vec2 eye, float high, float field, float px) {
  bool along = riceAlong(field);
  // How far apart in depth one tuft is from the next that is seen behind it.
  float deep = along ? ${f(RICE.along.rowM / 2)} : ${f(STUBBLE.everyM)};
  float lean = along ? riceAlongLean(field) : 0.0;
  float from = (place.y - lean * place.x) / deep;
  float k = floor(from);
  // How much of the way to the next one's foot it hides.
  float reach = min(${f(STUBBLE.tall)} * eye.y / (high * deep), ${f(STUBBLE.most)});
  float x = place.x - (from - k) * deep / eye.y * eye.x;
  float cell = along ? ${f(STUBBLE.everyM)} : ${f(RICE.rowM / 2)};
  float moved = along ? 0.618 * k + ${f(RICE_TUFTS.along.sway[0])} * sin(${f(RICE_TUFTS.along.sway[1])} * x + 2.4 * k) : riceOffset(k * deep, field);
  float n = floor((x - moved) / cell);
  float roll = dryHash(vec2(n, k));
  // Every second row is the weaker, so that the strong ones stay as far apart as the rice's.
  float weak = step(0.25, fract(0.5 * (along ? k : n)));
  float wide = ${f(STUBBLE.wide)} * (1.0 - 0.3 * weak);
  float off = abs(x - moved - (n + 0.5) * cell - 0.2 * (roll - 0.5));
  float s = (from - k) / (reach * (0.6 + 0.4 * fract(7.0 * roll)));
  // A little wider at its ragged top; here and there one is missing.
  float one = clamp((wide * (0.7 + 0.5 * s) - off) / px + 0.5, 0.0, 1.0) * clamp((1.0 - s) * 4.0, 0.0, 1.0) * step(0.1 + 0.25 * weak, fract(31.0 * roll));
  // Too close to tell apart, they are one line, and then a breath over the ground.
  float even = 1.4 * ${f(STUBBLE.wide)} / cell * reach;
  float line = along ? even : mix(clamp((wide - off) / px + 0.5, 0.0, 1.0) * reach * (1.0 - 0.5 * weak), even, smoothstep(0.15, 0.4, px / cell));
  float each = smoothstep(${pair([STUBBLE.px[1], STUBBLE.px[0]])}, deep * high / (eye.y * px));
  return vec2(mix(line, one * (1.0 - 0.35 * weak), each), mix(0.78, 0.45 + 0.65 * min(s, 1.0), each));
}
float ripeRice(vec2 place, float out0, vec2 size, vec2 eye, float high, float px) {
  float line = log(out0) * ${f(1 / RIPE_TUFTS.deep)};
  // How well its ears are seen each for itself.
  float thick = ${f(RIPE_TUFTS.wide / RIPE_TUFTS.ears)} / px;
  float fine = smoothstep(${pair([RIPE_TUFTS.earPx[1], RIPE_TUFTS.earPx[0]])}, thick);
  // How many pixels high a line is.
  float rise = ${f(RIPE_TUFTS.deep)} * high / px;
  // Where no tuft stands before it, the shade between the stems.
  float light = 0.24;
  // The lines whose tufts reach up before the place, the nearest to the eye last.
  for (int i = 0; i < ${RIPE_TUFTS.lines}; i++) {
    float k = floor(line) - float(i);
    float back = out0 - exp(k * ${f(RIPE_TUFTS.deep)});
    // At the field's near side stands none before the first.
    if (place.y - back < uLeveeWidth) continue;
    // Crowded here and thinned out there (RICE_TUFTS.along), each a little before or behind its line.
    float x = place.x - back / eye.y * eye.x;
    x = (x + ${f(RICE_TUFTS.along.sway[0])} * sin(${f(RICE_TUFTS.along.sway[1])} * x + 2.4 * k)) * ${f(1 / RIPE_TUFTS.wide)} + 0.618 * k;
    float n = floor(x);
    float roll = dryHash(vec2(n, k));
    float up = line - k - ${f(RIPE_TUFTS.off)} * fract(29.0 * roll);
    if (up < 0.0) continue;
    float tall = mix(${pair(RIPE_TUFTS.tall)}, fract(13.0 * roll));
    float s = up / tall;
    // Its ears spring from one foot and fall outwards, the whole of it leaning a little.
    float u = (x - n - 0.5) * 2.0 - 0.5 * (roll - 0.5) * s;
    float fan = u / (0.72 + 0.4 * s * s);
    float ear = (fan * 0.5 + 0.5) * ${f(RIPE_TUFTS.ears)};
    float own = dryHash(vec2(floor(ear), 7.0 * n + k));
    float across = abs(fract(ear) - 0.5);
    float top = tall * (1.0 - ${f(RIPE_TUFTS.bow)} * fan * fan - 0.4 * own * fine);
    float tip = up / top;
    if (abs(fan) > 1.0 || tip > 1.0) continue;
    // Each ends in a point, its edges as soft as a pixel.
    float ends = min((1.0 - tip) * top * rise, mix(1e3, ((1.0 - tip) * 1.25 - across) * thick + 0.5, fine));
    // Dark at the foot, and the lighter the nearer to the ear, each ear in the light along its middle.
    float strand = mix(0.5, 1.0 - 2.0 * across, fine);
    light = mix(light, mix(0.24, 0.72 + 0.4 * (strand - 0.5) + 0.3 * (own - 0.5) * fine + 0.2 * (roll - 0.5), smoothstep(0.1, 0.75, tip)), clamp(ends, 0.0, 1.0));
  }
  return mix(${f(RIPE_TUFTS.even)}, light, smoothstep(${pair([RIPE_TUFTS.px[1], RIPE_TUFTS.px[0]])}, rise));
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

/** `riceGrowth` on the CPU, in a season. */
export function riceGrowth(field: number, season: Season = 'summer'): number {
  const stage = fract(field * RICE.stages);
  if (stage < RICE.openShare) return 0;
  const [least, most] = stage < RICE.openShare + RICE.youngShare ? YOUNG : FULL;
  const { kept, ripe } = SEASON_FIELDS[season];
  return (least + (most - least) * fract(field * 29)) * kept + ripe;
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
