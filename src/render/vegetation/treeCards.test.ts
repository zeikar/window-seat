import { DataArrayTexture, ShaderMaterial, Texture, type Vector4 } from 'three';
import { describe, expect, it } from 'vitest';
import { CAMERA_HEIGHT, CHUNK_LENGTH, FAR_CHUNK_SPAN, HILL_WOODS, MAX_RIDGE_CARDS, MAX_TREE_CARDS, RIDGE_CROWNS, RIDGE_LAYERS, SUN_DISC_RADIUS_DEG, TREE_CARDS, WOOD_CARDS } from '../../config';
import { bayIn, headlandCrowns, headlandOf } from '../../world/bay';
import { BAY_LOOKS, coastFeaturesIn } from '../../world/coastFeatures';
import { farVillageFrom } from '../../world/farVillages';
import type { Tree } from '../../world/forests';
import { generateChunk, generateChunkRidges } from '../../world/generate';
import { nextStop } from '../../world/line';
import { stationLook } from '../../world/stationLooks';
import { greatTreeOf } from '../../world/stations';
import type { FarChunk } from '../ChunkBuilder';
import { CARD_STEPS, depthStep } from '../depthSteps';
import { GOLDEN_HOUR, NIGHT } from '../../palette';
import { pictureNeeds, setTreeQuality, type ShadowReach, treePainter, treeSettings } from '../forests';
import { PRESETS } from '../quality';
import { createLook } from '../surface';
import { createRidgeMaterial } from '../worldMaterials';
import { HEADLAND_SLACK_M, RidgeCrowns } from './ridgeCrowns';
import { cardGrid, createTreeCardMaterials, LONE_KIND, LONE_SHADOW, pickTree, putCard, setTreeCardQuality, type TreePick, treePictures } from './treeCards';
import { TreePainter } from './treePainter';
import { PALM_LOOKS } from './palmPicture';
import { Wind } from './wind';
import { ATLAS_LEVELS, layOut } from './treePictures';

const newPick = (): TreePick => ({ leaves: 0, stem: -1, tone: 0, mirrored: false, leaf: 0, season: 'summer' });
const SAMPLE = [1, 7, 42, 99].flatMap((seed) => Array.from({ length: 120 }, (_, i) => generateChunk(seed, i - 20)));
/** Every tree a slot draws: the land's and a tunnel hill's (#149). */
const treesOf = ({ middle }: (typeof SAMPLE)[number]): readonly Tree[] => [...middle.trees, ...middle.hillTrees];
/** And every plant on a card of its own: the verge's, and the yards' with their hedges' leaves (#222). */
const drawnOf = (chunk: (typeof SAMPLE)[number]): readonly Tree[] => [...chunk.near.vergePlants, ...treesOf(chunk), ...chunk.middle.yardPlants, ...chunk.middle.fieldPlants];

describe('the painted trees (#136)', () => {
  const pictures = treePictures(PRESETS.high.trees);
  const atlas = { width: 2048, height: layOut(pictures, 2048) };

  it('lie on an atlas that every device of its preset can hold', () => {
    for (const quality of ['low', 'medium', 'high', 'ultra'] as const) {
      const trees = PRESETS[quality].trees;
      // As wide as its painter makes it (render/forests.ts).
      const height = layOut(treePictures(trees), 4 * (trees.twoCards ? trees.nearTexels : trees.farTexels));
      expect(height, quality).toBeLessThanOrEqual(quality === 'low' ? 4096 : 8192);
    }
  });

  it('keep a sample of the line within 80% of the pools', () => {
    let flat = 0;
    let crowns = 0;
    for (const chunk of SAMPLE) {
      const trees = drawnOf(chunk);
      flat = Math.max(flat, trees.length);
      crowns = Math.max(crowns, trees.filter((t) => pickTree(t, chunk.seed, chunk.start, pictures, newPick()).stem >= 0).length);
    }
    expect(SAMPLE.some((chunk) => chunk.middle.hillTrees.length > 0)).toBe(true);
    expect(flat).toBeGreaterThan(0);
    expect(crowns).toBeGreaterThan(0);
    expect(flat).toBeLessThanOrEqual(MAX_TREE_CARDS.flat * 0.8);
    expect(crowns).toBeLessThanOrEqual(MAX_TREE_CARDS.crowns * 0.8);
  });

  it('keep the chunks with a great tree in them, too, the leaves of all it has in one card each (#300)', () => {
    let great = 0;
    for (const seed of [7, 11, 42, 99]) {
      let after = -1;
      for (let i = 0; i < 12; i++) {
        const f = nextStop(seed, after);
        after = f.stop;
        if (!stationLook(seed, f.segment).tree) continue;
        great++;
        const chunk = generateChunk(seed, Math.floor(f.stop / CHUNK_LENGTH));
        const { stationTrees, pines, bankPlants } = chunk.middle;
        // As if none of them took two.
        expect(drawnOf(chunk).length + stationTrees.length + pines.length + bankPlants.length).toBeLessThanOrEqual(MAX_TREE_CARDS.flat * 0.8);
        for (const t of stationTrees) {
          if (t.card !== 'bough' && t.card !== 'boughShade') continue;
          const { leaves, stem } = pickTree(t, chunk.seed, chunk.start, pictures, newPick());
          expect(stem).toBe(-1);
          expect(pictures[leaves]).toMatchObject({ style: t.card, part: 'all' });
        }
      }
    }
    expect(great).toBeGreaterThan(8);
  });

  it('show the same tree the same way in every world, and near trees in two cards', () => {
    for (const chunk of SAMPLE.slice(0, 40)) {
      for (const t of treesOf(chunk)) {
        const a = pickTree(t, chunk.seed, chunk.start, pictures, newPick());
        expect(pickTree({ ...t }, chunk.seed, chunk.start, pictures, newPick())).toEqual(a);
        const { style, variant } = pictures[a.leaves]!;
        if (a.stem >= 0) {
          expect(t.lateral).toBeLessThan(TREE_CARDS.twoWithinM);
          expect(pictures[a.leaves]!.part).toBe('fore');
          expect(pictures[a.stem]).toMatchObject({ part: 'stem', style, variant });
        } else {
          expect(pictures[a.leaves]!.part).toBe('all');
          expect(t.lateral >= TREE_CARDS.twoWithinM || style === 'bush' || style === 'under' || t.card !== undefined).toBe(true);
        }
      }
    }
  });

  it('draw a yard’s plants and a hedge’s leaves in one card each, in pictures of their own (#222)', () => {
    const styles = new Set<string>();
    for (const chunk of SAMPLE) {
      for (const t of chunk.middle.yardPlants) {
        const pick = pickTree(t, chunk.seed, chunk.start, pictures, newPick());
        const { style, part } = pictures[pick.leaves]!;
        if (t.hedge || t.crop) {
          expect(pick.stem).toBe(-1);
          expect(part).toBe('all');
          // The zinnias by a house are the verge's daisies, and the tufts at a wall its grasses, in paints of their own (#350).
          expect(style).toBe(t.crop === 'hana' ? 'daisies' : t.crop === 'tuft' ? 'grasses' : (t.crop ?? t.hedge));
          styles.add(style);
        }
      }
    }
    expect(styles.size).toBe(18);
  });

  it('stand on the tree, as tall and as wide as its description', () => {
    const tree: Tree = { kind: 'broadleaf', x: 12, lateral: 30, height: 9, crown: 3.5, rotation: 0 };
    const pick = pickTree(tree, 7, 400, pictures, newPick());
    const out = new Float32Array(32);
    putCard(tree, pick, pictures[pick.leaves]!, atlas, TREE_CARDS.bulge, 0, out, 0);
    putCard(tree, pick, pictures[pick.stem]!, atlas, 0, TREE_CARDS.back, out, 1);
    for (const o of [0, 16]) {
      expect(out[o]).toBe(12);
      expect(out[o + 1]).toBeLessThanOrEqual(0);
      expect(out[o + 1]).toBeGreaterThan(-0.2);
      expect(out[o + 4]! / 2).toBeLessThanOrEqual(tree.crown * 1.1);
      expect(out[o + 5]).toBe(9);
    }
    // On a hill its foot is at the hill's ground.
    putCard({ ...tree, ground: 11 }, pick, pictures[pick.leaves]!, atlas, TREE_CARDS.bulge, 0, out, 0);
    expect(out[1]).toBeCloseTo(11, 0);
    // The leaves before the wood.
    expect(out[2]).toBeGreaterThan(out[18]!);
  });

  it('lean back over a garden’s bed where they hold a low crop’s ranks, and stand upright for a tall crop (#350)', () => {
    const crops = SAMPLE.flatMap((chunk) => drawnOf(chunk).filter((t) => t.crop));
    const of = (tree: Tree): [lean: number, middle: number] => {
      const out = new Float32Array(16);
      const pick = pickTree(tree, 7, 400, pictures, newPick());
      putCard(tree, pick, pictures[pick.leaves]!, atlas, 0, 0, out, 0);
      return [out[8]!, out[9]!];
    };
    const ranks = crops.find((t) => t.crop === 'greens' && t.deep)!;
    expect(ranks).toBeDefined();
    expect(of(ranks)[0]).toBeCloseTo(-ranks.deep!, 5);
    // Over 0.9 the vertex shader takes the first for how far its top lies back.
    expect(of(ranks)[1]).toBeGreaterThan(0.9);
    const tall = crops.find((t) => t.crop === 'tomato')!;
    expect(tall.deep).toBeUndefined();
    expect(of(tall)[1]).toBeLessThan(0.9);
    // In the sun's shadow too: the line stands in the part all its programs share.
    const { card, depth } = createTreeCardMaterials(createLook(GOLDEN_HOUR), { value: new Texture() }, new Wind(new DataArrayTexture()), { value: 0 });
    for (const m of [card, depth]) expect(m.vertexShader).toMatch(/\n {2}if \(plant >= 0 && c\.y > 0\.9\) local\.z \+= c\.x \* at\.y;\n/);
  });

  it('cast a lone tree’s shadow as wide as its crown and from its foot at a low sun, and as painted at any other hour (#313)', () => {
    const lone = SAMPLE.flatMap((chunk) => treesOf(chunk).filter((t) => t.lone));
    expect(lone.length).toBeGreaterThan(20);
    const kindOf = (tree: Tree): number => {
      const out = new Float32Array(16);
      const pick = pickTree(tree, 7, 400, pictures, newPick());
      putCard(tree, pick, pictures[pick.leaves]!, atlas, 0, 0, out, 0);
      return out[7]!;
    };
    for (const tree of lone) expect(tree.kind).toBe('broadleaf');
    // Told apart from the woods' trees, and in a broadleaf's greens (under 0.5: VERTEX, k).
    expect(kindOf(lone[0]!)).toBe(LONE_KIND);
    expect(kindOf({ ...lone[0]!, lone: undefined })).toBe(0);
    expect(LONE_KIND).toBeLessThan(0.5);

    const look = createLook(GOLDEN_HOUR);
    const { depth } = createTreeCardMaterials(look, { value: new Texture() }, new Wind(new DataArrayTexture()), { value: 0 });
    // Its strength and the sun are the hour's own.
    expect(depth.uniforms.uEdgeLight).toBe(look.uniforms.uEdgeLight);
    expect(depth.uniforms.uSunDir).toBe(look.uniforms.uSunDir);
    expect(depth.vertexShader).toContain('if (uEdgeLight > 0.0 && b.w > 0.125 && b.w < 0.375)');
    // No wider at the foot than a trunk's own shade, and joined to the crown under its middle.
    expect(LONE_SHADOW.foot * LONE_SHADOW.least).toBeLessThan(0.05);
    expect(LONE_SHADOW.crown).toBeGreaterThan(LONE_SHADOW.foot);
    expect(LONE_SHADOW.toUp).toBeLessThan(0.62);
  });

  it('stand a palm in some stations’ yards, of three kinds and many heights, and none behind a great tree (#331)', () => {
    const looks: string[] = [];
    let byGreat = 0;
    for (let seed = 1; seed <= 30; seed++) {
      let after = -1;
      for (let i = 0; i < 6; i++) {
        const f = nextStop(seed, after);
        after = f.stop;
        const chunk = generateChunk(seed, Math.floor(f.stop / CHUNK_LENGTH));
        const great = greatTreeOf(seed, f.segment, stationLook(seed, f.segment));
        for (const t of chunk.middle.stationTrees.filter((q) => q.card === 'palm')) {
          if (great) {
            byGreat++;
            expect(Math.abs(chunk.start + t.x - f.stop - great.x)).toBeGreaterThanOrEqual(6);
          }
          const { leaves, stem, mirrored } = pickTree(t, seed, chunk.start, pictures, newPick());
          // Whole on one card, in the draw the trees round it share; its crown clear of a passenger's head.
          expect(stem).toBe(-1);
          expect(t.height).toBeGreaterThan(4.5);
          expect((2.12 * t.crown) / t.height).toBeCloseTo(pictures[leaves]!.aspect);
          looks.push(`${pictures[leaves]!.variant} ${mirrored} ${t.height.toFixed(1)}`);
        }
      }
    }
    expect(looks.length).toBeGreaterThan(10);
    expect(byGreat).toBeGreaterThan(0);
    expect(new Set(looks.map((l) => l.split(' ')[0])).size).toBe(PALM_LOOKS);
    expect(new Set(looks).size).toBeGreaterThan(looks.length * 0.75);
  });

  it('have the shade at a young culm’s foot the lower the lower it is, so that its head stands in the light (#297)', () => {
    const shade = (height: number): number => {
      const tree: Tree = { kind: 'bamboo', card: 'cane', x: 12, lateral: 30, height, crown: 0.217 * height, rotation: 0 };
      const pick = pickTree(tree, 7, 400, pictures, newPick());
      const out = new Float32Array(16);
      putCard(tree, pick, pictures[pick.leaves]!, atlas, 0, 0, out, 0);
      return out[9]!;
    };
    expect(shade(12)).toBeCloseTo(WOOD_CARDS.cane.dark[0]);
    expect(shade(6)).toBeLessThan(0.4 * 6);
    // Never so low as to be read as a tree's that is no tall card (VERTEX, c.y).
    expect(shade(3)).toBeGreaterThanOrEqual(1.5);
  });

  it('end round and leaf by leaf where a mound stands on a hill’s slope, and as painted on level ground; a tree’s foot is as deep as it stands (#332)', () => {
    const middle = (tree: Tree): number[] => {
      const pick = pickTree(tree, 7, 400, pictures, newPick());
      const out = new Float32Array(16);
      putCard(tree, pick, pictures[pick.leaves]!, atlas, TREE_CARDS.bulge, 0, out, 0);
      return [...out.slice(8, 11)];
    };
    const mound: Tree = { kind: 'bush', under: true, x: 12, lateral: 30, height: 2, crown: 1.8, rotation: 0 };
    const [slope, at, round] = middle({ ...mound, slope: -0.25 });
    expect([slope, round]).toEqual([-0.25, expect.closeTo(HILL_WOODS.round)]);
    // Told by its middle from every tree, which the shader reads a bulge of.
    expect(at).toBeLessThan(0.5);
    expect(middle(mound)[2]).toBe(0);
    for (const kind of ['broadleaf', 'cedar'] as const) expect(middle({ ...mound, kind, under: undefined, height: 9 })[1]).toBeGreaterThan(0.5);

    const { vertexShader, fragmentShader } = createTreeCardMaterials(createLook(GOLDEN_HOUR), { value: new Texture() }, new Wind(new DataArrayTexture()), { value: 0 }).card;
    // Drawn as if nearer the eye at its top alone: the slope hides what is let into it.
    expect(vertexShader).toContain('if (c.y > 0.5) nearer *= at.y;');
    expect(fragmentShader).toContain('if (vHeight.z > 0.0)');
  });

  it('come from pictures that lie in the atlas without overlapping, nor sharing a texel at any level', () => {
    for (const preset of ['low', 'medium', 'high'] as const) {
      const list = treePictures(PRESETS[preset].trees);
      const width = PRESETS[preset].trees.twoCards ? PRESETS[preset].trees.nearTexels * 4 : PRESETS[preset].trees.farTexels * 4;
      const height = layOut(list, width);
      list.forEach((a, i) => {
        expect(a.x >= 0 && a.y >= 0 && a.x + a.w <= width && a.y + a.h <= height, `${preset} ${a.style} ${a.part}`).toBe(true);
        expect([a.x % 2 ** (ATLAS_LEVELS - 1), a.y % 2 ** (ATLAS_LEVELS - 1)]).toEqual([0, 0]);
        for (const b of list.slice(i + 1)) expect(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y).toBe(true);
      });
    }
  });

  it('need the pictures in view now, and the rest by how far off their trees are', () => {
    const chunk = SAMPLE.find((c) => c.middle.trees.length > 100)!;
    const needs = pictureNeeds([chunk], chunk.start, { pictures }, null, new Float64Array(pictures.length));
    const after = pictureNeeds([chunk], chunk.start + 2400, { pictures }, null, new Float64Array(pictures.length));
    const before = pictureNeeds([chunk], chunk.start - 2000, { pictures }, null, new Float64Array(pictures.length));
    expect(needs.some((n) => n === 0)).toBe(true);
    // A canopy is no tree's; a chunk gone by needs nothing, one to come needs it later.
    pictures.forEach((p, i) => p.style === 'canopy' && expect(needs[i]).toBe(Infinity));
    expect(after.every((n) => n === Infinity)).toBe(true);
    before.forEach((n, i) => expect(n === Infinity).toBe(needs[i] === Infinity));
    expect(Math.min(...before)).toBeGreaterThan(1000);
  });

  it('need the picture of a tree out of view whose shadow falls in it', () => {
    const base = SAMPLE[0]!;
    const tree: Tree = { kind: 'cedar', x: 0, lateral: 30, height: 16, crown: 3, rotation: 0 };
    const chunk = { ...base, start: 200, near: { ...base.near, vergePlants: [], wayside: [] }, middle: { ...base.middle, trees: [tree], pines: [] } };
    const need = (at: number, shadow: ShadowReach | null): number => Math.min(...pictureNeeds([chunk], at, { pictures }, shadow, new Float64Array(pictures.length)));
    const late = 200 - 95;
    expect(need(late, null)).toBeGreaterThan(20);
    // Back along the line and towards it.
    expect(need(late, { along: -4, out: -1 })).toBe(0);
    // Behind the train, its shadow running on ahead.
    expect(need(200 + 95, null)).toBe(Infinity);
    expect(need(200 + 95, { along: 4, out: -1 })).toBe(0);
  });

  it('return to a preset with the same defines, in the same order', () => {
    const material = new ShaderMaterial({ defines: { RIDGES: 2, SHADOWS: '' } });
    setTreeCardQuality(material, treeSettings('high'));
    const first = JSON.stringify(material.defines);
    setTreeCardQuality(material, treeSettings('low'));
    // Low must not read the gusts' maps: it bakes none, and would upload another preset's.
    expect(material.defines).toEqual({ RIDGES: 2, SHADOWS: '' });
    setTreeCardQuality(material, treeSettings('high'));
    expect(JSON.stringify(material.defines)).toBe(first);
  });

  it('are worked out no further on Low where they stand beyond the window’s sides, and never cut from the shadows or from the gusts’ presets (#327)', () => {
    const { vertexShader } = createTreeCardMaterials(createLook(GOLDEN_HOUR), { value: new Texture() }, new Wind(new DataArrayTexture()), { value: 0 }).card;
    const [from, to] = [vertexShader.indexOf('#if !defined(TREE_DEPTH) && !defined(TREE_GUSTS)'), vertexShader.indexOf('return;')];
    expect(from).toBeGreaterThan(0);
    expect(to).toBeGreaterThan(from);
    expect(vertexShader.slice(from, to)).not.toContain('#endif');
    const slack = /0\.5 \* b\.x \+ ([\d.]+)/.exec(vertexShader.slice(from, to));
    // More than the widest crown bulges and the wind bends it.
    expect(Number(slack?.[1])).toBeGreaterThanOrEqual(4);
  });
});

describe('a tree’s rim (#351)', () => {
  it('is told from bark by the paint that is there, however little of it covers the texel', () => {
    const { fragmentShader } = createTreeCardMaterials(createLook(GOLDEN_HOUR), { value: new Texture() }, new Wind(new DataArrayTexture()), { value: 0 }).card;
    expect(fragmentShader).toContain('float paint = t.b / max(t.a, 0.05);');
    expect(fragmentShader).toMatch(/float wood = [^;]*, paint - /);
  });
});

describe('the ridges\' crowns (#136)', () => {
  const painter = new TreePainter();
  painter.set(treePictures(PRESETS.high.trees), 2048);
  const crowns = new RidgeCrowns(cardGrid(1), new ShaderMaterial(), painter, PRESETS.high.trees.ridgeRows);
  const far = (seed: number, first: number): FarChunk => {
    const chunks = Array.from({ length: FAR_CHUNK_SPAN }, (_, i) => generateChunkRidges(seed, first + i));
    return { seed, index: first / FAR_CHUNK_SPAN, start: chunks[0]!.start, length: FAR_CHUNK_SPAN * CHUNK_LENGTH, chunks };
  };

  it('stay within the pool, on every stretch', () => {
    let most = 0;
    for (const seed of [1, 7, 42]) for (let i = 0; i < 20; i++) {
      crowns.build(far(seed, i * FAR_CHUNK_SPAN));
      most = Math.max(most, crowns.object.count);
    }
    for (const { chunks } of headlands) {
      crowns.build(chunks[0]!);
      most = Math.max(most, crowns.object.count);
    }
    expect(most).toBeGreaterThan(1500);
    expect(most).toBeLessThan(MAX_RIDGE_CARDS);
  });

  /** The two far chunks a bay's headland stands in and beside: one of each of a bay's looks. */
  const headlands = [7, 23].flatMap((seed) => coastFeaturesIn(seed, 0, 60_000).filter((f) => f.kind === 'bay').map((f) => {
    const first = Math.floor((f.side > 0 ? f.core[0] : f.core[1]) / (FAR_CHUNK_SPAN * CHUNK_LENGTH)) * FAR_CHUNK_SPAN;
    return { look: f.look, chunks: [far(seed, first), far(seed, first + FAR_CHUNK_SPAN)] };
  }));

  it('never stand as deep as another they overlap, nor at the seam of two chunks, nor on a bay’s headland (#240, #301)', () => {
    expect(new Set(headlands.map((h) => h.look)).size).toBe(BAY_LOOKS);
    for (const preset of ['low', 'high'] as const) {
      const row = new RidgeCrowns(cardGrid(1), new ShaderMaterial(), painter, PRESETS[preset].trees.ridgeRows);
      for (const chunks of [[far(7, 0), far(7, FAR_CHUNK_SPAN)], ...headlands.map((h) => h.chunks)]) {
        const cards = chunks.flatMap((chunk) => {
          row.build(chunk);
          const at = row.object.instanceMatrix.array;
          return Array.from({ length: row.object.count }, (_, i) => ({ x: chunk.start + at[i * 16]!, half: at[i * 16 + 4]! / 2, y0: at[i * 16 + 1]!, y1: at[i * 16 + 1]! + at[i * 16 + 5]!, depth: -at[i * 16 + 2]! }));
        }).sort((a, b) => a.depth - b.depth);
        let pairs = 0;
        cards.forEach((a, i) => {
          for (let j = i + 1; j < cards.length && cards[j]!.depth - a.depth <= 4; j++) {
            const b = cards[j]!;
            if (Math.abs(a.x - b.x) >= a.half + b.half || a.y0 >= b.y1 || b.y0 >= a.y1) continue;
            pairs++;
            if (b.depth - a.depth < CARD_STEPS * depthStep(b.depth)) expect.fail(`${preset}: two cards ${b.depth - a.depth} m apart at ${a.x}, ${a.depth} m out`);
          }
        });
        expect(pairs).toBeGreaterThan(20);
      }
      row.dispose();
    }
  });

  it('stand by their own places on a headland too, however many are set apart there (#301)', () => {
    for (const { chunks } of headlands) {
      crowns.build(chunks[0]!);
      const bay = bayIn(chunks[0]!.seed, chunks[0]!.start, chunks[0]!.start + chunks[0]!.length)!;
      const own = headlandCrowns(chunks[0]!.seed, headlandOf(chunks[0]!.seed, bay));
      const at = crowns.object.instanceMatrix.array;
      own.forEach((c, i) => {
        const pushed = -at[i * 16 + 2]! - c.lateral;
        expect(pushed).toBeGreaterThan(-0.01);
        expect(pushed).toBeLessThan(0.8 * HEADLAND_SLACK_M);
      });
    }
  });

  it('share their treetops with the slope they stand on, at every preset, laid whole round a far chunk', () => {
    const look = createLook(GOLDEN_HOUR);
    const ridge = createRidgeMaterial(look, new Texture());
    for (const preset of ['low', 'high'] as const) {
      setTreeQuality(look, preset);
      const { pictures, size, texture } = treePainter(look);
      expect(ridge.uniforms.uTrees!.value).toBe(texture.value);
      expect(ridge.uniforms.uTrees!.value).not.toBeNull();
      const tops = pictures.filter((p) => p.style === 'canopy');
      expect((ridge.uniforms.uCanopy!.value as Vector4[]).map((v) => [v.x * size.width, v.y * size.height, v.z * size.width, v.w * size.height].map(Math.round))).toEqual(tops.map((p) => [p.x, p.y, p.w, p.h]));
    }
    for (const woods of ridge.uniforms.uWoods!.value as Vector4[]) expect(Number.isInteger(woods.x)).toBe(true);
  });

  it('stand on their hill and draw nothing below its foot', () => {
    crowns.build(far(7, 0));
    const a = crowns.object.instanceMatrix.array;
    // A village beyond the fields (#302) has its trees first, before the hills.
    const village = farVillageFrom(7, 0)!.trees.length;
    expect(village).toBeGreaterThan(20);
    for (let i = 0; i < crowns.object.count; i++) {
      expect(a[i * 16 + 1]! + a[i * 16 + 5]!).toBeGreaterThan(0);
      expect(a[i * 16 + 2]).toBeLessThan(i < village ? -150 : -200);
    }
  });

  it('sink away with their hill towards the sea', () => {
    const inland = far(7, 0);
    crowns.build({ ...inland, chunks: inland.chunks.map((c) => ({ ...c, ridges: c.ridges.map((r) => ({ ...r, heights: r.heights.map(() => 0) })) })) });
    // The village before it stays.
    expect(crowns.object.count).toBe(farVillageFrom(7, 0)!.trees.length);
    const plain = far(7, FAR_CHUNK_SPAN);
    expect(farVillageFrom(7, plain.start)).toBeNull();
    crowns.build({ ...plain, chunks: plain.chunks.map((c) => ({ ...c, ridges: c.ridges.map((r) => ({ ...r, heights: r.heights.map(() => 0) })) })) });
    expect(crowns.object.count).toBe(0);
    expect(crowns.object.visible).toBe(false);
  });

  it('hang from the hills’ crests and from the spurs before them, lit at each and dark under it (#353)', () => {
    const level = 25;
    const { rows, rowM } = RIDGE_CROWNS[0]!;
    const spur = 14;
    const plain = far(7, FAR_CHUNK_SPAN);
    crowns.build({ ...plain, chunks: plain.chunks.map((c) => ({ ...c, ridges: c.ridges.map((r) => ({ ...r, heights: r.heights.map(() => level), slopes: r.slopes.map(() => 0.3), spurs: r.spurs.map(() => spur) })) })) });
    const at = crowns.object.instanceMatrix.array;
    const cards = Array.from({ length: crowns.object.count }, (_, i) => ({ head: at[i * 16 + 1]! + 0.62 * at[i * 16 + 5]!, lit: at[i * 16 + 3]!, out: -at[i * 16 + 2]!, kind: at[i * 16 + 7]!, slope: at[i * 16 + 11]! })).filter((c) => c.kind === 2);
    const mean = (from: number, to: number, before: boolean): number => {
      const of = cards.filter((c) => c.head > from && c.head < to && c.out < RIDGE_LAYERS[0]!.depth - 1 - Math.ceil(rows / 2) * rowM === before);
      expect(of.length).toBeGreaterThan(40);
      return of.reduce((sum, c) => sum + c.lit, 0) / of.length;
    };
    // The hill's own rows, farther out, and then the spur's.
    expect(mean(level - 1, level + 3, false)).toBeGreaterThan(mean(spur, level - 3, false) + 0.2);
    expect(mean(spur - 1, spur + 3, true)).toBeGreaterThan(mean(spur, level - 3, false) + 0.2);
    for (const { slope, lit } of cards) {
      expect(slope).toBeCloseTo(0.3, 6);
      expect(lit).toBeGreaterThanOrEqual(0);
      // Past 1.5 a card is there for its shadow alone.
      expect(lit).toBeLessThanOrEqual(1.11);
    }
  });

  it('reach nowhere up to the lower edge of the night’s moon, wherever it stands (#353)', () => {
    const rad = Math.PI / 180;
    const moon = Math.tan((NIGHT.sunElevationDeg - SUN_DISC_RADIUS_DEG) * rad) / Math.cos(NIGHT.sunAzimuthDeg * rad);
    for (const preset of ['low', 'high'] as const) {
      crowns.apply(PRESETS[preset].trees.ridgeRows);
      let top = 0;
      // The tallest place of eighty seeds' rides among them.
      for (const [seed, from] of [[1, 0], [23, 0], [2_850_045_954, 8]] as const) for (let i = from; i < from + 12; i++) {
        crowns.build(far(seed, i * FAR_CHUNK_SPAN));
        const a = crowns.object.instanceMatrix.array;
        for (let o = 0; o < crowns.object.count * 16; o += 16) if (a[o + 7]! >= 2 && -a[o + 2]! > 240) top = Math.max(top, (a[o + 1]! + a[o + 5]! - CAMERA_HEIGHT) / -a[o + 2]!);
      }
      expect(top).toBeGreaterThan(0.8 * moon);
      expect(top).toBeLessThan(moon);
    }
    crowns.apply(PRESETS.high.trees.ridgeRows);
  });

  it('are fewer on Low', () => {
    crowns.apply(PRESETS.high.trees.ridgeRows);
    crowns.build(far(7, 0));
    const all = crowns.object.count;
    crowns.apply(PRESETS.low.trees.ridgeRows);
    expect(crowns.object.count).toBeLessThan(all);
  });
});
