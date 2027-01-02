import { type BufferAttribute, DataArrayTexture, type InstancedMesh, Texture } from 'three';
import { afterEach, describe, expect, it } from 'vitest';
import { CHUNK_LENGTH, FAR_CHUNK_SPAN, LEAF_STANDS, MAX_TREE_CARDS, SEASON_LEAVES } from '../../config';
import { GOLDEN_HOUR, SEASON_COLOURS } from '../../palette';
import { SEASONS, type Season } from '../../sim/season';

import { generateChunk, generateChunkRidges } from '../../world/generate';
import { TUNNEL_HILL_REACH } from '../../world/tunnel';
import type { FarChunk, LayerContext } from '../ChunkBuilder';
import { forestLayer, pictureNeeds, ridgeCrownLayer, setTreeQuality, treePainter } from '../forests';
import { PRESETS, type QualityPreset } from '../quality';
import { applySeason } from '../seasonLook';
import { createLook, type Look } from '../toon';
import { BLOSSOM, EVERGREEN, LEAF_SHARE, leafStand } from './leafStands';
import { PLANTS } from './plants';
import { nameOf, SEASON_PLANTS, type SeasonPlants, seasonTrees, type SeasonTree, type Standing, woodLeaf } from './seasonPlants';
import { isDrawn, pickTree, type TreePick, treePictures } from './treeCards';
import { EVERGREEN_TOPS } from './winterPictures';
import { layOut, outlineOf, OUTLINES, SEASON_PICTURES, type TreeStyle } from './treePictures';

const newPick = (): TreePick => ({ leaves: 0, stem: -1, tone: 0, mirrored: false, leaf: 0, season: 'summer' });
const SAMPLE = [7, 42].flatMap((seed) => Array.from({ length: 60 }, (_, i) => generateChunk(seed, i)));
const all = (s: Standing): SeasonTree[] => [...s.vergePlants, ...s.wayside, ...s.trees, ...s.stationTrees, ...s.pines, ...s.yardPlants, ...s.fieldPlants, ...s.bankPlants, ...s.hillTrees];

/** A season of everything a row can have: what stands left out, a style with a tree kept for the cherries, a grass gone dry, and something in the sunflower's place. */
const TRIAL: SeasonPlants = {
  out: new Set(['hydrangea', 'corn', 'himawari', 'ajisai'] as const),
  leaves: { susuki: 3, oak: 2, himawari: 3 },
  kept: { round: 1, wide: 0 },
  blossoms: (t) => !t.card && t.kind === 'broadleaf' && Math.round(t.x * 10) % 4 === 0,
  more: (chunk) => [{ kind: 'bush', crop: 'himawari', x: 50, lateral: 30 + (chunk.index % 5), height: 1.6, crown: 0.6, rotation: 0 }],
};
const [rows, pictures] = [{ ...SEASON_PLANTS }, { ...SEASON_PICTURES }];
/** Put a trial season in the place of autumn's. */
function trial(row: SeasonPlants = TRIAL): void {
  SEASON_PLANTS.autumn = row;
  SEASON_PICTURES.autumn = { himawari: { outline: 'susuki', plan: (_rng, _variant, summer) => ({ ...summer(), clumps: [], dabs: [], limbs: [] }) } };
}
afterEach(() => {
  Object.assign(SEASON_PLANTS, rows);
  Object.assign(SEASON_PICTURES, pictures);
});

describe('what stands in a season (#361)', () => {
  it('is the chunk’s own in summer, and all of it, in leaves of its own, in a season that says nothing else', () => {
    SEASON_PLANTS.autumn = {};
    for (const chunk of SAMPLE) {
      expect(seasonTrees(chunk, 'summer').trees).toBe(chunk.middle.trees);
      const [summer, autumn] = [all(seasonTrees(chunk, 'summer')), all(seasonTrees(chunk, 'autumn'))];
      expect(autumn.map(({ leaf: _, ...t }) => t)).toEqual(summer);
    }
  });

  it('turns no conifer, bamboo, palm, camphor, hedge or small plant, and of the others the shares it is given', () => {
    SEASON_PLANTS.autumn = {};
    const count = [0, 0, 0, 0, 0, 0];
    for (const chunk of SAMPLE) for (const t of all(seasonTrees(chunk, 'autumn'))) {
      if (t.kind === 'cedar' || t.kind === 'bamboo' || t.pine || t.verge || t.crop || t.hedge || t.card === 'palm' || t.card === 'bough' || t.card === 'boughShade') expect(t.leaf ?? 0, nameOf(t)).toBe(0);
      else if (!chunk.middle.hillTrees.some((h) => h.x === t.x && h.lateral === t.lateral)) count[t.leaf ?? 0]!++;
    }
    const total = count.reduce((a, b) => a + b);
    SEASON_LEAVES.autumn.woods.forEach((share, i) => expect(Math.abs(count[i + 1]! / total - share), `${i + 1}`).toBeLessThan(0.12));
    expect(count[BLOSSOM]).toBe(0);
  });

  it('turns nothing where no stand has a leaf, and a wood by the line in stands a window shows several of', () => {
    for (let x = 0; x < 2000; x += 7) {
      expect(woodLeaf(7, x, 20, 'summer')).toBe(0);
      // No green of summer's is left in a winter's wood (#368).
      expect(woodLeaf(7, x, 20, 'winter')).toBeGreaterThan(0);
    }
    const leaves = [10, 20, 30, 40].flatMap((lateral) => Array.from({ length: 4000 }, (_, i) => woodLeaf(7, 4 * i, lateral, 'autumn')));
    expect(leaves).toContain(EVERGREEN);
    // Thirty metres of it have a few leaves, and next to most trees stands one in the same.
    const windows = Array.from({ length: 500 }, (_, i) => new Set(leaves.slice(8 * i, 8 * i + 8)).size);
    // (With stands as large as a hill's 0.58 of them would, and 2.5 leaves; with no strays 0.65, and 2.45.)
    expect(windows.reduce((a, b) => a + b) / windows.length).toBeGreaterThan(2.7);
    const alike = leaves.filter((leaf, i) => leaf === leaves[i + 1]).length / leaves.length;
    expect(alike).toBeGreaterThan(0.42);
    expect(alike).toBeLessThan(0.53);
  });

  it('turns a tunnel hill’s trees by their place on it, whichever chunk they are in, as its slope is', () => {
    SEASON_PLANTS.autumn = {};
    const hills = new Map<string, Set<number>>();
    for (const chunk of SAMPLE) for (const t of seasonTrees(chunk, 'autumn').hillTrees) {
      const on = chunk.middle.tunnelHills.filter(({ x0, x1 }) => t.x > x0 - TUNNEL_HILL_REACH && t.x < x1 + TUNNEL_HILL_REACH);
      const hill = on[0]!;
      if (on.length !== 1) continue;
      // Where its tunnel begins on the line: the slope's own 0 (tunnelLayers.ts, vOnHill).
      const from = chunk.start + hill.x0;
      const key = `${chunk.seed} ${hill.id} ${from.toFixed(3)}`;
      hills.set(key, (hills.get(key) ?? new Set()).add(chunk.index));
      if (t.kind === 'broadleaf' || t.kind === 'bush') expect(t.leaf ?? 0).toBe(leafStand(LEAF_STANDS.near * (chunk.start + t.x - from), LEAF_STANDS.near * ((t.ground ?? 0) + t.height / 2), 0, SEASON_LEAVES.autumn.hills));
    }
    expect([...hills.values()].some((chunks) => chunks.size > 1)).toBe(true);
  });

  it('leaves out what a season has not and adds what it has, the same each time it is asked', () => {
    trial();
    const chunk = SAMPLE.find((c) => c.middle.yardPlants.some((t) => t.crop === 'corn') && c.near.vergePlants.length + c.near.wayside.length > 0)!;
    const standing = seasonTrees(chunk, 'autumn');
    expect(all(standing).filter((t) => TRIAL.out!.has(nameOf(t)))).toEqual(TRIAL.more!(chunk).map((t) => ({ ...t, leaf: 3 })));
    expect(all(standing).length).toBeLessThan(all(seasonTrees(chunk, 'summer')).length);
    expect(seasonTrees(chunk, 'autumn')).toBe(standing);
    seasonTrees(chunk, 'spring');
    expect(seasonTrees(chunk, 'autumn')).toEqual(standing);
  });
});

describe('autumn (#366)', () => {
  const LINE = [7, 11, 2024].flatMap((seed) => Array.from({ length: 100 }, (_, i) => generateChunk(seed, i)));

  it('has no summer plant standing anywhere on 20 km of three lines: what has such a name is autumn’s own', () => {
    // The flowers and crops of midsummer: gone, or their boxes painted over (autumnPictures.ts).
    const summers = ['himawari', 'corn', 'cucumber', 'tomato', 'glory', 'kudzu', 'hydrangea', 'ajisai', 'daylilies', 'dayflowers'] as const;
    const painted = SEASON_PICTURES.autumn;
    const here = new Set(LINE.flatMap((chunk) => all(seasonTrees(chunk, 'autumn')).map(nameOf)));
    for (const name of summers) if (here.has(name)) expect(painted[name], name).toBeDefined();
    expect(summers.filter((name) => here.has(name))).toEqual(['tomato', 'kudzu', 'hydrangea', 'ajisai', 'daylilies', 'dayflowers']);
    // A plant's picture is its own in all its boxes, or summer's flowers would be left in some.
    for (const name of summers) expect(painted[name]?.variants, name).toBeUndefined();
    // And the rack's is the kudzu's box: none of those that grew on banks and verges is left in it.
    for (const chunk of LINE) {
      const { vergePlants, wayside, bankPlants } = seasonTrees(chunk, 'autumn');
      expect([...vergePlants, ...wayside, ...bankPlants].filter((t) => t.verge === 'kudzu')).toEqual([]);
      // Silver grass stands where it grew, one for one.
      const grew = [...chunk.near.vergePlants, ...chunk.near.wayside, ...chunk.middle.bankPlants].filter((t) => t.verge === 'kudzu');
      const silver = new Set([...vergePlants, ...wayside, ...bankPlants].filter((t) => t.verge === 'susuki').map((t) => `${t.x} ${t.lateral}`));
      for (const t of grew) expect(silver.has(`${t.x} ${t.lateral}`)).toBe(true);
    }
  });

  it('leaves what is green all the year green: cedars, bamboo and the camphors by the platforms', () => {
    const seen = new Map<string, Set<number | undefined>>();
    for (const chunk of LINE) for (const t of all(seasonTrees(chunk, 'autumn'))) {
      const name = nameOf(t);
      if (['cedar', 'bamboo', 'cane', 'caneWall', 'bough', 'boughShade'].includes(name)) seen.set(name, (seen.get(name) ?? new Set()).add(t.leaf));
    }
    expect([...seen.keys()].sort()).toEqual(['bamboo', 'bough', 'boughShade', 'cane', 'caneWall', 'cedar']);
    for (const [name, leaves] of seen) expect([...leaves], name).toEqual([EVERGREEN]);
  });

  it('keeps every slot within 80% of its pools, racks and lilies and all', () => {
    const shown = treePictures(PRESETS.high.trees);
    for (const chunk of LINE) {
      // (The wayside's are drawn from a pool of their own, by its density and not by count.)
      const stands = all({ ...seasonTrees(chunk, 'autumn'), wayside: [] });
      const crowns = stands.filter((t) => pickTree(t, chunk.seed, chunk.start, shown, newPick(), 'autumn').stem >= 0).length;
      expect(stands.length, `${chunk.seed} ${chunk.index}`).toBeLessThanOrEqual(MAX_TREE_CARDS.flat * 0.8);
      expect(crowns, `${chunk.seed} ${chunk.index}`).toBeLessThanOrEqual(MAX_TREE_CARDS.crowns * 0.8);
    }
  });

  it('has persimmons in fruit in the farmyards and orchards, and here and there among the gardens’ trees, and nowhere else', () => {
    let gardens = 0;
    let inFruit = 0;
    for (const chunk of LINE) for (const t of all(seasonTrees(chunk, 'autumn'))) {
      if (nameOf(t) === 'fruit') expect(t.leaf).toBe(BLOSSOM);
      else if (t.leaf === BLOSSOM) {
        expect(chunk.middle.houses.length).toBeGreaterThan(0);
        inFruit++;
      }
      if (t.kind === 'broadleaf' && !t.card && chunk.middle.houses.length > 0) gardens++;
    }
    expect(inFruit).toBeGreaterThan(40);
    expect(inFruit / gardens).toBeLessThan(0.5);
  });
});

describe('the pictures of what stands in a season (#361)', () => {
  const set = treePictures(PRESETS.high.trees);
  layOut(set, 2048);

  it('are found for every tree, and for every plant left out too', () => {
    trial();
    for (const season of SEASONS) for (const chunk of SAMPLE) for (const list of [all(seasonTrees(chunk, season)), all(seasonTrees(chunk, 'summer'))]) for (const t of list) {
      const pick = pickTree(t, chunk.seed, chunk.start, set, newPick(), season);
      expect(set[pick.leaves]!.part === 'fore' || pick.stem === -1).toBe(true);
    }
  });

  it('are summer’s own choice, tree by tree, where a season keeps nothing', () => {
    SEASON_PLANTS.winter = {};
    for (const chunk of SAMPLE.slice(0, 20)) for (const t of all(seasonTrees(chunk, 'summer'))) {
      const [a, b] = [pickTree(t, chunk.seed, chunk.start, set, newPick()), pickTree(t, chunk.seed, chunk.start, set, newPick(), 'winter')];
      expect({ ...b, season: 'summer' }).toEqual(a);
    }
  });

  it('are kept for the trees in blossom, which draw no other, and no other draws them', () => {
    trial();
    let blossoming = 0;
    for (const chunk of SAMPLE) for (const t of all(seasonTrees(chunk, 'autumn'))) {
      const { style, variant } = set[pickTree(t, chunk.seed, chunk.start, set, newPick(), 'autumn').leaves]!;
      const kept = TRIAL.kept![style];
      if (t.leaf === BLOSSOM) {
        blossoming++;
        expect(variant).toBe(kept);
      } else expect(kept === undefined || variant !== kept, `${style} ${variant}`).toBe(true);
    }
    expect(blossoming).toBeGreaterThan(20);
  });

  it('are asked for only where the season draws them, and painted only then', () => {
    trial();
    const look = createLook(GOLDEN_HOUR, 'autumn');
    setTreeQuality(look, 'low');
    const painter = treePainter(look);
    const drawn = painter.pictures.map((p) => isDrawn(p, 'autumn'));
    // Their own pictures, and one of another style's: an aubergine's is no corn's.
    expect(painter.pictures.filter((_, i) => !drawn[i]).map((p) => p.style).filter((s, i, a) => a.indexOf(s) === i).sort()).toEqual(['ajisai', 'corn', 'hydrangea'] satisfies TreeStyle[]);
    painter.pictures.forEach((_, i) => expect(painter.isPainted(i)).toBe(!drawn[i]));
    for (const chunk of SAMPLE) pictureNeeds([chunk], chunk.start - 500, painter, null, new Float64Array(painter.pictures.length), 'autumn').forEach((need, i) => drawn[i] || expect(need).toBe(Infinity));
  });

  it('are all to paint again after a turn, over an atlas cleared whole', () => {
    trial();
    const look = createLook(GOLDEN_HOUR);
    setTreeQuality(look, 'low');
    const painter = treePainter(look);
    // As if all had been painted: there is no GPU here to do it.
    const inside = painter as unknown as { painted: boolean[]; cleared: boolean };
    inside.painted.fill(true);
    inside.cleared = true;
    painter.turn('autumn', (p) => isDrawn(p, 'autumn'));
    expect(painter.pictures.map((_, i) => painter.isPainted(i))).toEqual(painter.pictures.map((p) => !isDrawn(p, 'autumn')));
    expect(inside.cleared).toBe(false);
  });

  it('behind a tunnel’s wall are painted one a frame, those in view at its end first, and at once where they are in sight (#370)', () => {
    trial();
    const look = createLook(GOLDEN_HOUR);
    setTreeQuality(look, 'low');
    const painter = treePainter(look);
    const layer = forestLayer.setup({ look, textures: { maps: { layers: new DataArrayTexture() }, waves: new Texture(), grass: new Texture() } } as unknown as LayerContext);
    const chunks = [6, 7, 13, 14].map((i) => generateChunk(7, i));
    for (const chunk of chunks) layer.create().build(chunk);
    const asked: number[][] = [];
    // There is no GPU here to paint with: what it is asked for counts as painted.
    const inside = painter as unknown as { painted: boolean[]; left: number };
    Object.defineProperty(painter, 'unpainted', { get: () => inside.left });
    painter.paint = (which) => {
      const fresh = which.filter((i) => !painter.isPainted(i));
      asked.push(fresh);
      for (const i of fresh) inside.painted[i] = true;
      inside.left -= fresh.length;
    };
    const frame = (distance: number): void => layer.update!({ distance, time: 0 });
    frame(1200);
    const inView = (at: number): number[] => {
      const needs = pictureNeeds(chunks, at, painter, null, new Float64Array(painter.pictures.length), 'autumn');
      return painter.pictures.flatMap((p, i) => (needs[i] === 0 || p.style === 'canopy' || p.style === 'hydrangea') && isDrawn(p, 'autumn') ? [i] : []);
    };
    asked.length = 0;
    const exit = chunks[2]!.start;
    const wanted = inView(exit);
    // Not what is about the train in the dark.
    expect(inView(1260).some((i) => !wanted.includes(i))).toBe(true);
    expect(wanted.length).toBeGreaterThan(15);
    painter.seenFrom = Infinity;
    applySeason(look, 'autumn');
    layer.renew!();
    frame(1250);
    expect(asked.flat()).toEqual([]);
    painter.seenFrom = exit;
    for (let i = 0; i < 10; i++) frame(1260 + i);
    expect(asked.filter((a) => a.length > 0).map((a) => a.length)).toEqual(new Array(10).fill(1));
    expect(asked.flat().every((i) => wanted.includes(i))).toBe(true);
    // Short of time: the rest of them in the frame they are in sight again.
    painter.seenFrom = null;
    asked.length = 0;
    frame(exit);
    expect(wanted.every((i) => painter.isPainted(i))).toBe(true);
    expect(asked[0]!.length).toBeGreaterThan(5);
    layer.dispose();
  });

  it('have their paints by the names of the small plants', () => {
    for (const season of SEASONS) for (const name of Object.keys(SEASON_COLOURS[season].plants ?? {})) expect(PLANTS, `${season}: ${name}`).toContain(name);
    // The hydrangeas' blue and rose have a shade of each in the rain besides.
    for (const season of SEASONS) if (SEASON_COLOURS[season].plants?.hydrangea) expect(SEASON_COLOURS[season].rainBlooms, season).toBeDefined();
  });
});

describe('the slots from season to season (#361)', () => {
  const textures = { maps: { layers: new DataArrayTexture() }, waves: new Texture(), grass: new Texture() };
  const chunks = [6, 7, 9, 37].map((i) => generateChunk(7, i));
  const farChunk = (index: number): FarChunk => {
    const ridges = Array.from({ length: FAR_CHUNK_SPAN }, (_, i) => generateChunkRidges(7, index * FAR_CHUNK_SPAN + i));
    return { seed: 7, index, start: ridges[0]!.start, length: FAR_CHUNK_SPAN * CHUNK_LENGTH, chunks: ridges };
  };
  const far = farChunk(0);

  /** A world's trees and ridges, as World has them, and what their buffers hold that is drawn. */
  function world(look: Look) {
    const context = { look, textures } as unknown as LayerContext;
    const [trees, ridges] = [forestLayer.setup(context), ridgeCrownLayer.setup(context)];
    const slots = chunks.map((chunk) => ({ chunk, layer: trees.create() }));
    const crowns = ridges.create();
    for (const { chunk, layer } of slots) layer.build(chunk);
    crowns.build(far);
    const meshes = (): InstancedMesh[] => [...slots.flatMap(({ layer }) => layer.object.children), crowns.object].filter((o) => 'isInstancedMesh' in o) as InstancedMesh[];
    return {
      put(season: Season): void {
        applySeason(look, season);
        trees.renew!();
        ridges.renew?.();
        for (const { chunk, layer } of slots) layer.renew!(chunk);
        crowns.renew!(far);
      },
      holds: () => meshes().map((m) => ({ name: m.name, count: m.count, visible: m.visible, sphere: m.boundingSphere, cards: [...m.instanceMatrix.array.slice(0, m.count * 16)] })),
      buffers: (): (BufferAttribute | object)[] => meshes().flatMap((m) => [m.instanceMatrix as BufferAttribute, m.geometry, m.material as object]),
    };
  }

  it.each<QualityPreset>(['low', 'high'])('are as they were in summer again, on %s, and the same buffers, atlas and boxes throughout', (preset) => {
    trial();
    const look = createLook(GOLDEN_HOUR);
    setTreeQuality(look, preset);
    const painter = treePainter(look);
    const made = world(look);
    const [summer, buffers, atlas, boxes] = [made.holds(), made.buffers(), painter.texture.value, JSON.stringify(painter.pictures)];
    for (const season of ['autumn', 'winter', 'spring'] as const) {
      made.put(season);
      expect(made.holds().some((m, i) => m.cards.some((v, j) => v !== summer[i]!.cards[j])), season).toBe(true);
      for (const m of made.holds()) expect(m.count).toBeLessThan(MAX_TREE_CARDS.flat * 1.5);
      made.put('summer');
      expect(made.holds()).toEqual(summer);
    }
    expect(made.buffers().every((b, i) => b === buffers[i])).toBe(true);
    expect(painter.texture.value).toBe(atlas);
    expect(JSON.stringify(painter.pictures)).toBe(boxes);
  });

  it('hold each tree’s leaves with its outline, and the pictures of that season', () => {
    trial();
    const look = createLook(GOLDEN_HOUR);
    setTreeQuality(look, 'low');
    const painter = treePainter(look);
    const made = world(look);
    made.put('autumn');
    const { width, height } = painter.size;
    const shown = [0, 0, 0, 0, 0, 0];
    for (const { name, cards } of made.holds()) for (let o = 0; name !== 'trees-ridge' && name !== 'falling' && o < cards.length; o += 16) {
      const leaf = Math.round((cards[o + 11]! % 1) / LEAF_SHARE);
      const p = painter.pictures.find((q) => Math.abs(q.x - width * cards[o + 12]!) < 2 && Math.abs(q.y - height * cards[o + 13]!) < 2)!;
      expect(Object.keys(OUTLINES)[Math.floor(cards[o + 11]!)]).toBe(outlineOf(p, 'autumn'));
      if (TRIAL.kept![p.style] !== undefined) expect(p.variant === TRIAL.kept![p.style], `${p.style} ${p.variant}`).toBe(leaf === BLOSSOM);
      shown[leaf]!++;
    }
    for (const n of shown) expect(n).toBeGreaterThan(0);
  });

  it('have no bush in flower by a far village where there are no hydrangeas', () => {
    trial();
    const look = createLook(GOLDEN_HOUR);
    setTreeQuality(look, 'low');
    const crowns = ridgeCrownLayer.setup({ look, textures } as unknown as LayerContext).create();
    const inFlower = (season: Season): number => {
      treePainter(look).turn(season, () => true);
      let n = 0;
      for (let i = 0; i < 12; i++) {
        crowns.build(farChunk(i));
        const { count, instanceMatrix } = crowns.object as InstancedMesh;
        for (let k = 0; k < count; k++) if (instanceMatrix.array[16 * k + 7]! < 0) n++;
      }
      return n;
    };
    expect(inFlower('summer')).toBeGreaterThan(0);
    expect(inFlower('autumn')).toBe(0);
  });

  it('turn a far village’s trees in the near ones’ greens, and its dark ones with the cedars; those in the ridges’ greens keep a slope there', () => {
    trial();
    const look = createLook(GOLDEN_HOUR);
    setTreeQuality(look, 'low');
    const crowns = ridgeCrownLayer.setup({ look, textures } as unknown as LayerContext).create();
    /** What the cards of each greens hold for their leaves: near, dark, and a ridge's. */
    const held = (season: Season): number[][] => {
      treePainter(look).turn(season, () => true);
      const all: number[][] = [[], [], []];
      for (let i = 0; i < 12; i++) {
        crowns.build(farChunk(i));
        const { count, instanceMatrix: { array } } = crowns.object as InstancedMesh;
        for (let k = 0; k < count; k++) if (array[16 * k + 7]! >= 0) all[Math.min(array[16 * k + 7]!, 2)]!.push(array[16 * k + 11]!);
      }
      return all;
    };
    const [summer, autumn] = [held('summer'), held('autumn')];
    expect(autumn[0]!.length).toBeGreaterThan(0);
    expect(autumn[0]!.every((leaf) => leaf > 0)).toBe(true);
    expect(summer[0]!.every((leaf) => leaf === 0)).toBe(true);
    expect(autumn[1]!.length).toBeGreaterThan(0);
    expect(new Set(autumn[1])).toEqual(new Set([0]));
    SEASON_PLANTS.autumn = { ...TRIAL, leaves: { cedar: EVERGREEN } };
    expect(new Set(held('autumn')[1])).toEqual(new Set([EVERGREEN * LEAF_SHARE]));
    expect(held('summer')).toEqual(summer);
    expect(autumn[2]).toEqual(summer[2]);
  });

  it('show by their leaves in winter which picture is theirs: a conifer’s where that is an evergreen’s, a bare wood’s elsewhere (#369)', () => {
    const look = createLook(GOLDEN_HOUR);
    setTreeQuality(look, 'low');
    const painter = treePainter(look);
    const crowns = ridgeCrownLayer.setup({ look, textures } as unknown as LayerContext).create();
    painter.turn('winter', () => true);
    const tops = painter.pictures.filter((p) => p.style === 'canopy');
    const shown = [0, 0];
    for (let i = 0; i < 12; i++) {
      crowns.build(farChunk(i));
      const { count, instanceMatrix: { array } } = crowns.object as InstancedMesh;
      for (let k = 0; k < count; k++) {
        const a = array.slice(16 * k, 16 * k + 16);
        const of = tops.findIndex((p) => Math.abs(p.x / painter.size.width - a[12]!) < 1e-6 && Math.abs(p.w / painter.size.width - a[14]!) < 1e-6 && a[13]! > p.y / painter.size.height - 1e-6 && a[13]! < (p.y + p.h) / painter.size.height);
        // A ridge's own as the shader works it out (treeCards.ts), the village's by what they hold.
        const leaf = a[7]! >= 2 ? leafStand(a[0]!, a[1]! + 0.5 * a[5]!, -a[2]!, SEASON_LEAVES.winter.hills) : Math.round(a[11]! / LEAF_SHARE);
        expect(of === EVERGREEN_TOPS, `${i} ${k}`).toBe(leaf === EVERGREEN);
        shown[of === EVERGREEN_TOPS ? 1 : 0]!++;
      }
    }
    expect(Math.min(...shown)).toBeGreaterThan(50);
  });

  it('hold in a season what a world made in it holds', () => {
    trial();
    const [turned, made] = [createLook(GOLDEN_HOUR), createLook(GOLDEN_HOUR, 'autumn')];
    for (const look of [turned, made]) setTreeQuality(look, 'low');
    const a = world(turned);
    a.put('autumn');
    expect(a.holds()).toEqual(world(made).holds());
  });
});

describe('what the snow covers (#368)', () => {
  it('stands out of no field or verge, but the dry susuki and what keeps its leaves, darker than in summer', () => {
    const left = new Set<string>();
    let pines = 0;
    for (const chunk of SAMPLE) {
      for (const t of all(seasonTrees(chunk, 'winter'))) {
        const name = nameOf(t);
        expect(SEASON_PLANTS.winter.out?.has(name as never) ?? false, name).toBe(false);
        if (t.verge) left.add(name);
        if (t.pine || t.kind === 'cedar') {
          pines++;
          expect(t.leaf, name).toBe(EVERGREEN);
        }
      }
    }
    expect(pines).toBeGreaterThan(50);
    expect([...left]).toEqual(['susuki']);
  });

  it('has no green broadleaf standing over 20 km of three lines: bare ones, and cedars where a hill’s leaves are an evergreen’s (#369)', () => {
    let [bare, cedars] = [0, 0];
    for (const seed of [7, 11, 2024]) for (let i = 0; i < 100; i++) {
      const chunk = generateChunk(seed, i);
      const was = new Set([...chunk.middle.hillTrees].filter((t) => t.kind === 'broadleaf').map((t) => `${t.x} ${t.lateral}`));
      for (const t of all(seasonTrees(chunk, 'winter'))) {
        if (t.kind === 'cedar' && was.has(`${t.x} ${t.lateral}`)) cedars++;
        if ((t.kind !== 'broadleaf' && t.kind !== 'bush') || t.verge || t.crop || t.hedge || t.card === 'palm' || t.card === 'bough' || t.card === 'boughShade') continue;
        bare++;
        expect([1, 2, 3], nameOf(t)).toContain(t.leaf);
      }
    }
    expect(bare).toBeGreaterThan(5000);
    expect(cedars).toBeGreaterThan(20);
  });
});
