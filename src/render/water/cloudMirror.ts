import { Vector4, type IUniform, type Texture } from 'three';
import { CLOUD_LIGHT_BODY, CLOUD_LIGHT_TOP } from '../../config';
import { CLOUD_IN_WATER } from '../../materials';
import { CLOUD_ATLAS_HEIGHT, CLOUD_ATLAS_WIDTH, CLOUD_LIGHT_RANGE } from '../cloudPaint';
import { CLOUD_PLACE_SIZE, sunkFor, turned, type CloudField } from '../cloudField';

// The clouds in the water (#137): the few towers that stand nearest the view, looked up in the
// sky's own painting (render/cloudPaint.ts) where the water mirrors them, as the sky draws them
// (render/Sky.ts), only plainer: shade, light and its brightest. So calm water carries the very
// cloud above it, on every preset, whatever else the preset reflects, for one lookup and no
// texture more. How much of it shows is the hour's (the palette's waterCloud).

const DEG = Math.PI / 180;

/** How many towers the water knows: no more stand over what one sees of it at once. */
export const MIRRORED_CLOUDS = 3;

export interface CloudMirrorUniforms {
  [name: string]: IUniform;
  uClouds: IUniform<Texture | null>;
  /** Per tower: the way to its middle (x, z), one over its width (per rad), and its bottom (rad). */
  uMirroredCloud: IUniform<Vector4[]>;
  /** Its tile's left, bottom and width in the painting, and its height over that width there. */
  uMirroredTile: IUniform<Vector4[]>;
}

const shared = new WeakMap<object, CloudMirrorUniforms>();

/** The look's shared uniforms of the clouds in the water: made at the first call, for the sky and every water alike. */
export function cloudMirrorUniforms(look: object): CloudMirrorUniforms {
  let uniforms = shared.get(look);
  if (!uniforms) {
    const vectors = (): Vector4[] => Array.from({ length: MIRRORED_CLOUDS }, () => new Vector4());
    uniforms = { uClouds: { value: null }, uMirroredCloud: { value: vectors() }, uMirroredTile: { value: vectors() } };
    shared.set(look, uniforms);
  }
  return uniforms;
}

const TEXEL = CLOUD_ATLAS_WIDTH / CLOUD_ATLAS_HEIGHT;

/** Point the uniforms at the towers of `lane` nearest the azimuth `heading` (deg), under a sun at `sunAzimuth` and `sunElevation` (deg), out as far as `out` (0–1). Allocates nothing. */
export function mirrorClouds(uniforms: CloudMirrorUniforms, field: CloudField, lane: number, texelsPerDeg: number, heading: number, sunAzimuth: number, sunElevation: number, out = 1): void {
  const { places, tiles, looks, slid } = field;
  const clouds = uniforms.uMirroredCloud.value;
  const cut = uniforms.uMirroredTile.value;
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
    const cloud = clouds[c]!;
    if (nearest < 0) {
      cloud.set(0, 0, 0, 0);
      continue;
    }
    last = least;
    const o = nearest * CLOUD_PLACE_SIZE;
    const scale = places[o + 2]!;
    const middle = places[o]! + slid[lane]!;
    const width = (tiles[o + 2]! * CLOUD_ATLAS_WIDTH * scale) / texelsPerDeg;
    const height = (tiles[o + 3]! * CLOUD_ATLAS_HEIGHT * scale) / texelsPerDeg;
    const bottom = places[o + 1]! - looks[o + 3]! * scale;
    const sunk = out * sunkFor(sunElevation, Math.abs(turned(middle - sunAzimuth)), width / 2, bottom + height);
    cloud.set(Math.sin(middle * DEG), -Math.cos(middle * DEG), 1 / (width * DEG), (bottom - sunk) * DEG);
    cut[c]!.set(tiles[o]!, tiles[o + 1]!, tiles[o + 2]!, tiles[o + 3]!);
  }
}

const f = (x: number): string => x.toFixed(5);

const { paddy: WASH } = CLOUD_IN_WATER;
/** The define of a water that has the clouds washed in: the ground's, for its paddies; the rivers and the sea are never without their edges. */
export const CLOUD_WASH_DEFINE = 'CLOUD_WASH';

/**
 * `vec4 mirroredCloud(vec3 r, float wave)`: the tower in the direction `r` (above the horizon), and how much
 * of it covers the sky there. A `wave` (its slope) moves it aside, which breaks its outline into strokes.
 * Where {@link CLOUD_WASH_DEFINE} is set its outline is soft instead, and drawn out towards the eye (materials.ts, CLOUD_IN_WATER.paddy).
 */
export const CLOUD_MIRROR_GLSL = /* glsl */ `
uniform sampler2D uClouds;
uniform vec4 uMirroredCloud[${MIRRORED_CLOUDS}];
uniform vec4 uMirroredTile[${MIRRORED_CLOUDS}];

vec4 mirroredCloud(vec3 r, float wave) {
  float level = inversesqrt(max(dot(r.xz, r.xz), 1e-6));
  vec2 way = r.xz * level;
  // Whichever tower stands nearest that way: between two there is none.
  vec4 cloud = uMirroredCloud[0];
  vec4 tile = uMirroredTile[0];
  for (int i = 1; i < ${MIRRORED_CLOUDS}; i++) {
    float nearer = step(dot(way, cloud.xy), dot(way, uMirroredCloud[i].xy));
    cloud = mix(cloud, uMirroredCloud[i], nearer);
    tile = mix(tile, uMirroredTile[i], nearer);
  }
  float side = cloud.x * way.y - cloud.y * way.x;
  #ifdef CLOUD_WASH
    side += ${f(WASH.aside)} * wave;
  #else
    side += ${f(CLOUD_IN_WATER.aside)} * wave;
  #endif
  vec2 at = vec2(side, r.y * level - cloud.w) * cloud.z;
  // Its painting's own degrees are square: a width of the tile measures both ways.
  vec2 uv = vec2(0.5 + at.x, at.y * ${f(TEXEL)} * tile.z / max(tile.w, 1e-4));
  vec2 inside = step(vec2(0.0), uv) * step(uv, vec2(1.0));
  #ifdef CLOUD_WASH
    // Its light is that of what is cloud there, its cover the four readings' together.
    vec4 t = vec4(0.0);
    float cover = 0.0;
    for (int i = 0; i < 4; i++) {
      vec2 on = vec2(uv.x, (at.y - ${f(WASH.drawn)} * float(i) * cloud.z) * ${f(TEXEL)} * tile.z / max(tile.w, 1e-4));
      vec4 one = textureLod(uClouds, tile.xy + clamp(on, 0.0, 1.0) * tile.zw, ${f(WASH.lod)});
      float a = one.a * (0.4 - 0.1 * float(i)) * step(0.0, on.y) * step(on.y, 1.0);
      t.rg += one.rg * a;
      cover += a;
    }
    t.rg /= max(cover, 1e-3);
    t.a = smoothstep(0.05, 0.95, cover);
    inside.y = 1.0;
  #else
  vec4 t = texture2D(uClouds, tile.xy + clamp(uv, 0.0, 1.0) * tile.zw);
  t.a = smoothstep(0.35, 0.65, t.a);
  #endif
  float light = mix(t.g, t.r, uCloudSun) * ${f(CLOUD_LIGHT_RANGE.to - CLOUD_LIGHT_RANGE.from)} + ${f(CLOUD_LIGHT_RANGE.from)};
  vec3 color = mix(uCloudShade, uCloudLit, smoothstep(${f(CLOUD_LIGHT_BODY[0])}, ${f(CLOUD_LIGHT_BODY[1])}, light));
  color = mix(color, uCloudTop, smoothstep(${f(CLOUD_LIGHT_TOP[0])}, ${f(CLOUD_LIGHT_TOP[1])}, light));
  return vec4(color, t.a * inside.x * inside.y * step(0.0, dot(way, cloud.xy)));
}
`;
