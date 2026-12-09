import { Group, type Object3D } from 'three';
import {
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
import { generateChunk, type ChunkDescription } from '../world/generate';
import { clampPoleDensity, MAX_WIRE_OVERHANG } from '../world/wires';
import type { BakedTextures } from './bake';
import { createChunkKit, FAR_CHUNK_LENGTH, FarSlot, MiddleSlot, NearSlot, type ChunkKit } from './ChunkBuilder';
import { ChunkStreamer, poolSize, type BandSpec } from './ChunkStreamer';
import type { Look } from './toon';

/** Streaming windows of the three bands; each sees as far along the line as its farthest content. */
export const NEAR_BAND: BandSpec = {
  length: CHUNK_LENGTH,
  reachBefore: 0,
  // Wires run on to the next pole, rails to the next post.
  reachAfter: Math.max(MAX_WIRE_OVERHANG, FENCE_POST_SPACING),
  view: NEAR_GROUND_OUTER * VIEW_HALF_WIDTH_TAN,
  ahead: NEAR_BUILD_AHEAD_M,
  keepBehind: KEEP_BEHIND_M,
};

export const MIDDLE_BAND: BandSpec = {
  length: CHUNK_LENGTH,
  reachBefore: 0,
  reachAfter: 0,
  view: MIDDLE_BAND_MAX * VIEW_HALF_WIDTH_TAN,
  ahead: MIDDLE_BUILD_AHEAD_M,
  keepBehind: KEEP_BEHIND_M,
};

/** Far chunks are FAR_CHUNK_SPAN chunks long, so a handful cover the far band's wide view. */
export const FAR_BAND: BandSpec = {
  length: FAR_CHUNK_LENGTH,
  reachBefore: 0,
  reachAfter: 0,
  view: FAR_PLAIN_OUTER * VIEW_HALF_WIDTH_TAN,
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
 * {@link World.update} with the train's distance every frame.
 */
export class World {
  readonly object = new Group();
  readonly seed: number;
  readonly near: ChunkStreamer<NearSlot>;
  readonly middle: ChunkStreamer<MiddleSlot>;
  readonly far: ChunkStreamer<FarSlot>;
  private readonly kit: ChunkKit;
  private density: number;
  /** Descriptions of one far chunk, reused for every far build. */
  private readonly farChunks: ChunkDescription[] = [];

  constructor(look: Look, textures: BakedTextures, options: WorldOptions) {
    this.seed = assertSeed(options.seed);
    this.density = clampPoleDensity(options.poleDensity ?? 1);
    this.object.name = 'world';
    this.kit = createChunkKit(look, textures);

    const seed = this.seed;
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
      pool(NEAR_BAND, () => new NearSlot(this.kit)),
      { build: (slot, k) => slot.build(generateChunk(seed, k), this.density), release: hide, place },
    );
    this.middle = new ChunkStreamer<MiddleSlot>(
      MIDDLE_BAND,
      pool(MIDDLE_BAND, () => new MiddleSlot(this.kit)),
      { build: (slot, k) => slot.build(generateChunk(seed, k)), release: hide, place },
    );
    this.far = new ChunkStreamer<FarSlot>(FAR_BAND, pool(FAR_BAND, () => new FarSlot(this.kit)), {
      build: (slot, f) => {
        for (let c = 0; c < FAR_CHUNK_SPAN; c++) this.farChunks[c] = generateChunk(seed, f * FAR_CHUNK_SPAN + c);
        slot.build(this.farChunks);
      },
      release: hide,
      place,
    });
  }

  /**
   * Stream to the train's distance (float64 m): every chunk in view is built now, a few more
   * ahead within the per-frame budget, and every slot is placed camera-relative. Returns the
   * number of chunks built.
   */
  update(distance: number, budget = CHUNK_BUILDS_PER_FRAME): number {
    return this.near.update(distance, budget) + this.middle.update(distance, budget) + this.far.update(distance, budget);
  }

  /** Stream to `distance` with no budget: everything in view and ahead is built now. */
  prime(distance: number): number {
    return this.update(distance, Number.POSITIVE_INFINITY);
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
