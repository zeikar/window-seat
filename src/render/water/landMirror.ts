import { Color, type IUniform, Vector4 } from 'three';
import { CAMERA_ACROSS_AISLE, CAMERA_HEIGHT, CHUNK_LENGTH, FIELD_GROVE, MIDDLE_BAND_MAX, RIDGE_LAYERS, SHRINE_GATE, TRAVEL_SCREEN_X } from '../../config';
import { LAND_IN_WATER } from '../../materials';
import { VILLAGE } from '../../palette';
import { LANTERN_ASIDE_M } from '../../world/fieldGrove';
import type { Tree } from '../../world/forests';
import type { ChunkDescription } from '../../world/generate';
import { ridgeHeight } from '../../world/generate';
import type { Season } from '../../sim/season';
import type { Look } from '../toon';
import { BLOSSOM, LEAF_GLSL, STRIP_M } from '../vegetation/leafStands';
import { seasonTrees } from '../vegetation/seasonPlants';

// The land in the paddies' water (#302): the woods, the hills behind them and the trees out in the fields
// stand upside down in it. No second rendering: what stands on the far side of still water is mirrored
// from the eye's own bearing, so how high the land stands there, bearing by bearing, is all the water needs.
// A ray that falls to the water by `fall` metres a metre out goes on rising by as much, from an eye as far
// under the water as ours is over it: it meets what stands `h` high `d` metres out where fall < (h + eye) / d.
// That bound is worked out here once a frame, in two silhouettes: the woods with the trees before them,
// and the hills.
//
// A shrine's grove (world/fieldGrove.ts) stands so high so close behind the water that a true mirror would hold its feet alone, one dark
// box. It is drawn as a painter lays it in: drawn together down the water, so that its crowns' round heads, its gate and the light of its
// lanterns lie in what one sees of it. The sun and the moon go behind it at its own height.

/** How far to either side of straight out the silhouettes reach (the bearing's tangent): past the window's edge. */
export const LAND_REACH = 1.92;
/** How many bearings each has: the woods', and the smoother hills'. */
export const WOOD_BEARINGS = 128;
export const HILL_BEARINGS = 48;

/** Low trees and bushes stand behind the fields' own crops, and near ones are not beyond the water. */
const LEAST_HEIGHT_M = 3.5;
const NEAREST_M = 27;
/** Numbers a tree takes in a chunk's list: its place along the line and out from it, half its width, its height, and its crown: round, ending in a point, or in blossom. */
const TREE = 5;
const POINTED = 1;
const IN_BLOSSOM = 2;

/** Numbers a clump of a grove's leaves takes: its place along the line and out from it, half its width, and its top. */
const CLUMP = 4;
/** Numbers a grove's gate takes: its place along the line and out from it, and whether it is of stone. */
const GATE = 3;

const { crownsM, stretch, grove: LOW } = LAND_IN_WATER;

/** Over what angle (a tangent) the sun goes behind a clump of leaves. */
const SUN_EASE = 0.05;
/** A grove's gate (m): half the way between its pillars, and its top; and against those how far off its middle its lanterns stand, and how high up their light is. */
const GATE_HALF_M = (SHRINE_GATE.span * FIELD_GROVE.gateScale) / 2;
const GATE_TOP_M = SHRINE_GATE.height * FIELD_GROVE.gateScale;
const LANTERN = { at: LANTERN_ASIDE_M / GATE_HALF_M, up: (FIELD_GROVE.lantern.lightM * FIELD_GROVE.lanternScale) / GATE_TOP_M } as const;

/** The bearing (tangent) of number `i` of `count`. */
export const bearing = (i: number, count: number): number => (2 * (i / (count - 1)) - 1) * LAND_REACH;

/** How far the ridges' heights are sampled apart (m), nearest first: fine enough for the wooded hills' backs and the others' noise. */
const RIDGE_STEP_M = [10, 20, 60, 80] as const;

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

/** Whether it is a clump of a grove's leaves: a knoll's single ones (world/knoll.ts) are trees in the water like any other. */
const inGrove = (t: Tree): boolean => t.card === 'boughShade' || (t.card === 'bough' && t.tone !== undefined);

/** The clumps of leaves of a chunk's groves, those in the light, and their gates. */
export function mirroredGroves(chunk: Pick<ChunkDescription, 'middle'>): { clumps: Float32Array; gates: Float32Array } {
  const clumps: number[] = [];
  const gates: number[] = [];
  for (const g of chunk.middle.groves ?? []) for (const q of g.parts) if (q.kind === 'torii' || q.kind === 'toriiStone') gates.push(q.x, q.lateral, q.kind === 'torii' ? 0 : 1);
  if (gates.length > 0) for (const t of chunk.middle.trees) if (t.card === 'bough' && inGrove(t)) clumps.push(t.x, t.lateral, t.crown, t.height + (t.ground ?? 0));
  return { clumps: new Float32Array(clumps), gates: new Float32Array(gates) };
}

/** What of a chunk's trees can stand in the water in a season, as {@link LandMirror.update} reads them. */
export function mirroredTrees(chunk: Pick<ChunkDescription, 'middle'>, season: Season = 'summer'): Float32Array {
  const { trees, stationTrees } = season === 'summer' ? chunk.middle : seasonTrees(chunk as ChunkDescription, season);
  const list: number[] = [];
  for (const t of [...trees, ...stationTrees]) {
    if (t.shadowOnly || inGrove(t) || t.verge !== undefined || t.lateral < NEAREST_M || t.height < LEAST_HEIGHT_M) continue;
    list.push(t.x, t.lateral, Math.max(t.crown, 0.5), t.height + (t.ground ?? 0), t.kind === 'cedar' ? POINTED : 'leaf' in t && t.leaf === BLOSSOM ? IN_BLOSSOM : 0);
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
  /** And of the woods' trees those in blossom alone (#367). */
  readonly blossom = new Float32Array(WOOD_BEARINGS);
  shown = true;
  /** The gate of the grove in view: its bearing and half its width there, below 0 for one of stone, its foot and its top in the water; all 0 for none. */
  readonly gate = new Vector4();
  /** How much of the sun or the moon stands clear of a grove (0-1): their path lies on the water by as much. */
  open = 1;
  /** Per chunk number held: its trees, and what of its groves is mirrored. */
  private readonly trees = new Map<number, Float32Array>();
  private readonly groves = new Map<number, ReturnType<typeof mirroredGroves>>();
  private readonly chunks = new Map<number, Pick<ChunkDescription, 'index' | 'middle'>>();
  private readonly ridges: readonly RidgeHeights[];

  constructor(seed: number) {
    this.ridges = RIDGE_LAYERS.map((_, layer) => new RidgeHeights(seed, layer));
  }

  /** Have the trees held stand as another season has them. */
  renew(season: Season): void {
    for (const [k, chunk] of this.chunks) this.trees.set(k, mirroredTrees(chunk, season));
  }

  /** Keep the trees of a chunk built; those of chunks long passed go. */
  hold(chunk: Pick<ChunkDescription, 'index' | 'middle'>, season: Season = 'summer'): void {
    this.chunks.set(chunk.index, chunk);
    this.trees.set(chunk.index, mirroredTrees(chunk, season));
    this.groves.set(chunk.index, mirroredGroves(chunk));
    for (const held of [this.chunks, this.trees, this.groves]) for (const k of held.keys()) if (Math.abs(k - chunk.index) > 8) held.delete(k);
  }

  /** The silhouettes from `distance` along the line, the eye `eye` metres over the water, and the sun or the moon the way `sun` points. Allocates nothing. */
  update(distance: number, eye: number, sun: { readonly x: number; readonly y: number; readonly z: number } | null = null): void {
    const { woods, hills, blossom } = this;
    this.gate.set(0, 0, 0, 0);
    this.open = 1;
    woods.fill(0);
    blossom.fill(0);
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
          const share = crownShare((i * apart - LAND_REACH - middle) / half, list[o + 4] === POINTED);
          if (share <= 0) continue;
          const top = stretch * high * share + (eye / away) * Math.min(2 * share, 1);
          woods[i] = Math.max(woods[i]!, top);
          if (list[o + 4] === IN_BLOSSOM) blossom[i] = Math.max(blossom[i]!, top);
        }
      }
      this.mirrorGroves(this.groves.get(k)!, start, eye, sun);
    }
  }

  /** A chunk's groves, its start `start` metres on from the eye. */
  private mirrorGroves({ clumps, gates }: ReturnType<typeof mirroredGroves>, start: number, eye: number, sun: { readonly x: number; readonly y: number; readonly z: number } | null): void {
    const { woods } = this;
    const apart = (2 * LAND_REACH) / (WOOD_BEARINGS - 1);
    // Where the sun stands, as the land does: its bearing, and how far it rises a metre out.
    const before = sun !== null && sun.z < -0.05;
    const sunWay = before ? sun.x / -sun.z : 0;
    const sunRise = before ? sun.y / -sun.z : 0;
    for (let o = 0; o < clumps.length; o += CLUMP) {
      const away = clumps[o + 1]! + CAMERA_ACROSS_AISLE;
      const middle = (TRAVEL_SCREEN_X * (start + clumps[o]!)) / away;
      const half = clumps[o + 2]! / away;
      if (Math.abs(middle) > LAND_REACH + half) continue;
      const top = clumps[o + 3]!;
      if (before) {
        const beside = Math.min(Math.max((half - Math.abs(sunWay - middle)) / SUN_EASE + 0.5, 0), 1);
        const over = Math.min(Math.max(((top - eye) / away - sunRise) / SUN_EASE + 0.5, 0), 1);
        this.open = Math.min(this.open, 1 - beside * over);
      }
      const from = Math.max(Math.ceil((middle - half + LAND_REACH) / apart), 0);
      const to = Math.min(Math.floor((middle + half + LAND_REACH) / apart), WOOD_BEARINGS - 1);
      for (let i = from; i <= to; i++) {
        const share = crownShare((i * apart - LAND_REACH - middle) / half, false);
        woods[i] = Math.max(woods[i]!, ((LOW * eye * top * (0.45 + 0.55 * share) + eye) / away) * Math.min(3 * share, 1));
      }
    }
    for (let o = 0; o < gates.length; o += GATE) {
      const away = gates[o + 1]! + CAMERA_ACROSS_AISLE;
      const middle = (TRAVEL_SCREEN_X * (start + gates[o]!)) / away;
      if (Math.abs(middle) > LAND_REACH) continue;
      this.gate.set(middle, ((gates[o + 2]! > 0 ? -1 : 1) * GATE_HALF_M) / away, eye / away, (eye * (1 + LAND_IN_WATER.gate * GATE_TOP_M)) / away);
    }
  }
}

/** Where a season has trees in blossom, a bearing's number holds two heights: the woods' in whole steps, this many to 1, and the blossom's as what is left of 1. */
const PACKED = 4096;
/** The most the blossom's may be there, and its steps: with the woods' it fills a float32. */
const BLOSSOM_STEPS = 1023;

/** The woods' and the blossom's heights as one number, and back: LAND_MIRROR_GLSL's landPair reads the same. */
export const packed = (wood: number, blossom: number): number => Math.round(wood * PACKED) + Math.round(Math.min(blossom, 1) * BLOSSOM_STEPS) / (BLOSSOM_STEPS + 1);
export const unpacked = (pair: number): [wood: number, blossom: number] => [Math.floor(pair) / PACKED, ((pair % 1) * (BLOSSOM_STEPS + 1)) / BLOSSOM_STEPS];

export interface LandMirrorUniforms {
  [name: string]: IUniform;
  uLandWoods: IUniform<Vector4[]>;
  uLandHills: IUniform<Vector4[]>;
  /** The mirrored land's tones: the woods' depth, their body and what of them the sun has, towards the sun the woods', the hills' and theirs towards the sun. */
  uLandTones: IUniform<Color[]>;
  /** Where the eye is along the line (m), within the round of the crowns' pattern. */
  uLandAt: IUniform<number>;
  /** And within a far chunk's strip, over which the season's stands come round (vegetation/leafStands.ts). */
  uLandStrip: IUniform<number>;
  /** A grove's gate, and how much of the sun stands clear of the grove ({@link LandMirror}); the paint of a gate, one of stone's, and its lanterns' light. */
  uLandGate: IUniform<Vector4>;
  uLandOpen: IUniform<number>;
  uLandGateTones: IUniform<Color[]>;
  uLampsOn: IUniform<number>;
}

/** The round of the crowns' pattern along the woods (m). */
const PATTERN_M = 2000;

export function landMirrorUniforms(look: Look): LandMirrorUniforms {
  const { uWoodGreens, uRidge, uRidgeSunward, uLeafTurn, uLeafStands } = look.uniforms;
  const vectors = (n: number): Vector4[] => Array.from({ length: n / 4 }, () => new Vector4());
  return {
    uLandWoods: { value: vectors(WOOD_BEARINGS) },
    uLandHills: { value: vectors(HILL_BEARINGS) },
    // The look's own colours, which follow the hour.
    uLandTones: { value: [uWoodGreens.value[0]!, uWoodGreens.value[1]!, uWoodGreens.value[2]!, uRidgeSunward.value[0]!, uRidge.value[2]!, uRidgeSunward.value[2]!] },
    uLandAt: { value: 0 },
    uLandStrip: { value: 0 },
    uLeafTurn,
    uLeafStands,
    uLandGate: { value: new Vector4() },
    uLandOpen: { value: 1 },
    uLandGateTones: { value: [new Color(VILLAGE.vermilion), new Color(VILLAGE.fieldStone[1]), new Color(VILLAGE.windowLit[1])] },
    uLampsOn: look.uniforms.uLampsOn,
  };
}

/** The eye's height over the paddies' water (m) where the line has risen `raised` metres. */
export const eyeOverWater = (raised: number): number => CAMERA_HEIGHT + raised;

/** Write the silhouettes into a material's uniforms. Allocates nothing. */
export function writeLandMirror(uniforms: Record<string, IUniform>, land: LandMirror, distance: number): void {
  const put = (from: Float32Array, into: Vector4[]): void => {
    for (let i = 0; i < into.length; i++) into[i]!.fromArray(from, 4 * i);
  };
  const woods = uniforms.uLandWoods!.value as Vector4[];
  put(land.woods, woods);
  // In a season with trees in blossom theirs as well, in the same numbers: the ground's shader has none to spare.
  if ((uniforms.uLeafTurn!.value as Vector4[])[BLOSSOM - 1]!.w > 0) for (let i = 0; i < WOOD_BEARINGS; i++) woods[i >> 2]!.setComponent(i & 3, packed(land.woods[i]!, land.blossom[i]!));
  put(land.hills, uniforms.uLandHills!.value as Vector4[]);
  uniforms.uLandAt!.value = distance % PATTERN_M;
  uniforms.uLandStrip!.value = distance % STRIP_M;
  (uniforms.uLandGate!.value as Vector4).copy(land.gate);
  uniforms.uLandOpen!.value = land.open;
}

const f = (x: number): string => x.toFixed(5);
const turns = (m: number): string => f((2 * Math.PI * Math.round(PATTERN_M / m)) / PATTERN_M);

/**
 * `vec3 landInWater(vec3 sky, vec2 way, float fall, float wave, float sunward, float clear)`: what of the land lies over the mirrored
 * `sky` where the eye looks down on the water at the bearing `way.x` (tangent), falling `fall` metres a metre out.
 * `wave` (its slope) breaks the outlines; `clear` (0-1): how far the picture holds together.
 */
export const LAND_MIRROR_GLSL = /* glsl */ `
${LEAF_GLSL}
uniform vec4 uLandWoods[${WOOD_BEARINGS / 4}];
uniform vec4 uLandHills[${HILL_BEARINGS / 4}];
uniform vec3 uLandTones[6];
uniform float uLandAt;
uniform float uLandStrip;
uniform vec4 uLandGate;
uniform float uLandOpen;
uniform vec3 uLandGateTones[3];
uniform float uLampsOn;
// How much of what landInWater found is the woods' (0-1).
float landThere = 0.0;

float landWoods(float way) {
  float u = clamp((way * ${f(0.5 / LAND_REACH)} + 0.5) * ${f(WOOD_BEARINGS - 1)}, 0.0, ${f(WOOD_BEARINGS - 1.001)});
  int i = int(u);
  int j = i + 1;
  // Eased from one to the next, so that the crowns are round.
  return mix(uLandWoods[i >> 2][i & 3], uLandWoods[j >> 2][j & 3], smoothstep(0.0, 1.0, fract(u)));
}
// landWoods where trees are in blossom, and how high those stand.
vec2 landPair(float way) {
  float u = clamp((way * ${f(0.5 / LAND_REACH)} + 0.5) * ${f(WOOD_BEARINGS - 1)}, 0.0, ${f(WOOD_BEARINGS - 1.001)});
  int i = int(u);
  int j = i + 1;
  vec2 two = vec2(uLandWoods[i >> 2][i & 3], uLandWoods[j >> 2][j & 3]);
  float t = smoothstep(0.0, 1.0, fract(u));
  return vec2(mix(floor(two.x), floor(two.y), t) / ${f(PACKED)}, mix(fract(two.x), fract(two.y), t) * ${f((BLOSSOM_STEPS + 1) / BLOSSOM_STEPS)});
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
  bool blooms = uLeafTurn[${BLOSSOM - 1}].w > 0.0;
  vec2 pair = blooms ? landPair(way) : vec2(landWoods(way), 0.0);
  float woods = pair.x;
  float edge = woods + ${f(LAND_IN_WATER.crowns)} * (crowns - 1.0) - fall;
  if (edge > -soft) {
    // Dark at their feet and in their depth, and the light on the crowns' heads in patches.
    float up = clamp(1.0 - edge / max(woods, 0.02), 0.0, 1.0);
    float light = smoothstep(0.55, 0.95, up + 0.25 * (crowns - 0.9) + ${f(LAND_IN_WATER.strokes)} * wave);
    vec3 wood = mix(uLandTones[0], uLandTones[1], smoothstep(0.15, 0.7, up));
    wood = mix(wood, uLandTones[2], 0.5 * light);
    // In the leaves the nearest hill has there (#361): by the place along its strip, and as far up it as this is.
    if (uLeafTurn[0].w > 0.0) wood = leafTurned(wood, leafStand(vec3(uLandStrip ${TRAVEL_SCREEN_X < 0 ? '-' : '+'} way * ${f(RIDGE_LAYERS[0]!.depth)}, up * woods * ${f(RIDGE_LAYERS[0]!.depth / LAND_IN_WATER.stretch)}, 0.0)));
    wood = mix(wood, mix(uLandTones[3], sky, 0.2), sunward * ${f(LAND_IN_WATER.sunward)});
    if (blooms) {
      // Spring's water (#367) is the sky's before it is the woods': they lie thin in it. And before them the cherries, each over its trunk's gap.
      wood = mix(wood, sky, ${f(LAND_IN_WATER.thin)});
      float over = pair.y + ${f(LAND_IN_WATER.crowns)} * (crowns - 1.0) - fall;
      // Its clouds of blossom one by one where it ends over the trunk, and out of them the light on its head.
      float down = fall / max(pair.y, 1e-3) + 2.0 * wave;
      float cherry = smoothstep(-soft, soft, over) * smoothstep(0.0, 0.16, down - 0.24 - 0.2 * (1.0 - 0.7 * crowns));
      vec3 pink = leafTurned(1.1 * mix(uLandTones[1], uLandTones[2], smoothstep(0.3, 0.75, down + 0.45 * (crowns - 0.9))), ${BLOSSOM});
      // Towards the sun they keep more of their own than the woods do.
      pink = mix(pink, uLandTones[3], 0.3 * sunward * ${f(LAND_IN_WATER.sunward)});
      wood = mix(wood, mix(pink, sky, ${f(LAND_IN_WATER.blossom)}), cherry);
    }
    landThere = smoothstep(-soft, soft, edge) * mix(${f(LAND_IN_WATER.far)}, 1.0, clear);
    color = mix(color, mix(wood, sky, ${f(LAND_IN_WATER.woodsHaze)}), landThere);
  }
  if (uLandGate.w > 0.0) {
    // A grove's gate before it, in strokes: its pillars, its two beams, and below them on either side a lantern's light.
    vec2 at = vec2((way - uLandGate.x) / abs(uLandGate.y), (fall - uLandGate.z) / (uLandGate.w - uLandGate.z));
    if (abs(at.x) < 3.0 && at.y > -0.2 && at.y < 1.3) {
      float blur = 0.03 + 0.1 * at.y;
      float pillars = (1.0 - smoothstep(0.08, 0.08 + blur, abs(abs(at.x) - 1.0))) * smoothstep(-0.1, 0.0, at.y) * (1.0 - smoothstep(0.95, 1.02, at.y));
      float beams = (1.0 - smoothstep(0.05, 0.05 + blur, abs(at.y - 0.94))) * (1.0 - smoothstep(1.5, 1.62, abs(at.x)));
      beams = max(beams, (1.0 - smoothstep(0.03, 0.03 + blur, abs(at.y - 0.7))) * (1.0 - smoothstep(1.25, 1.35, abs(at.x))));
      vec3 paint = (uLandGate.y > 0.0 ? uLandGateTones[0] : uLandGateTones[1]) * (0.5 * (uSunColor + uShadowTint) + uAmbient);
      color = mix(color, mix(paint, sky, 0.15), 0.8 * clear * max(pillars, beams) * smoothstep(-0.55, 0.05, 0.35 * sin(90.0 * at.y) + 6.0 * wave));
      vec2 flame = vec2(abs(at.x) - ${f(LANTERN.at)}, at.y - ${f(LANTERN.up)}) / vec2(0.3, at.y > ${f(LANTERN.up)} ? 0.7 : 0.25);
      color += uLandGateTones[2] * (0.55 * smoothstep(0.1, 0.3, uLampsOn) * exp(-2.5 * dot(flame, flame)) * (0.75 + 0.25 * sin(70.0 * at.y + 20.0 * wave)));
    }
  }
  return color;
}
`;
