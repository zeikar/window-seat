import { Box3, type BufferGeometry, DynamicDrawUsage, InstancedMesh, type ShaderMaterial, Sphere, Vector3 } from 'three';
import { MAX_RIDGE_CARDS, RIDGE_CREST, RIDGE_CROWNS, RIDGE_LAYERS, SEASON_LEAVES } from '../../config';
import { hash01, valueNoise1D } from '../../sim/random';
import { bayIn, headlandCrowns, headlandOf } from '../../world/bay';
import { farVillageFrom } from '../../world/farVillages';
import { FAR_RENDER_ORDER, type FarChunk, type FeatureLayer } from '../ChunkBuilder';
import { CardDepths } from '../depthSteps';
import { woodedMass } from '../worldMaterials';
import { EVERGREEN, LEAF_SHARE, type Leaf, leafStand } from './leafStands';
import { SEASON_PLANTS, woodLeaf } from './seasonPlants';
import { BLOSSOM_KIND } from './treeCards';
import type { TreePicture } from './treePictures';
import type { TreePainter } from './treePainter';
import { EVERGREEN_TOPS } from './winterPictures';

/*
 * The wooded ridges' crowns (#136): cards of a few treetops each, from the trees' own atlas and in
 * their own material. Rows of them run from the crest of each of the two nearer ridges down towards
 * the plain, each row before the last; on Low a single one breaks the crest. The slope between and
 * below them shows the same treetops, laid over it by the ridges' own material
 * (render/worldMaterials.ts), so a ridge is one belt of trees. Each card is placed, sized and chosen by its own place on the line, so no stretch
 * repeats and every far chunk meets its neighbours. The hills themselves are the ridges'
 * (ridgeHeight, world/generate.ts). A bay's headland has its woods here too, as cards of the same pictures, and so has a village beyond
 * the fields its trees (world/farVillages.ts), some in the near trees' greens and the others in the woods'.
 */

const SALT_CARD = 0x9e00;
const SALT_STAND = 0x9f00;
const SALT_CLUMP = 0x9f40;
/** How long a clump of crowns is that takes the light together (m). */
const CLUMP_M = 27;
/** The most rows a ridge has, and how wide a card is over its height (treePictures.ts, ASPECT). */
const MOST_ROWS = 16;
const WIDE = 2;
/** On Low: how much farther apart a headland's cards stand, and how much taller they are. */
const HEADLAND_LOW = { apart: 1.35, taller: 1.3 } as const;
/** How deep a tree's foot stands in the plain, as the near trees' (treeCards.ts, m). */
const FOOT_M = 0.05;
/** A far village's trees' greens as the cards' shader knows them. */
const GREENS = { near: 0, dark: 1, wood: 2 } as const;
/** How much farther than its own place a card of a headland, or of a ridge that runs into one, may be put for those before it (m; a test holds it). */
export const HEADLAND_SLACK_M = 8;
/**
 * The cards of a row overlap, so none stands as deep as those beside it (render/depthSteps.ts): they take turns at this many
 * places between their row and the next, more than a card overlaps to either side, never two in order one after the other.
 */
export const RIDGE_PLACES = { of: 8, turn: 3 } as const;

/** One far slot's crowns. */
export class RidgeCrowns implements FeatureLayer<FarChunk> {
  readonly object: InstancedMesh;
  private far: FarChunk | null = null;
  private readonly bounds = new Box3();
  private readonly corner = new Vector3();
  /** A headland's cards stand wherever its slopes do, not in rows: each is given a depth clear of those it overlaps, its own and the ridges'. */
  private readonly depths = new CardDepths(MAX_RIDGE_CARDS, HEADLAND_SLACK_M);

  constructor(quad: BufferGeometry, material: ShaderMaterial, private readonly painter: TreePainter, private rows: number) {
    this.object = new InstancedMesh(quad, material, MAX_RIDGE_CARDS);
    this.object.name = 'trees-ridge';
    this.object.instanceMatrix.setUsage(DynamicDrawUsage);
    this.object.boundingSphere = new Sphere();
    // Its matrices are not matrices: no ray can meet them.
    this.object.raycast = () => {};
    // After all that stands before them, which hides much of them; before the hills, which they hide.
    this.object.renderOrder = FAR_RENDER_ORDER - 0.05;
    this.object.visible = false;
  }

  /** Put a preset's rows in force, and its pictures. */
  apply(rows: number): void {
    this.rows = rows;
    if (this.far) this.build(this.far);
  }

  /** The woods of the season in force. */
  renew(far: FarChunk): void {
    this.build(far);
  }

  build(far: FarChunk): void {
    this.far = far;
    const { pictures, size, season } = this.painter;
    const first = pictures.findIndex((p) => p.style === 'canopy');
    const kinds = pictures.filter((p) => p.style === 'canopy').length;
    const out = this.object.instanceMatrix.array;
    const { bounds, corner } = this;
    const origin = far.chunks[0]?.start ?? 0;
    const { apart, taller: large, cut } = this.rows > 1 ? { apart: 1, taller: 1, cut: 0 } : RIDGE_CREST;
    // How much a clump's own light tells over its place on the hill; of a single row, which the slope shows right under, less.
    const own = this.rows > 1 ? { from: 0.84, by: 1.1 } : { from: 0.95, by: 0.4 };
    bounds.makeEmpty();
    let n = 0;
    const put = (x: number, y: number, z: number, height: number, tone: number, look: number, mirror: boolean, kind: number, low = 0, slope = 0, p = pictures[first + Math.floor(look * kinds)]!): void => {
      const o = n++ * 16;
      out[o] = x;
      out[o + 1] = y + low * height;
      out[o + 2] = z;
      out[o + 3] = tone;
      out[o + 4] = height * WIDE;
      out[o + 5] = height * (1 - low);
      out[o + 6] = mirror ? -1 : 1;
      out[o + 7] = kind;
      out[o + 8] = 0;
      out[o + 9] = 0.5;
      out[o + 10] = 0.5;
      out[o + 11] = slope;
      out[o + 12] = p.x / size.width;
      out[o + 13] = (p.y + low * p.h) / size.height;
      out[o + 14] = p.w / size.width;
      out[o + 15] = ((1 - low) * p.h) / size.height;
      bounds.expandByPoint(corner.set(x - height, y, z)).expandByPoint(corner.set(x + height, y + height, z));
    };
    // The trees in the near ones' greens turn as those do, and the dark ones have the leaf the season gives its cedars: their outline is 0, for it is
    // the quad. The ridges' own, and a village's in their greens, turn by their place, in the shader: this number is the slope's there.
    const cedar = season === 'summer' ? 0 : (SEASON_PLANTS[season].leaves?.cedar ?? 0);
    const leaf = (greens: number, x: number, lateral: number): Leaf => (greens === GREENS.near ? woodLeaf(far.seed, x, lateral, season) : greens === GREENS.dark ? cedar : 0);
    // Bare crowns and evergreens have pictures of their own in winter (winterPictures.ts): which a card takes goes by its leaf.
    const { hills } = SEASON_LEAVES[season];
    const tops = (look: number, of: Leaf): TreePicture | undefined => (SEASON_PLANTS[season].bare ? pictures[first + (of === EVERGREEN ? EVERGREEN_TOPS : Math.floor(look * EVERGREEN_TOPS))] : undefined);
    // The ridges' own leaf by a card's middle, as the shader has it (treeCards.ts).
    const stood = (x: number, y: number, lateral: number, height: number): Leaf => (SEASON_PLANTS[season].bare ? leafStand(x, y + 0.5 * height, lateral, hills) : 0);
    // A bay's headland stands before the ridges, its woods in the near trees' own greens (world/bay.ts). Low has fewer cards of them, and larger.
    const bay = bayIn(far.seed, origin, origin + far.length);
    if (bay) {
      const { apart: wide, taller } = this.rows > 1 ? { apart: 1, taller: 1 } : HEADLAND_LOW;
      for (const c of headlandCrowns(far.seed, headlandOf(far.seed, bay), wide)) {
        if (n >= MAX_RIDGE_CARDS) break;
        const height = c.height * taller;
        const greens = c.dark ? GREENS.dark : GREENS.near;
        const own = leaf(greens, c.x, c.lateral);
        put(c.x - origin, c.y - 0.34 * height, -c.lateral, height, c.tone, c.look, c.mirror, greens, 0, own * LEAF_SHARE, tops(c.look, own));
      }
    }
    const headland = n;
    const flower = pictures.find((p) => p.style === 'hydrangea')!;
    for (const t of farVillageFrom(far.seed, far.start)?.trees ?? []) {
      if (n >= MAX_RIDGE_CARDS) break;
      const blossom = t.kind === 'blossom';
      // It is a hydrangea's picture.
      if (blossom && SEASON_PLANTS[season].out?.has('hydrangea')) continue;
      // A bush is a crown or two sunk to their shoulders in the ground; a tree of the village has its foot behind its houses.
      const sunk = blossom ? 0 : t.kind === 'bush' ? 0.5 : 0.16;
      const greens = GREENS[t.greens];
      const own = blossom ? 0 : leaf(greens, t.x, t.lateral);
      const p = blossom ? flower : tops(t.look, greens === GREENS.wood ? stood(t.x - origin, -FOOT_M, t.lateral, t.height) : own);
      put(t.x - origin, -FOOT_M, -t.lateral, t.height / (1 - sunk), t.tone, t.look, t.look * 7 % 1 < 0.5, blossom ? BLOSSOM_KIND : greens, sunk, own * LEAF_SHARE, p);
      if (sunk > 0) out[(n - 1) * 16 + 1] = -FOOT_M;
    }
    // The nearest rows first: they hide the most.
    for (let layer = 0; layer < RIDGE_CROWNS.length; layer++) {
      const spec = RIDGE_CROWNS[layer]!;
      // Half a preset's rows on the farther ridge.
      const rows = Math.min(spec.rows, Math.ceil(this.rows / (layer + 1)), MOST_ROWS);
      // The nearer half of them hang from the crest of what stands before the slope, the others from the hill's own.
      const back = Math.ceil(rows / 2);
      for (let row = rows - 1; row >= 0; row--) {
        for (const chunk of far.chunks) {
          const ridge = chunk.ridges[layer];
          if (!ridge) continue;
          const length = (ridge.heights.length - 1) * ridge.step;
          const count = Math.round(length / (spec.alongM * apart));
          for (let i = 0; i < count && n < MAX_RIDGE_CARDS; i++) {
            const card = Math.round((chunk.start / length) * count + i);
            const key = card * MOST_ROWS + row;
            const h = (k: number): number => hash01(far.seed, key, SALT_CARD + layer * 0x20 + k);
            const x = ((i + (row % 2) * 0.5 + h(0) * 0.7) / count) * length;
            const at = Math.min(x / ridge.step, ridge.heights.length - 1.001);
            const j = Math.floor(at);
            const along = (of: readonly number[]): number => of[j]! + (of[j + 1]! - of[j]!) * (at - j);
            const top = along(ridge.heights);
            // Where the ridges sink away towards the sea, its woods sink with it.
            const share = Math.min(top / RIDGE_LAYERS[layer]!.minHeight, 1);
            if (share < 0.3) continue;
            const before = along(ridge.spurs);
            const crest = row < back ? top : before;
            const down = row < back ? row : row - back;
            // Scrub here, a stand of old trees there: the belt swells and sinks.
            const stand = Math.min(Math.max((valueNoise1D(far.seed, SALT_STAND + layer, (chunk.start + x) / spec.standM) - 0.2) * 1.7, 0), 1);
            const usual = large * share * (spec.heightM[0] + (spec.heightM[1] - spec.heightM[0]) * stand);
            const height = usual * (0.85 + 0.55 * h(1) ** 2);
            // Its crowns' heads stand clear of the hill at the crest; each row down, most of a crown lower.
            const foot = crest - height * 0.62 - down * usual * 0.42 + (h(2) - 0.5) * usual * 0.2;
            // The hill is less tall than so many rows: the one that reaches its foot is the last.
            if (foot + usual * 0.42 < -height * 0.3) continue;
            const y = Math.max(foot, -height * 0.3);
            // Nor one that only what stands before the slope would be seen of.
            if (row < back && y + 0.8 * height < before) continue;
            const place = (((card * RIDGE_PLACES.turn) % RIDGE_PLACES.of) + RIDGE_PLACES.of) % RIDGE_PLACES.of;
            const z = -ridge.depth + 1 + (row + place / RIDGE_PLACES.of) * spec.rowM;
            // How far it is in the light: by its place under that crest, in clumps of a few crowns, and its own.
            const clump = valueNoise1D(far.seed, SALT_CLUMP + row, (chunk.start + x) / CLUMP_M) - 0.5;
            const tone = Math.min(Math.max(woodedMass(crest - y - 0.62 * height, crest) * Math.min(own.from + own.by * clump, 1.05) + 0.2 * clump + 0.14 * h(4), 0), 1.1);
            put(chunk.start - origin + x, y, z, height, tone, h(3), h(5) < 0.5, 2 + layer, cut, Math.min(Math.max(along(ridge.slopes), -0.9), 0.9), tops(h(3), stood(chunk.start - origin + x, y + cut * height, -z, height * (1 - cut))));
          }
        }
      }
    }
    if (headland > 0) this.setApart(out, n, headland);
    this.object.count = n;
    this.object.visible = n > 0;
    if (n === 0) return;
    bounds.getBoundingSphere(this.object.boundingSphere!);
    this.object.instanceMatrix.clearUpdateRanges();
    this.object.instanceMatrix.addUpdateRange(0, n * 16);
    this.object.instanceMatrix.needsUpdate = true;
  }

  /** Give the first `n` cards depths clear of one another, as far out as the first `headland` of them stand. */
  private setApart(out: { [i: number]: number }, n: number, headland: number): void {
    let last = 0;
    for (let i = 0; i < headland; i++) last = Math.max(last, -out[i * 16 + 2]!);
    const order = Array.from({ length: n }, (_, i) => i).filter((i) => -out[i * 16 + 2]! < last + HEADLAND_SLACK_M);
    order.sort((a, b) => out[b * 16 + 2]! - out[a * 16 + 2]!);
    this.depths.start(false);
    for (const i of order) {
      const o = i * 16;
      const half = out[o + 4]! / 2;
      out[o + 2] = -this.depths.place(-out[o + 2]!, out[o]! - half, out[o]! + half);
    }
  }

  dispose(): void {
    this.object.dispose();
  }
}
