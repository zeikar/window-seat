import { BufferAttribute, BufferGeometry, DynamicDrawUsage, Group, Mesh, type ShaderMaterial } from 'three';
import {
  BEACH_WIDTH_M,
  CHUNK_LENGTH,
  COAST_SAMPLE_STEP,
  MIDDLE_BAND_MAX,
  MIDDLE_BAND_MIN,
  SEA_DRIFT_SPEED,
  SEA_LIFT_M,
  SEA_OUTER_M,
  SEA_WALL_FADE_TO_M,
  SEA_WALL_TOP_M,
  SEA_WATER_TILE_M,
} from '../config';
import { ALBEDO, WATERSIDE } from '../palette';
import { seaWall, shoreLateral, type ShoreSample } from '../world/coast';
import type { ChunkDescription } from '../world/generate';
import { FAR_CHUNK_LENGTH, type FarChunk, type FeatureLayer, type LayerFactory, type LayerKind } from './ChunkBuilder';
import { createToonMaterial } from './toon';
import { advanceWater, createWatersideMaterial, setDrawn, SURFACE_SAND, SURFACE_WATER } from './watersideMaterial';

/*
 * The coast (world/coast.ts): where the coast weight is above its threshold, a beach runs along
 * the landward side of the waterline and the sea beyond it, out to SEA_OUTER_M where it meets
 * the sky at the horizon; a low concrete sea wall stands behind the beach. The middle band
 * draws what lies within it (with the sea wall), the far band the rest out to the horizon,
 * both from the same shoreline sampled every COAST_SAMPLE_STEP on the same grid, so they meet
 * along MIDDLE_BAND_MAX. Beach and sea lie just above the fields and the far plain they cover.
 */

/** Shoreline samples in a chunk, and in a far chunk (both ends included). */
const CHUNK_SAMPLES = Math.round(CHUNK_LENGTH / COAST_SAMPLE_STEP) + 1;
const FAR_SAMPLES = Math.round(FAR_CHUNK_LENGTH / COAST_SAMPLE_STEP) + 1;
/** Vertices per shoreline sample: the beach's two edges, then the sea's two. */
const SURFACE_VERTICES = 4;
/** Vertices per sea-wall sample: its landward face, its top and its seaward slope, two each. */
const WALL_VERTICES = 6;
/** The water drifts slowly in towards the shore. */
const FLOW_X = 0;
const FLOW_Y = -SEA_DRIFT_SPEED;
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

/** Index of strips between consecutive samples: for each pair of vertices (a, b) in a sample, a quad on to the next. */
function stripIndex(samples: number, perSample: number, pairs: readonly (readonly [number, number])[]): number[] {
  const index: number[] = [];
  for (let i = 0; i + 1 < samples; i++) {
    for (const [a, b] of pairs) {
      const p = i * perSample;
      const q = p + perSample;
      index.push(p + a, q + a, q + b, p + a, q + b, p + b);
    }
  }
  return index;
}

function float32(g: BufferGeometry, name: string): Float32Array {
  return (g.getAttribute(name) as BufferAttribute).array as Float32Array;
}

function refresh(mesh: Mesh, samples: number, quadsPerPair: number): void {
  const g = mesh.geometry;
  for (const name of Object.keys(g.attributes)) (g.getAttribute(name) as BufferAttribute).needsUpdate = true;
  const draw = Math.max(samples - 1, 0) * quadsPerPair * 6;
  g.setDrawRange(0, draw);
  if (draw > 0) g.computeBoundingSphere();
  setDrawn(mesh, draw > 0);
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
    const g = dynamicGeometry(samples * SURFACE_VERTICES, { position: 3, normal: 3, uv: 2, aKind: 1, aEdge: 1 }, stripIndex(samples, SURFACE_VERTICES, [[0, 1], [2, 3]]));
    this.mesh = new Mesh(g, material);
  }

  /** Write sample `i` at chunk-local `x` with the waterline at `shore` (null: no sea). */
  write(i: number, x: number, shore: number | null): void {
    const g = this.mesh.geometry;
    const pos = float32(g, 'position');
    const nor = float32(g, 'normal');
    const uv = float32(g, 'uv');
    const kind = float32(g, 'aKind');
    const edge = float32(g, 'aEdge');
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
    }
  }

  finish(count: number): void {
    refresh(this.mesh, Math.min(count, this.samples), 2);
  }
}

/** The sea wall behind the beach, where it lies within the middle band. */
class SeaWallMesh {
  readonly mesh: Mesh;

  constructor(material: ShaderMaterial) {
    const g = dynamicGeometry(CHUNK_SAMPLES * WALL_VERTICES, { position: 3, normal: 3 }, stripIndex(CHUNK_SAMPLES, WALL_VERTICES, [[0, 1], [2, 3], [4, 5]]));
    this.mesh = new Mesh(g, material);
    this.mesh.name = 'sea-wall';
  }

  write(i: number, x: number, shore: number | null): void {
    const g = this.mesh.geometry;
    const pos = float32(g, 'position');
    const nor = float32(g, 'normal');
    const wall = shore === null ? null : seaWall(shore);
    const l0 = wall ? wall.lateral0 : SEA_WALL_FADE_TO_M;
    const l1 = wall ? wall.lateral1 : SEA_WALL_FADE_TO_M;
    const h = wall ? wall.height : 0;
    const top = l0 + SEA_WALL_TOP_M;
    const slope = Math.hypot(l1 - top, h) || 1;
    // Landward face (towards the window), flat top, seaward slope.
    const verts: readonly (readonly [number, number, number, number, number])[] = [
      [l0, 0, 0, 0, 1],
      [l0, h, 0, 0, 1],
      [l0, h, 0, 1, 0],
      [top, h, 0, 1, 0],
      [top, h, 0, (l1 - top) / slope, -h / slope],
      [l1, 0, 0, (l1 - top) / slope, -h / slope],
    ];
    for (let j = 0; j < WALL_VERTICES; j++) {
      const [l, y, nx, ny, nz] = verts[j] ?? [0, 0, 0, 1, 0];
      const v = i * WALL_VERTICES + j;
      pos[v * 3] = x;
      pos[v * 3 + 1] = y;
      pos[v * 3 + 2] = -l;
      nor[v * 3] = nx;
      nor[v * 3 + 1] = ny;
      nor[v * 3 + 2] = nz;
    }
  }

  finish(count: number): void {
    refresh(this.mesh, count, 3);
  }
}

class CoastMiddleLayer implements FeatureLayer<ChunkDescription> {
  readonly object = new Group();
  readonly surface: CoastSurface;
  readonly wall: SeaWallMesh;

  constructor(water: ShaderMaterial, concrete: ShaderMaterial) {
    this.object.name = 'coast';
    this.surface = new CoastSurface(water, CHUNK_SAMPLES, MIDDLE_BAND_MIN, MIDDLE_BAND_MAX);
    this.surface.mesh.name = 'shore';
    this.wall = new SeaWallMesh(concrete);
    this.object.add(this.surface.mesh, this.wall.mesh);
  }

  build(chunk: ChunkDescription): void {
    const shore: readonly ShoreSample[] = chunk.middle.shore;
    const count = Math.min(shore.length, CHUNK_SAMPLES);
    for (let i = 0; i < count; i++) {
      const s = shore[i] as ShoreSample;
      this.surface.write(i, s.x, s.shore);
      this.wall.write(i, s.x, s.shore);
    }
    this.surface.finish(count);
    this.wall.finish(count);
  }

  dispose(): void {
    this.surface.mesh.geometry.dispose();
    this.wall.mesh.geometry.dispose();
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
      this.surface.write(i, x, shore);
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
    water: WATERSIDE.seaWater,
    waterTile: SEA_WATER_TILE_M,
    mirror: [0.05, 0.2],
    glint: 0.9,
    surf: true,
  });
}

/** The middle band's beach, sea wall and nearer sea: register in MIDDLE_LAYERS (render/layers.ts). */
export const coastLayer: LayerKind<ChunkDescription> = {
  name: 'coast',
  setup(context): LayerFactory<ChunkDescription> {
    const water = seaMaterial(context);
    const concrete = createToonMaterial(context.look, { color: ALBEDO.concrete[2] });
    return {
      create: () => new CoastMiddleLayer(water, concrete),
      update(frame) {
        advanceWater(water, frame.time, FLOW_X, FLOW_Y);
      },
      dispose() {
        water.dispose();
        concrete.dispose();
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
        advanceWater(water, frame.time, FLOW_X, FLOW_Y);
      },
      dispose() {
        water.dispose();
      },
    };
  },
};
