import { LAND_MIST, RAIN_GAP, RAIN_MIST } from '../../config';

/*
 * The air of a shower (#304): the shreds of mist that hang in the wooded hills and climb them, and the light that falls
 * through the cloud where it breaks open towards the end (sim/Weather.ts, `opening`): the shafts before the far hills,
 * and the land and the water lit below them. The gap itself is the sky's (render/Sky.ts). Part of the aerial
 * chunk (aerial.ts), so all that lies far off takes it, on every preset; behind branches on the weather, so that clear, dry
 * weather draws as if there were none.
 *
 * The mist keeps to the land and is still. The gap keeps its place in the window, as the moon does, and so does all its light.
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

/**
 * The gap (render/Sky.ts draws it) and what falls from it, for what is drawn as far off as the sky.
 * - `gapPlace(slit)`: where its middle stands in the view, and its half width and height (mirror {@link gapPlace});
 * - `gapShafts(at)`: the shafts' light at a place in the view (mirror {@link gapShafts}).
 */
export const GAP_GLSL = /* glsl */ `
// How far the cloud is open; how much of a slit that is; how strong the light is.
uniform vec3 uGap;
uniform vec3 uGapLight;

vec4 gapPlace(float slit) {
  return mix(vec4(${[...G.at, ...G.half].map(f).join(', ')}), vec4(${[...G.slit.at, ...G.slit.half].map(f).join(', ')}), slit);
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
 * - `mistShreds(x, up, cell)`: how much of the mist lies at the world's x, `up` in heights of its bank, in tongues about `cell` metres broad (mirror {@link mistShreds});
 * - `gapOnLand(color, ray, dist)`: the land's colour in the gap's light, before the air; `gapInAir(color, ray, dist)`: with the shafts before it;
 * - `gapPath(ray, wave)`: how much of its light the water throws back on the way to the eye, broken by its waves.
 */
export const RAIN_AIR_GLSL = /* glsl */ `
${GAP_GLSL}
uniform vec3 uGapLand;

float airNoise(vec2 p, float round) {
  vec2 i = floor(p);
  vec2 t = p - i;
  t = t * t * (3.0 - 2.0 * t);
  vec2 x = mod(vec2(i.x, i.x + 1.0), round);
  vec4 h = fract(sin(vec4(x, x) * 12.9898 + vec4(i.yy, i.yy + 1.0) * 78.233) * 43758.5453);
  return mix(mix(h.x, h.y, t.x), mix(h.z, h.w, t.x), t.y);
}

// Tongues that lean as they climb, ragged at three sizes; between them the wood shows down to its foot.
float mistShreds(float x, float up, float cell) {
  float at = (uMist.y - x) / cell + ${f(M.lean)} * up;
  float round = ${f(LAND_MIST.wrapM)} / cell;
  float broad = airNoise(vec2(at, 0.7 * up + 0.01 * cell), round);
  float torn = airNoise(vec2(3.0 * at, 2.6 * up), 3.0 * round);
  float fine = airNoise(vec2(8.0 * at, 6.0 * up), 8.0 * round);
  float body = ${f(M.full)} - up + ${f(M.broad)} * (broad - 0.5) + ${f(M.torn)} * (torn - 0.5) + ${f(M.fine)} * (fine - 0.5);
  return smoothstep(0.0, ${f(M.soft)}, body);
}

vec3 gapOnLand(vec3 color, vec3 ray, float dist) {
  float at = ray.x / max(-ray.z, 0.2 * dist);
  vec4 gap = gapPlace(uGap.y);
  // A patch of the land under the shafts, its edge torn by the shadows of what drifts below the gap; and a breath of it on everything.
  float place = uMist.y - ray.x - cameraPosition.x;
  float torn = sin(${f((2 * Math.PI * 31) / LAND_MIST.wrapM)} * place + 0.02 * ray.z) + sin(${f((2 * Math.PI * 71) / LAND_MIST.wrapM)} * place - 0.05 * ray.z);
  float lit = 1.0 - smoothstep(${f(G.land.half[0])}, ${f(G.land.half[1])}, abs(at - gap.x + ${f(G.shafts.lean)} * gap.y) + ${f(G.land.torn)} * torn);
  lit *= smoothstep(${f(G.land.fromM[0])}, ${f(G.land.fromM[1])}, dist) * (1.0 - smoothstep(${f(G.land.toM[0])}, ${f(G.land.toM[1])}, dist));
  return color * (1.0 + uGapLand * (uGap.x * uGap.z * (${f(G.land.breath)} + ${f(G.land.level)} * lit)));
}

vec3 gapInAir(vec3 color, vec3 ray, float dist) {
  float before = smoothstep(${f(G.shafts.beforeM[0])}, ${f(G.shafts.beforeM[1])}, dist);
  return before > 0.0 ? color + uGapLight * (${f(G.shafts.level)} * uGap.x * uGap.z * before * gapShafts(ray.xy / max(-ray.z, 0.2 * dist))) : color;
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

/** How much of a shower's mist lies at a place `at` along the line (m), `up` in heights of its bank, in tongues about `cell` metres broad. Mirrors the shader's. */
export function mistShreds(at: number, up: number, cell: number): number {
  const along = at / cell + M.lean * up;
  const round = LAND_MIST.wrapM / cell;
  const broad = airNoise(along, 0.7 * up + 0.01 * cell, round);
  const torn = airNoise(3 * along, 2.6 * up, 3 * round);
  const fine = airNoise(8 * along, 6 * up, 8 * round);
  return smoothstep(0, M.soft, M.full - up + M.broad * (broad - 0.5) + M.torn * (torn - 0.5) + M.fine * (fine - 0.5));
}

/** Where the gap's middle stands in the view, and its half width and height, being so much of a slit. Mirrors the shader's. */
export function gapPlace(slit: number): readonly [x: number, y: number, halfWidth: number, halfHeight: number] {
  return [mix(G.at[0], G.slit.at[0], slit), mix(G.at[1], G.slit.at[1], slit), mix(G.half[0], G.slit.half[0], slit), mix(G.half[1], G.slit.half[1], slit)];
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
