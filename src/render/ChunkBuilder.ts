import {
  BufferAttribute,
  BufferGeometry,
  DynamicDrawUsage,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  type Object3D,
  type ShaderMaterial,
} from 'three';
import {
  CHUNK_LENGTH,
  EMBANKMENT_SAMPLE_STEP,
  FAR_CHUNK_SPAN,
  FAR_PLAIN_OUTER,
  FAR_PLAIN_TILE_M,
  GROUND_TILE_M,
  MIDDLE_BAND_MAX,
  NEAR_GROUND_OUTER,
  NEAR_GROUND_SINK_M,
  POLE_HEIGHT,
  POLE_SPACING,
  POLE_SPACING_JITTER,
  RIDGE_FOOT_M,
  RIDGE_LAYERS,
  WIRE_ATTACH_HEIGHTS,
  WIRE_RADII,
  WIRE_RENDER_ORDER,
  WIRE_SEGMENTS,
} from '../config';
import { ALBEDO, FENCE } from '../palette';
import type { ChunkDescription, ChunkRidges, GroundCover } from '../world/generate';
import { MAX_TROUGHS } from '../world/verge';
import { catenaryDrop, catenaryParameter, keptPoles, keptWireSpans } from '../world/wires';
import type { BakedTextures } from './bake';
import { SHADOW_ONLY_LAYER } from './light/Sun';
import { fenceBox, fenceWires, MAX_FENCE_WIRES, VergeFence } from './fence';
import { poleFittingGeometries, PoleFittings, poleGeometry, type PoleFittingGeometries } from './poles';
import { MAX_BANK_QUADS, writeBank } from './banks';
import { MAX_LEVEE_QUADS, MAX_YARD_QUADS, writeLevees, writeStrip, writeYardGround } from './parcels';
import { GROUND_KIND, GroundWriter, MAX_LAND_QUADS, writeLandUse, type GroundArrays, type GroundKind } from './roads';
import { createOutline, createOutlineMaterial, createSingle, createSurfaceMaterial, createWireMaterial, type Look } from './surface';
import { createGroundMaterial, createRidgeMaterial } from './worldMaterials';

/*
 * Chunk description → meshes. Each depth band has a slot type holding one chunk's meshes;
 * slots are made once, up front, and refilled in place for each new chunk (instances and
 * vertex data rewritten, never reallocated), so chunk churn allocates no GPU resources.
 *
 * Layout, in the world group's frame (config.ts, "Carriage and camera"): `x` along the line,
 * chunk-local inside a slot (the slot's group sits at `chunk start − train distance`); `y` the
 * height above the ground datum; `z = −lateral`.
 *
 * - near (5–15 m): concrete poles with inverted-hull outlines and what hangs on them
 *   (render/poles.ts), catenary wires between them, the fence, and the embankment slope with the
 *   grass verge out under the nearest fields, on the ground's own material;
 * - middle (20–150 m): the land use's parcels, paddy blocks with their levees and dry fields
 *   (render/parcels.ts), from the baked textures, and its lanes, farm tracks and ditches between
 *   them (render/roads.ts);
 * - far (300 m–3 km): layered ridge silhouettes and the plain below them; no outlines.
 *
 * Feature layers extend a band without editing its slot: each slot also holds one
 * FeatureLayer per registered LayerKind (render/layers.ts), built after the band's own content
 * from the same chunk, and disposed with the slot. See LayerKind.
 */

/** Everything a layer kind may share across its slots: the look, the baked textures and the band kit. */
export interface LayerContext {
  readonly look: Look;
  readonly textures: BakedTextures;
  readonly kit: ChunkKit;
}

/** The ride's state each frame, as layers see it. One object, rewritten in place every frame. */
export interface LayerFrame {
  /** The train's distance along the line (float64, m). */
  readonly distance: number;
  /** Seconds of ride time since the world was made (stops while paused or frozen). */
  readonly time: number;
}

/**
 * One kind of content in one band's slot, e.g. a station's platforms in the near band. Made
 * once per slot, up front, and refilled for each chunk the slot holds, like the band's own
 * content: `build` rewrites instances and vertex data in place, never allocating GPU resources.
 */
export interface FeatureLayer<C> {
  /** Its meshes, added to the slot's group once (positioned chunk-locally inside it). */
  readonly object: Object3D;
  /**
   * Fill with chunk `chunk` (show what it holds, hide the rest). The chunk is plain data made
   * for this build alone (a fresh ChunkDescription or a fresh, frozen FarChunk), so the layer
   * may keep a reference to it, or to anything in it, until its next `build`; it must never
   * change it.
   *
   * A feature that runs across a chunk edge is in every chunk it overlaps, each with the
   * feature's whole extent. Draw the parts of it that lie in [0, length) in each chunk, and a
   * single-point object of it (a station's name board at `stopX`, a crossing's lights at its
   * road centre) only in the chunk that owns the point: world/line.ts, `ownsPoint`.
   */
  build(chunk: C): void;
  /**
   * Optional: write again what of the season (`look.season`) went into the buffers as `chunk`, which the slot holds, was built:
   * called when another is put in force (render/LiveSeason.ts). Only for what no uniform reaches; as `build`, it rewrites in place.
   */
  renew?(chunk: C): void;
  /**
   * Optional per-frame update of this slot while it holds a chunk (one crossing's lights and
   * barriers). Called after streaming, for every slot holding a chunk. Must not allocate.
   */
  update?(frame: LayerFrame): void;
  /** Free the slot's own GPU resources (not those shared by the kind). */
  dispose(): void;
}

/** Makes one slot's layer; made once per world by a LayerKind. */
export interface LayerFactory<C> {
  create(): FeatureLayer<C>;
  /** Optional: the same for what the kind shares across its slots (a painted atlas), before any slot's {@link FeatureLayer.renew}. */
  renew?(): void;
  /**
   * Optional per-frame update of what the kind shares across its slots (the crossing lights'
   * shared blink uniform, a shared uniform following the tunnel darkness). Called exactly once
   * per World.update, before the slots' updates, whether or not any slot holds a chunk. Must
   * not allocate. A layer reaches only the world (LayerContext), never the carriage: the glass
   * and its reflection are wired from main.ts (render/tunnelGlass.ts).
   */
  update?(frame: LayerFrame): void;
  /**
   * An empty caster ({@link emptyCaster}) for each depth material of the kind's own, in the world
   * beside the bands. Without one, its program is made when a caster of the kind first comes into
   * a cascade: long after the first frame, or after the preset switch that needs it.
   */
  readonly casters?: readonly InstancedMesh[];
  /** Free what the kind shares across slots (after every slot's layer is disposed). */
  dispose(): void;
}

/**
 * Make `mesh` an empty caster: no instance, on the layer only the shadow cameras see, never
 * culled. Every shadow pass binds its depth material's program, so the first pass at each number
 * of cascades makes it, and nothing is drawn or counted.
 */
export function emptyCaster(mesh: InstancedMesh): InstancedMesh {
  mesh.name = 'empty-caster';
  mesh.count = 0;
  mesh.castShadow = true;
  mesh.frustumCulled = false;
  mesh.layers.set(SHADOW_ONLY_LAYER);
  return mesh;
}

/**
 * A kind of feature layer for one band, registered in render/layers.ts. `setup` runs once per
 * world: make the geometries and materials every slot shares (colours from palette.ts,
 * textures from the bake), and return the factory that makes each slot's layer.
 */
export interface LayerKind<C> {
  readonly name: string;
  setup(context: LayerContext): LayerFactory<C>;
}

/** What a far slot builds from: one far chunk (FAR_CHUNK_SPAN chunks). */
export interface FarChunk {
  readonly seed: number;
  /** Far chunk index: it holds chunks index · FAR_CHUNK_SPAN onwards. */
  readonly index: number;
  /** World distance of its start (float64) and its length (m). */
  readonly start: number;
  readonly length: number;
  /** The far ridges of its chunks, in order (generateChunkRidges). */
  readonly chunks: readonly ChunkRidges[];
}

/**
 * How the middle band's own ground draws a strip of a cover: as a rice paddy (with its raised
 * levees: render/parcels.ts), as a dry field, as plain grass, as a hamlet lot's bare yard or its garden, or
 * not at all (`none`), leaving the strip to a feature layer that draws that cover itself. The
 * table lives in render/layers.ts (GROUND_COVER_DRAW).
 */
export type GroundDraw = 'paddy' | 'field' | 'grass' | 'yard' | 'garden' | 'bank' | 'none';
export type GroundCoverDraw = Readonly<Record<GroundCover, GroundDraw>>;

/** The ground material's `aKind` for a drawn strip (render/roads.ts, GROUND_KIND). */
export function groundKind(draw: Exclude<GroundDraw, 'none' | 'bank'>): GroundKind {
  return GROUND_KIND[draw];
}

/** Most poles in one chunk: nominal spacing, both neighbours jittered inwards, plus one spare. */
export const MAX_POLES = Math.ceil((CHUNK_LENGTH + 2 * POLE_SPACING_JITTER) / POLE_SPACING) + 1;
export const MAX_WIRE_SPANS = MAX_POLES * WIRE_ATTACH_HEIGHTS.length;
const MAX_WIRE_QUADS = MAX_WIRE_SPANS * WIRE_SEGMENTS + MAX_FENCE_WIRES;
/**
 * Most ground strips in one chunk: a strip per parcel, two per hamlet lot with a house (its yard
 * and its garden), and the verge and shore pieces between them beside the line's features. The
 * most measured is 140 (in a hamlet's core; 19 verge and shore elsewhere) over 300 seeds × 300
 * chunks, so the pool is sized from that with headroom (render/World.test.ts checks a sample of
 * chunks stays within 80% of it). A chunk beyond it would drop its extra strips, not fail.
 */
export const MAX_GROUND_STRIPS = 192;
/** Embankment samples per chunk, both ends included. */
export const EMBANKMENT_SAMPLES = Math.round(CHUNK_LENGTH / EMBANKMENT_SAMPLE_STEP) + 1;
/** A far chunk's length (m). */
export const FAR_CHUNK_LENGTH = CHUNK_LENGTH * FAR_CHUNK_SPAN;

/**
 * The land is drawn after everything that stands on it, the ground first and then the far band,
 * and before the sky dome (render/Sky.ts, render order 1): the depth test then skips the ground
 * under the houses and trees, and the plain and the ridges behind them and under the sea, so their
 * relief is shaded only where it shows.
 */
/** The trees' cards: after what is solid, before the slopes and the land they stand on. */
export const TREE_RENDER_ORDER = 0.1;
export const GROUND_RENDER_ORDER = 0.25;
/** The embankment's on Low ({@link NearSlot.nearestFirst}): after the fields, which stand before it wherever the two overlap in the view. */
const HIDDEN_EMBANKMENT_ORDER = 0.26;
export const FAR_RENDER_ORDER = 0.5;

/**
 * The embankment's shade in the ground's material (render/worldMaterials.ts, plain grass): past a
 * parcel's 0–1, to the light field tint itself (palette.ts, fieldTint), as the grass nearest the
 * line is the brightest.
 */
const EMBANKMENT_SHADE = 1.75;

/** Ridge samples per layer in one far chunk, both ends included. */
export function ridgeSamples(layer: number): number {
  const spec = RIDGE_LAYERS[layer];
  if (!spec) throw new RangeError(`no ridge layer ${layer}`);
  return Math.round(CHUNK_LENGTH / spec.step) * FAR_CHUNK_SPAN + 1;
}

/** Shared geometries and materials of every slot: made once, disposed once. */
export interface ChunkKit {
  readonly poleGeometry: BufferGeometry;
  readonly fittingGeometries: PoleFittingGeometries;
  readonly fenceGeometry: BufferGeometry;
  readonly plainGeometry: BufferGeometry;
  readonly poleMaterial: ShaderMaterial;
  readonly poleOutlineMaterial: ShaderMaterial;
  readonly fittingMaterial: ShaderMaterial;
  readonly fenceOutlineMaterial: ShaderMaterial;
  readonly wireMaterial: ShaderMaterial;
  readonly groundMaterial: ShaderMaterial;
  readonly plainMaterial: ShaderMaterial;
  readonly ridgeMaterial: ShaderMaterial;
  dispose(): void;
}

/** The far plain under the ridges, one far chunk long, from the middle band out (faces up). */
function plainGeometry(): BufferGeometry {
  const g = new BufferGeometry();
  const x1 = FAR_CHUNK_LENGTH;
  const l0 = MIDDLE_BAND_MAX;
  const l1 = FAR_PLAIN_OUTER;
  g.setAttribute('position', new BufferAttribute(new Float32Array([0, 0, -l0, x1, 0, -l0, x1, 0, -l1, 0, 0, -l1]), 3));
  g.setAttribute('normal', new BufferAttribute(new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]), 3));
  const t = FAR_PLAIN_TILE_M;
  g.setAttribute('uv', new BufferAttribute(new Float32Array([0, l0 / t, x1 / t, l0 / t, x1 / t, l1 / t, 0, l1 / t]), 2));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  return g;
}

/** The shared geometries and materials of a world (`seed`: where the ridges' hillsides lie). */
export function createChunkKit(look: Look, textures: BakedTextures, seed = 0): ChunkKit {
  const kit: Omit<ChunkKit, 'dispose'> = {
    poleGeometry: poleGeometry(),
    fittingGeometries: poleFittingGeometries(),
    fenceGeometry: fenceBox(),
    plainGeometry: plainGeometry(),
    poleMaterial: createSurfaceMaterial(look, 'concrete', { color: ALBEDO.concrete[0] }),
    poleOutlineMaterial: createOutlineMaterial(look, ALBEDO.concrete[0]),
    fittingMaterial: createSurfaceMaterial(look, 'vertexPaintedMetal', { vertexColors: true }),
    fenceOutlineMaterial: createOutlineMaterial(look, FENCE.outline),
    wireMaterial: createWireMaterial(look, ALBEDO.wire[0]),
    groundMaterial: createGroundMaterial(look, textures.waves, textures.grass),
    plainMaterial: createSurfaceMaterial(look, 'grass', { color: look.uniforms.uVerge, map: textures.grass }),
    ridgeMaterial: createRidgeMaterial(look, textures.waves, seed),
  };
  return {
    ...kit,
    dispose() {
      const { fittingGeometries, ...rest } = kit;
      for (const value of [...Object.values(rest), ...Object.values(fittingGeometries)]) value.dispose();
    },
  };
}

/** A geometry with fixed-size dynamic attributes and a static index, refilled per chunk. */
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

/** Triangle indices of a grid of `columns` × `rows` vertices, stored column by column. */
function quadIndex(columns: number, rows: number): number[] {
  const index: number[] = [];
  for (let c = 0; c + 1 < columns; c++) {
    for (let r = 0; r + 1 < rows; r++) {
      const a = c * rows + r;
      const b = (c + 1) * rows + r;
      index.push(a, b, b + 1, a, b + 1, a + 1);
    }
  }
  return index;
}

function float32(g: BufferGeometry, name: string): Float32Array {
  return (g.getAttribute(name) as BufferAttribute).array as Float32Array;
}

/** Mark a refilled geometry's attributes for upload and refresh its bounds (no allocation). */
function refreshGeometry(g: BufferGeometry, drawCount: number): void {
  for (const name of Object.keys(g.attributes)) (g.getAttribute(name) as BufferAttribute).needsUpdate = true;
  g.setDrawRange(0, drawCount);
  g.computeBoundingSphere();
}

/** Refresh an instanced mesh (and its outline) after its instances were rewritten. */
function refreshInstances(mesh: InstancedMesh, count: number, outline?: InstancedMesh): void {
  mesh.count = count;
  mesh.visible = count > 0;
  mesh.instanceMatrix.needsUpdate = true;
  if (count > 0) mesh.computeBoundingSphere();
  if (outline) {
    outline.count = count;
    outline.visible = count > 0;
    if (count > 0) outline.computeBoundingSphere();
  }
}

const scratch = new Matrix4();

/**
 * Chunk-local `x` of embankment sample `i`: its own, except where it lies under a bridge next to
 * a sample that does not, where it moves to the bridge's abutment, so the embankment ends there.
 */
function groundX(chunk: ChunkDescription, i: number): number {
  const samples = chunk.near.embankment;
  const sample = samples[i];
  if (!sample) return 0;
  if (sample.structure !== 'bridge') return sample.x;
  const before = i > 0 && samples[i - 1]?.structure !== 'bridge';
  const after = i + 1 < samples.length && samples[i + 1]?.structure !== 'bridge';
  if (!before && !after) return sample.x;
  for (const f of chunk.features) {
    if (f.kind === 'bridge' && f.x0 <= sample.x && sample.x < f.x1) return before ? f.x0 : f.x1;
  }
  return sample.x;
}

/** Make one layer per factory and add their objects to a slot's group. */
function addLayers<C>(group: Group, factories: readonly LayerFactory<C>[]): FeatureLayer<C>[] {
  return factories.map((factory) => {
    const layer = factory.create();
    group.add(layer.object);
    return layer;
  });
}

/** The near band of one chunk: poles and wires, the fence, and the embankment with its grass. */
export class NearSlot {
  readonly group = new Group();
  readonly poles: InstancedMesh;
  readonly poleOutlines: InstancedMesh;
  /** What hangs on the poles: insulators and step bolts, transformers, cable boxes. */
  readonly fittings: PoleFittings;
  /** The verge's fence and the line's own posts. */
  readonly fence: VergeFence;
  readonly wires: Mesh;
  readonly ground: Mesh;
  /** The registered feature layers, built after the poles, fence and embankment. */
  readonly layers: readonly FeatureLayer<ChunkDescription>[];
  /** The chunk it holds, or held last. */
  private chunk: ChunkDescription | null = null;
  /** The embankment's full triangle index, from which each build leaves out the quads under a bridge. */
  private readonly groundIndex: Uint16Array | Uint32Array;

  constructor(kit: ChunkKit, layers: readonly LayerFactory<ChunkDescription>[] = []) {
    this.group.name = 'near-chunk';
    this.poles = new InstancedMesh(kit.poleGeometry, kit.poleMaterial, MAX_POLES);
    this.poles.name = 'poles';
    this.poleOutlines = createOutline(this.poles, kit.poleOutlineMaterial) as InstancedMesh;
    this.poleOutlines.name = 'pole-outlines';
    this.fittings = new PoleFittings(kit.fittingGeometries, kit.fittingMaterial, kit.poleOutlineMaterial, MAX_POLES);
    this.fence = new VergeFence(kit.fenceGeometry, kit.fittingMaterial, kit.fenceOutlineMaterial);

    // Wires: a quad per piece, WIRE_SEGMENTS of them a span, then the fence's, one a bay: two vertices
    // on the wire at either end, which its material pushes apart (surface.ts, createWireMaterial).
    const wireIndex: number[] = [];
    for (let q = 0; q < MAX_WIRE_QUADS; q++) for (const i of quadIndex(2, 2)) wireIndex.push(i + q * 4);
    const wires = dynamicGeometry(MAX_WIRE_QUADS * 4, { position: 3, normal: 3 }, wireIndex);
    this.wires = createSingle(wires, kit.wireMaterial);
    this.wires.name = 'wires';
    this.wires.renderOrder = WIRE_RENDER_ORDER;

    // Embankment and grass: per sample, the crest, the slope and the flat out to the middle band,
    // each its own pair of vertices so the normals stay sharp at the folds.
    const groundIndex: number[] = [];
    for (let part = 0; part < 3; part++) {
      for (const i of quadIndex(EMBANKMENT_SAMPLES, 2)) {
        const column = Math.floor(i / 2);
        groundIndex.push(column * 6 + part * 2 + (i % 2));
      }
    }
    // In the middle band's ground material, as its plain grass, so the verge runs on into the
    // fields' in one light and one relief.
    // After it, the cable trough's lids and its near side, a quad each.
    const bank = EMBANKMENT_SAMPLES * 6;
    for (let q = 0; q < MAX_TROUGHS * 2; q++) for (const i of quadIndex(2, 2)) groundIndex.push(bank + q * 4 + i);
    const ground = dynamicGeometry(bank + MAX_TROUGHS * 8, { position: 3, normal: 3, uv: 2, aLocal: 2, aSize: 2, aKind: 1, aShade: 1 }, groundIndex);
    float32(ground, 'aKind').fill(GROUND_KIND.grass).fill(GROUND_KIND.concrete, bank);
    float32(ground, 'aShade').fill(EMBANKMENT_SHADE);
    for (let q = 0; q < MAX_TROUGHS * 2; q++) float32(ground, 'aShade').fill(q % 2 === 0 ? 0.9 : 0.15, bank + q * 4, bank + q * 4 + 4);
    this.ground = new Mesh(ground, kit.groundMaterial);
    this.ground.name = 'embankment';
    this.ground.renderOrder = GROUND_RENDER_ORDER;
    const index = ground.index as BufferAttribute;
    index.setUsage(DynamicDrawUsage);
    this.groundIndex = (index.array as Uint16Array | Uint32Array).slice();

    this.group.add(this.ground, this.fence.object, this.poles, this.poleOutlines, this.fittings.object, this.wires);
    this.layers = addLayers(this.group, layers);
  }

  build(chunk: ChunkDescription, poleDensity: number): void {
    this.chunk = chunk;
    // Poles (thinned by index under reduced motion; the description is untouched).
    const poles = keptPoles(chunk, poleDensity);
    let n = 0;
    for (const pole of poles) {
      if (n >= MAX_POLES) break;
      scratch.makeTranslation(pole.x, pole.height - POLE_HEIGHT, -pole.lateral);
      this.poles.setMatrixAt(n++, scratch);
    }
    refreshInstances(this.poles, n, this.poleOutlines);
    this.fittings.build(chunk, poleDensity);

    this.fence.build(chunk);
    this.buildWires(chunk, poleDensity);
    this.buildGround(chunk);
    for (const layer of this.layers) layer.build(chunk);
    this.group.visible = true;
  }

  private buildWires(chunk: ChunkDescription, poleDensity: number): void {
    const g = this.wires.geometry;
    const pos = float32(g, 'position');
    const nor = float32(g, 'normal');
    let q = 0;
    // One straight piece, at a distance out that may change along it.
    const piece = (x0: number, x1: number, y0: number, y1: number, l0: number, l1: number, radius: number): void => {
      if (q >= MAX_WIRE_QUADS) return;
      const p = q++ * 12;
      for (let v = 0; v < 4; v++) {
        const o = p + v * 3;
        pos[o] = v < 2 ? x0 : x1;
        pos[o + 1] = v < 2 ? y0 : y1;
        pos[o + 2] = -(v < 2 ? l0 : l1);
        nor[o] = nor[o + 2] = 0;
        nor[o + 1] = v % 2 === 0 ? radius : -radius;
      }
    };
    for (const span of keptWireSpans(chunk, poleDensity).slice(0, MAX_WIRE_SPANS)) {
      const { from, to, sag } = span;
      const dx = to.x - from.x;
      const a = catenaryParameter(Math.abs(dx), sag);
      const y = (t: number): number => from.height + (to.height - from.height) * t - catenaryDrop(t, Math.abs(dx), sag, a);
      const l = (t: number): number => from.lateral + (to.lateral - from.lateral) * t;
      for (let c = 0; c < WIRE_SEGMENTS; c++) {
        const t0 = c / WIRE_SEGMENTS;
        const t1 = (c + 1) / WIRE_SEGMENTS;
        piece(from.x + dx * t0, from.x + dx * t1, y(t0), y(t1), l(t0), l(t1), WIRE_RADII[span.wire] ?? 0);
      }
    }
    fenceWires(chunk.near.fencePosts, (x0, x1, y0, y1, lateral, radius) => piece(x0, x1, y0, y1, lateral, lateral, radius));
    pos.fill(0, q * 12);
    refreshGeometry(g, q * 6);
  }

  private buildGround(chunk: ChunkDescription): void {
    const g = this.ground.geometry;
    const pos = float32(g, 'position');
    const nor = float32(g, 'normal');
    const uv = float32(g, 'uv');
    const local = float32(g, 'aLocal');
    const t = GROUND_TILE_M;
    const samples = chunk.near.embankment;
    for (let i = 0; i < EMBANKMENT_SAMPLES; i++) {
      const sample = samples[Math.min(i, samples.length - 1)];
      if (!sample) break;
      const x = groundX(chunk, Math.min(i, samples.length - 1));
      const crest = sample.centre + sample.crestHalfWidth;
      const toe = sample.centre + sample.toeHalfWidth;
      const run = toe - crest;
      const len = Math.hypot(run, sample.height) || 1;
      // Crest (flat top), slope (facing the view side and up), flat grass on out under the
      // nearest fields (its outer edge sinks a little, so they draw over it): six vertices, a
      // pair per part, so the normals stay sharp at the folds.
      for (let j = 0; j < 6; j++) {
        const l = j === 0 ? sample.centre : j < 3 ? crest : j < 5 ? toe : NEAR_GROUND_OUTER;
        const slope = j === 2 || j === 3;
        const v = i * 6 + j;
        const p = v * 3;
        pos[p] = x;
        pos[p + 1] = j < 3 ? sample.height : j === 5 ? -NEAR_GROUND_SINK_M : 0;
        pos[p + 2] = -l;
        nor[p] = 0;
        nor[p + 1] = slope ? run / len : 1;
        nor[p + 2] = slope ? -sample.height / len : 0;
        uv[v * 2] = x / t;
        uv[v * 2 + 1] = l / t;
        // What lies on the verge there: its ballast, and how dry it is.
        local[v * 2] = sample.ballast;
        local[v * 2 + 1] = sample.dry;
      }
    }
    let q = 0;
    for (const { x0, x1, lateral0, lateral1, height } of chunk.near.troughs.slice(0, MAX_TROUGHS)) {
      for (const lid of [true, false]) {
        const v = EMBANKMENT_SAMPLES * 6 + q++ * 4;
        for (let i = 0; i < 4; i++) {
          const x = i < 2 ? x0 : x1;
          const far = i % 2 === 1;
          const l = lid && far ? lateral1 : lateral0;
          pos.set([x, lid || far ? height : 0, -l], (v + i) * 3);
          nor.set(lid ? [0, 1, 0] : [0, 0, 1], (v + i) * 3);
          uv.set([x / t, (l + (lid || far ? height : 0)) / t], (v + i) * 2);
        }
      }
    }
    pos.fill(0, (EMBANKMENT_SAMPLES * 6 + q * 4) * 3);
    // The embankment and its grass end at a bridge's abutments (groundX moves the samples
    // either side onto them); the quads between two samples under a bridge are left out, and the
    // river valley's layer draws the ground there.
    const index = g.index as BufferAttribute;
    const triangles = index.array as Uint16Array | Uint32Array;
    triangles.set(this.groundIndex);
    const quads = EMBANKMENT_SAMPLES - 1;
    for (let c = 0; c < quads; c++) {
      if (samples[c]?.structure !== 'bridge' || samples[c + 1]?.structure !== 'bridge') continue;
      for (let part = 0; part < 3; part++) {
        const at = (part * quads + c) * 6;
        triangles.fill(triangles[at] ?? 0, at, at + 6);
      }
    }
    index.needsUpdate = true;
    refreshGeometry(g, (quads * 3 + q) * 6);
  }

  /** Draw the embankment after the fields that hide it, or among them ({@link MiddleSlot.nearestFirst}). */
  nearestFirst(on: boolean): void {
    this.ground.renderOrder = on ? HIDDEN_EMBANKMENT_ORDER : GROUND_RENDER_ORDER;
  }

  dispose(): void {
    // Shared geometries and materials belong to the kit; outlines share the source's instances.
    this.poles.dispose();
    this.fittings.dispose();
    this.fence.dispose();
    this.wires.geometry.dispose();
    this.ground.geometry.dispose();
    for (const layer of this.layers) layer.dispose();
  }
  /** Have the layers write the season again (World.renew calls it while the slot holds a chunk). */
  renewLayers(): void {
    for (const layer of this.layers) layer.renew?.(this.chunk!);
  }
  /** Run the layers' per-frame updates (World.update calls it while the slot holds a chunk). */
  updateLayers(frame: LayerFrame): void {
    for (let i = 0; i < this.layers.length; i++) this.layers[i]?.update?.(frame);
  }
}

/**
 * The middle band of one chunk: its parcels as flat strips, the paddies with their raised levees
 * (render/parcels.ts), and the land use's lanes, farm tracks and ditches (render/roads.ts), all
 * in one dynamic mesh of the ground material, refilled per chunk.
 */
export class MiddleSlot {
  readonly group = new Group();
  readonly ground: Mesh;
  /** The registered feature layers, built after the ground. */
  readonly layers: readonly FeatureLayer<ChunkDescription>[];
  /** The chunk it holds, or held last. */
  private chunk: ChunkDescription | null = null;
  /** How each cover's strips are drawn (render/layers.ts, GROUND_COVER_DRAW). */
  private readonly coverDraw: GroundCoverDraw;
  private readonly arrays: GroundArrays;
  private readonly writer: GroundWriter;
  /** The quads of the strips in the last build, and of the levees after them. */
  private strips = 0;
  private levees = 0;
  private leveesFirst = false;

  constructor(kit: ChunkKit, coverDraw: GroundCoverDraw, layers: readonly LayerFactory<ChunkDescription>[] = []) {
    this.coverDraw = coverDraw;
    this.group.name = 'middle-chunk';
    const quads = MAX_GROUND_STRIPS + MAX_LEVEE_QUADS + MAX_BANK_QUADS + MAX_LAND_QUADS + MAX_YARD_QUADS;
    const index: number[] = [];
    for (let q = 0; q < quads; q++) {
      const v = q * 4;
      index.push(v, v + 1, v + 2, v, v + 2, v + 3);
    }
    const g = dynamicGeometry(
      quads * 4,
      { position: 3, normal: 3, uv: 2, aLocal: 2, aSize: 2, aKind: 1, aShade: 1 },
      index,
    );
    (g.index as BufferAttribute).setUsage(DynamicDrawUsage);
    this.arrays = {
      position: float32(g, 'position'),
      normal: float32(g, 'normal'),
      uv: float32(g, 'uv'),
      local: float32(g, 'aLocal'),
      size: float32(g, 'aSize'),
      kind: float32(g, 'aKind'),
      shade: float32(g, 'aShade'),
    };
    this.writer = new GroundWriter(this.arrays, 0, quads);
    this.ground = new Mesh(g, kit.groundMaterial);
    this.ground.name = 'paddies';
    this.ground.renderOrder = GROUND_RENDER_ORDER;
    this.group.add(this.ground);
    this.layers = addLayers(this.group, layers);
  }

  build(chunk: ChunkDescription): void {
    this.chunk = chunk;
    const g = this.ground.geometry;
    const w = this.writer;
    // The strips, each one quad (no more than the strips' share of the pool), then the paddies'
    // levees, then the lanes, farm tracks and ditches, on the same ground.
    w.count = 0;
    w.capacity = MAX_GROUND_STRIPS;
    for (const strip of chunk.middle.groundStrips) {
      const draw = this.coverDraw[strip.cover];
      // A cover drawn by its own layer leaves no strip here, and a bank is raised, below.
      if (draw !== 'none' && draw !== 'bank') writeStrip(w, strip, groundKind(strip.mown ? 'grass' : draw));
    }
    this.strips = w.count;
    w.capacity = w.count + MAX_LEVEE_QUADS;
    for (const strip of chunk.middle.groundStrips) if (this.coverDraw[strip.cover] === 'paddy') writeLevees(w, strip, chunk.length);
    this.levees = w.count - this.strips;
    if (this.leveesFirst) this.orderQuads();
    w.capacity = w.count + MAX_BANK_QUADS;
    for (const strip of chunk.middle.groundStrips) if (this.coverDraw[strip.cover] === 'bank') writeBank(w, strip, chunk.length);
    w.capacity = w.count + MAX_LAND_QUADS;
    writeLandUse(w, chunk);
    w.capacity = w.count + MAX_YARD_QUADS;
    writeYardGround(w, chunk.middle.yardGround);
    const q = w.count;
    this.arrays.position.fill(0, q * 12);
    refreshGeometry(g, q * 6);
    for (const layer of this.layers) layer.build(chunk);
    this.group.visible = true;
  }

  /**
   * Draw the paddies' levees before the strips, and so before the water they hide, whose every pixel is
   * dear on Low; or after them. Where a levee's foot meets its strip, the later of the two is what shows in some
   * pixels, so the other presets, which must keep their pictures to the last bit, draw the levees after.
   */
  nearestFirst(on: boolean): void {
    if (on === this.leveesFirst) return;
    this.leveesFirst = on;
    this.orderQuads();
  }

  /** Write the index in the order in force: the vertices never move for it. Allocates nothing. */
  private orderQuads(): void {
    const index = this.ground.geometry.index as BufferAttribute;
    const triangles = index.array as Uint16Array | Uint32Array;
    const { strips, levees } = this;
    for (let at = 0; at < triangles.length; at += 6) {
      const nth = at / 6;
      const quad = !this.leveesFirst || nth >= strips + levees ? nth : nth < levees ? strips + nth : nth - levees;
      const v = quad * 4;
      triangles[at] = triangles[at + 3] = v;
      triangles[at + 1] = v + 1;
      triangles[at + 2] = triangles[at + 4] = v + 2;
      triangles[at + 5] = v + 3;
    }
    index.needsUpdate = true;
  }

  dispose(): void {
    this.ground.geometry.dispose();
    for (const layer of this.layers) layer.dispose();
  }
  /** Have the layers write the season again (World.renew calls it while the slot holds a chunk). */
  renewLayers(): void {
    for (const layer of this.layers) layer.renew?.(this.chunk!);
  }
  /** Run the layers' per-frame updates (World.update calls it while the slot holds a chunk). */
  updateLayers(frame: LayerFrame): void {
    for (let i = 0; i < this.layers.length; i++) this.layers[i]?.update?.(frame);
  }
}

/** The far band of one far chunk (FAR_CHUNK_SPAN chunks): the ridge layers and the plain. */
export class FarSlot {
  readonly group = new Group();
  readonly ridges: Mesh;
  readonly plain: Mesh;
  /** The registered feature layers, built after the ridges. */
  readonly layers: readonly FeatureLayer<FarChunk>[];
  /** The chunk it holds, or held last. */
  private chunk: FarChunk | null = null;
  /** First vertex of each ridge layer. */
  private readonly layerStart: number[] = [];

  constructor(kit: ChunkKit, layers: readonly LayerFactory<FarChunk>[] = []) {
    this.group.name = 'far-chunk';
    const index: number[] = [];
    let vertices = 0;
    RIDGE_LAYERS.forEach((_, layer) => {
      const n = ridgeSamples(layer);
      this.layerStart.push(vertices);
      for (const i of quadIndex(n, 2)) index.push(i + vertices);
      vertices += n * 2;
    });
    const g = dynamicGeometry(vertices, { position: 3, aLayer: 1, aBelow: 1, aSlope: 1, aRaised: 1, aSpur: 1 }, index);
    this.ridges = new Mesh(g, kit.ridgeMaterial);
    this.ridges.name = 'ridges';
    this.plain = createSingle(kit.plainGeometry, kit.plainMaterial);
    this.plain.name = 'far-plain';
    this.plain.renderOrder = this.ridges.renderOrder = FAR_RENDER_ORDER;
    this.group.add(this.plain, this.ridges);
    this.layers = addLayers(this.group, layers);
  }

  /**
   * Fill with a far chunk: the ridges of its FAR_CHUNK_SPAN consecutive chunks
   * (generateChunkRidges), the first at the far chunk's start. Ridge heights, slopes and mountains
   * come straight from the descriptions.
   */
  build(far: FarChunk): void {
    this.chunk = far;
    const chunks = far.chunks;
    const g = this.ridges.geometry;
    const pos = float32(g, 'position');
    const layerAttr = float32(g, 'aLayer');
    const below = float32(g, 'aBelow');
    const slope = float32(g, 'aSlope');
    const raised = float32(g, 'aRaised');
    const spur = float32(g, 'aSpur');
    const origin = chunks[0]?.start ?? 0;
    RIDGE_LAYERS.forEach((spec, layer) => {
      let v = this.layerStart[layer] ?? 0;
      let written = 0;
      const n = ridgeSamples(layer);
      chunks.forEach((chunk, c) => {
        const ridge = chunk.ridges[layer];
        if (!ridge) return;
        // Each chunk repeats its neighbour's end sample; take it from the first chunk only.
        for (let i = c === 0 ? 0 : 1; i < ridge.heights.length && written < n; i++) {
          const x = chunk.start - origin + i * ridge.step;
          const h = ridge.heights[i] ?? 0;
          const p = v * 3;
          pos[p] = x;
          pos[p + 1] = -RIDGE_FOOT_M;
          pos[p + 2] = -ridge.depth;
          pos[p + 3] = x;
          pos[p + 4] = h;
          pos[p + 5] = -ridge.depth;
          layerAttr[v] = layer;
          layerAttr[v + 1] = layer;
          below[v] = h + RIDGE_FOOT_M;
          below[v + 1] = 0;
          slope[v] = ridge.slopes[i] ?? 0;
          slope[v + 1] = slope[v]!;
          raised[v] = raised[v + 1] = ridge.raised[i] ?? 0;
          spur[v] = spur[v + 1] = ridge.spurs[i] ?? 0;
          v += 2;
          written++;
        }
      });
      if (written !== n) throw new Error(`far chunk at ${origin}: ridge layer ${layer} (step ${spec.step}) has ${written} of ${n} samples`);
    });
    refreshGeometry(g, g.index?.count ?? 0);
    for (const layer of this.layers) layer.build(far);
    this.group.visible = true;
  }

  dispose(): void {
    this.ridges.geometry.dispose();
    for (const layer of this.layers) layer.dispose();
  }
  /** Have the layers write the season again (World.renew calls it while the slot holds a chunk). */
  renewLayers(): void {
    for (const layer of this.layers) layer.renew?.(this.chunk!);
  }
  /** Run the layers' per-frame updates (World.update calls it while the slot holds a chunk). */
  updateLayers(frame: LayerFrame): void {
    for (let i = 0; i < this.layers.length; i++) this.layers[i]?.update?.(frame);
  }
}
