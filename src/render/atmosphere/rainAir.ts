import type { Vector4 } from 'three';
import { LAND_MIST, RAIN_GAP, RAIN_MIST, TRAVEL_SCREEN_X } from '../../config';
import { GAP_SKY } from '../../materials';

/*
 * The air of a shower (#304): the shreds of mist that hang in the wooded hills and climb them, and the light that falls
 * through the cloud where it breaks open towards the end (sim/Weather.ts, `opening`): the shafts before the far hills,
 * and the land and the water lit below them. The gap itself is the sky's (render/Sky.ts). Part of the aerial
 * chunk (aerial.ts), so all that lies far off takes it, on every preset; behind branches on the weather, so that clear, dry
 * weather draws as if there were none.
 *
 * The mist keeps to the land and is still. The gap keeps its place in the window, as the moon does, and so does all its light; its torn edge drifts
 * with the clouds. No two breaks are alike ({@link gapCast}).
 * Places in the view are tangents from its middle: across, to the right, and up over the horizon.
 */

const f = (x: number): string => x.toFixed(4);
const smoothstep = (a: number, b: number, x: number): number => {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const G = RAIN_GAP;
const M = RAIN_MIST;
/** How many of the broadest tongues, and of the far sheets, the mist's round along the line has. */
const ROUND = LAND_MIST.wrapM / M.cellM;
const FAR_ROUND = LAND_MIST.wrapM / M.far.cellM;

/**
 * The gap (render/Sky.ts draws it) and what falls from it, for what is drawn as far off as the sky.
 * - `gapPlace(slit)`: where its middle stands in the view, and its half width and height (mirror {@link gapPlace});
 * - `gapShafts(at)`: the shafts' light at a place in the view (mirror {@link gapShafts}).
 */
export const GAP_GLSL = /* glsl */ `
// How far the cloud is open; how much of a slit that is; how strong the light is.
uniform vec3 uGap;
uniform vec3 uGapLight;
// How far aside this one stands, where in the painted masses its edge is torn, and a turn of its own.
uniform vec4 uGapCast;

vec4 gapPlace(float slit) {
  vec4 gap = mix(vec4(${[...G.at, ...G.half].map(f).join(', ')}), vec4(${[...G.slit.at, ...G.slit.half].map(f).join(', ')}), slit);
  gap.x += uGapCast.x;
  gap.z *= 1.0 + ${f(G.cast.wide)} * cos(uGapCast.w);
  return gap;
}

// How strong the gap is as it opens.
float gapStrength() {
  return uGap.z * smoothstep(0.0, ${f(GAP_SKY.comes)}, uGap.x);
}

float gapShafts(vec2 at) {
  vec4 gap = gapPlace(uGap.y);
  float down = gap.y - at.y;
  float side = (at.x - gap.x + ${f(G.shafts.lean)} * down) / (gap.z * (1.0 + ${f(G.shafts.spread)} * max(down, 0.0)));
  float beams = 0.0;
${G.shafts.beams.map(([middle, half, level]) => `  beams += ${f(level)} * (1.0 - smoothstep(0.0, ${f(half)}, abs(side - ${f(middle)})));`).join('\n')}
  return min(beams, 1.0) * smoothstep(${f(G.shafts.from[0])}, ${f(G.shafts.from[1])}, down) * smoothstep(${f(G.shafts.to[0])}, ${f(G.shafts.to[1])}, at.y);
}
`;

/**
 * Needs the look's uniforms and `uMist`.
 * - `mistShreds(x, up)`: how much of the mist lies at the world's x, `up` in heights of its bank (mirror {@link mistShreds}); `mistSheets(x, up)`: before the far ridges (mirror {@link mistSheets});
 * - `gapOnLand(color, ray, dist)`: the land's colour in the gap's light, before the air; `gapInAir(color, ray, dist)`: with the shafts before it;
 * - `gapTakes`: how much of that the thing drawn takes: water, which has its path, little (set before the atmosphere's);
 * - `gapPath(ray, wave)`: how much of its light the water throws back on the way to the eye, broken by its waves.
 */
export const RAIN_AIR_GLSL = /* glsl */ `
${GAP_GLSL}
uniform vec3 uGapLand;
float gapTakes = 1.0;

float airNoise(vec2 p, float round) {
  vec2 i = floor(p);
  vec2 t = p - i;
  t = t * t * (3.0 - 2.0 * t);
  vec2 x = mod(vec2(i.x, i.x + 1.0), round);
  vec4 h = fract(sin(vec4(x, x) * 12.9898 + vec4(i.yy, i.yy + 1.0) * 78.233) * 43758.5453);
  return mix(mix(h.x, h.y, t.x), mix(h.z, h.w, t.x), t.y);
}

// Tongues that lean as they climb, ragged at three sizes; between them the wood shows down to its foot.
float mistShreds(float x, float up) {
  float at = (uMist.y - x) * ${(1 / M.cellM).toFixed(6)} + ${f(M.lean)} * up;
  float broad = airNoise(vec2(at, 0.7 * up + ${f(0.01 * M.cellM)}), ${f(ROUND)});
  float torn = airNoise(vec2(3.0 * at, 2.6 * up), ${f(3 * ROUND)});
  float fine = airNoise(vec2(8.0 * at, 6.0 * up), ${f(8 * ROUND)});
  float body = ${f(M.full)} - up + ${f(M.broad)} * (broad - 0.5) + ${f(M.torn)} * (torn - 0.5) + ${f(M.fine)} * (fine - 0.5);
  return smoothstep(0.0, ${f(M.soft)}, body);
}

// Far off it lies: long sheets, lifting from the foot here and there, and the crest clear.
float mistSheets(float x, float up) {
  float at = (uMist.y - x) * ${(1 / M.far.cellM).toFixed(6)} + ${f(M.far.lean)} * up;
  float broad = airNoise(vec2(at, 0.6 * up), ${f(FAR_ROUND)});
  float torn = airNoise(vec2(3.0 * at, 3.0 * up + 7.0), ${f(3 * FAR_ROUND)});
  return smoothstep(0.0, ${f(M.far.soft)}, ${f(M.far.full)} - up + ${f(M.far.broad)} * (broad - 0.5) + ${f(M.far.torn)} * (torn - 0.5));
}

vec3 gapOnLand(vec3 color, vec3 ray, float dist) {
  float at = ray.x / max(-ray.z, 0.2 * dist);
  vec4 gap = gapPlace(uGap.y);
  // A patch of the land under the shafts, its edge torn by the shadows of what drifts below the gap; and a breath of it on everything.
  float place = uMist.y - ray.x - cameraPosition.x;
  float torn = sin(${f((2 * Math.PI * 31) / LAND_MIST.wrapM)} * place + 0.02 * ray.z) + sin(${f((2 * Math.PI * 71) / LAND_MIST.wrapM)} * place - 0.05 * ray.z);
  float lit = 1.0 - smoothstep(${f(G.land.half[0])}, ${f(G.land.half[1])}, abs(at - gap.x + ${f(G.shafts.lean)} * gap.y) + ${f(G.land.torn)} * torn);
  lit *= smoothstep(${f(G.land.fromM[0])}, ${f(G.land.fromM[1])}, dist) * (1.0 - smoothstep(${f(G.land.toM[0])}, ${f(G.land.toM[1])}, dist));
  return color * (1.0 + uGapLand * (uGap.x * uGap.z * gapTakes * (${f(G.land.breath)} + ${f(G.land.level)} * lit)));
}

vec3 gapInAir(vec3 color, vec3 ray, float dist) {
  float before = smoothstep(${f(G.shafts.beforeM[0])}, ${f(G.shafts.beforeM[1])}, dist);
  // As light as before the sky, so that a beam runs on over a crest.
  return before > 0.0 ? mix(color, uGapLight * ${f(G.shafts.level)}, ${f(G.shafts.share)} * gapStrength() * before * gapShafts(ray.xy / max(-ray.z, 0.2 * dist))) : color;
}

float gapPath(vec3 ray, float wave) {
  float at = abs(ray.x / max(-ray.z, 0.1) - gapPlace(uGap.y).x);
  float near = clamp(-ray.y / max(-ray.z, 0.1) * 2.0, 0.0, 1.0);
  float path = 1.0 - smoothstep(0.0, mix(${f(G.path.half[0])}, ${f(G.path.half[1])}, near), at);
  return uGap.x * uGap.z * path * smoothstep(-0.02, 0.08, wave + ${f(G.path.full)} * path);
}
`;

const wrapped = (a: number, n: number): number => ((a % n) + n) % n;
const hash = (x: number, y: number): number => {
  const s = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
  return s - Math.floor(s);
};
const airNoise = (x: number, y: number, round: number): number => {
  const [i, j] = [Math.floor(x), Math.floor(y)];
  const s = smoothstep(0, 1, x - i);
  const [a, b] = [wrapped(i, round), wrapped(i + 1, round)];
  return mix(mix(hash(a, j), hash(b, j), s), mix(hash(a, j + 1), hash(b, j + 1), s), smoothstep(0, 1, y - j));
};

/** How much of a shower's mist lies at a place `at` along the line (m), `up` in heights of its bank. Mirrors the shader's. */
export function mistShreds(at: number, up: number): number {
  const along = at / M.cellM + M.lean * up;
  const broad = airNoise(along, 0.7 * up + 0.01 * M.cellM, ROUND);
  const torn = airNoise(3 * along, 2.6 * up, 3 * ROUND);
  const fine = airNoise(8 * along, 6 * up, 8 * ROUND);
  return smoothstep(0, M.soft, M.full - up + M.broad * (broad - 0.5) + M.torn * (torn - 0.5) + M.fine * (fine - 0.5));
}

/** The same before a far ridge. Mirrors the shader's. */
export function mistSheets(at: number, up: number): number {
  const { cellM, lean, full, broad, torn, soft } = M.far;
  const along = at / cellM + lean * up;
  return smoothstep(0, soft, full - up + broad * (airNoise(along, 0.6 * up, FAR_ROUND) - 0.5) + torn * (airNoise(3 * along, 3 * up + 7, 3 * FAR_ROUND) - 0.5));
}

/**
 * What one break has of its own, by its number (sim/Weather.ts, `tear`): how far aside of its place it stands, where in the painted masses its edge is torn (0–1, across and up) and
 * a turn (rad), by which it is wide or narrow, slants, and lies on the seats. All of it stays while it is open, but its torn edge drifts through it, as the clouds do. Writes into `out`.
 */
export function gapCast(tear: number, distance: number, out: Vector4): Vector4 {
  const own = (k: number): number => wrapped(tear * k, 1);
  // Against the travel, as all outside slides past; in the painted masses' own rounds (GAP_SKY.masses).
  const drift = -TRAVEL_SCREEN_X * (distance / 1000) * G.cast.perKm * GAP_SKY.masses[0];
  return out.set(G.cast.x * (2 * own(7) - 1), wrapped(own(31) - drift, 1), own(127), 2 * Math.PI * own(1));
}

/** Where the gap's middle stands in the view, and its half width and height, being so much of a slit. Mirrors the shader's. */
export function gapPlace(slit: number, cast?: Vector4): readonly [x: number, y: number, halfWidth: number, halfHeight: number] {
  const wide = 1 + G.cast.wide * Math.cos(cast?.w ?? Math.PI / 2);
  return [mix(G.at[0], G.slit.at[0], slit) + (cast?.x ?? 0), mix(G.at[1], G.slit.at[1], slit), mix(G.half[0], G.slit.half[0], slit) * wide, mix(G.half[1], G.slit.half[1], slit)];
}

/** The shafts' light at a place in the view. Mirrors the shader's. */
export function gapShafts(x: number, y: number, slit = 0): number {
  const gap = gapPlace(slit);
  const down = gap[1] - y;
  const { lean, spread, beams, from, to } = G.shafts;
  const side = (x - gap[0] + lean * down) / (gap[2] * (1 + spread * Math.max(down, 0)));
  const light = beams.reduce((sum, [middle, half, level]) => sum + level * (1 - smoothstep(0, half, Math.abs(side - middle))), 0);
  return Math.min(light, 1) * smoothstep(from[0], from[1], down) * smoothstep(to[0], to[1], y);
}
