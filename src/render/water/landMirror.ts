import { type Color, type IUniform, Vector4 } from 'three';
import { CAMERA_ACROSS_AISLE, CAMERA_HEIGHT, CHUNK_LENGTH, MIDDLE_BAND_MAX, RIDGE_LAYERS, TRAVEL_SCREEN_X } from '../../config';
import { LAND_IN_WATER } from '../../materials';
import type { ChunkDescription } from '../../world/generate';
import { ridgeHeight } from '../../world/generate';
import type { Look } from '../toon';

// The land in the paddies' water (#302): the woods, the hills behind them and the trees out in the fields
// stand upside down in it. No second rendering: what stands on the far side of still water is mirrored
// from the eye's own bearing, so how high the land stands there, bearing by bearing, is all the water needs.
// A ray that falls to the water by `fall` metres a metre out goes on rising by as much, from an eye as far
// under the water as ours is over it: it meets what stands `h` high `d` metres out where fall < (h + eye) / d.
// That bound is worked out here once a frame, in two silhouettes: the woods with the trees before them,
// and the hills.

/** How far to either side of straight out the silhouettes reach (the bearing's tangent): past the window's edge. */
export const LAND_REACH = 1.92;
/** How many bearings each has: the woods', and the smoother hills'. */
export const WOOD_BEARINGS = 128;
export const HILL_BEARINGS = 48;

/** Low trees and bushes stand behind the fields' own crops, and near ones are not beyond the water. */
const LEAST_HEIGHT_M = 3.5;
const NEAREST_M = 27;
/** Numbers a tree takes in a chunk's list: its place along the line and out from it, half its width, its height, and whether it ends in a point. */
const TREE = 5;

const { crownsM, stretch } = LAND_IN_WATER;

/** The bearing (tangent) of number `i` of `count`. */
export const bearing = (i: number, count: number): number => (2 * (i / (count - 1)) - 1) * LAND_REACH;

/** How far the ridges' heights are sampled apart (m), nearest first: fine enough for their own noise. */
const RIDGE_STEP_M = [10, 40, 60, 80] as const;

/** One ridge's heights along the line, kept while they are in reach, so that a frame works out only those new to it. */
class RidgeHeights {
  private readonly step: number;
  private readonly size: number;
  private readonly heights: Float32Array;
  private readonly keys: Float64Array;
  constructor(private readonly seed: number, readonly layer: number) {
    this.step = RIDGE_STEP_M[layer]!;
    this.size = Math.ceil((2 * LAND_REACH * (RIDGE_LAYERS[layer]!.depth + CAMERA_ACROSS_AISLE)) / this.step) + 4;
    this.heights = new Float32Array(this.size);
    this.keys = new Float64Array(this.size).fill(Number.NaN);
  }

  private sample(key: number): number {
    const slot = ((key % this.size) + this.size) % this.size;
    if (this.keys[slot] !== key) {
      this.keys[slot] = key;
      this.heights[slot] = ridgeHeight(this.seed, this.layer, key * this.step);
    }
    return this.heights[slot]!;
  }

  at(distance: number): number {
    const u = distance / this.step;
    const key = Math.floor(u);
    const a = this.sample(key);
    return a + (this.sample(key + 1) - a) * (u - key);
  }
}

/** What of a chunk's trees can stand in the water, as {@link LandMirror.update} reads them. */
export function mirroredTrees(chunk: Pick<ChunkDescription, 'middle'>): Float32Array {
  const { trees, stationTrees } = chunk.middle;
  const list: number[] = [];
  for (const t of [...trees, ...stationTrees]) {
    if (t.verge !== undefined || t.lateral < NEAREST_M || t.height < LEAST_HEIGHT_M) continue;
    list.push(t.x, t.lateral, Math.max(t.crown, 0.5), t.height + (t.ground ?? 0), t.kind === 'cedar' ? 1 : 0);
  }
  return new Float32Array(list);
}

/** How high a crown stands `u` of its half width off its middle, as a share of its height: round, or to a point. Nothing past 1. */
export function crownShare(u: number, pointed: boolean): number {
  const v = 1 - Math.min(Math.abs(u), 1);
  return pointed ? v : v * (2 - v);
}

/** The silhouettes for one world, rewritten in place each frame. */
export class LandMirror {
  /** (height + eye) / distance, bearing by bearing from the least, four to a vector as the shader reads them. */
  readonly woods = new Float32Array(WOOD_BEARINGS);
  readonly hills = new Float32Array(HILL_BEARINGS);
  shown = true;
  /** Per chunk number held: its trees. */
  private readonly trees = new Map<number, Float32Array>();
  private readonly ridges: readonly RidgeHeights[];

  constructor(seed: number) {
    this.ridges = RIDGE_LAYERS.map((_, layer) => new RidgeHeights(seed, layer));
  }

  /** Keep the trees of a chunk built; those of chunks long passed go. */
  hold(chunk: Pick<ChunkDescription, 'index' | 'middle'>): void {
    this.trees.set(chunk.index, mirroredTrees(chunk));
    for (const k of this.trees.keys()) if (Math.abs(k - chunk.index) > 8) this.trees.delete(k);
  }

  /** The silhouettes from `distance` along the line, the eye `eye` metres over the water. Allocates nothing. */
  update(distance: number, eye: number): void {
    const { woods, hills } = this;
    woods.fill(0);
    hills.fill(0);
    if (!this.shown) return;
    for (let r = 0; r < this.ridges.length; r++) {
      const ridge = this.ridges[r]!;
      const away = RIDGE_LAYERS[ridge.layer]!.depth + CAMERA_ACROSS_AISLE;
      const into = r < 2 ? woods : hills;
      // The treetops on a wooded ridge's crest stand over it.
      const over = eye + (r < 2 ? crownsM : 0);
      for (let i = 0; i < into.length; i++) {
        const height = ridge.at(distance + TRAVEL_SCREEN_X * bearing(i, into.length) * away);
        // Where it has sunk into the sea or the plain, nothing stands.
        if (height > 1) into[i] = Math.max(into[i]!, (stretch * (height + over)) / away);
      }
    }
    const apart = (2 * LAND_REACH) / (WOOD_BEARINGS - 1);
    const reach = LAND_REACH * (MIDDLE_BAND_MAX + CAMERA_ACROSS_AISLE);
    const last = Math.floor((distance + reach) / CHUNK_LENGTH);
    for (let k = Math.floor((distance - reach) / CHUNK_LENGTH); k <= last; k++) {
      const list = this.trees.get(k);
      if (!list) continue;
      const start = k * CHUNK_LENGTH - distance;
      for (let o = 0; o < list.length; o += TREE) {
        const away = list[o + 1]! + CAMERA_ACROSS_AISLE;
        const middle = (TRAVEL_SCREEN_X * (start + list[o]!)) / away;
        if (Math.abs(middle) > LAND_REACH + 0.2) continue;
        // Never narrower than two bearings, or it would come and go as it passes over them; as much lower as it is made wider.
        const own = list[o + 2]! / away;
        const half = Math.max(own, 2 * apart);
        const high = (list[o + 3]! * Math.min(0.55 + (0.45 * own) / half, 1)) / away;
        const from = Math.max(Math.ceil((middle - half + LAND_REACH) / apart), 0);
        const to = Math.min(Math.floor((middle + half + LAND_REACH) / apart), WOOD_BEARINGS - 1);
        for (let i = from; i <= to; i++) {
          const share = crownShare((i * apart - LAND_REACH - middle) / half, list[o + 4]! > 0);
          if (share > 0) woods[i] = Math.max(woods[i]!, stretch * high * share + (eye / away) * Math.min(2 * share, 1));
        }
      }
    }
  }
}

export interface LandMirrorUniforms {
  [name: string]: IUniform;
  uLandWoods: IUniform<Vector4[]>;
  uLandHills: IUniform<Vector4[]>;
  /** The mirrored land's tones: the woods' depth, their body and what of them the sun has, towards the sun the woods', the hills' and theirs towards the sun. */
  uLandTones: IUniform<Color[]>;
  /** Where the eye is along the line (m), within the round of the crowns' pattern. */
  uLandAt: IUniform<number>;
}

/** The round of the crowns' pattern along the woods (m). */
const PATTERN_M = 2000;

export function landMirrorUniforms(look: Look): LandMirrorUniforms {
  const { uWoodGreens, uRidge, uRidgeSunward } = look.uniforms;
  const vectors = (n: number): Vector4[] => Array.from({ length: n / 4 }, () => new Vector4());
  return {
    uLandWoods: { value: vectors(WOOD_BEARINGS) },
    uLandHills: { value: vectors(HILL_BEARINGS) },
    // The look's own colours, which follow the hour.
    uLandTones: { value: [uWoodGreens.value[0]!, uWoodGreens.value[1]!, uWoodGreens.value[2]!, uRidgeSunward.value[0]!, uRidge.value[2]!, uRidgeSunward.value[2]!] },
    uLandAt: { value: 0 },
  };
}

/** The eye's height over the paddies' water (m) where the line has risen `raised` metres. */
export const eyeOverWater = (raised: number): number => CAMERA_HEIGHT + raised;

/** Write the silhouettes into a material's uniforms. Allocates nothing. */
export function writeLandMirror(uniforms: Record<string, IUniform>, land: LandMirror, distance: number): void {
  const put = (from: Float32Array, into: Vector4[]): void => {
    for (let i = 0; i < into.length; i++) into[i]!.fromArray(from, 4 * i);
  };
  put(land.woods, uniforms.uLandWoods!.value as Vector4[]);
  put(land.hills, uniforms.uLandHills!.value as Vector4[]);
  uniforms.uLandAt!.value = distance % PATTERN_M;
}

const f = (x: number): string => x.toFixed(5);
const turns = (m: number): string => f((2 * Math.PI * Math.round(PATTERN_M / m)) / PATTERN_M);

/**
 * `vec3 landInWater(vec3 sky, vec2 way, float fall, float wave, float sunward, float clear)`: what of the land lies over the mirrored
 * `sky` where the eye looks down on the water at the bearing `way.x` (tangent), falling `fall` metres a metre out.
 * `wave` (its slope) breaks the outlines; `clear` (0-1): how far the picture holds together.
 */
export const LAND_MIRROR_GLSL = /* glsl */ `
uniform vec4 uLandWoods[${WOOD_BEARINGS / 4}];
uniform vec4 uLandHills[${HILL_BEARINGS / 4}];
uniform vec3 uLandTones[6];
uniform float uLandAt;

float landWoods(float way) {
  float u = clamp((way * ${f(0.5 / LAND_REACH)} + 0.5) * ${f(WOOD_BEARINGS - 1)}, 0.0, ${f(WOOD_BEARINGS - 1.001)});
  int i = int(u);
  int j = i + 1;
  // Eased from one to the next, so that the crowns are round.
  return mix(uLandWoods[i >> 2][i & 3], uLandWoods[j >> 2][j & 3], smoothstep(0.0, 1.0, fract(u)));
}
float landHills(float way) {
  float u = clamp((way * ${f(0.5 / LAND_REACH)} + 0.5) * ${f(HILL_BEARINGS - 1)}, 0.0, ${f(HILL_BEARINGS - 1.001)});
  int i = int(u);
  int j = i + 1;
  return mix(uLandHills[i >> 2][i & 3], uLandHills[j >> 2][j & 3], fract(u));
}

vec3 landInWater(vec3 sky, float way, float fall, float wave, float sunward, float clear) {
  way += ${f(LAND_IN_WATER.aside)} * wave;
  fall += ${f(LAND_IN_WATER.breaks)} * wave;
  float soft = mix(${f(LAND_IN_WATER.soft[1])}, ${f(LAND_IN_WATER.soft[0])}, clear);
  float hills = landHills(way);
  vec3 color = mix(sky, mix(mix(uLandTones[4], uLandTones[5], sunward), sky, ${f(LAND_IN_WATER.hillsHaze)}), smoothstep(-soft, soft, hills - fall));
  // The woods' crowns, by their place along the woods: rounds of two sizes that never stand in step.
  float along = uLandAt ${TRAVEL_SCREEN_X < 0 ? '-' : '+'} way * ${f(RIDGE_LAYERS[0]!.depth)};
  float crowns = abs(sin(along * ${turns(58)} + 1.9 * sin(along * ${turns(143)}))) + 0.6 * abs(sin(along * ${turns(23)} + 1.4 * sin(along * ${turns(67)})));
  float woods = landWoods(way);
  float edge = woods + ${f(LAND_IN_WATER.crowns)} * (crowns - 1.0) - fall;
  if (edge > -soft) {
    // Dark at their feet and in their depth, and the light on the crowns' heads in patches.
    float up = clamp(1.0 - edge / max(woods, 0.02), 0.0, 1.0);
    float light = smoothstep(0.55, 0.95, up + 0.25 * (crowns - 0.9) + ${f(LAND_IN_WATER.strokes)} * wave);
    vec3 wood = mix(uLandTones[0], uLandTones[1], smoothstep(0.15, 0.7, up));
    wood = mix(wood, uLandTones[2], 0.5 * light);
    wood = mix(wood, mix(uLandTones[3], sky, 0.2), sunward * ${f(LAND_IN_WATER.sunward)});
    color = mix(color, mix(wood, sky, ${f(LAND_IN_WATER.woodsHaze)}), smoothstep(-soft, soft, edge) * mix(${f(LAND_IN_WATER.far)}, 1.0, clear));
  }
  return color;
}
`;
