import { Group, Mesh, type Object3D, type Vector3 } from 'three';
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
  LAND_MIST,
  MIDDLE_BAND_MAX,
  MIDDLE_BUILD_AHEAD_M,
  NEAR_BUILD_AHEAD_M,
  NEAR_GROUND_OUTER,
  TRAVEL_SCREEN_X,
  VIEW_HALF_WIDTH_TAN,
} from '../config';
import { LeafLight } from './light/leafLight';
import { LandShade } from './light/landShade';
import { PostShade } from './light/postShade';
import { SeaLight } from './light/seaLight';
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
  type GroundCoverDraw,
  type LayerFactory,
  type LayerFrame,
  type LayerKind,
} from './ChunkBuilder';
import { Birds } from './birds';
import { Fireworks } from './fireworks';
import { ChunkStreamer, poolSize, type BandSpec } from './ChunkStreamer';
import { OtherTrain } from './otherTrain';
import { FAR_LAYERS, GROUND_COVER_DRAW, MIDDLE_LAYERS, NEAR_LAYERS } from './layers';
import type { Look } from './toon';
import { eyeOverWater, LandMirror, writeLandMirror } from './water/landMirror';
import { advanceWaves } from './water/waterShading';
import { trackRise } from '../world/rise';

/**
 * Half-width (m) of the stretch of line in view at a lateral distance from the track: the eye
 * is CAMERA_ACROSS_AISLE behind the centreline, so that content is this much deeper.
 */
export function viewHalfWidth(lateral: number): number {
  return (lateral + CAMERA_ACROSS_AISLE) * VIEW_HALF_WIDTH_TAN;
}

/**
 * The near and middle bands' meshes that do not cast the sun's shadow (#55), by name: the ground,
 * the water and the grass (they only receive), the wires and the houses' small fittings (too thin to show at any cascade's
 * texels), and the tunnel's lining and lamps (inside the hill, whose shadow covers them). Outlines never cast.
 * Everything else there casts: poles, the fence, houses, vending machines, trees, stations,
 * crossings, bridges, the sea wall, tunnel portals and hills. The far band neither casts nor
 * receives: it lies beyond every cascade.
 */
export const SHADOW_NON_CASTERS: readonly RegExp[] = [
  /^embankment$/,
  /^wires$/,
  // Bolts, insulators and a drum: slivers in the poles' own shadows, for a draw each per cascade.
  /^pole-(hardware|transformer|cable-box)$/,
  /^paddies$/,
  /^crossing-road/,
  /-ground$/,
  /^river-(valley|water)$/,
  /^shore$/,
  /^tunnel-(walls|lamps|lamp-glows)$/,
  /^grass$/,
  // Low growth close under the window: its foot is in its own shade as painted.
  /^wayside-/,
  // Petals and leaves on their way down.
  /^falling$/,
  /^houses-fittings$/,
  // Light casts none, and a street lamp's post is as thin as a bolt.
  /^lamp-(pools|halos)$/,
  /^crossing-lamp-halo$/,
  /^street-lamps$/,
];

/** Whether a near- or middle-band mesh casts the sun's shadow (see {@link SHADOW_NON_CASTERS}). */
export function castsSunShadow(mesh: Mesh): boolean {
  const material = mesh.material as { name?: string };
  if (material.name === 'surface-outline') return false;
  return !SHADOW_NON_CASTERS.some((pattern) => pattern.test(mesh.name));
}

/**
 * Set the sun-shadow flags of a band's meshes, once (the pools are made up front): every mesh
 * receives (its material decides whether it draws the shadow: render/light/shadows.ts), and
 * those {@link castsSunShadow} picks cast.
 */
function setShadowFlags(band: Object3D): void {
  band.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    object.receiveShadow = true;
    object.castShadow = castsSunShadow(object);
  });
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
  /** How the middle band's ground draws each cover (default: GROUND_COVER_DRAW in render/layers.ts). */
  readonly groundCoverDraw?: GroundCoverDraw;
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
 * rest at the origin (config.ts, "Carriage and camera"), mirrored so the line runs towards
 * frame left (TRAVEL_SCREEN_X).
 */
export class World {
  readonly object = new Group();
  /**
   * Each band's slots, under {@link World.object}, so a band can be left undrawn as a whole
   * (inside a tunnel the wall hides the middle and far bands). Visible by default.
   */
  readonly bands = { near: new Group(), middle: new Group(), far: new Group() } as const;
  readonly seed: number;
  readonly near: ChunkStreamer<NearSlot>;
  readonly middle: ChunkStreamer<MiddleSlot>;
  readonly far: ChunkStreamer<FarSlot>;
  /** The train met at a passing loop (render/otherTrain.ts). */
  readonly otherTrain: OtherTrain;
  /** The birds in view (render/birds.ts), beyond the wall in a tunnel, as the middle band is. */
  readonly birds: Birds;
  /** The fireworks of a night (render/fireworks.ts), as far off as the ridges, and as hidden in a tunnel. */
  readonly fireworks: Fireworks;
  private readonly kit: ChunkKit;
  /** The land in the paddies' water. */
  private readonly land: LandMirror;
  private density: number;
  /** The layer kinds' factories, updated every frame and disposed with the world. */
  private readonly layerFactories: LayerFactory<unknown>[] = [];
  /** The slots that write something of the season into their buffers, and how many of them have since the last {@link startRenewal}. */
  private readonly seasonal: readonly (NearSlot | MiddleSlot | FarSlot)[];
  private renewed = 0;
  /** How far the line has risen under the train (m; world/rise.ts). */
  raised = 0;
  /** The sun through the great trees' leaves (light/leafLight.ts), as strong as the clouds' shadows are deep. */
  private readonly leaves: LeafLight;
  /** The sun off the water in the carriage, which lies `still` under reduced motion. */
  readonly seaLight: SeaLight;
  /** The line's poles' shadows in the carriage. */
  readonly postShade: PostShade;
  /** The land's shade in the carriage. */
  private readonly landShade: LandShade;
  private readonly cloudAt: Look['uniforms']['uCloudAt'];
  private readonly mist: Look['uniforms']['uMist'];
  /** What layers see each frame, rewritten in place. */
  private readonly frame = { distance: 0, time: 0 };

  constructor(private readonly look: Look, textures: BakedTextures, options: WorldOptions) {
    this.seed = assertSeed(options.seed);
    this.density = clampPoleDensity(options.poleDensity ?? 1);
    this.object.name = 'world';
    this.bands.near.name = 'near-band';
    this.bands.middle.name = 'middle-band';
    this.bands.far.name = 'far-band';
    this.object.add(this.bands.near, this.bands.middle, this.bands.far);
    this.object.position.set(0, -CAMERA_HEIGHT, -CAMERA_ACROSS_AISLE);
    // The line's `x` runs the way the train travels: towards frame left, so the group is a
    // mirror image (three.js turns the faces' winding for it). Its text is counter-mirrored where
    // it is painted (render/stations.ts, render/villages.ts).
    this.object.scale.x = TRAVEL_SCREEN_X;
    this.kit = createChunkKit(look, textures, this.seed);
    this.leaves = new LeafLight(this.seed, look.uniforms.uLeafAt.value, look.uniforms.uLeafCabin.value);
    this.seaLight = new SeaLight(this.seed, look.uniforms.uSeaCabin.value);
    this.postShade = new PostShade(this.seed, look.uniforms.uPostCabin.value, look.uniforms.uSunDir.value);
    this.landShade = new LandShade(look.uniforms.uLandCabin, look.uniforms.uSunDir.value);
    this.cloudAt = look.uniforms.uCloudAt;
    this.mist = look.uniforms.uMist;

    const seed = this.seed;
    this.land = new LandMirror(seed);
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
    const pool = <S extends { group: Object3D }>(spec: BandSpec, band: Group, make: () => S): S[] =>
      Array.from({ length: poolSize(spec) }, () => {
        const slot = make();
        band.add(slot.group);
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
      pool(NEAR_BAND, this.bands.near, () => new NearSlot(this.kit, nearLayers)),
      { build: (slot, k) => slot.build(generateChunk(seed, k), this.density), release: hide, place },
    );
    this.middle = new ChunkStreamer<MiddleSlot>(
      MIDDLE_BAND,
      pool(MIDDLE_BAND, this.bands.middle, () => new MiddleSlot(this.kit, options.groundCoverDraw ?? GROUND_COVER_DRAW, middleLayers)),
      {
        build: (slot, k) => {
          const chunk = generateChunk(seed, k);
          slot.build(chunk);
          this.land.hold(chunk, look.season);
          this.landShade.hold(chunk);
        },
        release: hide,
        place,
      },
    );
    this.far = new ChunkStreamer<FarSlot>(FAR_BAND, pool(FAR_BAND, this.bands.far, () => new FarSlot(this.kit, farLayers)), {
      build: (slot, f) => {
        // A fresh, frozen far chunk per build (far builds are rare), so a layer may keep it.
        const chunks: ChunkRidges[] = [];
        for (let c = 0; c < FAR_CHUNK_SPAN; c++) chunks.push(generateChunkRidges(seed, f * FAR_CHUNK_SPAN + c));
        const far: FarChunk = Object.freeze({
          seed,
          index: f,
          start: chunks[0]?.start ?? f * FAR_CHUNK_LENGTH,
          length: FAR_CHUNK_LENGTH,
          chunks: Object.freeze(chunks),
        });
        slot.build(far);
      },
      release: hide,
      place,
    });
    this.seasonal = [...this.near.slots, ...this.middle.slots, ...this.far.slots].filter(({ layers }) => layers.some((layer) => layer.renew));
    // Beside the bands, as a tunnel leaves the middle and far ones undrawn.
    this.object.add(...this.layerFactories.flatMap((factory) => factory.casters ?? []));
    // The near and middle bands cast and receive the sun's shadows; the far band, beyond every
    // cascade, does neither.
    setShadowFlags(this.bands.near);
    setShadowFlags(this.bands.middle);
    this.otherTrain = new OtherTrain(context);
    this.object.add(this.otherTrain.object);
    this.birds = new Birds(context, seed, this.density);
    this.bands.middle.add(this.birds.object);
    this.fireworks = new Fireworks(look, seed);
    this.bands.far.add(this.fireworks.object);
  }

  /** Have the land stand in the paddies' water, or, to measure the sky in it (debug.ts), not. */
  showLandInWater(visible: boolean): void {
    this.land.shown = visible;
    this.mirrorLand(this.frame.distance);
  }

  private mirrorLand(distance: number): void {
    this.land.update(distance, eyeOverWater(this.raised), this.kit.groundMaterial.uniforms.uSunDir!.value as Vector3);
    writeLandMirror(this.kit.groundMaterial.uniforms, this.land, distance);
  }

  /**
   * Stream to the train's distance (float64 m): every chunk in view is built now, a few more
   * ahead within the per-frame budget, and every slot is placed camera-relative. Then the
   * feature layers update, `dt` seconds (the frame's ride time) on: each layer kind once
   * (LayerFactory.update), then the layer of every slot holding a chunk (FeatureLayer.update).
   * Returns the number of chunks built. Allocates nothing beyond the chunks it builds.
   */
  update(distance: number, dt = 0, budget = CHUNK_BUILDS_PER_FRAME): number {
    const built =
      this.near.update(distance, budget) + this.middle.update(distance, budget) + this.far.update(distance, budget);
    this.frame.distance = distance;
    // The land lies as much lower as the train is higher.
    this.raised = trackRise(this.seed, distance);
    this.object.position.y = -CAMERA_HEIGHT - this.raised;
    // What stands beyond the paddies stands in them too.
    this.mirrorLand(distance);
    this.otherTrain.update(distance);
    if (dt > 0 && Number.isFinite(dt)) this.frame.time += dt;
    // The low mist keeps to the land.
    this.mist.value.y = distance % LAND_MIST.wrapM;
    this.leaves.update(distance, dt, this.frame.time, this.cloudAt.value.y, this.look.uniforms.uSnow.value > 0);
    this.seaLight.update(distance, dt, this.cloudAt.value.y);
    this.postShade.update(distance, dt, this.density);
    this.landShade.update(distance);
    this.birds.update(distance, this.frame.time);
    this.fireworks.update(distance, this.frame.time);
    advanceWaves(this.kit.groundMaterial, 'paddy', this.frame.time);
    const factories = this.layerFactories;
    if (factories.length > 0) {
      for (let i = 0; i < factories.length; i++) factories[i]?.update?.(this.frame);
      updateSlots(this.near.slots, this.frame);
      updateSlots(this.middle.slots, this.frame);
      updateSlots(this.far.slots, this.frame);
    }
    return built;
  }

  /** Have everything built write the season in force again, where it went into its buffers (FeatureLayer.renew): each kind first, then its slots. */
  renew(): void {
    this.startRenewal();
    while (this.renewNext());
  }

  /** The same bit by bit: the kinds now, and a slot with every {@link renewNext}. */
  startRenewal(): void {
    this.land.renew(this.look.season);
    for (const factory of this.layerFactories) factory.renew?.();
    this.renewed = 0;
  }

  /** Have the next slot that holds a chunk write it again; false where none was left. What is built meanwhile is of the season already. */
  renewNext(): boolean {
    while (this.renewed < this.seasonal.length) {
      const slot = this.seasonal[this.renewed++]!;
      if (!slot.group.visible) continue;
      slot.renewLayers();
      return true;
    }
    return false;
  }

  /** Stream to `distance` with no budget: everything in view and ahead is built now. */
  prime(distance: number): number {
    return this.update(distance, 0, Number.POSITIVE_INFINITY);
  }

  /** Seconds of ride time since the world was made, as the layers see them (LayerFrame.time). */
  get time(): number {
    return this.frame.time;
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
    this.birds.setPoleDensity(d);
  }

  /**
   * Draw the ground's nearer parts before what they hide, for Low, whose pixels are what it costs. The other
   * presets keep the order, and so the pictures, they had.
   */
  nearestFirst(on: boolean): void {
    for (const slot of this.near.slots) slot.nearestFirst(on);
    for (const slot of this.middle.slots) slot.nearestFirst(on);
  }

  get stats(): WorldStats {
    return {
      builds: { near: this.near.buildCount, middle: this.middle.buildCount, far: this.far.buildCount },
      active: { near: this.near.activeCount, middle: this.middle.activeCount, far: this.far.activeCount },
      slots: { near: this.near.slots.length, middle: this.middle.slots.length, far: this.far.slots.length },
    };
  }

  dispose(): void {
    this.otherTrain.dispose();
    this.birds.dispose();
    this.fireworks.dispose();
    for (const slot of [...this.near.slots, ...this.middle.slots, ...this.far.slots]) slot.dispose();
    for (const factory of this.layerFactories) {
      for (const caster of factory.casters ?? []) caster.dispose();
      factory.dispose();
    }
    this.kit.dispose();
    this.object.removeFromParent();
  }
}

/** Run the feature layers' updates of every slot holding a chunk. */
function updateSlots(slots: readonly (NearSlot | MiddleSlot | FarSlot)[], frame: LayerFrame): void {
  for (let i = 0; i < slots.length; i++) {
    const slot = slots[i];
    if (slot?.group.visible) slot.updateLayers(frame);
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
