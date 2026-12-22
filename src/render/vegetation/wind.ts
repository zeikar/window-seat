import { Vector2, type DataArrayTexture, type IUniform } from 'three';
import { WIND } from '../../config';
import { GUST_LAYER } from '../bakeMaps';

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
  /** The square tiles' map texture (render/bakeMaps.ts), whose layer {@link GUST_LAYER} is the gust noise. */
  uGustMaps: IUniform<DataArrayTexture>;
  uGustLayer: IUniform<number>;
}

const TAU = Math.PI * 2;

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
  }
}
