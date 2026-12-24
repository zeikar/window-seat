import { describe, expect, it } from 'vitest';
import { CHUNK_LENGTH, COAST_FEATURE, SHORE_NEAR_M } from '../config';
import { PINES } from '../render/vegetation/treePictures';
import { segmentStretches, stretchCore, type BiomeStretch } from './biomes';
import { shoreLateral } from './coast';
import { COAST_FEATURE_KINDS, COAST_PART_SIZE, coastFeaturesIn, harbourLights, type CoastFeature, type CoastFeatureKind, type CoastPart } from './coastFeatures';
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
    const { middle } = generateChunk(seed, i);
    out.parts.push(...middle.coastParts.map((p) => ({ ...p, x: p.x + i * CHUNK_LENGTH })));
    out.pines.push(...middle.pines.map((p) => ({ ...p, x: p.x + i * CHUNK_LENGTH })));
  }
  return out;
}

describe('the coasts’ features', () => {
  it('are told of every look of a pine there is a picture of', () => expect(COAST_FEATURE.pines.looks).toBe(PINES));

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
        const [{ kind, at, half }] = own as [CoastFeature];
        if (kind === 'beach') continue;
        expect(at - half).toBeGreaterThanOrEqual(core.start);
        expect(at + half).toBeLessThanOrEqual(core.end);
        expect(featuresIn(seed, at - half - COAST_FEATURE.keepM + 0.01, at + half + COAST_FEATURE.keepM - 0.01)).toEqual([]);
      }
    }
    for (const [kind, of] of found) expect(of.length, kind).toBeGreaterThanOrEqual(4);
    // The first coast of the reference seed is the plain beach, which the reference views show.
    expect(coastFeaturesIn(7, 0, 5000).map((f) => f.kind)).toEqual(['beach']);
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
    }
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
      expect(new Set(row.map((p) => p.pine)).size).toBe(PINES);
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
        for (const p of own.parts) {
          expect(shoreLateral(seed, p.x)).toBeCloseTo(SHORE_NEAR_M, 0);
          if (['net-shed', 'net-rack', 'skiff', 'quay'].includes(p.kind)) expect(p.lateral, p.kind).toBeLessThan(SHORE_NEAR_M);
          else expect(p.lateral + COAST_PART_SIZE[p.kind][1], p.kind).toBeGreaterThan(SHORE_NEAR_M);
        }
        if (kind === 'pines') for (const p of own.pines) expect(p.lateral).toBeLessThan(SHORE_NEAR_M - 10);
      }
    }
  });

  it('has a lamp to light at a harbour and a breakwater alone, and is the same however it is asked for', () => {
    for (const [kind, of] of found) {
      for (const { seed, f } of of) {
        const lights = Array.from({ length: 4 }, (_, i) => generateChunk(seed, Math.floor(f.at / CHUNK_LENGTH) + i - 2)).flatMap((c) => harbourLights(c));
        expect(lights.length, kind).toBe(kind === 'harbour' || kind === 'breakwater' ? 1 : 0);
        expect(coastFeaturesIn(seed, f.at - 1, f.at + 1)).toEqual([f]);
      }
    }
  });
});
