import { Vector2, type DataArrayTexture, type IUniform } from 'three';
import { CHUNK_LENGTH, WIND, WIND_WAVES } from '../../config';
import { GUST_LAYER } from '../bakeMaps';
import { FALL_WRAP_S } from './falling';

// The wind over the grass (#64; PLAN §6, "Vegetation"): one shared set of uniforms every grass
// material reads, advanced once a frame by the engine's dt (the feature layers' ride time,
// LayerFrame.time), so frozen frames hold still and a paused ride's grass stops with it.
//
// - Direction and a steady lean: config.ts, WIND. The direction is in a chunk's own frame,
//   `(x along the line, lateral)`, so it is the same over every chunk.
// - Gusts: the baked gust noise (render/bakeMaps.ts, bakeGust: R the gusts' strength, G their
//   sideways wander), a tile WIND.gustTileM metres across laid on the ground, world-anchored
//   (each slot passes its chunk's start modulo the tile: render/vegetation/grass.ts), drifting
//   downwind at WIND.gustSpeedMps. A gust is a patch of field that leans further as it passes.
// - Waves over the crops (#223): long crests across the wind, drifting with the gusts, over which the
//   leaves turn their pale sides up ({@link WIND_WAVES_GLSL}). A pattern of a few sines whose tile is
//   a chunk's length, so it needs no texture and no origin, and Low's painted fields have it too.
// - Flutter: a quick sway per clump, each in its own phase, so still air never looks frozen.

/** The uniforms the grass material reads (shared by reference: one set per world). */
export interface WindUniforms {
  [name: string]: IUniform;
  /** Unit wind direction in a chunk's `(x, lateral)` frame. */
  uWindDir: IUniform<Vector2>;
  /** The steady lean and the gusts' extra lean at full strength (shares of a blade's height, at its tip). */
  uWindLean: IUniform<number>;
  uWindGust: IUniform<number>;
  /**
   * How far the gust pattern has drifted, in tiles along `(x, lateral)` (each in [0, 1): a
   * whole tile further is the same pattern).
   */
  uGustOffset: IUniform<Vector2>;
  /** The flutter's phase (rad, in [0, 2π)). */
  uFlutterPhase: IUniform<number>;
  /** How much of {@link FALL_WRAP_S} has gone by, in [0, 1): what falls from the trees goes by it. */
  uFall: IUniform<number>;
  /** The square tiles' map texture (render/bakeMaps.ts), whose layer {@link GUST_LAYER} is the gust noise. */
  uGustMaps: IUniform<DataArrayTexture>;
  uGustLayer: IUniform<number>;
}

const TAU = Math.PI * 2;

/** Whole turns of the crests over a tile, along the line and out from it: across the wind, WIND_WAVES.crestM apart. */
const CRESTS = ((): [number, number] => {
  const turns = CHUNK_LENGTH / WIND_WAVES.crestM;
  const a = (WIND.directionDeg * Math.PI) / 180;
  return [Math.round(Math.cos(a) * turns), Math.round(Math.sin(a) * turns)];
})();

/**
 * `windWave(p)`: how high (0–1) a wave of the wind stands at `p`, metres along the line in its chunk and
 * out from it: crests that bend and fork, in stretches, with calm between them.
 */
export const WIND_WAVES_GLSL = /* glsl */ `
uniform vec2 uWaveOffset;
float windWave(vec2 p) {
  vec2 q = 6.2831853 * (p * ${(1 / CHUNK_LENGTH).toFixed(5)} + uWaveOffset);
  float bend = 1.1 * sin(dot(q, vec2(2.0, -5.0))) + 0.7 * sin(dot(q, vec2(-3.0, 8.0)) + 1.3) + 0.35 * sin(dot(q, vec2(11.0, 13.0)) + 4.0);
  float crest = 0.5 + 0.5 * sin(dot(q, vec2(${CRESTS.map((c) => c.toFixed(1)).join(', ')})) + bend);
  float blows = 0.5 + 0.3 * sin(dot(q, vec2(3.0, 2.0)) + 0.8 * bend) + 0.2 * sin(dot(q, vec2(-1.0, 4.0)) + 2.1);
  return crest * crest * (0.35 + 0.65 * crest) * smoothstep(0.0, 0.65, blows);
}
// A leaf's colour where a wave stands \`wave\` high: its pale underside comes up, and between waves it is deeper.
vec3 windPale(vec3 leaf, float wave, float share) {
  float light = dot(leaf, vec3(0.2126, 0.7152, 0.0722)); // palette-guard: not a colour
  return mix(leaf * (1.0 - ${WIND_WAVES.deep.toFixed(2)} * share), 1.3 * leaf + 0.35 * light, ${WIND_WAVES.pale.toFixed(2)} * share * wave);
}
`;

const waveOffsets = new WeakMap<object, IUniform<Vector2>>();

/** How far a look's waves have drifted, in tiles along `(x, lateral)`: read by the blades and by the painted fields. */
export function waveOffset(look: object): IUniform<Vector2> {
  let offset = waveOffsets.get(look);
  if (!offset) {
    offset = { value: new Vector2() };
    waveOffsets.set(look, offset);
  }
  return offset;
}

/** Move a look's waves to `time` seconds of ride time. */
export function updateWaves(look: object, time: number): void {
  const tiles = (time * WIND.gustSpeedMps) / CHUNK_LENGTH;
  const { value } = waveOffset(look);
  value.x = frac(-DIRECTION.x * tiles);
  value.y = frac(-DIRECTION.y * tiles);
}

/** The wind's unit direction in a chunk's `(x, lateral)` frame, from WIND.directionDeg. */
export function windDirection(): { x: number; y: number } {
  const a = (WIND.directionDeg * Math.PI) / 180;
  return { x: Math.cos(a), y: Math.sin(a) };
}

const DIRECTION = windDirection();
const frac = (v: number): number => v - Math.floor(v);

/**
 * The gusts' drift after `time` seconds of ride time, in tiles along `(x, lateral)`, each in
 * [0, 1): a point of the ground reads the pattern that was upwind of it, so the pattern moves
 * downwind.
 */
export function gustOffset(time: number): [number, number] {
  const tiles = (time * WIND.gustSpeedMps) / WIND.gustTileM;
  return [frac(-DIRECTION.x * tiles), frac(-DIRECTION.y * tiles)];
}

/** The flutter's phase (rad, in [0, 2π)) after `time` seconds of ride time. */
export function flutterPhase(time: number): number {
  const p = (time * WIND.flutterRadPerS) % TAU;
  return p < 0 ? p + TAU : p;
}

/**
 * The world's wind: its uniforms, made once, and {@link Wind.update}, which writes them from
 * the ride time once per frame, allocating nothing.
 */
export class Wind {
  readonly uniforms: WindUniforms;

  constructor(maps: DataArrayTexture) {
    this.uniforms = {
      uWindDir: { value: new Vector2(DIRECTION.x, DIRECTION.y) },
      uWindLean: { value: WIND.lean },
      uWindGust: { value: WIND.gust },
      uGustOffset: { value: new Vector2() },
      uFlutterPhase: { value: 0 },
      uFall: { value: 0 },
      uGustMaps: { value: maps },
      uGustLayer: { value: GUST_LAYER },
    };
  }

  /** Move the gusts and the flutter to `time` seconds of ride time (LayerFrame.time). */
  update(time: number): void {
    const tiles = (time * WIND.gustSpeedMps) / WIND.gustTileM;
    const offset = this.uniforms.uGustOffset.value;
    offset.x = frac(-DIRECTION.x * tiles);
    offset.y = frac(-DIRECTION.y * tiles);
    this.uniforms.uFlutterPhase.value = flutterPhase(time);
    this.uniforms.uFall.value = frac(time / FALL_WRAP_S);
  }
}
