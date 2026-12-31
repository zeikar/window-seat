import { BufferAttribute, BufferGeometry, DynamicDrawUsage, Group, InstancedMesh, Mesh, type ShaderMaterial } from 'three';
import {
  CHUNK_LENGTH,
  COAST_SAMPLE_STEP,
  MIDDLE_BAND_MAX,
  MIDDLE_BAND_MIN,
  SEA_LIFT_M,
  SEA_OUTER_M,
  SEA_WALL_TOP_M,
} from '../config';
import { ALBEDO } from '../palette';
import { beachFrom, openSea, seaWallPieces, shoreLateral, type SeaWall, type ShoreSample, turnBetween, waterlineOf } from '../world/coast';
import { bayIn, HEADLAND_COLUMNS, headlandFoot, headlandOf } from '../world/bay';
import { COAST_PART_SIZE, seaFrontAt, shoreOpen } from '../world/coastFeatures';
import type { ChunkDescription } from '../world/generate';
import { FAR_CHUNK_LENGTH, type FarChunk, type FeatureLayer, type LayerFactory, type LayerKind } from './ChunkBuilder';
import { MAX_CROSSINGS } from './crossings';
import { createOutlineMaterial, createSingle, createSurfaceMaterial } from './surface';
import { advanceWater, createWatersideMaterial, setDrawn, SURFACE_SAND, SURFACE_WATER } from './watersideMaterial';

/*
 * The coast (world/coast.ts): where the coast weight is above its threshold, a beach runs along
 * the landward side of the waterline and the sea beyond it, out to SEA_OUTER_M where it meets
 * the sky at the horizon; a low concrete sea wall stands behind the beach. The middle band
 * draws what lies within it (with the sea wall), the far band the rest out to the horizon,
 * both from the same shoreline sampled every COAST_SAMPLE_STEP on the same grid, so they meet
 * along MIDDLE_BAND_MAX. Beach and sea lie just above the fields and the far plain they cover,
 * and above a crossing's road, which runs through a gap in the sea wall and ends under the sand.
 */

/** Shoreline samples in a chunk, and in a far chunk (both ends included). */
const CHUNK_SAMPLES = Math.round(CHUNK_LENGTH / COAST_SAMPLE_STEP) + 1;
const FAR_SAMPLES = Math.round(FAR_CHUNK_LENGTH / COAST_SAMPLE_STEP) + 1;
/** Vertices per shoreline sample: the beach's two edges, then the sea's two. */
const SURFACE_VERTICES = 4;
/** The two edges of a sample's beach, and of its sea. */
const SURFACE_PAIRS = [[0, 1], [2, 3]] as const;
/** Vertices per sea-wall sample: its landward face, its top and its seaward slope, two each. */
const WALL_VERTICES = 6;
/** `aEdge` where there is no sea: far from any waterline. */
const NO_SHORE_EDGE = 1e4;

function dynamicGeometry(vertices: number, attributes: Record<string, number>, index: number[]): BufferGeometry {
  const g = new BufferGeometry();
  for (const [name, size] of Object.entries(attributes)) {
    const attribute = new BufferAttribute(new Float32Array(vertices * size), size);
    attribute.setUsage(DynamicDrawUsage);
    g.setAttribute(name, attribute);
  }
  g.setIndex(index);
  return g;
}

function float32(g: BufferGeometry, name: string): Float32Array {
  return (g.getAttribute(name) as BufferAttribute).array as Float32Array;
}

/**
 * The water about the foot of a rock (#301), over the sea's own: rows of points from under it outwards, at these distances (m) from its foot, and how
 * far from a waterline the shader takes them to be, so the shore's surf breaks along it. The last row is as far as the sea there is, and so meets it unseen.
 */
const FOOT_ROWS: readonly (readonly [out: number, edge: number])[] = [[-1.5, 1.9], [3.5, 5.5], [9, 12], [20, 1e4]];
/** How much of the open shore's surf and wandering it has, and how far over the sea it lies (m). */
const FOOT_OPEN = 0.25;
const FOOT_LIFT_M = 0.05;
/** The most points along the feet in a slot of the middle band, and of the far one. */
export const MAX_FOOT_POINTS = 260;
export const MAX_FAR_FOOT_POINTS = HEADLAND_COLUMNS;
/** The points about one rock. */
const ROCK_POINTS = 13;

/** A point of a foot: where it is (chunk-local, lateral), and the way out from it. */
export interface FootPoint {
  readonly x: number;
  readonly lateral: number;
  readonly outX: number;
  readonly outLateral: number;
}

/** The feet of a chunk's rocks in the sea, each a round of points. */
export function rockFeet(chunk: Pick<ChunkDescription, 'middle'>): FootPoint[][] {
  return chunk.middle.coastParts
    .filter((p) => p.kind === 'crag' || p.kind === 'rock')
    .map((p) => {
      const [hx, hz] = COAST_PART_SIZE[p.kind];
      const [cos, sin] = [Math.cos(p.rotation), Math.sin(p.rotation)];
      return Array.from({ length: ROCK_POINTS }, (_, i) => {
        const a = (i / (ROCK_POINTS - 1)) * 2 * Math.PI;
        const [x, z] = [hx * p.scale * 0.8 * Math.cos(a), hz * p.scale * 0.8 * Math.sin(a)];
        const [wx, wz] = [x * cos + z * sin, -x * sin + z * cos];
        const long = Math.hypot(wx, wz);
        return { x: p.x + wx, lateral: p.lateral - wz, outX: wx / long, outLateral: -wz / long };
      });
    });
}

/** The beach and the sea, between lateral distances `lo` and `hi`. */
class CoastSurface {
  readonly mesh: Mesh;
  /** Points along the feet of rocks written since the last start, and how many of them each foot has. */
  private feet: number[] = [];

  constructor(
    material: ShaderMaterial,
    private readonly samples: number,
    private readonly lo: number,
    private readonly hi: number,
    private readonly footPoints: number,
  ) {
    const g = dynamicGeometry(
      samples * SURFACE_VERTICES + footPoints * FOOT_ROWS.length,
      { position: 3, normal: 3, uv: 2, aKind: 1, aEdge: 1, aDry: 1 },
      new Array<number>(((samples - 1) * SURFACE_PAIRS.length + footPoints * (FOOT_ROWS.length - 1)) * 6).fill(0),
    );
    (g.getIndex() as BufferAttribute).setUsage(DynamicDrawUsage);
    this.mesh = new Mesh(g, material);
  }

  /** Write sample `i` at chunk-local `x` with the sand from `sand` to the waterline at `shore` (null: no sea), its shore so `open` (0–1). */
  write(i: number, x: number, sand: number, shore: number | null, open: number): void {
    const g = this.mesh.geometry;
    const pos = float32(g, 'position');
    const nor = float32(g, 'normal');
    const uv = float32(g, 'uv');
    const kind = float32(g, 'aKind');
    const edge = float32(g, 'aEdge');
    const dry = float32(g, 'aDry');
    const clamp = (l: number): number => Math.min(Math.max(l, this.lo), this.hi);
    const laterals: readonly number[] =
      shore === null ? [this.hi, this.hi, this.hi, this.hi] : [clamp(sand), clamp(shore), clamp(shore), this.hi];
    for (let j = 0; j < SURFACE_VERTICES; j++) {
      const v = i * SURFACE_VERTICES + j;
      const l = laterals[j] ?? this.hi;
      pos[v * 3] = x;
      pos[v * 3 + 1] = SEA_LIFT_M;
      pos[v * 3 + 2] = -l;
      nor[v * 3] = 0;
      nor[v * 3 + 1] = 1;
      nor[v * 3 + 2] = 0;
      uv[v * 2] = x;
      uv[v * 2 + 1] = l;
      kind[v] = j < 2 ? SURFACE_SAND : SURFACE_WATER;
      edge[v] = shore === null ? NO_SHORE_EDGE : l - shore;
      dry[v] = open;
    }
  }

  /** Leave out the feet written before. */
  clearFeet(): void {
    this.feet = [];
  }

  /** Lay the surf about a rock's foot; `edgeAt` is how far out from the coast's waterline a place is. One past the slot's room is left out whole. */
  foot(points: readonly FootPoint[], edgeAt: (x: number, lateral: number) => number): void {
    const before = this.feet.reduce((sum, n) => sum + n, 0);
    if (before + points.length > this.footPoints) return;
    this.feet.push(points.length);
    const g = this.mesh.geometry;
    const [pos, nor, uv, kind, edge, dry] = ['position', 'normal', 'uv', 'aKind', 'aEdge', 'aDry'].map((name) => float32(g, name)) as [Float32Array, Float32Array, Float32Array, Float32Array, Float32Array, Float32Array];
    points.forEach((p, i) => {
      FOOT_ROWS.forEach(([out, from], j) => {
        const v = this.samples * SURFACE_VERTICES + (before + i) * FOOT_ROWS.length + j;
        // As far out as there is sea: a rock near the shore has less of it.
        let reach = out;
        for (let n = 0; n < 5 && j > 0 && edgeAt(p.x + p.outX * reach, p.lateral + p.outLateral * reach) < 1; n++) reach *= 0.55;
        const [x, l] = [p.x + p.outX * reach, p.lateral + p.outLateral * reach];
        pos.set([x, SEA_LIFT_M + FOOT_LIFT_M * (1 - j / FOOT_ROWS.length), -l], v * 3);
        nor.set([0, 1, 0], v * 3);
        uv.set([x, l], v * 2);
        kind[v] = SURFACE_WATER;
        edge[v] = Math.max(Math.min(from, edgeAt(x, l)), FOOT_ROWS[0]![1]);
        dry[v] = j === FOOT_ROWS.length - 1 ? 0 : FOOT_OPEN;
      });
    });
  }

  /** Whether samples `i` to `j` lie in one straight piece, those between them on the lines between the two, and as open. */
  private straight(i: number, j: number): boolean {
    const pos = float32(this.mesh.geometry, 'position');
    const dry = float32(this.mesh.geometry, 'aDry');
    const edge = float32(this.mesh.geometry, 'aEdge');
    for (let k = i + 1; k < j; k++) {
      const t = (k - i) / (j - i);
      for (let v = 0; v < SURFACE_VERTICES; v++) {
        const [a, b, c] = [i, j, k].map((s) => s * SURFACE_VERTICES + v) as [number, number, number];
        for (const [data, at, near] of [[pos, 3, 0.02], [edge, 1, 0.05], [dry, 1, 0.01]] as const) {
          const o = at === 3 ? 2 : 0;
          if (Math.abs(data[a * at + o]! * (1 - t) + data[b * at + o]! * t - data[c * at + o]!) > near) return false;
        }
      }
    }
    return true;
  }

  /** Join the first `count` samples, by the pieces of beach and sea that have any width in this band; up to `most` steps are one where they are straight. */
  finish(count: number, most = 1): void {
    const g = this.mesh.geometry;
    const pos = float32(g, 'position');
    const index = g.getIndex() as BufferAttribute;
    const wide = (a: number, b: number): boolean => pos[a * 3 + 2] !== pos[b * 3 + 2];
    let n = 0;
    const last = Math.min(count, this.samples) - 1;
    for (let i = 0, next = 0; i < last; i = next) {
      next = i + 1;
      for (let step = 2; step <= most && i + step <= last && this.straight(i, i + step); step++) next = i + step;
      for (const [a, b] of SURFACE_PAIRS) {
        const p = i * SURFACE_VERTICES;
        const q = next * SURFACE_VERTICES;
        if (!wide(p + a, p + b) && !wide(q + a, q + b)) continue;
        for (const v of [p + a, q + a, q + b, p + a, q + b, p + b]) index.setX(n++, v);
      }
    }
    let from = this.samples * SURFACE_VERTICES;
    for (const points of this.feet) {
      // Facing up, whichever way round the foot was given.
      const [a, b, c] = [0, FOOT_ROWS.length, FOOT_ROWS.length - 1].map((o) => [pos[(from + o) * 3]!, pos[(from + o) * 3 + 2]!]) as [number[], number[], number[]];
      const up = (b[0]! - a[0]!) * (c[1]! - a[1]!) - (b[1]! - a[1]!) * (c[0]! - a[0]!) < 0;
      for (let i = 0; i + 1 < points; i++) {
        for (let j = 0; j + 1 < FOOT_ROWS.length; j++) {
          const p = from + i * FOOT_ROWS.length + j;
          const q = p + FOOT_ROWS.length;
          for (const v of up ? [p, q, q + 1, p, q + 1, p + 1] : [p, q + 1, q, p, p + 1, q + 1]) index.setX(n++, v);
        }
      }
      from += points * FOOT_ROWS.length;
    }
    index.needsUpdate = true;
    for (const name of Object.keys(g.attributes)) (g.getAttribute(name) as BufferAttribute).needsUpdate = true;
    g.setDrawRange(0, n);
    if (n > 0) g.computeBoundingSphere();
    setDrawn(this.mesh, n > 0);
  }
}

/** How far the shore's waves still come in where it has turned so far away from the line (ShoreSample.turn): they run along it, so past its corner there are none. */
function facesSea(turn: number): number {
  const t = Math.min(Math.max((Math.sqrt(1 - turn * turn) - 0.45) / 0.45, 0), 1);
  return t * t * (3 - 2 * t);
}

/** Write sample `i` of a slot whose own `start` its `x` counts from. */
function writeShore(surface: CoastSurface, i: number, s: ShoreSample, seed: number, start: number): void {
  if (s.shore === null) surface.write(i, s.x, 0, null, 1);
  else surface.write(i, s.x, beachFrom({ shore: s.shore, front: s.front }), waterlineOf({ shore: s.shore, bay: s.bay }), shoreOpen(seed, start + s.x) * facesSea(s.turn));
}

/** How far out from the coast's waterline a place is, chunk-local; nothing on the land behind its ends. */
function edgeFrom(seed: number, start: number): (x: number, lateral: number) => number {
  return (x, lateral) => {
    const shore = shoreLateral(seed, start + x);
    return shore === null ? 0 : lateral - waterlineOf({ shore, bay: seaFrontAt(seed, start + x).bay });
  };
}

/**
 * Most pieces of sea wall in a chunk: one per shoreline segment, plus one more for each
 * crossing whose gap splits a segment in two.
 */
export const MAX_WALL_PIECES = CHUNK_SAMPLES - 1 + MAX_CROSSINGS;
/** Vertices per piece of sea wall: its cross-section at each end (WALL_VERTICES each), then a cap at each end. */
const PIECE_VERTICES = 2 * WALL_VERTICES + 2 * 4;

/** Index of every piece: its landward face, top and seaward slope from end to end, then its two caps. */
function wallIndex(): number[] {
  const index: number[] = [];
  for (let i = 0; i < MAX_WALL_PIECES; i++) {
    const p = i * PIECE_VERTICES;
    const q = p + WALL_VERTICES;
    for (const [a, b] of [[0, 1], [2, 3], [4, 5]] as const) index.push(p + a, q + a, q + b, p + a, q + b, p + b);
    // The caps' corners: (lateral0, 0), (lateral0, height), (top edge, height), (lateral1, 0).
    const s = p + 2 * WALL_VERTICES;
    const e = s + 4;
    index.push(s, s + 1, s + 2, s, s + 2, s + 3); // facing back along the line (−x)
    index.push(e, e + 2, e + 1, e, e + 3, e + 2); // facing on along it (+x)
  }
  return index;
}

/** The sea wall behind the beach, where it lies within the middle band, with a gap at each crossing; outlined (from Medium up by the depth edges). */
class SeaWallMesh {
  /** One instance, so it draws with the poles' and platforms' concrete program and needs none of its own. */
  readonly mesh: InstancedMesh;
  readonly outline: Mesh;

  constructor(material: ShaderMaterial, outline: ShaderMaterial) {
    const g = dynamicGeometry(MAX_WALL_PIECES * PIECE_VERTICES, { position: 3, normal: 3 }, wallIndex());
    this.mesh = new InstancedMesh(g, material, 1);
    this.mesh.name = 'sea-wall';
    this.outline = createSingle(g, outline);
    this.outline.name = 'sea-wall-outline';
  }

  /**
   * Write one end's cross-section of piece `i` (end 0 or 1) at chunk-local `x`, and its cap (or a degenerate one). Its faces look the way the wall
   * has turned there, or the sun would be taken to stand full on a face it grazes, and the shadow map would hatch it.
   */
  private writeEnd(i: number, end: 0 | 1, x: number, wall: SeaWall, cap: boolean): void {
    const g = this.mesh.geometry;
    const pos = float32(g, 'position');
    const nor = float32(g, 'normal');
    const { lateral0: l0, lateral1: l1, height: h, turn } = wall;
    const facing = Math.sqrt(1 - turn * turn);
    const top = l0 + SEA_WALL_TOP_M;
    const slope = Math.hypot(l1 - top, h) || 1;
    const set = (v: number, l: number, y: number, nx: number, ny: number, nz: number): void => {
      pos[v * 3] = x;
      pos[v * 3 + 1] = y;
      pos[v * 3 + 2] = -l;
      nor[v * 3] = nx;
      nor[v * 3 + 1] = ny;
      nor[v * 3 + 2] = nz;
    };
    // Landward face (towards the window), flat top, seaward slope.
    const v = i * PIECE_VERTICES + end * WALL_VERTICES;
    set(v, l0, 0, turn, 0, facing);
    set(v + 1, l0, h, turn, 0, facing);
    set(v + 2, l0, h, 0, 1, 0);
    set(v + 3, top, h, 0, 1, 0);
    set(v + 4, top, h, (-turn * h) / slope, (l1 - top) / slope, (-facing * h) / slope);
    set(v + 5, l1, 0, (-turn * h) / slope, (l1 - top) / slope, (-facing * h) / slope);
    // The cap: the cross-section, or all four corners on one point where the wall runs on.
    const c = i * PIECE_VERTICES + 2 * WALL_VERTICES + end * 4;
    const nx = end === 0 ? -1 : 1;
    const ch = cap ? h : 0;
    set(c, l0, 0, nx, 0, 0);
    set(c + 1, l0, ch, nx, 0, 0);
    set(c + 2, cap ? top : l0, ch, nx, 0, 0);
    set(c + 3, cap ? l1 : l0, 0, nx, 0, 0);
  }

  build(chunk: ChunkDescription): void {
    let count = 0;
    for (const piece of seaWallPieces(chunk)) {
      if (count >= MAX_WALL_PIECES) break;
      this.writeEnd(count, 0, piece.x0, piece.start, piece.capStart);
      this.writeEnd(count, 1, piece.x1, piece.end, piece.capEnd);
      count++;
    }
    const g = this.mesh.geometry;
    for (const name of Object.keys(g.attributes)) (g.getAttribute(name) as BufferAttribute).needsUpdate = true;
    // None at all: below 0, for no draw call either (setDrawn does so for meshes that are not instanced).
    g.setDrawRange(0, count > 0 ? count * (3 + 2) * 6 : -1);
    if (count > 0) {
      g.computeBoundingSphere();
      this.mesh.computeBoundingSphere();
    }
    setDrawn(this.mesh, count > 0);
    setDrawn(this.outline, count > 0);
  }
}

class CoastMiddleLayer implements FeatureLayer<ChunkDescription> {
  readonly object = new Group();
  readonly surface: CoastSurface;
  readonly wall: SeaWallMesh;

  constructor(water: ShaderMaterial, concrete: ShaderMaterial, outline: ShaderMaterial) {
    this.object.name = 'coast';
    this.surface = new CoastSurface(water, CHUNK_SAMPLES, MIDDLE_BAND_MIN, MIDDLE_BAND_MAX, MAX_FOOT_POINTS);
    this.surface.mesh.name = 'shore';
    this.wall = new SeaWallMesh(concrete, outline);
    this.object.add(this.surface.mesh, this.wall.mesh, this.wall.outline);
  }

  build(chunk: ChunkDescription): void {
    const shore: readonly ShoreSample[] = chunk.middle.shore;
    const count = Math.min(shore.length, CHUNK_SAMPLES);
    for (let i = 0; i < count; i++) {
      const s = shore[i] as ShoreSample;
      writeShore(this.surface, i, s, chunk.seed, chunk.start);
    }
    this.surface.clearFeet();
    if (count > 0) for (const foot of rockFeet(chunk)) this.surface.foot(foot, edgeFrom(chunk.seed, chunk.start));
    this.surface.finish(count);
    this.wall.build(chunk);
  }

  dispose(): void {
    this.surface.mesh.geometry.dispose();
    this.wall.mesh.geometry.dispose();
    this.wall.mesh.dispose();
  }
}

/** The most samples of the far sea joined in one step. */
const FAR_STEPS = 16;

class CoastFarLayer implements FeatureLayer<FarChunk> {
  readonly object = new Group();
  readonly surface: CoastSurface;

  constructor(water: ShaderMaterial) {
    this.object.name = 'far-coast';
    this.surface = new CoastSurface(water, FAR_SAMPLES, MIDDLE_BAND_MAX, SEA_OUTER_M, MAX_FAR_FOOT_POINTS);
    this.surface.mesh.name = 'sea';
    this.object.add(this.surface.mesh);
  }

  build(far: FarChunk): void {
    // The far chunk's shoreline, on the chunks' sampling grid; none at all when it has no sea.
    let sea = false;
    // Past the coast's ends it lies open beyond their capes.
    let before = openSea(far.seed, far.start - COAST_SAMPLE_STEP);
    let shore = openSea(far.seed, far.start);
    for (let i = 0; i < FAR_SAMPLES; i++) {
      const x = i * COAST_SAMPLE_STEP;
      const after = openSea(far.seed, far.start + x + COAST_SAMPLE_STEP);
      if (shore !== null) sea = true;
      writeShore(this.surface, i, { x, shore, turn: turnBetween(before, shore, after), ...(shore === null ? { front: 0, bay: 0 } : seaFrontAt(far.seed, far.start + x)) }, far.seed, far.start);
      before = shore;
      shore = after;
    }
    this.surface.clearFeet();
    const bay = bayIn(far.seed, far.start, far.start + far.length);
    if (bay) this.surface.foot(headlandFoot(headlandOf(far.seed, bay)).map((p) => ({ ...p, x: p.x - far.start })), edgeFrom(far.seed, far.start));
    // Far off its shore is long straight lines, and most of it the band's own edge.
    this.surface.finish(sea ? FAR_SAMPLES : 0, FAR_STEPS);
  }

  dispose(): void {
    this.surface.mesh.geometry.dispose();
  }
}

/** One water material per band's kind, its water moved once a frame. */
function seaMaterial(context: Parameters<LayerKind<unknown>['setup']>[0], over: boolean): ShaderMaterial {
  return createWatersideMaterial(context.look, context.textures, {
    water: 'sea',
    surf: true,
    over,
  });
}

/** The middle band's beach, sea wall and nearer sea: register in MIDDLE_LAYERS (render/layers.ts). */
export const coastLayer: LayerKind<ChunkDescription> = {
  name: 'coast',
  setup(context): LayerFactory<ChunkDescription> {
    const water = seaMaterial(context, false);
    const concrete = createSurfaceMaterial(context.look, 'concrete', { color: ALBEDO.concrete[2], ink: 'solid' });
    const outline = createOutlineMaterial(context.look, ALBEDO.concrete[2], { large: true });
    return {
      create: () => new CoastMiddleLayer(water, concrete, outline),
      update(frame) {
        advanceWater(water, 'sea', frame.time, frame.distance);
      },
      dispose() {
        water.dispose();
        concrete.dispose();
        outline.dispose();
      },
    };
  },
};

/** The far band's sea, out to the horizon: register in FAR_LAYERS (render/layers.ts). */
export const seaLayer: LayerKind<FarChunk> = {
  name: 'sea',
  setup(context): LayerFactory<FarChunk> {
    const water = seaMaterial(context, true);
    return {
      create: () => new CoastFarLayer(water),
      update(frame) {
        advanceWater(water, 'sea', frame.time, frame.distance);
      },
      dispose() {
        water.dispose();
      },
    };
  },
};
