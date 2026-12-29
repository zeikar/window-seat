import { describe, expect, it } from 'vitest';
import { BAY, CHUNK_LENGTH, COAST_FEATURE, SHORE_NEAR_M } from '../config';
import { segmentStretches, stretchCore, type BiomeStretch } from './biomes';
import { seaWall, shoreLateral, waterlineOf } from './coast';
import { COAST_FEATURE_KINDS, COAST_PART_SIZE, coastFeaturesIn, generateCoastFeatures, harbourLights, seaFrontAt, type CoastFeature, type CoastFeatureKind, type CoastPart } from './coastFeatures';
import type { Tree } from './forests';
import { generateChunk } from './generate';
import { featuresIn } from './line';

// Each coast's own feature (#198). That they keep out of the gauge is gauge.test.ts's.

const SEEDS = [1, 7, 2024, 31337, 0xdeadbeef];
const SEGMENTS = 40;
const coasts = (seed: number): BiomeStretch[] => Array.from({ length: SEGMENTS }, (_, k) => segmentStretches(seed, k)).flat().filter((s) => s.biome === 'coast');
const FAR = 160_000;

/** Everything of a feature, its places in world metres. */
function parts(seed: number, f: CoastFeature): { parts: CoastPart[]; pines: Tree[] } {
  const out = { parts: [] as CoastPart[], pines: [] as Tree[] };
  for (let i = Math.floor((f.at - f.half - 20) / CHUNK_LENGTH); i * CHUNK_LENGTH < f.at + f.half + 20; i++) {
    const own = generateCoastFeatures(seed, i * CHUNK_LENGTH, CHUNK_LENGTH);
    out.parts.push(...own.coastParts.map((p) => ({ ...p, x: p.x + i * CHUNK_LENGTH })));
    out.pines.push(...own.pines.map((p) => ({ ...p, x: p.x + i * CHUNK_LENGTH })));
  }
  return out;
}

describe('the coasts’ features', () => {

  const found = new Map<CoastFeatureKind, { seed: number; f: CoastFeature }[]>(COAST_FEATURE_KINDS.map((k) => [k, []]));
  for (const seed of SEEDS) for (const f of coastFeaturesIn(seed, 0, FAR)) found.get(f.kind)!.push({ seed, f });

  it('gives every coast one, within its core and clear of what else is on the line, and every kind is met', () => {
    for (const seed of SEEDS) {
      const all = coastFeaturesIn(seed, 0, FAR);
      for (const stretch of coasts(seed)) {
        if (stretch.end > FAR) continue;
        const core = stretchCore(stretch);
        const own = all.filter((f) => f.at >= stretch.start && f.at < stretch.end);
        expect(own, `seed ${seed} at ${stretch.start}`).toHaveLength(1);
        const [{ kind, at, half, side }] = own as [CoastFeature];
        if (kind === 'beach') continue;
        // A bay's harbour stands on the land the shore turns away from, so begins a little behind the core's end (world/bay.ts).
        const behind = kind === 'bay' ? -BAY.harbourM[0] : 0;
        expect(at - half).toBeGreaterThanOrEqual(core.start - (side > 0 ? behind : 0) - 1e-6);
        expect(at + half).toBeLessThanOrEqual(core.end + (side < 0 ? behind : 0) + 1e-6);
        const near = featuresIn(seed, at - half - COAST_FEATURE.keepM + 0.01, at + half + COAST_FEATURE.keepM - 0.01);
        // A road that crosses the line at a bay ends in the lane before the sea wall, and all the bay has is out beyond that.
        if (kind === 'bay') {
          expect(near.filter((l) => l.kind !== 'crossing')).toEqual([]);
          const { lateral1 } = seaWall(SHORE_NEAR_M, { front: 1, bay: 1 })!;
          for (const p of parts(seed, own[0]!).parts) expect(p.lateral - Math.max(...COAST_PART_SIZE[p.kind].slice(0, 2)) * p.scale, p.kind).toBeGreaterThan(lateral1);
        } else expect(near).toEqual([]);
      }
    }
    for (const [kind, of] of found) expect(of.length, kind).toBeGreaterThanOrEqual(4);
    // The first coast of the reference seed is the plain beach, which the reference views show.
    expect(coastFeaturesIn(7, 0, 5000).map((f) => f.kind)).toEqual(['beach']);
  });

  it('deals a bay to every rider early, and never two running (#301)', () => {
    let early = 0;
    let coastsMet = 0;
    let bays = 0;
    const looks = [0, 0, 0];
    const seeds = 60;
    for (let seed = 1; seed <= seeds; seed++) {
      const all = coastFeaturesIn(seed, 0, 120_000);
      const kinds = all.map((f) => f.kind);
      // Nor is one laid out as the last one was.
      const of = all.filter((f) => f.kind === 'bay').map((f) => f.look);
      of.forEach((look, i) => {
        looks[look]!++;
        expect(look, `seed ${seed}`).not.toBe(of[i - 1]);
      });
      if (kinds.slice(0, 3).includes('bay')) early++;
      coastsMet += kinds.length;
      bays += kinds.filter((k) => k === 'bay').length;
      for (let i = 1; i < kinds.length; i++) expect(kinds[i] === 'bay' && kinds[i - 1] === 'bay', `seed ${seed}`).toBe(false);
    }
    expect(early / seeds).toBeGreaterThan(0.7);
    for (const n of looks) expect(n / bays).toBeGreaterThan(0.2);
    // The others keep most of the line.
    expect(bays / coastsMet).toBeLessThan(0.4);
  });

  it('has a sea front along every bay and harbour and some breakwaters, whole over the core and to where its lane ends, and an open beach at the rest (#301)', () => {
    for (const [kind, of] of found) {
      const fronts = of.map(({ seed, f }) => seaFrontAt(seed, (f.core[0] + f.core[1]) / 2));
      if (kind === 'bay') for (const f of fronts) expect(f).toEqual({ front: 1, bay: 1 });
      else if (kind === 'harbour') for (const f of fronts) expect(f).toEqual({ front: 1, bay: 0 });
      else if (kind !== 'breakwater') for (const f of fronts) expect(f).toEqual({ front: 0, bay: 0 });
      for (const { seed, f } of of) {
        // Its water comes to the foot of the wall without a jump.
        let before = seaFrontAt(seed, f.core[0] - 80);
        for (let d = f.core[0] - 80; d <= f.core[1] + 80; d += 1) {
          const now = seaFrontAt(seed, d);
          expect(Math.abs(now.bay - before.bay)).toBeLessThan(0.12);
          before = now;
        }
      }
    }
  });

  it('puts each together from its own parts, all of them within it, each in one chunk', () => {
    const all = (kind: CoastFeatureKind): { parts: CoastPart[]; pines: Tree[] }[] =>
      found.get(kind)!.map(({ seed, f }) => {
        const own = parts(seed, f);
        for (const p of [...own.parts, ...own.pines]) expect(Math.abs(p.x - f.at), `${kind} seed ${seed}`).toBeLessThanOrEqual(f.half + 6);
        return own;
      });
    const count = (own: { parts: CoastPart[] }, ...kinds: string[]): number => own.parts.filter((p) => kinds.includes(p.kind)).length;
    for (const own of all('beach')) expect(own.parts.length + own.pines.length).toBe(0);
    for (const own of all('harbour')) {
      expect(count(own, 'net-shed')).toBe(1);
      expect(count(own, 'net-rack')).toBe(1);
      expect(count(own, 'light-red', 'light-white')).toBe(1);
      expect(count(own, 'mole')).toBeGreaterThan(0);
      expect([2, 3]).toContain(count(own, 'boat', 'boat-blue'));
      expect(count(own, 'trawler')).toBe(1);
      expect(count(own, 'house-c', 'harbour-shed')).toBe(1);
    }
    const looks = new Set<number>();
    for (const own of all('bay')) {
      expect(count(own, 'lighthouse')).toBe(1);
      expect(count(own, 'wharf-head')).toBe(1);
      expect(count(own, 'crag', 'rock')).toBeGreaterThan(3);
      // The mole runs on from the wharf without a gap, and the lighthouse stands on its last block.
      const mole = own.parts.filter((p) => p.kind === 'breakwater' || p.kind === 'wharf' || p.kind === 'wharf-head').sort((a, b) => a.x - b.x);
      for (let i = 1; i < mole.length; i++) expect(mole[i]!.x - mole[i - 1]!.x).toBeLessThanOrEqual(10.001);
      const light = own.parts.find((p) => p.kind === 'lighthouse')!;
      const [boats, houses] = [count(own, 'boat', 'boat-blue', 'trawler', 'skiff'), count(own, 'harbour-shed', 'house-a', 'house-b', 'house-c', 'net-shed')];
      looks.add(houses);
      expect([houses === 5 && boats >= 3, houses === 2 && boats === 4, houses === 0 && boats >= 1]).toContain(true);
      if (houses === 0) {
        // On rocks of its own past the mole's end, its foot well in them.
        const crag = own.parts.filter((p) => p.kind === 'crag').sort((a, b) => b.scale - a.scale)[0]!;
        expect(Math.hypot(light.x - crag.x, light.lateral - crag.lateral)).toBeLessThan(1);
        expect(light.y).toBeGreaterThan(2);
        expect(light.y).toBeLessThan(crag.y + COAST_PART_SIZE.crag[2] * crag.scale - 0.5);
        expect(Math.min(...mole.map((p) => Math.abs(p.x - light.x)))).toBeGreaterThan(15);
        continue;
      }
      expect(mole.some((p) => p.kind === 'breakwater' && Math.abs(p.x - light.x) < 4 && Math.abs(p.lateral - light.lateral) < 1)).toBe(true);
      expect(light.y).toBe(COAST_PART_SIZE.breakwater[2]);
    }
    // All three ways to lay one out are met.
    expect(looks).toEqual(new Set([0, 2, 5]));
    for (const own of all('breakwater')) {
      expect(count(own, 'light-red', 'light-white')).toBe(1);
      expect(count(own, 'breakwater')).toBeGreaterThan(3);
      expect(count(own, 'tetrapod-a', 'tetrapod-b', 'tetrapod-c')).toBeGreaterThan(15);
    }
    for (const own of all('islet')) {
      expect(count(own, 'sea-gate')).toBe(1);
      expect(own.pines.filter((p) => p.pine).length).toBeGreaterThanOrEqual(2);
      // They grow on the rock, not out of the sea.
      const crag = own.parts.filter((p) => p.kind === 'crag').sort((a, b) => b.scale - a.scale)[0]!;
      for (const p of own.pines) {
        expect(p.ground).toBeGreaterThan(2);
        expect(p.ground).toBeLessThan(crag.y + COAST_PART_SIZE.crag[2] * crag.scale);
        expect(Math.hypot((p.x - crag.x) / 13.2, (p.lateral - crag.lateral) / 10)).toBeLessThan(1);
      }
    }
    for (const own of all('pines')) {
      const pines = own.pines.filter((p) => p.pine);
      expect(own.parts).toEqual([]);
      expect(pines.length).toBeGreaterThan(8);
      // No two neighbours alike, nor of a height, nor as far apart as the next two.
      const row = [...pines].sort((a, b) => a.x - b.x);
      for (let i = 1; i < row.length; i++) expect(row[i]!.pine).not.toBe(row[i - 1]!.pine);
      expect(new Set(row.map((p) => p.pine)).size).toBe(COAST_FEATURE.pines.looks);
      const [low, tall] = COAST_FEATURE.pines.heightM;
      expect(Math.max(...row.map((p) => p.height)) - Math.min(...row.map((p) => p.height))).toBeGreaterThan(0.45 * (tall - low));
      // The wind has most of them leaning one way.
      const one = pines.filter((p) => p.lean === 1).length / pines.length;
      expect(Math.max(one, 1 - one)).toBeGreaterThan(0.6);
    }
  });

  it('stands on the land what belongs there, and in the sea the rest', () => {
    for (const [kind, of] of found) {
      for (const { seed, f } of of) {
        const own = parts(seed, f);
        if (kind === 'bay') {
          // Everything in a bay is out in its water, or on the wharf and the mole over it.
          for (const p of own.parts) {
            // But for the wharf's own head, which is on the land the lane comes over.
            if (p.kind === 'wharf-head') {
              expect(waterlineOf({ shore: shoreLateral(seed, p.x)!, bay: 1 })).toBeGreaterThan(p.lateral);
              continue;
            }
            expect(p.lateral + COAST_PART_SIZE[p.kind][1], p.kind).toBeGreaterThan(waterlineOf({ shore: shoreLateral(seed, p.x)!, bay: 1 }));
            if (p.y > 0) expect(p.y, p.kind).toBeGreaterThanOrEqual(COAST_PART_SIZE.wharf[2]);
          }
          continue;
        }
        for (const p of own.parts) {
          expect(shoreLateral(seed, p.x)).toBeCloseTo(SHORE_NEAR_M, 0);
          // What stands on the quay stands on its top.
          if (kind === 'harbour' && ['floats', 'house-c', 'harbour-shed', 'net-shed', 'net-rack'].includes(p.kind)) {
            expect(p.y).toBe(COAST_PART_SIZE.quay[2]);
            expect(own.parts.some((q) => q.kind === 'quay' && Math.abs(q.x - p.x) <= 5.01 && Math.abs(q.lateral - p.lateral) < 6.5)).toBe(true);
            continue;
          }
          if (['net-shed', 'net-rack', 'skiff', 'quay'].includes(p.kind)) expect(p.lateral, p.kind).toBeLessThan(SHORE_NEAR_M);
          else expect(p.lateral + COAST_PART_SIZE[p.kind][1], p.kind).toBeGreaterThan(SHORE_NEAR_M);
        }
        if (kind === 'pines') for (const p of own.pines) expect(p.lateral).toBeLessThan(SHORE_NEAR_M - 10);
      }
    }
  });

  it('has a lamp to light at a harbour, a breakwater and a bay alone, and is the same however it is asked for', () => {
    for (const [kind, of] of found) {
      for (const { seed, f } of of) {
        const lights = Array.from({ length: 4 }, (_, i) => generateChunk(seed, Math.floor(f.at / CHUNK_LENGTH) + i - 2)).flatMap((c) => harbourLights(c));
        expect(lights.length, kind).toBe(kind === 'harbour' || kind === 'breakwater' || kind === 'bay' ? 1 : 0);
            if (kind === 'bay') expect(lights[0]!.turns).toBe(true);
        expect(coastFeaturesIn(seed, f.at - 1, f.at + 1)).toEqual([f]);
      }
    }
  });
});
