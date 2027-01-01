import { Color, type Vector4 } from 'three';
import { describe, expect, it } from 'vitest';
import { LEAF_STANDS, MAX_TREE_CARDS, SEASON_FIELDS, SPRING_BLOSSOM } from '../../config';
import { hueOf } from '../../testing/color';
import { generateChunk } from '../../world/generate';
import { DUSK, GOLDEN_HOUR, NIGHT, type Palette, RAINY_DAY, RAINY_DUSK, RAINY_GOLDEN, RAINY_NIGHT, SUMMER_DAY } from '../../palette';
import { type DayHours, seasonHours } from '../hours';
import { PRESETS } from '../quality';
import { applySeason } from '../seasonLook';
import { applyPalette, createLook } from '../toon';
import { BLOSSOM, LEAF_GLSL } from './leafStands';
import { nameOf, seasonTrees, type SeasonTree } from './seasonPlants';
import { isCherry, leveeFlowers, petalFall } from './springPlants';
import { pickTree, type TreePick, treePictures } from './treeCards';

// Spring (#367): the cherries, where they stand and in what light, the rape and the petals.

const HOURS: DayHours = { day: { clear: SUMMER_DAY, rainy: RAINY_DAY }, golden: { clear: GOLDEN_HOUR, rainy: RAINY_GOLDEN }, dusk: { clear: DUSK, rainy: RAINY_DUSK }, night: { clear: NIGHT, rainy: RAINY_NIGHT } };
const SEEDS = [7, 11, 23, 42, 101];
const SAMPLE = SEEDS.slice(0, 3).flatMap((seed) => Array.from({ length: 60 }, (_, k) => generateChunk(seed, k)));
const trees = (list: readonly SeasonTree[]): SeasonTree[] => list.filter((t) => !t.shadowOnly && !t.under && t.card !== 'bough' && t.card !== 'boughShade');

describe('spring’s cherries (#367)', () => {
  it('pass within 60 m of the window in any 10 km, and are the fewer of the trees', () => {
    for (const seed of SEEDS) {
      let last = 0;
      let all = 0;
      let cherries = 0;
      for (let k = 0; k < 200; k++) {
        const chunk = generateChunk(seed, k);
        const { trees: land, stationTrees } = seasonTrees(chunk, 'spring');
        for (const t of trees([...land, ...stationTrees])) {
          all++;
          if (t.leaf !== BLOSSOM) continue;
          cherries++;
          const at = chunk.start + t.x;
          // From the seat: the window is 2.5 m nearer at most.
          if (t.lateral > 57) continue;
          expect(at - last, `${seed} before ${at}`).toBeLessThan(10_000);
          last = Math.max(last, at);
        }
      }
      expect(200 * 200 - last, `${seed}`).toBeLessThan(10_000);
      expect(cherries / all, `${seed}`).toBeGreaterThan(0.05);
      expect(cherries / all, `${seed}`).toBeLessThan(0.35);
    }
  });

  it('bloom by the lot and by the orchard: all that stand on one, or none', () => {
    let lots = 0;
    for (const chunk of SAMPLE) for (const p of chunk.middle.parcels) {
      if (p.kind === 'forest' || p.kind === 'grove') continue;
      const own = chunk.middle.trees.filter((t) => (t.fruit === true) === (p.kind === 'orchard') && (t.fruit || t.kind === 'broadleaf') && !t.card && !t.under && t.x > p.x0 && t.x < p.x1 && t.lateral > p.lateral0 && t.lateral < p.lateral1);
      if (own.length < 3) continue;
      lots++;
      expect(new Set(own.map((t) => isCherry(t, chunk))).size, `${chunk.seed} ${chunk.index} ${p.kind}`).toBe(1);
    }
    expect(lots).toBeGreaterThan(20);
  });

  it('are pink in every hour, clear or closed, in the light and out of it', () => {
    // leafTurned of the GLSL, for a tree in blossom.
    for (const term of ['mix(turn.rgb * turn.rgb, mix(turn.rgb, vec3(1.0), 0.3 * min(1.6 * dot(light, LUMA), 1.0) - 0.6 * uOvercast), smoothstep(0.12, 0.7,', '(leaf == 4 ? 0.25 : 1.0)', 'turn.w * (leaf == 4 ? 1.0', 'min(0.97 / max(max(paint.r, paint.g), max(paint.b, 1e-4)), 1.0)']) expect(LEAF_GLSL).toContain(term);
    const look = createLook(GOLDEN_HOUR);
    applySeason(look, 'spring');
    const luma = (c: readonly number[]): number => 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
    const hours = seasonHours(HOURS, 'spring');
    for (const [name, skies] of Object.entries(hours)) for (const [sky, palette] of Object.entries(skies) as [string, Palette][]) {
      applyPalette(look, palette);
      const u = look.uniforms;
      const light = (u.uSunColor.value as Color).clone().add(u.uAmbient.value as Color).toArray();
      const level = luma(light);
      const turn = (u.uLeafTurn.value as Vector4[])[BLOSSOM - 1]!;
      const own = [turn.x, turn.y, turn.z];
      (u.uWoodGreens.value as Color[]).slice(0, 5).concat((u.uTreeGreens.value as Color[]).slice(0, 5)).forEach((green, i) => {
        const g = luma(green.toArray());
        const t = Math.min(Math.max((g / level - 0.12) / 0.58, 0), 1);
        const lit = t * t * (3 - 2 * t);
        const pale = 0.3 * Math.min(1.6 * level, 1) - 0.6 * (u.uOvercast.value as number);
        const petal = own.map((c) => c * c + (c + (1 - c) * pale - c * c) * lit);
        const paint = petal.map((c, k) => c * (level + (light[k]! - level) * LEAF_STANDS.light * 0.25));
        const bright = (LEAF_STANDS.petals * (g + (Math.sqrt(g * LEAF_STANDS.level * level) - g) * LEAF_STANDS.lifted) * Math.sqrt(luma(petal) / LEAF_STANDS.level)) / luma(paint);
        const most = Math.min(0.97 / Math.max(...paint.map((c) => c * bright)), 1);
        const seen = new Color(...(paint.map((c) => c * bright * most) as [number, number, number])).convertLinearToSRGB().toArray();
        const what = `${name} ${sky}, green ${i}: ${seen.map((c) => Math.round(255 * c))}`;
        // Of its own pink, between rose and the evening's: never lilac, orange or grey.
        const hue = hueOf({ r: seen[0]!, g: seen[1]!, b: seen[2]! });
        expect(hue > 325 || hue < 35, `${what}, hue ${hue}`).toBe(true);
        expect(Math.max(...seen) - Math.min(...seen), what).toBeGreaterThan(0.06 * Math.max(...seen));
        expect(seen[1]!, what).toBeLessThan(seen[0]!);
      });
    }
  });

  it('alone have petals about them, and only near the line', () => {
    let petals = 0;
    for (const chunk of SAMPLE) {
      const own = [...chunk.middle.trees, ...chunk.middle.stationTrees].filter((t) => isCherry(t, chunk));
      for (const p of petalFall(chunk)) {
        petals++;
        expect(p.lateral).toBeLessThanOrEqual(SPRING_BLOSSOM.petals.toM);
        expect(own.some((t) => Math.abs(t.x - p.x) <= t.crown && Math.abs(t.lateral - p.lateral) <= t.crown)).toBe(true);
      }
    }
    expect(petals).toBeGreaterThan(100);
  });
});

describe('spring’s fields and verge (#367)', () => {
  it('have every paddy under water, with seedlings in some', () => {
    const { wet, ripe, kept, crops } = SEASON_FIELDS.spring;
    expect([wet, ripe, crops]).toEqual([1, 0, 0]);
    expect(kept).toBeGreaterThan(0);
    expect(kept).toBeLessThan(0.15);
  });

  it('have rape and milk vetch along the levees, in drifts, never on a road or a ditch', () => {
    let drifts = 0;
    let bare = 0;
    for (const chunk of SAMPLE) {
      const plants = leveeFlowers(chunk);
      if (plants.length) drifts++;
      else bare++;
      expect(leveeFlowers(chunk)).toEqual(plants);
      const { roads, ditches, parcels } = chunk.middle;
      for (const t of plants) {
        expect(parcels.some((p) => t.x - t.crown >= p.x0 - 1e-6 && t.x + t.crown <= p.x1 + 1e-6 && t.lateral >= p.lateral0 && t.lateral <= p.lateral1)).toBe(true);
        expect([...roads, ...ditches].some((b) => t.x + t.crown > b.x0 + 1e-3 && t.x - t.crown < b.x1 - 1e-3 && t.lateral > b.lateral0 && t.lateral < b.lateral1)).toBe(false);
      }
    }
    expect(drifts).toBeGreaterThan(30);
    expect(bare).toBeGreaterThan(3);
  });

  it('have none of summer’s crops and keep to 80% of the cards', () => {
    const pictures = treePictures(PRESETS.high.trees);
    const pick: TreePick = { leaves: 0, stem: -1, tone: 0, mirrored: false, leaf: 0, season: 'spring' };
    for (const chunk of SAMPLE) {
      const s = seasonTrees(chunk, 'spring');
      for (const t of s.yardPlants) expect(['corn', 'cucumber', 'tomato', 'aubergine', 'taro', 'glory']).not.toContain(nameOf(t));
      const middle = [...s.trees, ...s.stationTrees, ...s.pines, ...s.yardPlants, ...s.fieldPlants, ...s.bankPlants, ...s.hillTrees];
      expect(middle.length, `${chunk.seed} ${chunk.index}`).toBeLessThanOrEqual(MAX_TREE_CARDS.flat * 0.8);
      expect(middle.filter((t) => pickTree(t, chunk.seed, chunk.start, pictures, pick, 'spring').stem >= 0).length).toBeLessThanOrEqual(MAX_TREE_CARDS.crowns * 0.8);
    }
  });
});
