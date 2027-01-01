import { Vector4, type IUniform, type Texture } from 'three';
import { CLOUD_HAZE, CLOUD_LIGHT_BODY, CLOUD_LIGHT_TOP } from '../../config';
import { CLOUD_IN_WATER } from '../../materials';
import { CLOUD_ATLAS_HEIGHT, CLOUD_ATLAS_WIDTH, CLOUD_LIGHT_RANGE, FIRST_STREAK, STREAK_STRETCH } from '../cloudPaint';
import { CLOUD_PLACE_SIZE, slantOf, sunkFor, turned, type CloudField } from '../cloudField';

// The clouds in the water (#137): the few towers that stand nearest the view, looked up in the
// sky's own painting (render/cloudPaint.ts) where the water mirrors them, as the sky draws them
// (render/Sky.ts), only plainer: shade, light and its brightest. So calm water carries the very
// cloud above it, on every preset, whatever else the preset reflects, for one lookup and no
// texture more. How much of it shows is the hour's (the palette's waterCloud).
//
// In a season without heaps (#363) it knows the largest of the thin clouds before the view in their place, each as
// faint, as soft and as slanting as the sky has it: a flooded paddy is a field of sky, and plain it would be a blue floor.

const DEG = Math.PI / 180;

/** How many towers the water knows: no more stand over what one sees of it at once. */
export const MIRRORED_CLOUDS = 3;
/** And how many thin clouds, where there are no towers: they lie one over another. */
export const MIRRORED_THIN = 5;
/** One of those counts for less from so far off the middle of the view on (deg, its nearer edge), and for nothing at the second. */
const THIN_AWAY = [20, 45] as const;
/** By how much a thin cloud has to outdo the largest left out, as a share of that, to be there whole: where the two change places neither shows. */
const THIN_OUTDOES = 0.3;
/** What a streak counts for beside a wisp of its size: it is fibres with sky between them. */
const STREAK_COUNTS = 0.35;

export interface CloudMirrorUniforms {
  [name: string]: IUniform;
  uClouds: IUniform<Texture | null>;
  /** Per tower: the way to its middle (x, z), one over its width (per rad), and its bottom (rad). */
  uMirroredCloud: IUniform<Vector4[]>;
  /** Its tile's left, bottom, width and height in the painting. */
  uMirroredTile: IUniform<Vector4[]>;
  /** Of a thin cloud: how much of it is there, how soft it is (as Palette.cloudSoft; a wisp 1), how steeply it rises to the right, in its own painting's measures, and one over how far that is drawn out. None of it there for a tower. */
  uMirroredThin: IUniform<Vector4[]>;
}

const shared = new WeakMap<object, CloudMirrorUniforms>();

/** The look's shared uniforms of the clouds in the water: made at the first call, for the sky and every water alike. */
export function cloudMirrorUniforms(look: object): CloudMirrorUniforms {
  let uniforms = shared.get(look);
  if (!uniforms) {
    const vectors = (): Vector4[] => Array.from({ length: MIRRORED_THIN }, () => new Vector4());
    uniforms = { uClouds: { value: null }, uMirroredCloud: { value: vectors() }, uMirroredTile: { value: vectors() }, uMirroredThin: { value: vectors() } };
    shared.set(look, uniforms);
  }
  return uniforms;
}

const TEXEL = CLOUD_ATLAS_WIDTH / CLOUD_ATLAS_HEIGHT;

/** The places of the towers chosen, while the uniforms are written. */
const chosen = new Int32Array(MIRRORED_CLOUDS);
/** Of the thin ones, and one more that is left out: their places, how much they count, and how much of each is there. */
const thin = { at: new Int32Array(MIRRORED_THIN + 1), counts: new Float64Array(MIRRORED_THIN + 1), there: new Float64Array(MIRRORED_THIN + 1) };

/** Point the uniforms at the towers of `lane` nearest the azimuth `heading` (deg), under a sun at `sunAzimuth` and `sunElevation` (deg), out as far as `out` (0–1); or, where the sky has no heaps, at its thin clouds. Allocates nothing. */
export function mirrorClouds(uniforms: CloudMirrorUniforms, field: CloudField, lane: number, texelsPerDeg: number, heading: number, sunAzimuth: number, sunElevation: number, out = 1): void {
  const { places, tiles, looks, slid } = field;
  const clouds = uniforms.uMirroredCloud.value;
  const cut = uniforms.uMirroredTile.value;
  const soft = uniforms.uMirroredThin.value;
  let n = 0;
  if (!field.heaps) n = mirrorThin(uniforms, field, texelsPerDeg, heading);
  else {
    chosen.fill(-1);
    let last = -Infinity;
    for (let c = 0; c < MIRRORED_CLOUDS; c++) {
      // The next one out from the last.
      const beyond = last;
      let nearest = -1;
      let least = Infinity;
      for (let i = 0; i < field.count; i++) {
        const o = i * CLOUD_PLACE_SIZE;
        if (places[o + 3] !== lane || places[o + 2] === 0) continue;
        // By its nearer edge, so that a huge one is not passed over.
        const away = Math.abs(turned(places[o]! + slid[lane]! - heading)) - (tiles[o + 2]! * CLOUD_ATLAS_WIDTH * places[o + 2]!) / (2 * texelsPerDeg);
        if (away >= least || away <= beyond) continue;
        least = away;
        nearest = i;
      }
      if (nearest < 0) break;
      last = least;
      chosen[c] = nearest;
    }
    // As the sky draws them, one over another: by their places in the field, whichever is the nearer.
    chosen.sort();
    for (let c = 0; c < MIRRORED_CLOUDS; c++) {
      if (chosen[c]! < 0) continue;
      const o = chosen[c]! * CLOUD_PLACE_SIZE;
      const scale = places[o + 2]!;
      const middle = places[o]! + slid[lane]!;
      const width = (tiles[o + 2]! * CLOUD_ATLAS_WIDTH * scale) / texelsPerDeg;
      const height = (tiles[o + 3]! * CLOUD_ATLAS_HEIGHT * scale) / texelsPerDeg;
      const bottom = places[o + 1]! - looks[o + 3]! * scale;
      const sunk = out * sunkFor(sunElevation, Math.abs(turned(middle - sunAzimuth)), width / 2, bottom + height);
      clouds[n]!.set(Math.sin(middle * DEG), -Math.cos(middle * DEG), 1 / (width * DEG), (bottom - sunk) * DEG);
      cut[n]!.set(tiles[o]!, tiles[o + 1]!, tiles[o + 2]!, tiles[o + 3]!);
      soft[n++]!.set(0, 0, 0, 1);
    }
  }
  // A width of none ends them.
  for (; n < MIRRORED_THIN; n++) clouds[n]!.set(0, 0, 0, 0);
}

/** The thin clouds that are most of the sky before `heading`, as the sky has them (render/Sky.ts). Returns how many. */
function mirrorThin(uniforms: CloudMirrorUniforms, field: CloudField, texelsPerDeg: number, heading: number): number {
  const { places, tiles, looks, slid } = field;
  const { at, counts, there } = thin;
  counts.fill(0);
  for (let i = 0; i < field.count; i++) {
    const o = i * CLOUD_PLACE_SIZE;
    const much = field.thinThere(i);
    if (much <= 0) continue;
    const stretch = looks[o + 2]! >= FIRST_STREAK ? STREAK_STRETCH : 1;
    const high = (tiles[o + 3]! * CLOUD_ATLAS_HEIGHT * places[o + 2]!) / texelsPerDeg;
    const wide = (tiles[o + 2]! * CLOUD_ATLAS_WIDTH * places[o + 2]! * stretch) / texelsPerDeg;
    const away = Math.abs(turned(places[o]! + slid[places[o + 3]!]! - heading)) - wide / 2;
    const count = much * Math.sqrt(high * wide) * (stretch > 1 ? STREAK_COUNTS : 1) * Math.min(Math.max((THIN_AWAY[1] - away) / (THIN_AWAY[1] - THIN_AWAY[0]), 0), 1);
    let c = MIRRORED_THIN;
    if (count <= counts[c]!) continue;
    for (; c > 0 && count > counts[c - 1]!; c--) {
      at[c] = at[c - 1]!;
      counts[c] = counts[c - 1]!;
      there[c] = there[c - 1]!;
    }
    at[c] = i;
    counts[c] = count;
    there[c] = much;
  }
  const least = counts[MIRRORED_THIN]!;
  // As the sky draws them: a season's high streaks behind the rest, each kind by its place in the field.
  let after = -1;
  let n = 0;
  for (; n < MIRRORED_THIN; n++) {
    let next = -1;
    let order = Infinity;
    for (let c = 0; c < MIRRORED_THIN; c++) {
      if (counts[c]! <= 0) continue;
      const mine = (at[c]! - field.common + field.count) % field.count;
      if (mine <= after || mine >= order) continue;
      next = c;
      order = mine;
    }
    if (next < 0) break;
    after = order;
    const o = at[next]! * CLOUD_PLACE_SIZE;
    const scale = places[o + 2]!;
    const streak = looks[o + 2]! >= FIRST_STREAK;
    const stretch = streak ? STREAK_STRETCH : 1;
    const middle = (places[o]! + slid[places[o + 3]!]!) * DEG;
    const bottom = places[o + 1]! - looks[o + 3]! * scale + field.lift;
    // Its width as painted, for its height goes by it: a streak lies drawn out, and the way to its middle is so much shorter.
    uniforms.uMirroredCloud.value[n]!.set(Math.sin(middle) / stretch, -Math.cos(middle) / stretch, texelsPerDeg / (tiles[o + 2]! * CLOUD_ATLAS_WIDTH * scale * DEG), bottom * DEG);
    uniforms.uMirroredTile.value[n]!.set(tiles[o]!, tiles[o + 1]!, tiles[o + 2]!, tiles[o + 3]!);
    const whole = least > 0 ? Math.min((counts[next]! / least - 1) / THIN_OUTDOES, 1) : 1;
    uniforms.uMirroredThin.value[n]!.set(there[next]! * whole, at[next]! >= field.common ? field.soft : 1, streak ? slantOf(places[o]!, field.slant) * stretch : 0, 1 / stretch);
  }
  return n;
}

const f = (x: number): string => x.toFixed(5);

const { paddy: WASH } = CLOUD_IN_WATER;
/** The define of a water that has the clouds washed in: the ground's, for its paddies; the rivers and the sea are never without their edges. */
export const CLOUD_WASH_DEFINE = 'CLOUD_WASH';

/**
 * `vec4 mirroredCloud(vec3 r, float wave)`: the towers in the direction `r` (above the horizon), and how much
 * of the sky there they cover. All of them are looked for, and laid one over another as the sky does: where two overlap each
 * keeps its whole outline. A `wave` (its slope) moves them aside, which breaks their outlines into strokes.
 * Where {@link CLOUD_WASH_DEFINE} is set those are soft instead, and drawn out towards the eye (materials.ts, CLOUD_IN_WATER.paddy).
 */
export const CLOUD_MIRROR_GLSL = /* glsl */ `
uniform sampler2D uClouds;
uniform vec4 uMirroredCloud[${MIRRORED_THIN}];
uniform vec4 uMirroredTile[${MIRRORED_THIN}];
uniform vec4 uMirroredThin[${MIRRORED_THIN}];

vec4 mirroredCloud(vec3 r, float wave) {
  float level = inversesqrt(max(dot(r.xz, r.xz), 1e-6));
  vec2 way = r.xz * level;
  float up = r.y * level;
  vec4 over = vec4(0.0);
  for (int i = 0; i < ${MIRRORED_THIN}; i++) {
    vec4 cloud = uMirroredCloud[i];
    if (cloud.z <= 0.0) break;
    vec4 thin = uMirroredThin[i];
    vec4 tile = uMirroredTile[i];
    float side = cloud.x * way.y - cloud.y * way.x;
    #ifdef CLOUD_WASH
      side += ${f(WASH.aside)} * wave * thin.w;
    #else
      side += ${f(CLOUD_IN_WATER.aside)} * wave * thin.w;
    #endif
    vec2 at = vec2(side, up - cloud.w) * cloud.z;
    at.y -= thin.z * at.x;
    // Its painting's own degrees are square: a width of the tile measures both ways.
    float tall = ${f(TEXEL)} * tile.z / max(tile.w, 1e-4);
    vec2 uv = vec2(0.5 + at.x, at.y * tall);
    #ifndef CLOUD_WASH
      vec2 dx = dFdx(uv) * tile.zw;
      vec2 dy = dFdy(uv) * tile.zw;
    #endif
    #ifdef CLOUD_WASH
      float top = 1.0 + ${f(3 * WASH.drawn)} * cloud.z * tall;
    #else
      const float top = 1.0;
    #endif
    // Nothing is read for a cloud that does not stand there.
    if (dot(way, cloud.xy) < 0.0 || uv.x <= 0.0 || uv.x >= 1.0 || uv.y <= 0.0 || uv.y >= top) continue;
    vec4 t;
    if (thin.x > 0.0) {
      // Soft as it is, one reading does; and low down it is lost in the air, as in the sky.
      #ifdef CLOUD_WASH
        t = textureLod(uClouds, tile.xy + clamp(uv, 0.0, 1.0) * tile.zw, ${f(WASH.lod)}) * step(uv.y, 1.0);
      #else
        t = textureGrad(uClouds, tile.xy + uv * tile.zw, dx, dy);
      #endif
      t.a = thin.x * smoothstep(0.05, mix(0.43, 0.75, thin.y), t.a) * smoothstep(0.0, ${f(CLOUD_HAZE.topDeg * DEG)}, up);
    } else {
      #ifdef CLOUD_WASH
        // Its light is that of what is cloud there, its cover the four readings' together.
        t = vec4(0.0);
        float cover = 0.0;
        for (int k = 0; k < 4; k++) {
          vec2 on = vec2(uv.x, uv.y - ${f(WASH.drawn)} * float(k) * cloud.z * tall);
          vec4 one = textureLod(uClouds, tile.xy + clamp(on, 0.0, 1.0) * tile.zw, ${f(WASH.lod)});
          float a = one.a * (0.4 - 0.1 * float(k)) * step(0.0, on.y) * step(on.y, 1.0);
          t.rg += one.rg * a;
          cover += a;
        }
        t.rg /= max(cover, 1e-3);
        t.a = smoothstep(0.05, 0.95, cover);
      #else
        t = textureGrad(uClouds, tile.xy + uv * tile.zw, dx, dy);
        t.a = smoothstep(0.35, 0.65, t.a);
      #endif
      t.a *= uCloudHeaps;
    }
    float light = mix(t.g, t.r, uCloudSun) * ${f(CLOUD_LIGHT_RANGE.to - CLOUD_LIGHT_RANGE.from)} + ${f(CLOUD_LIGHT_RANGE.from)};
    vec3 color = mix(uCloudShade, uCloudLit, smoothstep(${f(CLOUD_LIGHT_BODY[0])}, ${f(CLOUD_LIGHT_BODY[1])}, light));
    color = mix(color, uCloudTop, smoothstep(${f(CLOUD_LIGHT_TOP[0])}, ${f(CLOUD_LIGHT_TOP[1])}, light));
    over = vec4(mix(over.rgb * over.a, color, t.a), t.a + over.a * (1.0 - t.a));
    over.rgb /= max(over.a, 1e-4);
  }
  return over;
}
`;
