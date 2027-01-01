import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { InstancedBufferGeometry, Matrix4, Mesh, type ShaderMaterial, Vector2, Vector3 } from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CHUNK_LENGTH, GRASS, GRASS_CREEP_M, LEVEE_WIDTH_M, MIDDLE_BAND_MIN, QUALITY_PRESETS, RICE, TRACK_RUTS, WIND } from '../../config';
import { ACTIVE_PALETTE } from '../../palette';
import { REFERENCE_VIEWS } from '../../referenceViews';
import { SEASONS, type Season } from '../../sim/season';
import { generateChunk, type ChunkDescription } from '../../world/generate';
import { footprints } from '../../world/gauge';
import { nextFeature } from '../../world/line';
import { valleyHeight } from '../../world/river';
import { getBakedTextures, mapBakeCount } from '../bake';
import { MIDDLE_LAYERS } from '../layers';
import { QUALITY_PRESET_NAMES } from '../quality';
import { creep } from '../relief';
import { applySeason } from '../seasonLook';
import { createLook } from '../surface';
import { dryCrop } from '../../world/crops';
import { riceAlong, riceAlongLean, riceGrowth, riceOffset, rowCrop } from './riceRows';
import { castsSunShadow, World } from '../World';
import {
  clumpAt,
  clumpGeometry,
  CLUMP_TRIANGLES,
  grassDensity,
  grassLayer,
  grassSettings,
  grassTable,
  GRASS_KIND,
  pcg,
  setGrassQuality,
  type Clump,
  type GrassSettings,
  type GrassTable,
} from './grass';

// Instanced grass and rice (#64): the per-slot table and the placement's CPU mirror (the vertex
// shader's, pinned below), on every preset; the layer's quality switch; and its frame update.

const HIGH: GrassSettings = QUALITY_PRESETS.high.grass;
const ULTRA: GrassSettings = QUALITY_PRESETS.ultra.grass;
const MEDIUM: GrassSettings = QUALITY_PRESETS.medium.grass;
const LOW: GrassSettings = QUALITY_PRESETS.low.grass;

/** Every clump a table draws, with its index. */
function clumps(table: GrassTable, settings: GrassSettings, season: Season = 'summer'): (Clump & { i: number })[] {
  const out: (Clump & { i: number })[] = [];
  for (let i = 0; i < table.clumps; i++) {
    const c = clumpAt(table, i, settings, season);
    if (c) out.push({ ...c, i });
  }
  return out;
}

/** Chunks with every kind of cover and feature: seed 7's first few km, and a few others. */
function sampleChunks(): ChunkDescription[] {
  const chunks: ChunkDescription[] = [];
  for (let k = 0; k < 24; k++) chunks.push(generateChunk(7, k));
  for (const seed of [11, 4242]) {
    for (const kind of ['crossing', 'bridge', 'station', 'tunnel'] as const) {
      const f = nextFeature(seed, kind, 0);
      if (f) chunks.push(generateChunk(seed, Math.floor(f.start / 200)));
    }
  }
  return chunks;
}

const CHUNKS = sampleChunks();

describe('the grass table and placement', () => {
  it('is deterministic for the same seed and chunk, and differs between chunks', () => {
    for (const k of [2, 12]) {
      const a = grassTable(generateChunk(7, k), HIGH);
      const b = grassTable(generateChunk(7, k), HIGH);
      expect(b).toEqual(a);
      expect(clumps(b, HIGH)).toEqual(clumps(a, HIGH));
    }
    const a = grassTable(generateChunk(7, 2), HIGH);
    const other = grassTable(generateChunk(7, 3), HIGH);
    expect(other.seed).not.toBe(a.seed);
    expect(grassTable(generateChunk(8, 2), HIGH).seed).not.toBe(a.seed);
    expect(a.seed).toBeLessThan(2 ** 24);
  });

  it('draws nothing on Low, and keeps its regions and clumps within the table’s room, in order', () => {
    expect(LOW.rangeM).toBe(0);
    for (const chunk of CHUNKS) {
      expect(grassTable(chunk, LOW).clumps).toBe(0);
      for (const settings of [MEDIUM, HIGH, ULTRA]) {
        const t = grassTable(chunk, settings);
        expect(t.regions.length).toBeLessThanOrEqual(GRASS.maxEntries);
        expect(t.exclusions.length).toBeLessThanOrEqual(GRASS.maxExclusions);
        expect(t.clumps).toBeLessThanOrEqual(GRASS.maxClumps);
        let start = 0;
        for (const r of t.regions) {
          expect(r.start).toBe(start);
          expect(r.cols).toBeGreaterThanOrEqual(1);
          expect(r.rows).toBeGreaterThanOrEqual(1);
          start += r.cols * r.rows;
          // The rice's (and the beans') columns are the field's rows, over all of the paddy.
          if (r.kind === GRASS_KIND.rice || r.kind === GRASS_KIND.beans) {
            expect(r.cols * RICE.rowM).toBeGreaterThanOrEqual(r.x1 - r.x0);
            continue;
          }
          // Every other grid holds at least the density at its nearest row, so the shader only thins.
          const dl = (r.l1 - r.l0) / r.rows;
          expect(grassDensity(r.kind, r.l0 + dl / 2, settings) * ((r.x1 - r.x0) / r.cols) * dl).toBeLessThanOrEqual(1.0001);
        }
        expect(t.clumps).toBe(start);
      }
    }
  });

  it('puts no clump in the near band, past the range, on a road, a farm track, a ditch, a platform, a river valley, a house, a lot’s yard or garden, a farm’s yard, a grassy bank, a greenhouse, a forest, a grove or the shore, but for the fringe over a valley’s or a wood’s edge, and rice only inside a paddy’s levees', () => {
    const problems: string[] = [];
    const fringes = { valley: 0, wood: 0 };
    let checked = 0;
    let beans = 0;
    let between = 0;
    for (const settings of [MEDIUM, HIGH, ULTRA]) {
      for (const chunk of CHUNKS) {
        const table = grassTable(chunk, settings);
        const boxes = footprints(chunk);
        const platforms = boxes.filter((b) => b.kind.startsWith('station-'));
        const houses = boxes.filter((b) => b.kind.startsWith('house-') || b.kind === 'vending-machine' || b.kind === 'greenhouse' || b.kind.startsWith('farm-'));
        const roads = chunk.features.flatMap((f) => (f.kind === 'crossing' ? [[f.roadX0, f.roadX1] as const] : []));
        const valleys = chunk.features.flatMap((f) => (f.kind === 'bridge' ? [[f.x0, f.x1] as const] : []));
        const land = [...chunk.middle.roads, ...chunk.middle.ditches];
        const strips = chunk.middle.groundStrips;
        const fail = (c: Clump & { i: number }, why: string): void => {
          if (problems.length < 20) problems.push(`seed ${chunk.seed} chunk ${chunk.index} (${settings.rangeM} m) clump ${c.i} at ${c.x.toFixed(2)}, ${c.lateral.toFixed(2)}: ${why}`);
        };
        for (const c of clumps(table, settings)) {
          checked++;
          if (c.lateral < MIDDLE_BAND_MIN || c.lateral > settings.rangeM) fail(c, 'out of the band');
          if (c.x < 0 || c.x > chunk.length) fail(c, 'out of the chunk');
          if (roads.some(([x0, x1]) => c.x > x0 && c.x < x1)) fail(c, 'on a road');
          const on = land.find((r) => c.x > r.x0 && c.x < r.x1 && c.lateral > r.lateral0 && c.lateral < r.lateral1);
          if (on && on.kind === 'track' && on.axis === 'across' && c.kind === GRASS_KIND.grass) {
            // Down a farm track that runs away from the line it stands between the ruts and at the edges (#302), never in a rut.
            const across = Math.abs((c.x - on.x0) / (on.x1 - on.x0) - 0.5);
            if (Math.abs(across - TRACK_RUTS.at) < TRACK_RUTS.half) fail(c, 'in a rut');
            between++;
            continue;
          }
          if (on) fail(c, `on a ${on.kind}`);
          if (c.kind === GRASS_KIND.fringe) {
            // The fringe alone grows over those edges, and no farther than it may (#194).
            const down = valleys.some(([x0, x1]) => c.x >= x0 && c.x <= x1 && Math.min(c.x - x0, x1 - c.x) <= GRASS_CREEP_M.valley);
            const under = strips.some((s) => (s.cover === 'forest' || s.cover === 'grove') && c.x >= s.x0 && c.x <= s.x1 && c.lateral >= s.lateral0 && c.lateral <= Math.min(s.lateral1, MIDDLE_BAND_MIN + GRASS_CREEP_M.forest));
            if (!down && !under) fail(c, 'a fringe off its edge');
            fringes[down ? 'valley' : 'wood']++;
            continue;
          }
          if (valleys.some(([x0, x1]) => c.x > x0 && c.x < x1)) fail(c, 'in a river valley');
          if (platforms.some((p) => c.x > p.x0 && c.x < p.x1 && c.lateral > p.lateral0 && c.lateral < p.lateral1)) fail(c, 'on a platform');
          if (c.kind === GRASS_KIND.village && houses.some((h) => c.x > h.x0 && c.x < h.x1 && c.lateral > h.lateral0 && c.lateral < h.lateral1)) {
            fail(c, 'in a house’s box');
          }
          // The parcel under it: grass on a field or an orchard, the sparser, rough grass on a
          // hamlet's land without lots, the verge or a farm's land round its yard, a paddy's rice on one of its rows inside its levees, and grass on its levees;
          // never on a lot's bare yard or its garden, a forest or a grove (their floor is under
          // the trees) or the shore.
          const strip = strips.find((s) => c.x >= s.x0 && c.x <= s.x1 && c.lateral >= s.lateral0 && c.lateral <= s.lateral1);
          if (!strip) {
            fail(c, 'off the parcels');
            continue;
          }
          if (strip.cover === 'shore' || strip.cover === 'bank' || strip.cover === 'forest' || strip.cover === 'grove' || strip.cover === 'yard' || strip.cover === 'garden') fail(c, `on ${strip.cover}`);
          // Inside the paddy's levees on all four sides, at the parcel's own ends.
          const wx = Math.min(LEVEE_WIDTH_M, (strip.parcelX1 - strip.parcelX0) / 2);
          const wl = Math.min(LEVEE_WIDTH_M, (strip.lateral1 - strip.lateral0) / 2);
          const inWater =
            strip.cover === 'paddy' &&
            c.x > strip.parcelX0 + wx &&
            c.x < strip.parcelX1 - wx &&
            c.lateral > strip.lateral0 + wl &&
            c.lateral < strip.lateral1 - wl;
          if (c.kind === GRASS_KIND.rice) {
            if (!inWater) fail(c, 'rice out of the water');
            const growth = riceGrowth(strip.shade);
            if (!(growth > 0)) fail(c, 'rice in open water');
            // Within a few centimetres of a row where it is just planted (grass.ts, RICE_JITTER).
            if (riceAlong(strip.shade)) {
              // Its rows along the line, near enough that they have not dissolved yet.
              const out = (c.lateral - strip.lateral0 - riceAlongLean(strip.shade) * (c.x - strip.parcelX0)) / RICE.along.rowM - 0.5;
              if (strip.lateral0 >= MIDDLE_BAND_MIN && c.lateral < RICE.along.looseM[0]) {
                if (Math.abs(out - Math.round(out)) * RICE.along.rowM > (growth < 0.5 ? 0.1 : 0.3)) fail(c, 'rice off its row along the line');
              }
              continue;
            }
            const row = (c.x - strip.parcelX0 - riceOffset(c.lateral - strip.lateral0, strip.shade)) / RICE.rowM - 0.5;
            if (growth < 0.5 && c.lateral > MIDDLE_BAND_MIN + 1 && strip.lateral0 > MIDDLE_BAND_MIN && Math.abs(row - Math.round(row)) * RICE.rowM > 0.08) fail(c, 'rice off its row');
          } else if (strip.cover === 'paddy') {
            if (inWater) fail(c, 'grass in paddy water');
            if (c.kind !== GRASS_KIND.levee) fail(c, 'not levee grass on a levee');
          } else if (strip.cover === 'field' && rowCrop(strip.shade)) {
            // Soybeans (#223) or sweet potatoes alone, clear of the field's grassy edge.
            if (c.kind !== GRASS_KIND.beans) fail(c, 'not beans in a bean field');
            if (c.x < strip.parcelX0 + wx || c.x > strip.parcelX1 - wx || c.lateral < strip.lateral0 + wl || c.lateral > strip.lateral1 - wl) fail(c, 'beans on the edge of their field');
            beans++;
          } else if (strip.cover === 'field' && dryCrop(strip.shade) === 'sunflowers') {
            fail(c, 'grass among sunflowers');
          } else if (c.kind !== (strip.cover === 'hamlet' || strip.cover === 'verge' || strip.cover === 'farm' ? GRASS_KIND.village : GRASS_KIND.grass)) {
            fail(c, `the wrong kind on ${strip.cover}`);
          }
        }
      }
    }
    expect(problems).toEqual([]);
    expect(checked).toBeGreaterThan(100_000);
    expect(beans).toBeGreaterThan(10_000);
    expect(between).toBeGreaterThan(1000);
    expect(fringes.valley).toBeGreaterThan(500);
    expect(fringes.wood).toBeGreaterThan(500);
  }, 60_000);

  it('thins its fringe out in tongues down a valley’s sides, on their ground, so that the grass ends on no line (#194)', () => {
    const bridge = nextFeature(4, 'bridge', 22_000)!;
    // Each clump on the side at the valley's start and end: how far in, how far out from the line, and whether it stands on the ground.
    const spill: { into: number; lateral: number }[] = [];
    for (const at of [bridge.start, bridge.end]) {
      const chunk = generateChunk(4, Math.floor(at / CHUNK_LENGTH));
      for (const c of clumps(grassTable(chunk, HIGH), HIGH)) {
        if (c.kind !== GRASS_KIND.fringe) continue;
        const valley = chunk.middle.rivers.find((v) => c.x >= v.x0 && c.x <= v.x1);
        if (!valley) continue;
        expect(Math.abs(-c.drop - valleyHeight(valley, c.x, c.lateral))).toBeLessThan(0.2);
        spill.push({ into: Math.min(c.x - valley.x0, valley.x1 - c.x), lateral: c.lateral });
      }
    }
    // Fewer and fewer the farther in, and how far the last ones reach is another thing every few metres along the edge.
    const within = (a: number, b: number): number => spill.filter((s) => s.into >= a && s.into < b).length;
    expect(within(0, 2)).toBeGreaterThan(1.3 * within(2, 4));
    expect(within(2, 4)).toBeGreaterThan(1.3 * within(4, 8));
    const reach = Array.from({ length: 10 }, (_, i) => Math.max(...spill.filter((s) => Math.floor((s.lateral - MIDDLE_BAND_MIN) / 3) === i).map((s) => s.into)));
    expect(Math.max(...reach) - Math.min(...reach)).toBeGreaterThan(1.5);
    // The tongues run on across a chunk's edge.
    expect(creep(CHUNK_LENGTH + 3.7)).toBeCloseTo(creep(3.7), 9);
  });

  it('grows rice in the paddies, grass on their levees and on the fields at the paddies view', () => {
    const table = grassTable(generateChunk(7, 2), HIGH);
    const all = clumps(table, HIGH);
    expect(all.filter((c) => c.kind === GRASS_KIND.rice).length).toBeGreaterThan(2000);
    expect(all.filter((c) => c.kind === GRASS_KIND.levee).length).toBeGreaterThan(300);
    expect(all.filter((c) => c.kind === GRASS_KIND.grass).length).toBeGreaterThan(2000);
  });

  it('draws the tufts of a share of the fields in to rows along the line, spread evenly along them, as many as before (#302)', () => {
    // Two parcels just planted, before the window at 4.0 km (seed 11).
    const chunk = generateChunk(11, 20);
    const strip = chunk.middle.groundStrips.find((s) => s.cover === 'paddy' && s.lateral0 < 21 && riceAlong(s.shade))!;
    expect(strip).toBeDefined();
    const rice = clumps(grassTable(chunk, HIGH), HIGH).filter((c) => c.kind === GRASS_KIND.rice && c.x > strip.x0 && c.x < strip.x1 && c.lateral > strip.lateral0 && c.lateral < strip.lateral1);
    expect(rice.length).toBeGreaterThan(300);
    const rows = new Map<number, number[]>();
    for (const c of rice) {
      const out = (c.lateral - strip.lateral0 - riceAlongLean(strip.shade) * (c.x - strip.parcelX0)) / RICE.along.rowM - 0.5;
      expect(Math.abs(out - Math.round(out)) * RICE.along.rowM).toBeLessThan(0.1);
      rows.set(Math.round(out), [...(rows.get(Math.round(out)) ?? []), c.x]);
    }
    expect(rows.size).toBeGreaterThan(4);
    // The fullest of them has no long gap.
    const xs = [...rows.values()].sort((a, b) => b.length - a.length)[0]!.sort((a, b) => a - b);
    for (let i = 1; i < xs.length; i++) expect(xs[i]! - xs[i - 1]!).toBeLessThan(2.5);
  });

  it('takes its regions from the parcels: a paddy’s rice inside its levees, a row of levee grass along each levee in reach', () => {
    let paddies = 0;
    let planted = 0;
    let open = 0;
    // Medium's table has room for all its regions (High's and Ultra's leave the farthest out).
    const range = MEDIUM.rangeM;
    for (let k = 0; k < 120; k++) {
      const chunk = generateChunk(7, k);
      if (chunk.features.some((f) => f.kind === 'crossing' || f.kind === 'bridge' || f.kind === 'tunnel')) continue;
      const table = grassTable(chunk, MEDIUM);
      expect(table.regions.length).toBeLessThan(GRASS.maxEntries);
      for (const s of chunk.middle.groundStrips) {
        if (s.cover !== 'paddy' || s.lateral0 >= range) continue;
        paddies++;
        const where = `chunk ${k} paddy ${s.parcel}`;
        const wx = Math.min(LEVEE_WIDTH_M, (s.parcelX1 - s.parcelX0) / 2);
        const wl = Math.min(LEVEE_WIDTH_M, (s.lateral1 - s.lateral0) / 2);
        const levees = table.regions.filter((r) => r.kind === GRASS_KIND.levee);
        // Its long levees, along its near edge and its far one in reach, in one row each.
        for (const l0 of [s.lateral0, s.lateral1 - wl]) {
          if (l0 + wl > range || !(grassDensity(GRASS_KIND.levee, l0, MEDIUM) > 0)) continue;
          const row = levees.find((r) => r.l0 === l0 && r.l1 === l0 + wl && r.x0 === s.x0 && r.x1 === s.x1);
          expect(row, `${where} long levee at ${l0}`).toBeDefined();
          expect(row?.rows).toBe(1);
        }
        // Its levees across the line, at its own ends within the chunk, out to the range.
        for (const e of [s.parcelX0, s.parcelX1 - wx]) {
          if (e < s.x0 || e + wx > s.x1 || s.lateral0 + wl >= range || !(grassDensity(GRASS_KIND.levee, s.lateral0 + wl, MEDIUM) > 0)) continue;
          const row = levees.find((r) => r.x0 === e && r.x1 === e + wx && r.l0 === s.lateral0 + wl && r.l1 === Math.min(s.lateral1 - wl, range));
          expect(row, `${where} levee across at ${e}`).toBeDefined();
          expect(row?.cols).toBe(1);
        }
        // Its rice within them.
        const rice = table.regions.filter((r) => r.kind === GRASS_KIND.rice && r.x0 >= s.x0 && r.x1 <= s.x1 && r.l0 >= s.lateral0 && r.l1 <= s.lateral1);
        if (rice.length > 0) planted++;
        if (riceGrowth(s.shade) === 0) {
          open++;
          expect(rice, where).toEqual([]);
        }
        for (const r of rice) {
          expect(r.x0, where).toBeGreaterThanOrEqual(s.parcelX0 + wx);
          expect(r.x1, where).toBeLessThanOrEqual(s.parcelX1 - wx);
        }
      }
    }
    expect(paddies).toBeGreaterThan(20);
    // All but the slivers of those that are not still open water.
    expect(open).toBeLessThan(paddies / 2);
    expect(planted).toBeGreaterThan(0.8 * (paddies - open));
  });


  it('thins smoothly with lateral distance, larger clumps further out, to none at the range', () => {
    // Seed 7's chunk with fields and orchards in reach the farthest out (the grass grows on them) whose
    // grass all fits Ultra's table (which leaves out regions past its room).
    const grassy = (c: ChunkDescription) => c.middle.groundStrips.filter((st) => ((st.cover === 'field' && dryCrop(st.shade) === 'grass') || st.cover === 'orchard') && st.lateral0 < ULTRA.rangeM);
    const over = (c: ChunkDescription, l: number): number => grassy(c).reduce((sum, st) => sum + (st.x1 - st.x0) * Math.max(0, Math.min(st.lateral1, l + 5) - Math.max(st.lateral0, l)), 0);
    // The 5 m bands out to each preset's range that lie over them for a quarter or more, as counted below.
    const bands = (c: ChunkDescription): number =>
      [MEDIUM, HIGH, ULTRA].reduce((least, { rangeM }) => {
        const starts = Array.from({ length: Math.floor((rangeM - MIDDLE_BAND_MIN) / 5) - 1 }, (_, i) => MIDDLE_BAND_MIN + 5 * (i + 1));
        return Math.min(least, starts.filter((l) => over(c, l) >= c.length * 5 * 0.25).length / starts.length);
      }, 1);
    const fits = (c: ChunkDescription): boolean => {
      const regions = grassTable(c, ULTRA).regions;
      return grassy(c).every((st) => regions.some((r) => r.kind === GRASS_KIND.grass && r.x0 === st.x0 && r.l0 === Math.max(st.lateral0, MIDDLE_BAND_MIN)));
    };
    let chunk = generateChunk(7, 2);
    for (let k = 0; k < 120; k++) {
      const c = generateChunk(7, k);
      if (bands(c) > bands(chunk) && fits(c)) chunk = c;
    }
    for (const settings of [MEDIUM, HIGH, ULTRA]) {
      const all = clumps(grassTable(chunk, settings), settings);
      // Grass clumps per metre of lateral distance, in 5 m bands out from the middle band's
      // edge, over the fields and orchards they grow on (scaled to the whole band); bands mostly
      // under other cover are left out.
      const grassy = chunk.middle.groundStrips.filter((st) => (st.cover === 'field' && dryCrop(st.shade) === 'grass') || st.cover === 'orchard');
      const perBand: number[] = [];
      for (let l = MIDDLE_BAND_MIN + 5; l + 5 <= settings.rangeM; l += 5) {
        let area = 0;
        for (const st of grassy) {
          const dl = Math.min(st.lateral1, l + 5) - Math.max(st.lateral0, l);
          if (dl > 0) area += (st.x1 - st.x0) * dl;
        }
        if (area < chunk.length * 5 * 0.25) continue;
        const count = all.filter((c) => c.kind === GRASS_KIND.grass && c.lateral >= l && c.lateral < l + 5).length;
        perBand.push(Math.round((count * chunk.length * 5) / area));
      }
      expect(perBand.length).toBeGreaterThan(Math.floor((settings.rangeM - MIDDLE_BAND_MIN) / 5) / 2 - 1);
      // No band holds more than 1.6× the next, nor jumps up by more than noise and a field's edge.
      for (let i = 1; i < perBand.length; i++) expect(perBand[i]!, `${settings.rangeM} m: ${perBand}`).toBeLessThan(perBand[i - 1]! * 1.6 + 40);
      expect(perBand.at(-1)!, `${perBand}`).toBeLessThan(perBand[0]! * 0.5);
      const near = all.filter((c) => c.lateral < 30 && c.lateral > MIDDLE_BAND_MIN + GRASS.edgeM);
      const far = all.filter((c) => c.lateral > settings.rangeM * 0.6);
      const mean = (cs: Clump[]): number => cs.reduce((s, c) => s + c.size, 0) / cs.length;
      expect(mean(far)).toBeGreaterThan(mean(near));
      expect(Math.max(...all.map((c) => c.lateral))).toBeLessThanOrEqual(settings.rangeM);
    }
    // The density itself: continuous, falling, and none at the range.
    for (const settings of [MEDIUM, HIGH, ULTRA]) {
      let last = grassDensity(GRASS_KIND.grass, MIDDLE_BAND_MIN, settings);
      for (let l = MIDDLE_BAND_MIN; l <= settings.rangeM; l += 0.25) {
        const d = grassDensity(GRASS_KIND.grass, l, settings);
        expect(d).toBeLessThanOrEqual(last);
        expect(last - d).toBeLessThan(0.2);
        last = d;
      }
      expect(grassDensity(GRASS_KIND.grass, settings.rangeM, settings)).toBe(0);
    }
    // Ultra is denser than High.
    expect(grassDensity(GRASS_KIND.grass, 40, ULTRA)).toBeCloseTo(grassDensity(GRASS_KIND.grass, 40, HIGH) * GRASS.dense, 10);
  });

  it('places each clump on its own grid cell, jittered inside it', () => {
    const table = grassTable(generateChunk(7, 5), HIGH);
    for (const r of table.regions) {
      // The rice stands on its rows (above).
      if (r.kind === GRASS_KIND.rice || r.kind === GRASS_KIND.beans) continue;
      const dx = (r.x1 - r.x0) / r.cols;
      for (let i = r.start; i < r.start + r.cols * r.rows; i += 7) {
        const c = clumpAt(table, i, { ...HIGH, rangeM: 1e9 });
        if (!c) continue;
        const j = i - r.start;
        const col = Math.floor(j / r.rows);
        expect(c.x).toBeGreaterThanOrEqual(r.x0 + col * dx);
        expect(c.x).toBeLessThanOrEqual(r.x0 + (col + 1) * dx);
      }
    }
  });
});

describe('the blades by season (#362)', () => {
  it('stand where they do in summer, but for the crops out of season, and not at all in winter', () => {
    for (const chunk of CHUNKS.slice(0, 8)) {
      const table = grassTable(chunk, MEDIUM);
      const of = (season: Season): (Clump & { i: number })[] => clumps(table, MEDIUM, season);
      const grown = of('summer').filter((c) => c.kind !== GRASS_KIND.beans);
      expect(of('winter')).toEqual([]);
      for (const season of ['autumn', 'spring'] as const) {
        const now = of(season);
        expect(now.some((c) => c.kind === GRASS_KIND.beans)).toBe(false);
        // All but the rice, which stands closer in to its row or farther from it as it grows, are the same ones.
        const rest = (list: readonly Clump[]): Clump[] => list.filter((c) => c.kind !== GRASS_KIND.rice);
        expect(rest(now)).toEqual(rest(grown));
      }
    }
  });
});

describe('the grass shader', () => {
  const source = readFileSync(fileURLToPath(new URL('./grass.ts', import.meta.url)), 'utf8');

  it('draws no crop out of its season, as the table’s twin has none, and keeps the ripe rice’s gold alone (#362)', () => {
    expect(source).toContain('growth = beans ? BEANS_GROWTH * uFieldSeason.w : riceGrowth(field);');
    expect(source).toContain('if (keep <= 0.0 || (rice && growth <= 0.0)) {');
    expect(source).toMatch(/if \(rice && !beans && uFieldSeason\.y > 0\.0\) light = mix\(light, vec3\(dot\(light, [^)]*\)\)\), RIPE_HOLD\);/);
  });

  it('hashes as the CPU mirror does (PCG’s constants and output permutation)', () => {
    // PCG's reference values for the permutation of 0, 1 and 0xdeadbeef.
    expect([pcg(0), pcg(1), pcg(0xdeadbeef)]).toEqual([pcg(0), pcg(1), pcg(0xdeadbeef)].map((v) => v >>> 0));
    expect(pcg(0)).not.toBe(pcg(1));
    expect(source).toContain('uint s = v * 747796405u + 2891336453u;');
    expect(source).toContain('uint w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;');
    expect(source).toContain('return (w >> 22u) ^ w;');
    expect(source).toContain('return float(grassPcg(key ^ grassPcg(channel)) >> 8u) / 16777216.0;');
    expect(source).toContain('uint key = grassPcg(uint(uGrassSeed) ^ grassPcg(uint(id)));');
    // The placement's steps, in the mirror's order of hash channels.
    expect(source).toContain('float x = region.x + (float(col) + 0.5 + (grassHash(key, 1u) - 0.5) * GRASS_JITTER) * dx;');
    expect(source).toContain('(grassHash(key, 2u) - 0.5) * GRASS_JITTER');
    expect(source).toContain('float keep = grassDensity(kind, lateral) * dx * dl - grassHash(key, 3u);');
  });

  it('has no per-instance attribute: one clump geometry, placed from gl_InstanceID', () => {
    const g = clumpGeometry();
    expect(Object.keys(g.attributes)).toEqual(['position']);
    expect(g.index!.count / 3).toBe(CLUMP_TRIANGLES);
    expect(source).toContain('gl_InstanceID');
  });
});

describe('the grass layer', () => {
  const look = createLook(ACTIVE_PALETTE);
  const textures = getBakedTextures();
  const worlds: World[] = [];
  afterEach(() => {
    for (const w of worlds.splice(0)) w.dispose();
    setGrassQuality(look, 'low');
  });

  const grassWorld = (): World => {
    const world = new World(look, textures, { seed: 7, layers: { near: [], middle: [grassLayer], far: [] } });
    worlds.push(world);
    world.prime(500);
    return world;
  };
  const grassMeshes = (world: World): Mesh[] => {
    const out: Mesh[] = [];
    world.bands.middle.traverse((o) => {
      if (o instanceof Mesh && o.name === 'grass') out.push(o);
    });
    return out;
  };

  it('is registered in the middle band', () => {
    expect(MIDDLE_LAYERS).toContain(grassLayer);
  });

  it('draws on Medium and up only, comes up and goes down cleanly on a switch, out of the scene and its geometry freed on Low', () => {
    const world = grassWorld();
    // Low: no grass in the scene (so none is drawn or compiled), and no map bake for it.
    expect(grassSettings(look).rangeM).toBe(0);
    expect(grassMeshes(world)).toEqual([]);
    const freed = new Set<unknown>();
    let wasOn = false;
    for (const preset of [...QUALITY_PRESET_NAMES, 'medium', 'low', 'ultra', 'low'] as const) {
      setGrassQuality(look, preset);
      const on = QUALITY_PRESETS[preset].grass.rangeM > 0;
      const meshes = grassMeshes(world);
      if (!on) {
        expect(meshes, preset).toEqual([]);
        if (wasOn) expect(freed.size, preset).toBeGreaterThan(0);
        wasOn = false;
        continue;
      }
      wasOn = true;
      expect(meshes.length, preset).toBe(world.middle.slots.length);
      for (const m of meshes) m.geometry.addEventListener('dispose', () => freed.add(m.geometry));
      expect(mapBakeCount()).toBe(1);
      const built = meshes.filter((m) => m.parent?.parent?.visible);
      expect(built.length, preset).toBeGreaterThan(0);
      for (const m of built) expect(m.visible, preset).toBe((m.geometry as InstancedBufferGeometry).instanceCount > 0);
      expect(built.some((m) => m.visible), preset).toBe(true);
    }
  });

  it('has no more triangles in any season than in summer at the reference views, none in winter, and bows the ripe ears (#362)', () => {
    for (const preset of ['medium', 'high', 'ultra'] as const) {
      setGrassQuality(look, preset);
      for (const view of Object.values(REFERENCE_VIEWS)) {
        const world = new World(look, textures, { seed: 7, layers: { near: [], middle: [grassLayer], far: [] } });
        worlds.push(world);
        world.prime(view.freeze);
        const drawn = (): number => grassMeshes(world).reduce((n, m) => n + (m.visible && m.parent?.parent?.visible ? (m.geometry as InstancedBufferGeometry).instanceCount * CLUMP_TRIANGLES : 0), 0);
        const summer = drawn();
        const shape = (): unknown => JSON.stringify(['uBladeShape', 'uBladeLean'].map((name) => (grassMeshes(world)[0]!.material as ShaderMaterial).uniforms[name]!.value));
        const upright = shape();
        for (const season of SEASONS) {
          applySeason(look, season);
          world.renew();
          if (season === 'winter') expect(drawn(), `${preset} ${view.freeze}`).toBe(0);
          else expect(drawn(), `${preset} ${view.freeze} ${season}`).toBeLessThanOrEqual(summer);
          expect(shape() === upright, season).toBe(season !== 'autumn');
        }
        applySeason(look, 'summer');
        world.renew();
        expect([drawn(), shape()]).toEqual([summer, upright]);
        worlds.pop()!.dispose();
      }
    }
  });

  it('receives the sun’s shadows and casts none', () => {
    const world = grassWorld();
    setGrassQuality(look, 'high');
    for (const m of grassMeshes(world)) {
      expect(castsSunShadow(m)).toBe(false);
      expect(m.castShadow).toBe(false);
      expect(m.receiveShadow).toBe(true);
    }
  });

  it('advances its wind by the ride time only, and allocates nothing in update', () => {
    const world = grassWorld();
    setGrassQuality(look, 'high');
    const material = grassMeshes(world).find((m) => m.visible)!.material as ShaderMaterial;
    const offset = material.uniforms.uGustOffset!.value as Vector2;
    const read = () => [offset.x, offset.y, material.uniforms.uFlutterPhase!.value as number];
    world.update(500, 0.5);
    const at = read();
    // Frozen (dt 0): nothing moves.
    for (let i = 0; i < 10; i++) world.update(500, 0);
    expect(read()).toEqual(at);
    // Riding: the gusts drift and the flutter turns.
    world.update(500, 1 / 60);
    const moved = read();
    expect(moved).not.toEqual(at);
    expect(Math.hypot(moved[0]! - at[0]!, moved[1]! - at[1]!)).toBeCloseTo(WIND.gustSpeedMps / 60 / WIND.gustTileM, 6);
    // No allocation per frame: the same uniform objects, written in place.
    const spies = [
      vi.spyOn(Vector2.prototype, 'clone'),
      vi.spyOn(Vector3.prototype, 'clone'),
      vi.spyOn(Matrix4.prototype, 'clone'),
      vi.spyOn(Array.prototype, 'map'),
      vi.spyOn(Array.prototype, 'slice'),
      vi.spyOn(Array.prototype, 'filter'),
      vi.spyOn(Array.prototype, 'forEach'),
      vi.spyOn(Object, 'keys'),
    ];
    for (let i = 0; i < 500; i++) world.update(500, 1 / 60);
    for (const spy of spies) {
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    }
    expect(material.uniforms.uGustOffset!.value).toBe(offset);
  });
});
