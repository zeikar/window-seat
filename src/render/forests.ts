import { Box3, type BufferGeometry, DynamicDrawUsage, Group, InstancedMesh, type IUniform, Points, type ShaderMaterial, Sphere, Vector3 } from 'three';
import { CAMERA_ACROSS_AISLE, FALLING, MAX_TREE_CARDS, TREE_CARDS, TRAVEL_SCREEN_X, TREE_PAINT, TREE_WIND, VIEW_HALF_WIDTH_TAN, WIND } from '../config';
import type { Season } from '../sim/season';
import type { ChunkDescription } from '../world/generate';
import { MAX_WAYSIDE_HALF } from '../world/wayside';
import { emptyCaster, GROUND_RENDER_ORDER, type FarChunk, type FeatureLayer, type LayerFrame, type LayerKind, TREE_RENDER_ORDER } from './ChunkBuilder';
import { PRESETS, type QualityPreset } from './quality';
import { GROUND_KIND } from './roads';
import { CardDepths } from './depthSteps';
import type { Look } from './surface';
import { cardGrid, createTreeCardMaterials, isDrawn, outlineCard, pickTree, plantSway, putCard, setTreeCardQuality, type TreeDetail, type TreePick, treePictures } from './vegetation/treeCards';
import { fallingIn, putFalling } from './vegetation/falling';
import { RidgeCrowns } from './vegetation/ridgeCrowns';
import { seasonTrees } from './vegetation/seasonPlants';
import { canopyOf, TreePainter } from './vegetation/treePainter';
import { Wind } from './vegetation/wind';
import { CoverGround } from './villages';
import { createGroundMaterial } from './worldMaterials';

/*
 * The forest layer (middle band): every tree of the chunk (the forest, orchard and grove
 * parcels' trees, the hamlets' and the verges'), the plants of the railway's own verge
 * (world/verge.ts), and the forest floor under the forest and grove
 * parcels, which the band's own ground leaves to this layer.
 *
 * A tree is one or two painted cards facing the line (render/vegetation/treeCards.ts), drawn from
 * an atlas the GPU paints (render/vegetation/treePainter.ts). Each slot draws its flat cards in
 * one instanced draw and, from Medium up, its near trees' bulging crowns in another, and what
 * grows wild on the verge (world/wayside.ts) in two more, a half of the chunk each, refilled in place per chunk.
 *
 * The pictures are painted as they are needed: those of the trees in view before the frame that
 * shows them, always, and the others a few a frame, the first to come into view first, so
 * the ride starts at once and no tree ever stands unpainted.
 *
 * No outlines, neither hulls nor the depth edges' ink: a crown is painted, not drawn, and its
 * ragged edge is its line.
 *
 * Another season (#361; vegetation/seasonPlants.ts) has the same atlas painted again in place, and every slot filled again with what
 * stands then, in its leaves: the same boxes, buffers and programs, and summer's again after it. Where it comes behind a tunnel's wall
 * (#370) no tree is in sight, so there is no haste: those in view at the tunnel's end come first, one picture a frame.
 */

/** How a preset draws the trees: its pictures' detail, whether MSAA takes their coverage, and whether the wind has gusts (they are baked for the grass). */
export interface TreeSettings extends TreeDetail {
  readonly msaa: boolean;
  readonly gusts: boolean;
  /** Whether the trees cast the sun's shadows. */
  readonly shadows: boolean;
}

export function treeSettings(preset: QualityPreset): TreeSettings {
  const { trees, grass, msaaSamples, renderPath, shadows } = PRESETS[preset];
  return { ...trees, msaa: renderPath === 'hdr' && msaaSamples > 1, gusts: grass.rangeM > 0, shadows: shadows.cascades > 0 };
}

// Each look's trees: their painter, and the worlds' forest kinds that follow it.
interface TreeRegistry {
  settings: TreeSettings | null;
  readonly painter: TreePainter;
  readonly kinds: Set<{ apply(): void }>;
}

const registries = new WeakMap<object, TreeRegistry>();

function registryOf(look: Look): TreeRegistry {
  let registry = registries.get(look);
  if (!registry) {
    registry = { settings: null, painter: new TreePainter(canopyOf(look)), kinds: new Set() };
    turnPainter(look, registry.painter);
    registries.set(look, registry);
  }
  return registry;
}

/** Have the painter paint the season in force, all of it anew. */
function turnPainter({ season }: Look, painter: TreePainter): void {
  painter.turn(season, (p) => isDrawn(p, season));
}

/**
 * Put a preset's trees in force on the look's worlds (and those made from now on): one flat card a
 * tree on Low, two near by from Medium up. Pictures of another size are painted anew, those in
 * view at once. Before the preset's programs compile; never from the frame callback.
 */
export function setTreeQuality(look: Look, preset: QualityPreset): void {
  const registry = registryOf(look);
  const before = registry.settings;
  const settings = treeSettings(preset);
  registry.settings = settings;
  if (before?.twoCards !== settings.twoCards || before.nearTexels !== settings.nearTexels || before.farTexels !== settings.farTexels) {
    registry.painter.set(treePictures(settings), settings.twoCards ? settings.nearTexels * 4 : settings.farTexels * 4);
  }
  for (const kind of registry.kinds) kind.apply();
}

/** The look's tree painter: attach the renderer to it before the world is primed. */
export function treePainter(look: Look): TreePainter {
  return registryOf(look).painter;
}

/** A slot's instance pool, empty. */
function pool(name: string, geometry: BufferGeometry, material: ShaderMaterial, depth: ShaderMaterial, most: number): InstancedMesh {
  const mesh = new InstancedMesh(geometry, material, most);
  mesh.name = name;
  mesh.customDepthMaterial = depth;
  mesh.instanceMatrix.setUsage(DynamicDrawUsage);
  // Set by hand, and met by no ray: the matrices are not matrices.
  mesh.raycast = () => {};
  mesh.boundingSphere = new Sphere();
  mesh.count = 0;
  mesh.visible = false;
  return mesh;
}

/** Draw `count` of a pool's instances, whose cards fill `bounds`. */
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
/** How much farther than a tree that comes later a flat card before it may stand (m): a near tree's stands behind its crown. */
const DEPTH_SLACK_M = 3;
const pick: TreePick = { leaves: 0, stem: -1, tone: 0, mirrored: false, leaf: 0, season: 'summer' };

/** The most a tree `h` high leans in the wind, and its leaves flutter (m). */
export function treeSway(h: number): number {
  return TREE_WIND.bendM * (WIND.lean + WIND.gust) * (Math.max(h, 0) / TREE_WIND.atM) ** TREE_WIND.power + TREE_WIND.flutterM;
}

/** The halves of a chunk that what grows wild on its verge is drawn in. */
const WAYSIDE_HALVES = [0, 1] as const;

/** A slot's trees: their flat cards, and the near crowns that bulge. */
class TreeSlot implements FeatureLayer<ChunkDescription> {
  readonly object = new Group();
  readonly flat: InstancedMesh;
  readonly crowns: InstancedMesh;
  /** What grows wild on the verge, a pool for each half of the chunk: so close to the line only one or two of them are ever in view. They cast no shadow, and leave the trees their pool. */
  readonly wayside: readonly InstancedMesh[];
  /** What comes down from them (vegetation/falling.ts): a draw more in spring and in autumn, where any stands that sheds, and none else. */
  readonly falling: InstancedMesh;
  chunk: ChunkDescription | null = null;
  readonly card: ShaderMaterial;
  readonly depth: ShaderMaterial;
  private readonly floor: CoverGround;
  private readonly gustOrigin: IUniform<number> = { value: 0 };
  private readonly bounds = new Box3();
  private readonly waysideBounds = WAYSIDE_HALVES.map(() => new Box3());
  private readonly wild = WAYSIDE_HALVES.map(() => 0);
  private readonly depths = new CardDepths(MAX_TREE_CARDS.flat + 2 * MAX_WAYSIDE_HALF, DEPTH_SLACK_M);
  private share: Pick<TreeSettings, 'hill' | 'banks' | 'wayside'> = { hill: [1, 1], banks: 1, wayside: 1 };

  constructor(look: Look, private readonly painter: TreePainter, wind: Wind, private readonly grids: { quad: BufferGeometry; outline: BufferGeometry; crown: BufferGeometry }, floorMaterial: ShaderMaterial) {
    this.object.name = 'forests';
    this.floor = new CoverGround(floorMaterial, GROUND_KIND.forest, 'forest', 'grove');
    this.floor.mesh.renderOrder = GROUND_RENDER_ORDER;
    ({ card: this.card, depth: this.depth } = createTreeCardMaterials(look, painter.texture, wind, this.gustOrigin));
    this.flat = pool('trees-flat', grids.quad, this.card, this.depth, MAX_TREE_CARDS.flat);
    this.crowns = pool('trees-crowns', grids.crown, this.card, this.depth, MAX_TREE_CARDS.crowns);
    this.wayside = WAYSIDE_HALVES.map((half) => pool(`wayside-${half}`, grids.quad, this.card, this.depth, MAX_WAYSIDE_HALF));
    this.falling = pool('falling', grids.quad, this.card, this.depth, FALLING.pool);
    this.falling.renderOrder = TREE_RENDER_ORDER - 0.015;
    // After all that is solid, which hides many of them, the near crowns before the cards behind them, and what stands before all the rest first.
    for (const half of this.wayside) half.renderOrder = TREE_RENDER_ORDER - 0.02;
    this.crowns.renderOrder = TREE_RENDER_ORDER - 0.01;
    this.flat.renderOrder = TREE_RENDER_ORDER;
    // Never drawn, but in every frame's scene, so the near crowns' grid is there from the first
    // (render/villages.ts): the first near tree may come long after the ride began.
    const keeper = new Points(grids.crown, []);
    keeper.frustumCulled = false;
    this.object.add(this.floor.mesh, this.flat, this.crowns, ...this.wayside, this.falling, keeper);
  }

  /** Draw the trees in a preset's way, and refill them for its pictures. */
  apply(settings: TreeSettings): void {
    setTreeCardQuality(this.card, settings);
    // Low's cards are cut to the trees' outlines, to draw less of nothing.
    this.flat.geometry = settings.twoCards ? this.grids.quad : this.grids.outline;
    this.share = settings;
    if (this.chunk) this.fill(this.chunk);
  }

  build(chunk: ChunkDescription): void {
    this.chunk = chunk;
    this.floor.build(chunk);
    const span = WIND.gustTileM;
    this.gustOrigin.value = ((chunk.start % span) + span) % span;
    this.fill(chunk);
  }

  /** The trees of the season in force, in the place of the last one's. */
  renew(chunk: ChunkDescription): void {
    this.fill(chunk);
  }

  private fill(chunk: ChunkDescription): void {
    const { hill, banks, wayside } = this.share;
    const { pictures, size, season } = this.painter;
    const standing = seasonTrees(chunk, season);
    let flat = 0;
    let crowns = 0;
    const { wild } = this;
    wild.fill(0);
    this.bounds.makeEmpty();
    for (const bounds of this.waysideBounds) bounds.makeEmpty();
    this.depths.start(chunk.index % 2 !== 0);
    // The nearest first: they hide the most, and if a chunk ever outgrew the pool its farthest
    // trees would be the ones missing.
    const wooded = standing.hillTrees.filter((t) => t.rank < hill[t.lateral < TREE_CARDS.twoWithinM ? 0 : 1]);
    const grown = standing.bankPlants.filter((t) => (t.rank ?? 0) < banks);
    // And less of the brush far in under a bright wood, where the nearer hides most of its floor.
    const trees = standing.trees.filter((t) => t.card !== 'brush' || (t.rank ?? 0) < banks);
    // Low draws the larger clumps of a great tree's leaves.
    const behind = standing.stationTrees.filter((t) => (t.rank ?? 0) < banks);
    // And of the tufts along the walls' feet the same share (#350).
    const yards = standing.yardPlants.filter((t) => (t.rank ?? 0) < banks);
    const bank = new Set(standing.wayside.filter((t) => (t.rank ?? 0) < wayside));
    for (const t of [...bank, ...standing.vergePlants, ...trees, ...behind, ...standing.pines, ...yards, ...standing.fieldPlants, ...grown, ...wooded].sort((a, b) => a.lateral - b.lateral)) {
      if (flat >= MAX_TREE_CARDS.flat || crowns >= MAX_TREE_CARDS.crowns) break;
      pickTree(t, chunk.seed, chunk.start, pictures, pick, season);
      // Which half's, of what grows wild.
      const half = bank.has(t) ? (t.x < chunk.length / 2 ? 0 : 1) : -1;
      if (half >= 0 && wild[half]! >= MAX_WAYSIDE_HALF) continue;
      const two = pick.stem >= 0;
      const back = two ? TREE_CARDS.back : 0;
      if (two) putCard(t, pick, pictures[pick.leaves]!, size, TREE_CARDS.bulge, 0, this.crowns.instanceMatrix.array, crowns++);
      const cards = (half < 0 ? this.flat : this.wayside[half]!).instanceMatrix.array;
      const n = half < 0 ? flat++ : wild[half]!++;
      putCard(t, pick, pictures[two ? pick.stem : pick.leaves]!, size, 0, back, cards, n);
      // Never as deep as another it overlaps (render/depthSteps.ts), its two cards moved alike.
      const stood = t.lateral + back * t.crown;
      const pushed = this.depths.place(stood, t.x - t.crown * 1.06, t.x + t.crown * 1.06) - stood;
      if (two) this.crowns.instanceMatrix.array[(crowns - 1) * 16 + 2]! -= pushed;
      cards[n * 16 + 2]! -= pushed;
      const r = t.crown * 1.06 + treeSway(t.height) + (t.verge ?? t.crop ? plantSway((t.verge ?? t.crop)!) * (WIND.lean + WIND.gust) : 0);
      (half < 0 ? this.bounds : this.waysideBounds[half]!).expandByPoint(corner.set(t.x - r, (t.ground ?? 0) - 0.1, -t.lateral - t.crown)).expandByPoint(corner.set(t.x + r, (t.ground ?? 0) + t.height, -t.lateral + t.crown));
    }
    show(this.flat, flat, this.bounds);
    show(this.crowns, crowns, this.bounds);
    this.fall(chunk, season);
    this.wayside.forEach((mesh, half) => show(mesh, wild[half]!, this.waysideBounds[half]!));
  }

  private fall(chunk: ChunkDescription, season: Season): void {
    const falling = fallingIn(chunk, season);
    this.bounds.makeEmpty();
    falling.forEach((p, n) => {
      putFalling(p, this.falling.instanceMatrix.array, n);
      const r = 1.5 * FALLING.driftM + FALLING.rockM + 1;
      this.bounds.expandByPoint(corner.set(p.x - r, p.ground - 0.1, -p.lateral - r)).expandByPoint(corner.set(p.x + r, p.ground + p.high + 0.3, -p.lateral + r));
    });
    show(this.falling, falling.length, this.bounds);
  }

  dispose(): void {
    this.falling.dispose();
    this.floor.dispose();
    this.flat.dispose();
    this.crowns.dispose();
    for (const half of this.wayside) half.dispose();
    this.card.dispose();
    this.depth.dispose();
  }
}

/** Where the shadow of a thing 1 m high falls (m): along the line, and out from it. */
export interface ShadowReach {
  readonly along: number;
  readonly out: number;
}

/** The sun's, in a preset that draws the trees' shadows; null in one that doesn't. */
function shadowReach(look: Look, shadows: boolean): ShadowReach | null {
  const sun = look.uniforms.uSunDir.value;
  if (!shadows || sun.y <= 0.02) return null;
  // The world is mirrored along the line, and runs out from it towards −z.
  return { along: (-sun.x / sun.y) * TRAVEL_SCREEN_X, out: sun.z / sun.y };
}

/**
 * How far the train has yet to go before each picture is needed (m; 0: a tree it shows, or that
 * tree's shadow, is in view now; Infinity: no tree built has it), into `out`.
 */
export function pictureNeeds(chunks: Iterable<ChunkDescription>, distance: number, painter: Pick<TreePainter, 'pictures'>, shadow: ShadowReach | null, out: Float64Array, season: Season = 'summer'): Float64Array {
  out.fill(Infinity);
  for (const chunk of chunks) {
    const standing = seasonTrees(chunk, season);
    for (const t of [...standing.vergePlants, ...standing.wayside, ...standing.trees, ...standing.stationTrees, ...standing.pines, ...standing.yardPlants, ...standing.fieldPlants, ...standing.bankPlants, ...standing.hillTrees]) {
      const ahead = chunk.start + t.x - distance;
      const half = (t.lateral + CAMERA_ACROSS_AISLE) * VIEW_HALF_WIDTH_TAN + t.crown + TREE_PAINT.aheadM;
      let from = ahead - half;
      let to = ahead + half;
      if (shadow) {
        // Its shadow's far end, or where the shadow comes to the line.
        const reach = shadow.out < 0 ? Math.min(t.height, t.lateral / -shadow.out) : t.height;
        const end = ahead + shadow.along * reach;
        const wide = (t.lateral + shadow.out * reach + CAMERA_ACROSS_AISLE) * VIEW_HALF_WIDTH_TAN + t.crown + TREE_PAINT.aheadM;
        from = Math.min(from, end - wide);
        to = Math.max(to, end + wide);
      }
      if (to < 0) continue;
      pickTree(t, chunk.seed, chunk.start, painter.pictures, pick, season);
      const need = Math.max(from, 0);
      if (need < out[pick.leaves]!) out[pick.leaves] = need;
      if (pick.stem >= 0 && need < out[pick.stem]!) out[pick.stem] = need;
    }
  }
  return out;
}

/** The forest layer kind: trees and the forest floor, in the middle band. */
export const forestLayer: LayerKind<ChunkDescription> = {
  name: 'forests',
  setup({ look, textures }) {
    const registry = registryOf(look);
    if (!registry.settings) setTreeQuality(look, 'low');
    const { painter } = registry;
    const wind = new Wind(textures.maps.layers);
    const grids = { quad: cardGrid(1), outline: outlineCard(), crown: cardGrid(TREE_CARDS.cells) };
    const floorMaterial = createGroundMaterial(look, textures.waves, textures.grass);
    const slots: TreeSlot[] = [];
    let distance: number | null = null;
    // The shadow pass's program, made with the first shadow pass and not with the first tree in it.
    const casterMaterials = createTreeCardMaterials(look, painter.texture, wind, { value: 0 });
    const shape = new InstancedMesh(grids.quad, casterMaterials.card, 1);
    shape.customDepthMaterial = casterMaterials.depth;
    const caster = emptyCaster(shape);
    const paint = (at: number, more: number): void => {
      if (painter.unpainted === 0) return;
      const { seenFrom } = painter;
      if (seenFrom === Infinity) return;
      const needs = pictureNeeds(slots.flatMap((slot) => (slot.chunk ? [slot.chunk] : [])), seenFrom ?? at, painter, shadowReach(look, registry.settings!.shadows), new Float64Array(painter.pictures.length), painter.season);
      // The ridges stand in view everywhere, and beyond the fields a village's trees, one or two in flower (render/vegetation/ridgeCrowns.ts).
      painter.pictures.forEach((p, i) => (p.style === 'canopy' || p.style === 'hydrangea') && (needs[i] = 0));
      const waiting = [...needs.keys()].filter((i) => !painter.isPainted(i)).sort((a, b) => needs[a]! - needs[b]!);
      const now = seenFrom === null ? waiting.filter((i) => needs[i] === 0) : [];
      painter.paint([...now, ...waiting.slice(now.length, now.length + more)]);
    };
    const kind = {
      apply(): void {
        const settings = registry.settings!;
        for (const slot of slots) slot.apply(settings);
        // The other way's card leaves the GPU; three uploads it again when it is next drawn.
        (settings.twoCards ? grids.outline : grids.quad).dispose();
        setTreeCardQuality(casterMaterials.card, settings);
        // A material keeps the program of the cascade count it was first drawn with, but a slot
        // first drawn at the new preset's count needs that one: have the caster ask for it.
        casterMaterials.depth.needsUpdate = true;
        if (distance !== null) paint(distance, 0);
      },
    };
    registry.kinds.add(kind);
    kind.apply();
    return {
      create(): FeatureLayer<ChunkDescription> {
        const slot = new TreeSlot(look, painter, wind, grids, floorMaterial);
        slots.push(slot);
        slot.apply(registry.settings!);
        return slot;
      },
      renew(): void {
        turnPainter(look, painter);
        // What is in view at once: it is drawn next, but behind a tunnel's wall.
        if (distance !== null) paint(distance, 0);
      },
      update(frame: LayerFrame): void {
        wind.update(frame.time);
        // In the first call, before the first frame, only what is in view.
        paint(frame.distance, distance === null ? 0 : TREE_PAINT.perFrame);
        distance = frame.distance;
      },
      casters: [caster],
      dispose() {
        registry.kinds.delete(kind);
        grids.quad.dispose();
        grids.outline.dispose();
        grids.crown.dispose();
        casterMaterials.card.dispose();
        casterMaterials.depth.dispose();
        floorMaterial.dispose();
      },
    };
  },
};

/** The wooded ridges' crowns, in the far band: the trees' own pictures and material. */
export const ridgeCrownLayer: LayerKind<FarChunk> = {
  name: 'ridge-crowns',
  setup({ look, textures }) {
    const registry = registryOf(look);
    if (!registry.settings) setTreeQuality(look, 'low');
    const quad = cardGrid(1);
    const { card, depth } = createTreeCardMaterials(look, registry.painter.texture, new Wind(textures.maps.layers), { value: 0 });
    // The far band casts no shadow.
    depth.dispose();
    const slots: RidgeCrowns[] = [];
    const kind = {
      apply(): void {
        setTreeCardQuality(card, registry.settings!);
        for (const slot of slots) slot.apply(registry.settings!.ridgeRows);
      },
    };
    registry.kinds.add(kind);
    kind.apply();
    return {
      create(): FeatureLayer<FarChunk> {
        const slot = new RidgeCrowns(quad, card, registry.painter, registry.settings!.ridgeRows);
        slots.push(slot);
        return slot;
      },
      dispose() {
        registry.kinds.delete(kind);
        quad.dispose();
        card.dispose();
      },
    };
  },
};
