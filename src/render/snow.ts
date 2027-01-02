import { Color } from 'three';
import { CAMERA_ACROSS_AISLE, CAMERA_HEIGHT, CROSSING_RAMP_RUN_M, CROSSING_ROAD_WIDTH_M, EMBANKMENT_CREST_HALF_WIDTH, PLATFORM_EDGE_LATERAL_M, PLATFORM_HEIGHT_M, PLATFORM_WIDTH_M, RAIN } from '../config';
import { SNOW_LIES } from '../materials';
import { SNOW, SNOW_BY_NIGHT, SNOW_HOLLOW } from '../palette';

/*
 * The snow that lies on the land in winter (#368), for the materials that lie in the open (render/surface.ts, worldMaterials.ts,
 * tunnelLayers.ts, watersideMaterial.ts, vegetation/treeCards.ts). All of it stands behind a branch on `uSnow` (seasonLook.ts), so that
 * the other seasons draw as if there were none.
 *
 * It lies on what is turned up, where the rain would reach (rain/wet.ts, rainOn): its edge a clean step, its shade the hour's own blue.
 * Where a body ends at an upright edge that carries snow, an eave, a mesh says so by the length of its normals (SNOW_MARK), which
 * nothing else reads: powers of two, so that a normal drawn to length one is the same to the last bit as without.
 */

/** What a vertex's normal's length says: an eave's edge at its foot and at its top, a roof's slope, a road's two sides, and an edge that is all snow. */
export const SNOW_MARK = { foot: 2, top: 4, roof: 8, roadFrom: 16, roadTo: 32, edge: 64 } as const;
/** What is added to the `u` of a flat paint to say the same as `edge` does, for the station's hut, whose boxes are told a cell and no normal, and in winter's mesh alone: elsewhere it would move a texel's last bit. Below NO_INK_U's half (surface.ts). */
export const SNOW_EDGE_U = 256;

const f = (x: number): string => x.toFixed(4);
const linear = (hex: number): string => {
  const c = new Color(hex);
  return `vec3(${f(c.r)}, ${f(c.g)}, ${f(c.b)})`;
};
/** A wave along the line (turns a metre, about) that comes round where the place along it does (rain/wet.ts). */
const round = (perM: number): string => ((2 * Math.PI * Math.max(Math.round(perM * RAIN.rings.wrapM), 1)) / RAIN.rings.wrapM).toFixed(6);

const [FROM, TO] = SNOW_LIES.turn;
const { strokes, eave, swept } = SNOW_LIES;
/** What lies within this of a platform's height is its deck (m). */
const DECK_M = 0.04;
/** Nothing farther out than this has a roof over it that is not its own, or is in a tunnel (m). */
const SHELTERED_M = 20;
/** How many of the tufts' places there are along the line before they come round. */
const TUFTS_ROUND = RAIN.rings.wrapM / SNOW_LIES.tufts.everyM;

/**
 * - `snowOn(up)`: how much lies (0–1) on what is turned up so far (its normal's y): a step, a pixel wide or more.
 * - `snowStrokes(p)`: its soft hollows (0–1) at a place along the line and out from it (m), a painter's long strokes, larger the farther
 *   out they are: a point's distance out never changes as the train runs, so they stay with the ground. Each is pale with a deeper heart, and
 *   the lower the sun the more of the land lies in them.
 * - `snowSlope(turn, p, high)`: the same on a roof, whose height (m) tells its rows as its depth does; and blue all over where it is turned
 *   farther from the sun than the level ground is.
 * - `snowWhite(hollow)`: its own colour, bluer in a hollow, so that it is drawn under a closed sky too. By night it is lighter than the light makes it: it is what one sees the land by.
 * - `snowLit(level, hollow)`: how much of the sun's light it takes of the ramp's (0–1), less in a hollow, and less of the moon's.
 * - `snowIn(level, hollow, sky)`: its colour in the light: the sun's share of it ({@link snowLit}), and the sky's light.
 */
export const SNOW_GLSL = /* glsl */ `
#ifndef SNOW_LIES
#define SNOW_LIES
uniform float uSnow;
float snowOn(float up) {
  float w = clamp(0.7 * fwidth(up), 0.02, 0.2);
  return smoothstep(${f((FROM + TO) / 2)} - w, ${f((FROM + TO) / 2)} + w, up);
}
float snowStrokes(vec2 p) {
  float out0 = ${f(strokes.rows)} * log2(1.0 + max(p.y, 0.0) * ${f(1 / strokes.nearM)});
  float n = sin(6.28319 * out0 + 1.9 * sin(${round(1 / strokes.longM)} * p.x + 1.7 * out0) + 1.1 * sin(${round(2.3 / strokes.longM)} * p.x - 0.6 * out0));
  float here = sin(${round(0.41 / strokes.longM)} * p.x + 2.4 * out0) + 0.6 * sin(${round(1.13 / strokes.longM)} * p.x - 1.3 * out0);
  n *= 0.5 + 0.5 * smoothstep(-0.9, 0.7, here);
  float from = mix(${f(strokes.from[0])}, ${f(strokes.from[1])}, clamp(${f(1 / strokes.highSun)} * uSunDir.y, 0.0, 1.0));
  return ${f(strokes.pale)} * smoothstep(from, from + ${f(strokes.soft)}, n) + ${f(1 - strokes.pale)} * smoothstep(from + ${f(strokes.heart)}, from + ${f(strokes.heart + strokes.soft)}, n);
}
float snowSlope(vec3 turn, vec2 p, float high) {
  float away = smoothstep(-0.02, 0.02, ${f(SNOW_LIES.away)} * uSunDir.y - dot(turn, uSunDir));
  return max(${f(strokes.roof)} * snowStrokes(vec2(p.x, p.y + 3.0 * max(high, 0.0))), 0.8 * away);
}
float snowDay() {
  return min(2.2 * dot(uSunColor + uAmbient, vec3(0.2126, 0.7152, 0.0722)), 1.0); // palette-guard: not a colour
}
vec3 snowWhite(float hollow) {
  return mix(${linear(SNOW)}, ${linear(SNOW_HOLLOW)}, hollow) * ${f(SNOW_LIES.bright)} * mix(${linear(SNOW_BY_NIGHT)} * ${f(SNOW_LIES.night)}, vec3(1.0), snowDay());
}
float snowLit(float level, float hollow) {
  return level * (1.0 - ${f(SNOW_LIES.hollow)} * hollow) * mix(${f(SNOW_LIES.moon)}, 1.0, snowDay());
}
vec3 snowIn(float level, float hollow, vec3 sky) {
  level = snowLit(level, hollow);
  return snowWhite(hollow) * (mix(uShadowTint * sky, uSunColor, level) + uAmbient * sky) + (1.0 - level) * uShadowLift * uShadowTint * sky;
}
#endif
`;

/** For a mesh's vertex shader: `snowMark()`, what its normal's length says, for vSnow: 1 to 2 up an eave's edge, 3 to 4 across a road, −1 a roof's slope, −2 an edge that is all snow, else 0. */
export const SNOW_MARK_GLSL = /* glsl */ `
uniform float uSnow;
varying float vSnow;
float snowMark(vec3 n) {
  float mark = log2(max(length(n), 1e-4));
  if (mark > 2.5 && mark < 3.5) return -1.0;
  if (mark > 5.5) return -2.0;
  return mark > 3.5 ? mark - ${f(Math.log2(SNOW_MARK.roadFrom) - 3)} : (mark > 0.5 ? mark : 0.0);
}
`;

/** How deep it lies on a roof (m): its slopes and the tops of their edges are drawn so much higher. */
export const SNOW_DEEP_M = eave.deepM;

/**
 * For the surfaces (render/surface.ts): `snowCover(turn, at, mark, mapped, bend, hollow)`, how much of a face it covers (0–1), and how blue
 * it is there. {@link snowCover} is the same.
 */
export const SNOW_COVER_GLSL = /* glsl */ `
uniform float uDeckAt;
float snowCover(vec3 turn, vec3 world, float mark, bool mapped, float bend, out float hollow) {
  hollow = 0.0;
  float open = snowOpen(world);
  if (open <= 0.0) return 0.0;
  // Too thin to hold any, a wire or a pipe: it would crawl.
  float lies = snowOn(turn.y) * open * (1.0 - smoothstep(${SNOW_LIES.thin.map(f).join(', ')}, bend));
  if (mark < -1.5) return open;
  vec2 p = vec2(uRainAt - world.x, -world.z);
  if (mark > 0.5 && mark < 2.5) {
    // An eave's edge: thick and round over the roof's own, blue underneath, its lip a little up and down.
    float up = mark - 1.0 + ${f(eave.wave)} * (sin(${round(0.31)} * p.x + 0.7 * p.y) + 0.6 * sin(${round(0.83)} * p.x - 1.1 * p.y));
    float w = clamp(fwidth(up), 0.02, 0.3);
    hollow = 1.0 - smoothstep(${f(eave.round)} - w, ${f(eave.round)} + w, up);
    return max(lies, smoothstep(${f(eave.foot)} - w, ${f(eave.foot)} + w, up) * open);
  }
  if (mark > 2.5) {
    // A road's two wheel tracks, which its lane goes on with from the foot of the ramp.
    hollow = ${f(SNOW_LIES.tracks.packed)};
    return lies * (1.0 - snowTracks((mark - 3.5) * ${f(CROSSING_ROAD_WIDTH_M)}, p.y - ${f(CAMERA_ACROSS_AISLE + EMBANKMENT_CREST_HALF_WIDTH + CROSSING_RAMP_RUN_M)}));
  }
  // A platform's deck, known by its height: by the track, or across a passing loop.
  float back = -world.z - uDeckAt - ${f(PLATFORM_EDGE_LATERAL_M + CAMERA_ACROSS_AISLE)};
  if (mapped && back > 0.0 && back < ${f(PLATFORM_WIDTH_M)} && abs(world.y - ${f(PLATFORM_HEIGHT_M - CAMERA_HEIGHT)}) < ${f(DECK_M)}) {
    // A platform is swept, but for a strip along its back.
    float edge = back - ${f(swept.fromM)} + ${f(swept.wave)} * (sin(${round(0.13)} * p.x) + 0.5 * sin(${round(0.37)} * p.x + 1.0));
    float w = clamp(fwidth(edge), 0.02, 0.2);
    hollow = 1.0 - smoothstep(0.1 - w, 0.1 + w, edge);
    return lies * smoothstep(-w, w, edge);
  }
  return lies;
}
`;

/** `snowOpen(world)`: where it reaches (0–1), which is where the rain does (rain/wet.ts); but that is told from near by alone, as far out as a platform goes: a tunnel's hill carries snow over it, and the land beyond all along. */
export const SNOW_OPEN_GLSL = /* glsl */ `
float snowOpen(vec3 world) {
  return world.z < -${f(SHELTERED_M)} ? 1.0 : rainOn(world);
}
`;

/** `snowTracks(across, along)`: how clear of it (0–1) a lane is where wheels go, at a place across from its middle and along it (m). */
export const SNOW_TRACKS_GLSL = /* glsl */ `
float snowTracks(float across, float along) {
  float side = across < 0.0 ? 0.0 : 2.1;
  float aa = max(fwidth(across), 0.02);
  float wander = 0.05 * sin(0.23 * along + side) + 0.02 * sin(0.71 * along - side);
  float off = abs(abs(across) - ${f(SNOW_LIES.tracks.atM)} - wander);
  float wide = ${f(SNOW_LIES.tracks.halfM)} + 0.03 * sin(0.47 * along + 2.0 * side) + 0.02 * sin(1.13 * along + side);
  return (1.0 - smoothstep(wide - aa, wide + aa, off)) * min(1.0, ${f(2 * SNOW_LIES.tracks.halfM)} / aa);
}
`;

/**
 * `snowTuft(cell)`: a place's lot (0–1) among the verge's, by its number along the line and out from it: a tuft of dead grass stands out of the snow
 * there if it is under their share, and 1 where none may: they stand in companies. Along the line they come round where the place there does.
 */
export const SNOW_TUFT_GLSL = /* glsl */ `
float snowTuft(vec2 cell) {
  float along = mod(cell.x, ${f(TUFTS_ROUND)});
  float roll = fract(sin(12.9898 * along + 78.233 * cell.y) * 43758.5453);
  float company = sin(${(14 * Math.PI / TUFTS_ROUND).toFixed(6)} * along + 1.9 * cell.y) + 0.5 * sin(${(34 * Math.PI / TUFTS_ROUND).toFixed(6)} * along - 0.7 * cell.y);
  return roll < ${f(SNOW_LIES.tufts.share)} * smoothstep(-0.1, 0.6, company) ? roll : 1.0;
}
`;

/**
 * For the trees' pictures (vegetation/treeCards.ts, worldMaterials.ts): `snowOnLeaves(color, up, tone, light)`, the colour of leaves whose
 * painted mass is turned up so far (−1…1) and lies so high in its picture's tones, in that light (0–1). Needs the look's uniforms.
 */
export const SNOW_LEAVES_GLSL = /* glsl */ `
${SNOW_GLSL}
#ifndef SNOW_LEAVES
#define SNOW_LEAVES
vec3 snowOnLeaves(vec3 color, float up, float tone, float light) {
  // Far off, where its dabs are finer than a pixel, its edge is wider, or it would come and go.
  float at = up + 0.5 * (tone - 0.5);
  float w = clamp(0.4 * fwidth(at), ${f((SNOW_LIES.leaves.turn[1] - SNOW_LIES.leaves.turn[0]) / 2)}, 0.45);
  float lies = smoothstep(${f((SNOW_LIES.leaves.turn[0] + SNOW_LIES.leaves.turn[1]) / 2)} - w, ${f((SNOW_LIES.leaves.turn[0] + SNOW_LIES.leaves.turn[1]) / 2)} + w, at);
  // What is painted deep of it, the underside of a heap on a bush, lies in the blue.
  // The darker the hour the more of its blue is on it, as the sky's light has it on the ground (worldMaterials.ts, vSky), or it would be grey there.
  vec3 sky = mix(vec3(1.0), uShadowTint / max(dot(uShadowTint, vec3(0.2126, 0.7152, 0.0722)), 1e-4), 0.4 * (1.0 - snowDay())); // palette-guard: not a colour
  return mix(color, snowIn(smoothstep(0.38, 0.56, light), 1.0 - smoothstep(0.32, 0.48, tone), sky), lies);
}
#endif
`;

const step = (from: number, to: number, x: number): number => {
  const t = Math.min(Math.max((x - from) / (to - from), 0), 1);
  return t * t * (3 - 2 * t);
};

/** Where a face lies, for {@link snowCover}: its normal's y, its mark as SNOW_MARK_GLSL reads it, how far out it lies and how high (m, from the ground at the line), how far out the platform near it stands, whether the rain would reach it, and how fast it turns (1/m). */
export interface SnowPlace {
  readonly up: number;
  readonly mark?: number;
  readonly lateral?: number;
  readonly height?: number;
  readonly deck?: number;
  readonly mapped?: boolean;
  readonly open?: number;
  readonly bend?: number;
}

/** How much of a face snow covers (0–1): SNOW_COVER_GLSL at a place where nothing waves, its steps as narrow as they go. */
export function snowCover({ up, mark = 0, lateral = 100, height = 0, deck = 0, mapped = false, open = 1, bend = 0 }: SnowPlace): number {
  if (mark < -1.5) return open;
  const middle = (FROM + TO) / 2;
  const lies = step(middle - 0.02, middle + 0.02, up) * open * (1 - step(SNOW_LIES.thin[0], SNOW_LIES.thin[1], bend));
  if (mark > 0.5 && mark < 2.5) return Math.max(lies, step(eave.foot - 0.02, eave.foot + 0.02, mark - 1) * open);
  const back = lateral - deck - PLATFORM_EDGE_LATERAL_M;
  if (mapped && back > 0 && back < PLATFORM_WIDTH_M && Math.abs(height - PLATFORM_HEIGHT_M) < DECK_M) return lies * step(-0.02, 0.02, back - swept.fromM);
  return lies;
}
