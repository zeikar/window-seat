import { RAIN, TRACK_RUTS } from '../../config';
import { WET } from '../../materials';

/*
 * What the rain does to the world's surfaces (#190), for the materials that lie in it (render/surface.ts,
 * render/worldMaterials.ts, render/watersideMaterial.ts): wet ground is darker and richer and mirrors the sky, most in the puddles that
 * lie on it and dry last; and the drops' rings on the water. All of it stands behind a branch on the weather, so
 * that dry, clear weather draws as if there were none.
 *
 * Patterns lie in metres along the line and out from it, so they stay with the ground as the train runs. Rings are drawn larger the
 * farther out they are, by doublings, as the waves are (water/waterShading.ts): each keeps its shape on screen.
 */

const f = (x: number): string => x.toFixed(4);
/** A wave along the line, so many times as short as the puddles are broad (rad a metre), that comes round where the place along it does (RAIN.rings.wrapM): they stay where they lie. */
const round = (times: number): string => ((2 * Math.PI * Math.round((times * RAIN.rings.wrapM) / WET.patchM / (2 * Math.PI))) / RAIN.rings.wrapM).toFixed(8);

/**
 * Needs the look's uniforms, and `aerialSky` (AERIAL_GLSL).
 * - `rainOn(world)`: 1 in the open, 0 under a roof or in a tunnel.
 * - `linePlace(world)`: metres along the line and out from it.
 * - `rainRings(p)`: the rings' light (0–1) and dark (−1–0) at a place;
 * - `soaked(color, wet, rich)`: a surface's colour, wet through; `rich` how much of its own colour that brings out;
 * - `puddles(p, wet)`: how much standing water lies at a place (0–1);
 * - `rutPuddles(across, along, wet)`: the same of a farm track's two wheel ruts, by the place across it (a share of its width) and along it (m);
 * - `wetPools(color, world, ndv, gloss, wet, pool)`: what the ground mirrors, over its colour: `gloss` how smooth it is, `ndv` how steeply seen;
 * - `wetGround(color, world, ndv, gloss, wet)`: the same with the open ground's puddles.
 */
export const WET_GLSL = /* glsl */ `
#ifndef RAIN_WET
#define RAIN_WET
#define WET_GRASS ${f(WET.grass)}
#define WET_UPRIGHT ${f(WET.upright)}
#define WET_SPLASH ${f(WET.splash)}
#define WET_SPLASH_M ${f(WET.splashM)}
#define WET_RING ${f(WET.ring)}
uniform float uWet;
uniform float uRain;
uniform float uRainTime;
uniform float uRainAt;
uniform vec4 uShelter;
uniform float uShelterTop;

float rainOn(vec3 world) {
  vec4 inside = vec4(world.x - uShelter.x, uShelter.y - world.x, world.z - uShelter.z, uShelter.w - world.z);
  float in_ = min(min(inside.x, inside.y), min(inside.z, inside.w));
  return world.y > uShelterTop ? 1.0 : 1.0 - smoothstep(-0.1, 0.15, in_);
}

vec2 linePlace(vec3 world) {
  return vec2(uRainAt - world.x, -world.z);
}

// rich 1 for what soaks up the colour of the wet, less for the grass, whose wet blades stand fresh.
vec3 soaked(vec3 color, float wet, float rich) {
  float grey = dot(color, vec3(0.2126, 0.7152, 0.0722)); // palette-guard: not a colour
  return max(mix(vec3(grey), color, 1.0 + ${f(WET.rich)} * wet * rich), 0.0) * (1.0 - ${f(WET.dark)} * wet);
}

float puddles(vec2 p, float wet) {
  vec2 q = p * ${f(1 / WET.patchM)};
  float n = sin(${round(1)} * p.x + 1.7 * sin(0.61 * q.y)) + sin(1.31 * q.y + 1.3 * sin(${round(0.83)} * p.x + 2.0)) + 0.5 * sin(${round(2.9)} * p.x - 2.3 * q.y);
  // They shrink as they dry.
  return smoothstep(0.0, 0.12, n - 0.35 - 2.4 * (1.0 - wet));
}

// Long and broken, each rut's its own, narrowing to its ends: never a band from side to side.
float rutPuddles(float across, float along, float wet) {
  float side = across < 0.0 ? 0.0 : 2.4;
  float n = sin(0.36 * along + 1.6 * sin(0.17 * along + side) + 1.7 * side) + 0.45 * sin(1.1 * along + 1.3 * side);
  float wide = 0.07 * smoothstep(-0.3, 0.9, n - 2.4 * (1.0 - wet));
  float off = abs(abs(across) - ${f(TRACK_RUTS.at)} + 0.02 * sin(0.9 * along + side));
  return smoothstep(0.0, 0.02, wide) * (1.0 - smoothstep(0.7 * wide, wide + 0.015, off));
}

vec3 wetPools(vec3 color, vec3 world, float ndv, float gloss, float wet, float pool) {
  float c = 1.0 - ndv;
  float c2 = c * c;
  vec3 ray = world - cameraPosition;
  vec3 sky = aerialSky(dot(ray.xz, uSunFlat) / max(length(ray.xz), 1e-3), 0.35);
  float mirrors = gloss * wet * mix(${f(WET.sheen)} * wet, ${f(WET.puddle)}, pool);
  // Under a break in the cloud its light lies on them too.
  if (uGap.x > 0.0) sky += uGapLight * gapPath(ray, 0.0);
  // Standing water shows it from above too, and is dark under it.
  float seen = mix(0.06, ${f(WET.seen)}, pool);
  return mix(color * (1.0 - 0.3 * pool * gloss * wet), sky, mirrors * (seen + (1.0 - seen) * c2 * c2 * c));
}

vec3 wetGround(vec3 color, vec3 world, float ndv, float gloss, float wet) {
  return wetPools(color, world, ndv, gloss, wet, puddles(linePlace(world), wet));
}

float rainRings(vec2 p) {
  // A band twice as far has rings twice as wide.
  float far = exp2(floor(log2(max(p.y, 1.0) * ${f(1 / WET.ringAt)})));
  vec2 cells = p / (${f(WET.ringM)} * far);
  vec2 cell = floor(cells);
  float h = fract(sin(dot(cell, vec2(12.9898, 78.233))) * 43758.5453);
  float t = uRainTime * ${f(WET.rate)} + h * 17.0;
  float turn = floor(t);
  float age = t - turn;
  vec2 at = 0.32 + 0.36 * fract(vec2(h, h * 7.3) * 91.7 + turn * vec2(0.618, 0.382));
  float d = length(cells - cell - at);
  // Out from where it fell, a crest and the trough behind it, ending within its cell.
  float r = 0.31 * sqrt(age);
  float wide = 0.05 + 0.03 * age;
  float crest = 1.0 - smoothstep(0.0, wide, abs(d - r));
  float trough = 1.0 - smoothstep(0.0, wide, abs(d - r + 1.3 * wide));
  // As many as it rains.
  return step(fract(h * 5.71 + turn * 0.27), uRain) * (1.0 - age) * (crest - 0.6 * trough);
}
#endif
`;
