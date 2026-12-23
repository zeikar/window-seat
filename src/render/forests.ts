import { Box3, BufferAttribute, BufferGeometry, DynamicDrawUsage, Group, InstancedMesh, type IUniform, type ShaderMaterial, ShapeUtils, Sphere, Vector2, Vector3 } from 'three';
import { LEAF_CARDS, MAX_TREE_PARTS, WIND } from '../config';
import type { ChunkDescription } from '../world/generate';
import { bakeSurfaceMaps, kawaraBandV } from './bake';
import { emptyCaster, GROUND_RENDER_ORDER, type FeatureLayer, type LayerFrame, type LayerKind } from './ChunkBuilder';
import { PRESETS, type QualityPreset } from './quality';
import { createSurfaceMaterial, surfaceEnv, type Look } from './surface';
import { cardGeometry, createFoliageKit, createLeafMaterials, type FoliageKit, packPart, setLeafCards, setLeafQuality } from './vegetation/foliage';
import { MASS_CURVE, PART_KIND, type TreePart, treeParts, treeSway } from './vegetation/treeForms';
import { GROUND_KIND } from './roads';
import { CoverGround } from './villages';
import { createGroundMaterial } from './worldMaterials';
import { ANIME } from './anime/look';
import { fillTrees, setTreeMsaa, treeCard, treeMaterials } from './anime/trees';

/*
 * The forest layer (middle band): every tree of the chunk (the forest, orchard and grove
 * parcels' trees, the hamlets' and the verges'), and the forest floor under the forest and grove
 * parcels, which the band's own ground leaves to this layer.
 *
 * A tree is a few flat masses of leaves and a trunk, all facing the line
 * (render/vegetation/treeForms.ts). Each slot draws all of its trees' parts in one instanced
 * draw, refilled in place per chunk:
 *
 * - from Medium up as cards of leaves that sway in the grass's wind
 *   (render/vegetation/foliage.ts), with a depth variant for the sun's shadows;
 * - on Low as solid leaf-edged shapes in the shared surface material and the kawara atlas's
 *   foliage and bark bands (render/bake.ts), so they add no program: each part's own normal is
 *   the third column of its matrix ({@link placeSolid}), so a crown shades round its centre as
 *   the cards do.
 *
 * No outlines, neither hulls nor the depth edges' ink: a crown is painted, not drawn, and its
 * ragged edge is its line.
 */

/**
 * A solid mass's outline: its lobes, each the share of a turn it takes and how far out it reaches.
 * Uneven, as leaves gather, but the same on every mass: its roll and its proportions vary it.
 */
const SOLID_LOBES: readonly (readonly [turn: number, reach: number])[] = [
  [0.19, 0.96],
  [0.14, 1],
  [0.2, 0.93],
  [0.15, 0.99],
  [0.18, 0.95],
  [0.14, 1],
];
/** How deep the outline is cut between two lobes. */
const SOLID_CUT = 0.15;
/** How much of the atlas's width a mass spans. */
const SOLID_REPEAT = 0.3;

/** The solid mass: a flat, lobed disc of radius 1 facing +z, its normal running outwards across it. */
export function solidGeometry(): BufferGeometry {
  const outline: [number, number][] = [];
  let turn = 0;
  for (const [share, reach] of SOLID_LOBES) {
    // The cut before the lobe, then its two shoulders.
    for (const [t, r] of [[0, reach - SOLID_CUT], [0.3, reach], [0.72, reach]] as const) {
      const a = (turn + t * share) * Math.PI * 2;
      outline.push([Math.cos(a) * r, Math.sin(a) * r]);
    }
    turn += share;
  }
  return solidShape(outline);
}

/** A solid conifer's skirt of boughs, from its top round to a ragged foot, in the same frame as the disc (from the top: right side, foot, left side). */
const SKIRT_OUTLINE: readonly (readonly [number, number])[] = [
  [0.04, 1],
  [0.36, 0.3],
  [0.98, -0.52],
  [0.66, -0.55],
  [0.6, -0.9],
  [0.3, -0.64],
  [0.1, -1],
  [-0.2, -0.66],
  [-0.46, -0.94],
  [-0.62, -0.52],
  [-1, -0.62],
  [-0.42, 0.2],
];

/** The solid skirt, facing +z. */
export function skirtGeometry(): BufferGeometry {
  return solidShape(SKIRT_OUTLINE);
}

/** A flat shape within the unit square, facing +z: the normal running outwards across it, the atlas's foliage from its foot to its head. */
function solidShape(outline: readonly (readonly [number, number])[]): BufferGeometry {
  const [v0, v1] = kawaraBandV('broadleaf');
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(outline.flatMap(([x, y]) => [x, y, 0])), 3));
  g.setAttribute('normal', new BufferAttribute(new Float32Array(outline.flatMap(([x, y]) => [MASS_CURVE * x, MASS_CURVE * y, 1])), 3));
  g.setAttribute('uv', new BufferAttribute(new Float32Array(outline.flatMap(([x, y]) => [x * SOLID_REPEAT * 0.5, (v0 + v1) / 2 + (y * (v1 - v0)) / 2])), 2));
  g.setIndex(ShapeUtils.triangulateShape(outline.map(([x, y]) => new Vector2(x, y)), []).flat());
  return g;
}

const BAND = { broadleaf: kawaraBandV('broadleaf'), cedar: kawaraBandV('cedar'), bark: kawaraBandV('bark') };

/**
 * Write a part as a solid mass's matrix. Its first two columns are the disc's axes and the fourth
 * its middle; the third, which the flat disc has no use for, is the way the mass faces (the
 * shader divides a normal's column by its square length); and the bottom row is its place in the
 * atlas (render/surface.ts): its green's, and its kind's band.
 */
export function placeSolid(p: Readonly<TreePart>, out: { [i: number]: number }, at: number): void {
  const c = Math.cos(p.roll);
  const s = Math.sin(p.roll);
  // A trunk is round across its width alone.
  const r = p.kind === PART_KIND.bark ? p.rx : Math.sqrt(p.rx * p.ry);
  const facing = r / (p.ox * p.ox + p.oy * p.oy + p.oz * p.oz);
  const band = p.kind === PART_KIND.bark ? BAND.bark : p.kind === PART_KIND.conifer ? BAND.cedar : BAND.broadleaf;
  const [v0, v1] = BAND.broadleaf;
  const scale = (band[1] - band[0]) / (v1 - v0);
  out[at] = p.rx * c;
  out[at + 1] = p.rx * s;
  out[at + 2] = 0;
  out[at + 3] = p.seed;
  out[at + 4] = -p.ry * s;
  out[at + 5] = p.ry * c;
  out[at + 6] = 0;
  out[at + 7] = band[0] - v0 * scale;
  out[at + 8] = p.ox * facing;
  out[at + 9] = p.oy * facing;
  out[at + 10] = p.oz * facing;
  out[at + 11] = scale - 1;
  out[at + 12] = p.x;
  out[at + 13] = p.y;
  out[at + 14] = p.z;
  out[at + 15] = 1;
}

/** Whether a solid tree draws this part: its boughs are hidden in its solid crown. */
export function solidDraws(p: Readonly<TreePart>): boolean {
  return p.kind !== PART_KIND.bark || p.y === 0;
}

/** How a preset draws the trees: the quads a part has (0: solid), and whether MSAA takes their coverage. */
export interface TreeSettings {
  readonly quads: number;
  readonly msaa: boolean;
}

export function treeSettings(preset: QualityPreset): TreeSettings {
  const { trees, msaaSamples } = PRESETS[preset];
  return { quads: trees.cards ? (trees.denseFoliage ? LEAF_CARDS.dense : LEAF_CARDS.quads) : 0, msaa: msaaSamples > 1 };
}

// Each look's trees, and the worlds' forest kinds that follow it.
interface TreeRegistry {
  settings: TreeSettings;
  readonly kinds: Set<{ apply(): void }>;
}

const registries = new WeakMap<object, TreeRegistry>();

function registryOf(look: object): TreeRegistry {
  let registry = registries.get(look);
  if (!registry) {
    registry = { settings: { quads: 0, msaa: false }, kinds: new Set() };
    registries.set(look, registry);
  }
  return registry;
}

/**
 * Put a preset's trees in force on the look's worlds (and those made from now on): solid crowns
 * on Low, leaf cards from Medium up, more of them on Ultra. The first preset with cards bakes
 * their leaves (with the surface maps). Call after setSurfaceQuality, whose sky light the cards
 * read, and before the preset's programs compile; never from the frame callback.
 */
export function setTreeQuality(look: Look, preset: QualityPreset): void {
  const registry = registryOf(look);
  registry.settings = treeSettings(preset);
  if (registry.settings.quads > 0) bakeSurfaceMaps();
  for (const kind of registry.kinds) kind.apply();
}

/** Set a mesh of tree parts to draw in a preset's way: as leaf cards, or (none) solid. */
function dress(
  mesh: InstancedMesh,
  leaves: { cards: ShaderMaterial; depth: ShaderMaterial },
  solid: { geometry: BufferGeometry; material: ShaderMaterial },
  cards: BufferGeometry | null,
  msaa: boolean,
  skyMap: boolean,
): void {
  if (cards) {
    setLeafQuality(leaves.cards, msaa, skyMap);
    mesh.geometry = cards;
    mesh.material = leaves.cards;
    mesh.customDepthMaterial = leaves.depth;
  } else {
    mesh.geometry = solid.geometry;
    mesh.material = solid.material;
    delete mesh.customDepthMaterial;
  }
}

/** A slot's instance pool, empty. */
function pool(name: string, geometry: BufferGeometry, material: ShaderMaterial): InstancedMesh {
  const mesh = new InstancedMesh(geometry, material, MAX_TREE_PARTS);
  mesh.name = name;
  mesh.instanceMatrix.setUsage(DynamicDrawUsage);
  // Set by hand: the matrices are not all matrices.
  mesh.boundingSphere = new Sphere();
  mesh.count = 0;
  mesh.visible = false;
  return mesh;
}

/** Draw `count` of a pool's instances, whose parts fill `bounds`. */
function show(mesh: InstancedMesh, count: number, bounds: Box3): void {
  mesh.count = count;
  mesh.visible = count > 0;
  if (count === 0) return;
  bounds.getBoundingSphere(mesh.boundingSphere as Sphere);
  mesh.instanceMatrix.clearUpdateRanges();
  mesh.instanceMatrix.addUpdateRange(0, count * 16);
  mesh.instanceMatrix.needsUpdate = true;
}

const corner = new Vector3();

/** Widen `bounds` to a part, turned any way and bent by the wind. */
function include(bounds: Box3, p: Readonly<TreePart>): void {
  const r = Math.hypot(p.rx, p.ry) + treeSway(p.y + p.ry);
  bounds.expandByPoint(corner.set(p.x - r, p.y - r, p.z - 0.5)).expandByPoint(corner.set(p.x + r, p.y + r, p.z + 0.5));
}

/** A slot's trees: one instanced draw of their parts. */
class TreeSlot implements FeatureLayer<ChunkDescription> {
  readonly object = new Group();
  /** The trees' parts; on Low, all but the conifers' skirts, which are a shape of their own. */
  readonly mesh: InstancedMesh;
  readonly skirts: InstancedMesh;
  private readonly floor: CoverGround;
  private readonly gustOrigin: IUniform<number> = { value: 0 };
  private readonly leaves: { cards: ShaderMaterial; depth: ShaderMaterial };
  private readonly bounds = new Box3();
  private readonly skirtBounds = new Box3();
  private chunk: ChunkDescription | null = null;
  private readonly painted: { card: ShaderMaterial; depth: ShaderMaterial; quad: BufferGeometry } | null;

  constructor(
    look: Look,
    kit: FoliageKit,
    private readonly solid: { geometry: BufferGeometry; skirt: BufferGeometry; material: ShaderMaterial },
    floorMaterial: ShaderMaterial,
  ) {
    this.object.name = 'forests';
    this.floor = new CoverGround(floorMaterial, GROUND_KIND.forest, 'forest', 'grove');
    this.floor.mesh.renderOrder = GROUND_RENDER_ORDER;
    this.leaves = createLeafMaterials(look, kit, this.gustOrigin);
    this.mesh = pool('trees-parts', solid.geometry, solid.material);
    this.skirts = pool('trees-skirts', solid.skirt, solid.material);
    this.painted = ANIME ? { ...treeMaterials(look, false), quad: treeCard() } : null;
    this.object.add(this.floor.mesh, this.mesh, this.skirts);
  }

  /** Draw the trees in a preset's way, and refill them for it. */
  apply(settings: TreeSettings, cards: BufferGeometry | null, skyMap: boolean): void {
    dress(this.mesh, this.leaves, this.solid, cards, settings.msaa, skyMap);
    if (this.painted) {
      setTreeMsaa(this.painted.card, settings.msaa);
      this.mesh.geometry = this.painted.quad;
      this.mesh.material = this.painted.card;
      this.mesh.customDepthMaterial = this.painted.depth;
    }
    if (this.chunk) this.fill(this.chunk);
  }

  build(chunk: ChunkDescription): void {
    this.chunk = chunk;
    this.floor.build(chunk);
    const span = WIND.gustTileM;
    this.gustOrigin.value = ((chunk.start % span) + span) % span;
    this.fill(chunk);
  }

  private fill(chunk: ChunkDescription): void {
    if (this.painted) {
      this.bounds.makeEmpty();
      const n = fillTrees(chunk, this.mesh.instanceMatrix.array, MAX_TREE_PARTS, (x, y, z, r) => {
        this.bounds.expandByPoint(corner.set(x - r, y - r, z - 0.5)).expandByPoint(corner.set(x + r, y + r, z + 0.5));
      });
      show(this.mesh, n, this.bounds);
      show(this.skirts, 0, this.skirtBounds);
      return;
    }
    const cards = this.mesh.material !== this.solid.material;
    let parts = 0;
    let skirts = 0;
    this.bounds.makeEmpty();
    this.skirtBounds.makeEmpty();
    const put = (p: Readonly<TreePart>): void => {
      if (!cards && !solidDraws(p)) return;
      const skirt = !cards && p.kind === PART_KIND.conifer;
      const n = skirt ? skirts : parts;
      if (n >= MAX_TREE_PARTS) return;
      const out = (skirt ? this.skirts : this.mesh).instanceMatrix.array;
      if (cards) packPart(p, out, n * 16);
      else placeSolid(p, out, n * 16);
      include(skirt ? this.skirtBounds : this.bounds, p);
      if (skirt) skirts++;
      else parts++;
    };
    // The nearest first: they hide the most, and if a chunk ever outgrew the pool its farthest
    // trees would be the ones missing.
    for (const t of [...chunk.middle.trees].sort((a, b) => a.lateral - b.lateral)) {
      treeParts(t, chunk.seed, chunk.start, put);
    }
    show(this.mesh, parts, this.bounds);
    show(this.skirts, skirts, this.skirtBounds);
  }

  dispose(): void {
    this.floor.dispose();
    this.mesh.dispose();
    this.skirts.dispose();
    this.leaves.cards.dispose();
    this.leaves.depth.dispose();
  }
}

/** The forest layer kind: trees and the forest floor, in the middle band. */
export const forestLayer: LayerKind<ChunkDescription> = {
  name: 'forests',
  setup({ look, textures }) {
    const registry = registryOf(look);
    const kit = createFoliageKit(look, textures.maps);
    const solid = { geometry: solidGeometry(), skirt: skirtGeometry(), material: createSurfaceMaterial(look, 'foliage', { map: textures.kawara }) };
    const floorMaterial = createGroundMaterial(look, textures.waves, textures.grass);
    const slots: TreeSlot[] = [];
    let cards: BufferGeometry | null = null;
    let quads = 0;
    // The cards' depth program and geometry, made with the first shadow pass and not with the first tree in it.
    const casterLeaves = createLeafMaterials(look, kit, { value: 0 });
    const caster = emptyCaster(new InstancedMesh(solid.geometry, solid.material, 1));
    const applyTo = (slot: TreeSlot): void => slot.apply(registry.settings, cards, surfaceEnv(look) === 'map');
    const kind = {
      apply(): void {
        const { settings } = registry;
        const before = cards;
        if (settings.quads !== quads) {
          quads = settings.quads;
          cards = quads > 0 ? cardGeometry(quads) : null;
          if (quads > 0) setLeafCards(kit, quads);
        }
        for (const slot of slots) applyTo(slot);
        dress(caster, casterLeaves, solid, cards, settings.msaa, surfaceEnv(look) === 'map');
        // A material keeps the program of the cascade count it was first drawn with, but a slot
        // first drawn at the new preset's count needs that one: have the caster ask for it.
        casterLeaves.depth.needsUpdate = true;
        if (before !== cards) before?.dispose();
      },
    };
    registry.kinds.add(kind);
    kind.apply();
    return {
      create(): FeatureLayer<ChunkDescription> {
        const slot = new TreeSlot(look, kit, solid, floorMaterial);
        slots.push(slot);
        applyTo(slot);
        return slot;
      },
      update(frame: LayerFrame): void {
        kit.wind.update(frame.time);
      },
      casters: [caster],
      dispose() {
        registry.kinds.delete(kind);
        solid.geometry.dispose();
        solid.skirt.dispose();
        cards?.dispose();
        solid.material.dispose();
        casterLeaves.cards.dispose();
        casterLeaves.depth.dispose();
        floorMaterial.dispose();
      },
    };
  },
};
