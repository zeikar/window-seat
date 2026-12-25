import { BufferAttribute, BufferGeometry, DynamicDrawUsage, Group, InstancedMesh, Mesh, type ShaderMaterial } from 'three';
import {
  BEACH_WIDTH_M,
  CHUNK_LENGTH,
  COAST_SAMPLE_STEP,
  MIDDLE_BAND_MAX,
  MIDDLE_BAND_MIN,
  SEA_LIFT_M,
  SEA_OUTER_M,
  SEA_WALL_TOP_M,
} from '../config';
import { ALBEDO } from '../palette';
import { seaWallPieces, shoreLateral, type SeaWall, type ShoreSample } from '../world/coast';
import { shoreOpen } from '../world/coastFeatures';
import type { ChunkDescription } from '../world/generate';
import { FAR_CHUNK_LENGTH, type FarChunk, type FeatureLayer, type LayerFactory, type LayerKind } from './ChunkBuilder';
import { MAX_CROSSINGS } from './crossings';
import { createOutlineMaterial, createSurfaceMaterial } from './surface';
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

/** The beach and the sea, between lateral distances `lo` and `hi`. */
class CoastSurface {
  readonly mesh: Mesh;

  constructor(
    material: ShaderMaterial,
    private readonly samples: number,
    private readonly lo: number,
    private readonly hi: number,
  ) {
    const g = dynamicGeometry(samples * SURFACE_VERTICES, { position: 3, normal: 3, uv: 2, aKind: 1, aEdge: 1, aDry: 1 }, new Array<number>((samples - 1) * SURFACE_PAIRS.length * 6).fill(0));
    (g.getIndex() as BufferAttribute).setUsage(DynamicDrawUsage);
    this.mesh = new Mesh(g, material);
  }

  /** Write sample `i` at chunk-local `x` with the waterline at `shore` (null: no sea), its shore so `open` (0–1). */
  write(i: number, x: number, shore: number | null, open: number): void {
    const g = this.mesh.geometry;
    const pos = float32(g, 'position');
    const nor = float32(g, 'normal');
    const uv = float32(g, 'uv');
    const kind = float32(g, 'aKind');
    const edge = float32(g, 'aEdge');
    const dry = float32(g, 'aDry');
    const clamp = (l: number): number => Math.min(Math.max(l, this.lo), this.hi);
    const laterals: readonly number[] =
      shore === null ? [this.hi, this.hi, this.hi, this.hi] : [clamp(shore - BEACH_WIDTH_M), clamp(shore), clamp(shore), this.hi];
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

  /** Join the first `count` samples, by the pieces of beach and sea that have any width in this band. */
  finish(count: number): void {
    const g = this.mesh.geometry;
    const pos = float32(g, 'position');
    const index = g.getIndex() as BufferAttribute;
    const wide = (a: number, b: number): boolean => pos[a * 3 + 2] !== pos[b * 3 + 2];
    let n = 0;
    for (let i = 0; i + 1 < Math.min(count, this.samples); i++) {
      for (const [a, b] of SURFACE_PAIRS) {
        const p = i * SURFACE_VERTICES;
        const q = p + SURFACE_VERTICES;
        if (!wide(p + a, p + b) && !wide(q + a, q + b)) continue;
        for (const v of [p + a, q + a, q + b, p + a, q + b, p + b]) index.setX(n++, v);
      }
    }
    index.needsUpdate = true;
    for (const name of Object.keys(g.attributes)) (g.getAttribute(name) as BufferAttribute).needsUpdate = true;
    g.setDrawRange(0, n);
    if (n > 0) g.computeBoundingSphere();
    setDrawn(this.mesh, n > 0);
  }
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
    this.outline = new Mesh(g, outline);
    this.outline.name = 'sea-wall-outline';
  }

  /** Write one end's cross-section of piece `i` (end 0 or 1) at chunk-local `x`, and its cap (or a degenerate one). */
  private writeEnd(i: number, end: 0 | 1, x: number, wall: SeaWall, cap: boolean): void {
    const g = this.mesh.geometry;
    const pos = float32(g, 'position');
    const nor = float32(g, 'normal');
    const { lateral0: l0, lateral1: l1, height: h } = wall;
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
    set(v, l0, 0, 0, 0, 1);
    set(v + 1, l0, h, 0, 0, 1);
    set(v + 2, l0, h, 0, 1, 0);
    set(v + 3, top, h, 0, 1, 0);
    set(v + 4, top, h, 0, (l1 - top) / slope, -h / slope);
    set(v + 5, l1, 0, 0, (l1 - top) / slope, -h / slope);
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
    g.setDrawRange(0, count * (3 + 2) * 6);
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
    this.surface = new CoastSurface(water, CHUNK_SAMPLES, MIDDLE_BAND_MIN, MIDDLE_BAND_MAX);
    this.surface.mesh.name = 'shore';
    this.wall = new SeaWallMesh(concrete, outline);
    this.object.add(this.surface.mesh, this.wall.mesh, this.wall.outline);
  }

  build(chunk: ChunkDescription): void {
    const shore: readonly ShoreSample[] = chunk.middle.shore;
    const count = Math.min(shore.length, CHUNK_SAMPLES);
    for (let i = 0; i < count; i++) {
      const s = shore[i] as ShoreSample;
      this.surface.write(i, s.x, s.shore, shoreOpen(chunk.seed, chunk.start + s.x));
    }
    this.surface.finish(count);
    this.wall.build(chunk);
  }

  dispose(): void {
    this.surface.mesh.geometry.dispose();
    this.wall.mesh.geometry.dispose();
    this.wall.mesh.dispose();
  }
}

class CoastFarLayer implements FeatureLayer<FarChunk> {
  readonly object = new Group();
  readonly surface: CoastSurface;

  constructor(water: ShaderMaterial) {
    this.object.name = 'far-coast';
    this.surface = new CoastSurface(water, FAR_SAMPLES, MIDDLE_BAND_MAX, SEA_OUTER_M);
    this.surface.mesh.name = 'sea';
    this.object.add(this.surface.mesh);
  }

  build(far: FarChunk): void {
    // The far chunk's shoreline, on the chunks' sampling grid; none at all when it has no sea.
    let sea = false;
    for (let i = 0; i < FAR_SAMPLES; i++) {
      const x = i * COAST_SAMPLE_STEP;
      const shore = shoreLateral(far.seed, far.start + x);
      if (shore !== null) sea = true;
      this.surface.write(i, x, shore, shore === null ? 1 : shoreOpen(far.seed, far.start + x));
    }
    this.surface.finish(sea ? FAR_SAMPLES : 0);
  }

  dispose(): void {
    this.surface.mesh.geometry.dispose();
  }
}

/** One water material per band's kind, its water moved once a frame. */
function seaMaterial(context: Parameters<LayerKind<unknown>['setup']>[0]): ShaderMaterial {
  return createWatersideMaterial(context.look, context.textures, {
    water: 'sea',
    surf: true,
  });
}

/** The middle band's beach, sea wall and nearer sea: register in MIDDLE_LAYERS (render/layers.ts). */
export const coastLayer: LayerKind<ChunkDescription> = {
  name: 'coast',
  setup(context): LayerFactory<ChunkDescription> {
    const water = seaMaterial(context);
    const concrete = createSurfaceMaterial(context.look, 'concrete', { color: ALBEDO.concrete[2], ink: 'solid' });
    const outline = createOutlineMaterial(context.look, ALBEDO.concrete[2], { large: true });
    return {
      create: () => new CoastMiddleLayer(water, concrete, outline),
      update(frame) {
        advanceWater(water, 'sea', frame.time);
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
    const water = seaMaterial(context);
    return {
      create: () => new CoastFarLayer(water),
      update(frame) {
        advanceWater(water, 'sea', frame.time);
      },
      dispose() {
        water.dispose();
      },
    };
  },
};
