import { CHUNK_LENGTH, LAND_CLUMPS, TRAVEL_SCREEN_X, WATER_NEAR_M } from '../config';
import { RELIEF_LAYER } from './bakeMaps';

// The land's relief (#70; PLAN §6, "Terrain"): what the low sun makes of the ground's and the far
// ridges' form, shared by the ground (render/worldMaterials.ts) and the waterside
// (render/watersideMaterial.ts).
//
// The flat ground lies about 0.05 of N·L above the shadow band's edge (PLAN §6, "The sun"), so a
// normal map read through the ramp would throw its texels from one band to the other: noise.
// Relief is painted instead: a slope's lean to the sun, its `form`, moves the light smoothly up or
// down from the flat ground's own level, by no more than the strengths in materials.ts
// (LAND_FORM), so a bank has a warm side and a cool one and a field stays one calm shape.
//
// - Slopes come from what the ground is (a levee's bank, a furrow, a rut: functions of the place
//   in the parcel or the road) and from the clumps of the baked relief tile
//   (render/bakeMaps.ts, bakeRelief): tussocks and clods.
// - The clumps lie as the waves do (render/water/waterShading.ts): in metres along the line, and
//   in octaves of the distance out from it. A point's distance out never changes as the train
//   runs, so the pattern is fixed to the world, while farther clumps are larger, as a painter's
//   dabs are; the tile's mipmaps level them where they are still too small.
// - Nothing here depends on the chunk: the clump tile divides CHUNK_LENGTH, and slopes are taken
//   from positions both sides of a chunk's edge share.

const f = (x: number): string => x.toFixed(4);

/** The waves of the edge where one ground's grass grows over another: turns in a chunk's length, how far each swings it, and its phase. */
const CREEP_WAVES = [
  [17, 0.2, 0],
  [41, 0.17, 1.3],
  [97, 0.13, 4.1],
] as const;

/** `cellHash(c)`: two numbers from 0 to 1 of a cell's own; no sine, which costs more than the rest of a stone (#197). */
export const CELL_HASH_GLSL = /* glsl */ `
vec2 cellHash(vec2 c) {
  vec3 q = fract(c.xyx * vec3(0.1031, 0.103, 0.0973)); // palette-guard: not a colour
  q += dot(q, q.yzx + 33.33);
  return fract((q.xx + q.yz) * q.zy);
}
`;

/**
 * How far in (0–1) grass has grown over the ground beside it, `along` metres down the edge between
 * them: in tongues, the same on either side of a chunk's edge. Mirrored by {@link CREEP_GLSL}.
 */
export function creep(along: number): number {
  return CREEP_WAVES.reduce((at, [turns, share, phase]) => at + share * Math.sin((2 * Math.PI * turns * along) / CHUNK_LENGTH + phase), 0.5);
}

export const CREEP_GLSL = /* glsl */ `
float creep(float along) {
  return 0.5 + ${CREEP_WAVES.map(([turns, share, phase]) => `${f(share)} * sin(${((2 * Math.PI * turns) / CHUNK_LENGTH).toFixed(6)} * along + ${f(phase)})`).join(' + ')};
}
`;

/** The slope tiles' sampler, declared once wherever the water and the land are both shaded. */
export const SLOPE_TILES_GLSL = /* glsl */ `
#ifndef SLOPE_TILES
#define SLOPE_TILES
uniform sampler2DArray uWaves;
#endif
`;

/**
 * Needs `uSunFlat` (atmosphere/aerial.ts).
 * - `landClumps(p, broad)`: the clumps' slope at `p`, metres along the line and out from it: the
 *   rise along the line and out from it, each −1…1; `broad` times their size (1, or config.ts's
 *   LAND_SWELL, for the slow swells of a meadow).
 * - `landForm(slope)`: how far such a slope leans to the sun, −1…1 for a slope of 1. The world is
 *   drawn as its mirror image along the line (config.ts, TRAVEL_SCREEN_X), and out from the line is −z.
 */
export const RELIEF_GLSL = /* glsl */ `
${SLOPE_TILES_GLSL}
vec2 landClumps(vec2 p, float broad) {
  vec2 uv = vec2(p.x * ${f(1 / LAND_CLUMPS.tileM)}, ${f(LAND_CLUMPS.tilesPerDoubling)} * log2(1.0 + max(p.y, 0.0) * ${f(1 / WATER_NEAR_M)}));
  return texture(uWaves, vec3(uv / broad, ${f(RELIEF_LAYER)})).zw * 2.0 - 1.0;
}
float landForm(vec2 slope) {
  return dot(slope, vec2(${f(-TRAVEL_SCREEN_X)}, 1.0) * uSunFlat);
}
// How much of a dry field's ground its stubble covers, by the broad clumps (LAND_SWELL) there: patches of straw and of bare earth.
float stubbleCover(vec2 swell) {
  return 0.1 + 0.6 * smoothstep(-0.8, 0.8, swell.x);
}
`;
