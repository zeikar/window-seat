import { Group, type Object3D } from 'three';
import {
  CAMERA_ACROSS_AISLE,
  CAMERA_HEIGHT,
  CHUNK_BUILDS_PER_FRAME,
  CHUNK_LENGTH,
  FAR_BUILD_AHEAD_M,
  FAR_CHUNK_SPAN,
  FAR_PLAIN_OUTER,
  FENCE_POST_SPACING,
  KEEP_BEHIND_M,
  MIDDLE_BAND_MAX,
  MIDDLE_BUILD_AHEAD_M,
  NEAR_BUILD_AHEAD_M,
  NEAR_GROUND_OUTER,
  VIEW_HALF_WIDTH_TAN,
} from '../config';
import { assertSeed } from '../sim/random';
import { generateChunk, generateChunkRidges, type ChunkDescription, type ChunkRidges } from '../world/generate';
import { clampPoleDensity, MAX_WIRE_OVERHANG } from '../world/wires';
import type { BakedTextures } from './bake';
import {
  createChunkKit,
  FAR_CHUNK_LENGTH,
  FarSlot,
  MiddleSlot,
  NearSlot,
  type ChunkKit,
  type FarChunk,
  type LayerFactory,
  type LayerKind,
} from './ChunkBuilder';
import { ChunkStreamer, poolSize, type BandSpec } from './ChunkStreamer';
import { FAR_LAYERS, MIDDLE_LAYERS, NEAR_LAYERS } from './layers';
import type { Look } from './toon';

/**
 * Half-width (m) of the stretch of line in view at a lateral distance from the track: the eye
 * is CAMERA_ACROSS_AISLE behind the centreline, so that content is this much deeper.
 */
export function viewHalfWidth(lateral: number): number {
  return (lateral + CAMERA_ACROSS_AISLE) * VIEW_HALF_WIDTH_TAN;
}

/** Streaming windows of the three bands; each sees as far along the line as its farthest content. */
export const NEAR_BAND: BandSpec = {
  length: CHUNK_LENGTH,
  reachBefore: 0,
  // Wires run on to the next pole, rails to the next post.
  reachAfter: Math.max(MAX_WIRE_OVERHANG, FENCE_POST_SPACING),
  view: viewHalfWidth(NEAR_GROUND_OUTER),
  ahead: NEAR_BUILD_AHEAD_M,
  keepBehind: KEEP_BEHIND_M,
};

export const MIDDLE_BAND: BandSpec = {
  length: CHUNK_LENGTH,
  reachBefore: 0,
  reachAfter: 0,
  view: viewHalfWidth(MIDDLE_BAND_MAX),
  ahead: MIDDLE_BUILD_AHEAD_M,
  keepBehind: KEEP_BEHIND_M,
};

/** Far chunks are FAR_CHUNK_SPAN chunks long, so a handful cover the far band's wide view. */
export const FAR_BAND: BandSpec = {
  length: FAR_CHUNK_LENGTH,
  reachBefore: 0,
  reachAfter: 0,
  view: viewHalfWidth(FAR_PLAIN_OUTER),
  ahead: FAR_BUILD_AHEAD_M,
  keepBehind: KEEP_BEHIND_M,
};

export interface WorldOptions {
  readonly seed: number;
  /**
   * Share of utility poles kept (POLE_DENSITY_MIN–1; default 1). Reduced motion thins them;
   * the chunk descriptions are unchanged, only the built instances.
   */
  readonly poleDensity?: number;
  /** The feature layers each band builds (default: the registry in render/layers.ts). */
  readonly layers?: {
    readonly near?: readonly LayerKind<ChunkDescription>[];
    readonly middle?: readonly LayerKind<ChunkDescription>[];
    readonly far?: readonly LayerKind<FarChunk>[];
  };
}

export interface WorldStats {
  /** Chunks built per band since the start. */
  readonly builds: { readonly near: number; readonly middle: number; readonly far: number };
  /** Chunks currently built per band. */
  readonly active: { readonly near: number; readonly middle: number; readonly far: number };
  /** Slots per band (fixed). */
  readonly slots: { readonly near: number; readonly middle: number; readonly far: number };
}

/**
 * The streamed world: the near, middle and far bands for one seed, built from chunk
 * descriptions into fixed pools of slots. Add {@link World.object} to the scene and call
 * {@link World.update} with the train's distance every frame. The object places the ground
 * datum below the eye and the track centreline across the aisle from it, with the camera at
 * rest at the origin (config.ts, "Carriage and camera").
 */
export class World {
  readonly object = new Group();
  readonly seed: number;
  readonly near: ChunkStreamer<NearSlot>;
  readonly middle: ChunkStreamer<MiddleSlot>;
  readonly far: ChunkStreamer<FarSlot>;
  private readonly kit: ChunkKit;
  private density: number;
  /** The ridges of one far chunk's chunks, reused for every far build. */
  private readonly farChunks: ChunkRidges[] = [];
  /** The far chunk being built, rewritten for every far build. */
  private readonly farChunk: { seed: number; index: number; start: number; length: number; chunks: ChunkRidges[] };
  /** The layer kinds' factories, disposed with the world. */
  private readonly layerFactories: LayerFactory<unknown>[] = [];
  /** What layers see each frame, rewritten in place. */
  private readonly frame = { distance: 0, time: 0 };

  constructor(look: Look, textures: BakedTextures, options: WorldOptions) {
    this.seed = assertSeed(options.seed);
    this.density = clampPoleDensity(options.poleDensity ?? 1);
    this.object.name = 'world';
    this.object.position.set(0, -CAMERA_HEIGHT, -CAMERA_ACROSS_AISLE);
    this.kit = createChunkKit(look, textures);
    this.farChunk = { seed: this.seed, index: 0, start: 0, length: FAR_CHUNK_LENGTH, chunks: this.farChunks };

    const seed = this.seed;
    const context = { look, textures, kit: this.kit };
    const setup = <C>(kinds: readonly LayerKind<C>[]): LayerFactory<C>[] =>
      kinds.map((kind) => {
        const factory = kind.setup(context);
        this.layerFactories.push(factory as LayerFactory<unknown>);
        return factory;
      });
    const nearLayers = setup(options.layers?.near ?? NEAR_LAYERS);
    const middleLayers = setup(options.layers?.middle ?? MIDDLE_LAYERS);
    const farLayers = setup(options.layers?.far ?? FAR_LAYERS);
    const pool = <S extends { group: Object3D }>(spec: BandSpec, make: () => S): S[] =>
      Array.from({ length: poolSize(spec) }, () => {
        const slot = make();
        this.object.add(slot.group);
        return slot;
      });
    const hide = (slot: { group: Object3D }): void => {
      slot.group.visible = false;
    };
    const place = (slot: { group: Object3D }, offset: number): void => {
      slot.group.position.x = offset;
    };

    this.near = new ChunkStreamer<NearSlot>(
      NEAR_BAND,
      pool(NEAR_BAND, () => new NearSlot(this.kit, nearLayers)),
      { build: (slot, k) => slot.build(generateChunk(seed, k), this.density), release: hide, place },
    );
    this.middle = new ChunkStreamer<MiddleSlot>(
      MIDDLE_BAND,
      pool(MIDDLE_BAND, () => new MiddleSlot(this.kit, middleLayers)),
      { build: (slot, k) => slot.build(generateChunk(seed, k)), release: hide, place },
    );
    this.far = new ChunkStreamer<FarSlot>(FAR_BAND, pool(FAR_BAND, () => new FarSlot(this.kit, farLayers)), {
      build: (slot, f) => {
        for (let c = 0; c < FAR_CHUNK_SPAN; c++) this.farChunks[c] = generateChunkRidges(seed, f * FAR_CHUNK_SPAN + c);
        this.farChunk.index = f;
        this.farChunk.start = this.farChunks[0]?.start ?? f * FAR_CHUNK_LENGTH;
        slot.build(this.farChunk);
      },
      release: hide,
      place,
    });
  }

  /**
   * Stream to the train's distance (float64 m): every chunk in view is built now, a few more
   * ahead within the per-frame budget, and every slot is placed camera-relative. Then the
   * feature layers of every built slot update, `dt` seconds (the frame's ride time) on.
   * Returns the number of chunks built.
   */
  update(distance: number, dt = 0, budget = CHUNK_BUILDS_PER_FRAME): number {
    const built =
      this.near.update(distance, budget) + this.middle.update(distance, budget) + this.far.update(distance, budget);
    this.frame.distance = distance;
    if (dt > 0 && Number.isFinite(dt)) this.frame.time += dt;
    if (this.layerFactories.length > 0) {
      for (const slot of this.near.slots) if (slot.group.visible) slot.updateLayers(this.frame);
      for (const slot of this.middle.slots) if (slot.group.visible) slot.updateLayers(this.frame);
      for (const slot of this.far.slots) if (slot.group.visible) slot.updateLayers(this.frame);
    }
    return built;
  }

  /** Stream to `distance` with no budget: everything in view and ahead is built now. */
  prime(distance: number): number {
    return this.update(distance, 0, Number.POSITIVE_INFINITY);
  }

  get poleDensity(): number {
    return this.density;
  }

  /** Thin the near poles (reduced motion) and rebuild the near chunks already built. */
  setPoleDensity(density: number): void {
    const d = clampPoleDensity(density);
    if (d === this.density) return;
    this.density = d;
    this.near.rebuild();
  }

  get stats(): WorldStats {
    return {
      builds: { near: this.near.buildCount, middle: this.middle.buildCount, far: this.far.buildCount },
      active: { near: this.near.activeCount, middle: this.middle.activeCount, far: this.far.activeCount },
      slots: { near: this.near.slots.length, middle: this.middle.slots.length, far: this.far.slots.length },
    };
  }

  dispose(): void {
    for (const slot of [...this.near.slots, ...this.middle.slots, ...this.far.slots]) slot.dispose();
    for (const factory of this.layerFactories) factory.dispose();
    this.kit.dispose();
    this.object.removeFromParent();
  }
}

/** Create the world for `seed` and add it to `parent`. */
export function createWorld(
  parent: Object3D,
  look: Look,
  textures: BakedTextures,
  seed: number,
  options: Omit<WorldOptions, 'seed'> = {},
): World {
  const world = new World(look, textures, { ...options, seed });
  parent.add(world.object);
  return world;
}
