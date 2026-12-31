import { describe, expect, it } from 'vitest';
import {
  CHUNK_LENGTH,
  CROSSING_ROAD_LIFT_M,
  FENCE_LATERAL,
  LANDUSE_DITCH_RIM_M,
  LANDUSE_DITCH_WALL_M,
  LANDUSE_DITCH_WATER_M,
  LANDUSE_TRACK_INNER_M,
  LANDUSE_TRACK_TOP_M,
  NEAR_GROUND_OUTER,
  POLE_RADIUS,
  TRACK_RUTS,
} from '../config';
import { LAND } from '../palette';
import { generateChunk, type ChunkDescription } from '../world/generate';
import { LANE_INNER, type LandBox } from '../world/landuse';
import { coastFeaturesIn } from '../world/coastFeatures';
import { featuresIn, type CrossingFeature } from '../world/line';
import { getBakedTextures } from './bake';
import { createChunkKit, MiddleSlot } from './ChunkBuilder';
import { GROUND_COVER_DRAW } from './layers';
import { writeBank } from './banks';
import { writeLevees } from './parcels';
import { GROUND_KIND, GroundWriter, MAX_LAND_QUADS, roadTop, writeLandUse, type GroundArrays } from './roads';
import { createLook } from './toon';
import { PRESETS } from './quality';
import { clumpAt, grassTable } from './vegetation/grass';
import { treeDepth } from '../world/forests';
import { GOLDEN_HOUR } from '../palette';

// The land use's lanes, farm tracks and ditches as the middle band's ground draws them
// (render/roads.ts), and what keeps everything else off them.

/** A quad as written: its kind, its outward normal, and its corners' bounds (x, height, lateral). */
interface Quad {
  kind: number;
  normal: [number, number, number];
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  l0: number;
  l1: number;
  /** Its corners in the order written (x, y, z). */
  corners: number[];
}

function arraysFor(quads: number): GroundArrays {
  const n = quads * 4;
  return {
    position: new Float32Array(n * 3),
    normal: new Float32Array(n * 3),
    uv: new Float32Array(n * 2),
    local: new Float32Array(n * 2),
    size: new Float32Array(n * 2),
    kind: new Float32Array(n),
    shade: new Float32Array(n),
  };
}

/** The quads a chunk's land use is drawn with. */
function landQuads(chunk: ChunkDescription): Quad[] {
  const a = arraysFor(MAX_LAND_QUADS + 1);
  const w = new GroundWriter(a, 0, MAX_LAND_QUADS + 1);
  writeLandUse(w, chunk);
  expect(w.count).toBeLessThanOrEqual(MAX_LAND_QUADS);
  return quadsOf(a, 0, w.count);
}

function quadsOf(a: GroundArrays, from: number, to: number): Quad[] {
  const out: Quad[] = [];
  for (let q = from; q < to; q++) {
    const xs: number[] = [];
    const ys: number[] = [];
    const ls: number[] = [];
    const corners: number[] = [];
    for (let c = 0; c < 4; c++) {
      const v = q * 4 + c;
      xs.push(a.position[v * 3]!);
      ys.push(a.position[v * 3 + 1]!);
      ls.push(-a.position[v * 3 + 2]!);
      corners.push(a.position[v * 3]!, a.position[v * 3 + 1]!, a.position[v * 3 + 2]!);
    }
    out.push({
      kind: a.kind[q * 4]!,
      normal: [a.normal[q * 12]!, a.normal[q * 12 + 1]!, a.normal[q * 12 + 2]!],
      x0: Math.min(...xs),
      x1: Math.max(...xs),
      y0: Math.min(...ys),
      y1: Math.max(...ys),
      l0: Math.min(...ls),
      l1: Math.max(...ls),
      corners,
    });
  }
  return out;
}

const f32 = Math.fround;
const tops = (quads: readonly Quad[], kind: number, y: number): Quad[] => quads.filter((q) => q.kind === kind && q.normal[1] === 1 && q.y0 === f32(y));

/** Chunks with land use to draw: runs of consecutive chunks of many seeds. */
function* runs(seeds: number, length: number): Generator<[ChunkDescription, ChunkDescription]> {
  for (let s = 0; s < seeds; s++) {
    const seed = (s * 2654435761 + 11) >>> 0;
    const from = (s * 37) % 400;
    let previous = generateChunk(seed, from);
    for (let k = from + 1; k <= from + length; k++) {
      const next = generateChunk(seed, k);
      yield [previous, next];
      previous = next;
    }
  }
}

describe('lanes, farm tracks and ditches', () => {
  it('brings every cross track in over the near band’s grass from beyond the poles, above that grass, its ditch opening where the grass ends', () => {
    let tracks = 0;
    let ditches = 0;
    for (const [a] of runs(30, 10)) {
      const quads = landQuads(a);
      // The near band's grass lies flat from the embankment's toe out, at or below the ground
      // (its outer edge sinks under the fields): every cross track's start is beyond the toe,
      // the fence and the poles.
      for (const e of a.near.embankment) expect(e.centre + e.toeHalfWidth).toBeLessThan(LANDUSE_TRACK_INNER_M);
      for (const p of a.near.poles) expect(p.lateral + POLE_RADIUS).toBeLessThan(LANDUSE_TRACK_INNER_M);
      expect(FENCE_LATERAL).toBeLessThan(LANDUSE_TRACK_INNER_M);
      for (const r of a.middle.roads) {
        if (r.kind !== 'track' || r.axis !== 'across' || Math.min(r.x1, a.length) <= Math.max(r.x0, 0)) continue;
        tracks++;
        expect(r.lateral0).toBe(LANDUSE_TRACK_INNER_M);
        // Its top stands clear above the grass all the way in, so neither fights the other's depth.
        const top = tops(quads, GROUND_KIND.track, roadTop(r)).filter((q) => q.l0 === f32(r.lateral0) && q.x0 >= f32(Math.max(r.x0, 0)) - 1e-3);
        expect(top.length).toBeGreaterThan(0);
        expect(roadTop(r)).toBeGreaterThan(0.04);
      }
      // A cross track's ditch draws nothing nearer than the grass's outer edge: it runs in a
      // culvert under it, and comes out at its edge through a grassy bank, in the verge's own grass.
      for (const d of a.middle.ditches) {
        if (d.axis !== 'across' || Math.min(d.x1, a.length) <= Math.max(d.x0, 0)) continue;
        ditches++;
        const mine = quads.filter((q) => (q.kind !== GROUND_KIND.track || q.l0 === f32(Math.max(NEAR_GROUND_OUTER, d.lateral0))) && q.kind !== GROUND_KIND.lane && q.x1 > Math.max(d.x0, 0) + 1e-3 && q.x0 < Math.min(d.x1, a.length) - 1e-3 && q.l1 > d.lateral0 + 1e-3 && q.l0 < d.lateral1 - 1e-3);
        expect(mine.length).toBeGreaterThan(0);
        expect(Math.min(...mine.map((q) => q.l0))).toBe(f32(Math.max(NEAR_GROUND_OUTER, d.lateral0)));
      }
    }
    expect(tracks).toBeGreaterThan(50);
    expect(ditches).toBeGreaterThan(50);
  });

  it('draws a lane by the sea piece after piece with no gap, facing up, a white line along its far side (#301)', () => {
    const [bay] = coastFeaturesIn(7, 20_000, 24_000).filter((f) => f.kind === 'bay');
    const quads: Quad[] = [];
    for (let i = Math.floor((bay!.core[0] - 100) / CHUNK_LENGTH); i * CHUNK_LENGTH < bay!.core[1] + 100; i++) {
      const chunk = generateChunk(7, i);
      const only = { ...chunk, middle: { ...chunk.middle, roads: [], ditches: [] } };
      for (const q of landQuads(only)) quads.push({ ...q, corners: q.corners.map((v, k) => (k % 3 === 0 ? v + chunk.start : v)) });
    }
    const paved = quads.filter((q) => q.kind === GROUND_KIND.lane);
    expect(paved.length).toBeGreaterThan(20);
    expect(quads.filter((q) => q.kind === GROUND_KIND.concrete)).toHaveLength(paved.length);
    // Past its turn at the open end it is gravel.
    const lane = [...paved, ...quads.filter((q) => q.kind === GROUND_KIND.track)];
    expect(lane.length).toBeGreaterThan(paved.length + 10);
    const near = (p: number[], q: Quad): boolean => [0, 1, 2, 3].some((k) => Math.hypot(q.corners[k * 3]! - p[0]!, q.corners[k * 3 + 2]! - p[1]!) < 0.01);
    let ends = 0;
    for (const q of lane) {
      const at = [0, 1, 2, 3].map((k) => [q.corners[k * 3]!, q.corners[k * 3 + 2]!]);
      const turn = (at[1]![1]! - at[0]![1]!) * (at[2]![0]! - at[0]![0]!) - (at[1]![0]! - at[0]![0]!) * (at[2]![1]! - at[0]![1]!);
      expect(turn).toBeGreaterThan(0);
      for (const p of at) if (!lane.some((o) => o !== q && near(p, o))) ends++;
    }
    // Two corners at either end of it alone meet no other piece.
    expect(ends).toBe(4);
  });

  it('draws every road, track and ditch of a chunk where it lies in [0, length), meeting the next chunk’s at the edge with no gap', () => {
    let roads = 0;
    let ditches = 0;
    let across = 0;
    for (const [a, b] of runs(40, 12)) {
      // A lane by the sea is laid in whole pieces, which no chunk cuts (below).
      const [qa, qb] = [a, b].map((c) => landQuads({ ...c, middle: { ...c.middle, seaLanes: [] } })) as [Quad[], Quad[]];
      // Every quad lies in the chunk, and faces out: its winding turns about its normal.
      for (const q of qa) {
        expect(q.x0).toBeGreaterThanOrEqual(0);
        expect(q.x1).toBeLessThanOrEqual(a.length);
        const [p0, p1, p2] = [0, 1, 2].map((i) => q.corners.slice(i * 3, i * 3 + 3)) as [number[], number[], number[]];
        const e1 = [p1[0]! - p0[0]!, p1[1]! - p0[1]!, p1[2]! - p0[2]!];
        const e2 = [p2[0]! - p0[0]!, p2[1]! - p0[1]!, p2[2]! - p0[2]!];
        const cross = [e1[1]! * e2[2]! - e1[2]! * e2[1]!, e1[2]! * e2[0]! - e1[0]! * e2[2]!, e1[0]! * e2[1]! - e1[1]! * e2[0]!];
        expect(cross[0]! * q.normal[0] + cross[1]! * q.normal[1] + cross[2]! * q.normal[2]).toBeGreaterThan(0);
        // Nothing faces away from the line: the camera is always nearer it.
        expect(q.normal[2]).toBeGreaterThanOrEqual(0);
      }
      for (const r of a.middle.roads) {
        const x0 = Math.max(r.x0, 0);
        const x1 = Math.min(r.x1, a.length);
        if (x1 <= x0) continue;
        roads++;
        const kind = r.kind === 'lane' ? GROUND_KIND.lane : GROUND_KIND.track;
        const top = tops(qa, kind, roadTop(r)).filter((q) => q.x0 === f32(x0) && q.x1 === f32(x1) && q.l0 === f32(r.lateral0) && q.l1 === f32(r.lateral1));
        expect(top, `seed ${a.seed} chunk ${a.index} ${r.kind} ${r.id}`).toHaveLength(1);
        // Cut by the chunk's end, it goes on in the next chunk from x = 0, at the same height.
        if (r.x1 > a.length) {
          const next = tops(qb, kind, roadTop(r)).filter((q) => q.x0 === 0 && q.l0 === f32(r.lateral0) && q.l1 === f32(r.lateral1));
          expect(next, `seed ${a.seed} chunk ${b.index} ${r.kind} ${r.id}`).toHaveLength(1);
          expect(top[0]!.x1).toBe(a.length);
        }
      }
      for (const d of a.middle.ditches) {
        const x0 = Math.max(d.x0, 0);
        const x1 = Math.min(d.x1, a.length);
        if (x1 <= x0) continue;
        ditches++;
        // Its rims cover its whole width where it lies in the chunk, and its water runs between
        // them; across the line, from where it comes out of its culvert under the near band's
        // grass (nothing of it drawn nearer), through a grassy bank across its whole width.
        // (Quads are float32: a neighbour's edge may round a hair past this ditch's.)
        const mine = (q: Quad): boolean => q.x1 > x0 + 1e-3 && q.x0 < x1 - 1e-3 && q.l1 > d.lateral0 + 1e-3 && q.l0 < d.lateral1 - 1e-3;
        const rims = tops(qa, GROUND_KIND.concrete, LANDUSE_DITCH_RIM_M).filter(mine);
        const water = tops(qa, GROUND_KIND.water, -LANDUSE_DITCH_WATER_M).filter(mine);
        const area = (qs: Quad[]): number => qs.reduce((s, q) => s + (Math.min(q.x1, x1) - Math.max(q.x0, x0)) * (q.l1 - q.l0), 0);
        const t = LANDUSE_DITCH_WALL_M;
        const opens = d.axis === 'across' ? Math.max(NEAR_GROUND_OUTER, d.lateral0) : d.lateral0;
        const open = d.lateral1 - opens - t;
        if (d.axis === 'across') expect(rims.concat(water).every((q) => q.l0 >= f32(opens) - 1e-3)).toBe(true);
        if (d.axis === 'along') {
          expect(area(rims), `seed ${a.seed} chunk ${a.index} ${JSON.stringify(d)}`).toBeCloseTo((x1 - x0) * 2 * t, 2);
          expect(area(water)).toBeCloseTo((x1 - x0) * (d.lateral1 - d.lateral0 - 2 * t), 2);
        } else {
          across++;
          const rimX = Math.max(0, Math.min(d.x0 + t, x1) - x0) + Math.max(0, x1 - Math.max(d.x1 - t, x0));
          const waterX = Math.max(0, Math.min(d.x1 - t, x1) - Math.max(d.x0 + t, x0));
          expect(area(rims), `seed ${a.seed} chunk ${a.index} ${JSON.stringify(d)}`).toBeCloseTo(rimX * open, 2);
          const bank = tops(qa, GROUND_KIND.track, LANDUSE_DITCH_RIM_M).filter(mine);
          expect(area(bank)).toBeCloseTo((x1 - x0) * t, 2);
          expect(area(water)).toBeCloseTo(waterX * open, 2);
        }
        if (d.x1 > a.length) {
          // Its rim or water goes on from x = 0, as its part in this chunk reaches x = length.
          const edge = (qs: Quad[], x: number, at: 'x0' | 'x1'): Quad[] => qs.filter((q) => q[at] === x && q.l1 > d.lateral0 + 1e-3 && q.l0 < d.lateral1 - 1e-3);
          const here = [...edge(rims, a.length, 'x1'), ...edge(water, a.length, 'x1')];
          expect(here.length).toBeGreaterThan(0);
          const next = [
            ...edge(tops(qb, GROUND_KIND.concrete, LANDUSE_DITCH_RIM_M), 0, 'x0'),
            ...edge(tops(qb, GROUND_KIND.water, -LANDUSE_DITCH_WATER_M), 0, 'x0'),
          ];
          expect(next.map((q) => [q.kind, q.l0, q.l1, q.y0]).sort()).toEqual(here.map((q) => [q.kind, q.l0, q.l1, q.y0]).sort());
          expect(next.length, `seed ${a.seed} chunk ${b.index} ditch ${d.id}`).toBeGreaterThan(0);
        }
      }
    }
    expect(roads).toBeGreaterThan(500);
    expect(ditches).toBeGreaterThan(500);
    expect(across).toBeGreaterThan(100);
  }, 60_000);

  it('runs each crossing’s road on as a lane from the foot of its ramp, at the road’s height', () => {
    let lanes = 0;
    for (let s = 0; s < 40; s++) {
      const seed = (s * 2654435761 + 5) >>> 0;
      for (const f of featuresIn(seed, 0, 20_000)) {
        if (f.kind !== 'crossing') continue;
        const c = f as CrossingFeature;
        const index = Math.floor(((c.roadStart + c.roadEnd) / 2) / CHUNK_LENGTH);
        const chunk = generateChunk(seed, index);
        const lane = chunk.middle.roads.find((r) => r.kind === 'lane' && r.crossing === c.id);
        expect(lane, `seed ${seed} crossing ${c.id}`).toBeDefined();
        expect(lane!.x0 + chunk.start).toBeCloseTo(c.roadStart, 6);
        expect(lane!.x1 + chunk.start).toBeCloseTo(c.roadEnd, 6);
        expect(lane!.lateral0).toBe(LANE_INNER);
        expect(roadTop(lane!)).toBe(CROSSING_ROAD_LIFT_M);
        lanes++;
      }
    }
    expect(lanes).toBeGreaterThan(50);
    expect(LANDUSE_TRACK_TOP_M).toBeGreaterThan(CROSSING_ROAD_LIFT_M);
  });

  it('draws them in the middle slot’s own ground mesh, after its strips, the paddies’ levees and the grassy banks, in its one material', () => {
    const look = createLook(GOLDEN_HOUR);
    const kit = createChunkKit(look, getBakedTextures());
    const slot = new MiddleSlot(kit, GROUND_COVER_DRAW);
    let chunk = generateChunk(7, 2);
    for (let k = 3; chunk.middle.ditches.length === 0; k++) chunk = generateChunk(7, k);
    slot.build(chunk);
    const g = slot.ground.geometry;
    const strips = chunk.middle.groundStrips.filter((s) => GROUND_COVER_DRAW[s.cover] !== 'none' && GROUND_COVER_DRAW[s.cover] !== 'bank').length;
    const quads = landQuads(chunk);
    // The paddies' levees and the banks, between the strips and the land use (render/parcels.ts, render/banks.ts).
    const counter = { count: 0, quad: () => counter.count++ };
    for (const s of chunk.middle.groundStrips) if (GROUND_COVER_DRAW[s.cover] === 'paddy') writeLevees(counter as unknown as GroundWriter, s, chunk.length);
    expect(counter.count).toBeGreaterThan(0);
    for (const s of chunk.middle.groundStrips) if (GROUND_COVER_DRAW[s.cover] === 'bank') writeBank(counter as unknown as GroundWriter, s, chunk.length);
    const levees = counter.count;
    expect(g.drawRange.count / 6).toBe(strips + levees + quads.length);
    expect(slot.ground.material).toBe(kit.groundMaterial);
    // The same quads, after the strips.
    const arrays: GroundArrays = {
      position: g.getAttribute('position').array as Float32Array,
      normal: g.getAttribute('normal').array as Float32Array,
      uv: g.getAttribute('uv').array as Float32Array,
      local: g.getAttribute('aLocal').array as Float32Array,
      size: g.getAttribute('aSize').array as Float32Array,
      kind: g.getAttribute('aKind').array as Float32Array,
      shade: g.getAttribute('aShade').array as Float32Array,
    };
    expect(quadsOf(arrays, strips + levees, strips + levees + quads.length)).toEqual(quads);
    for (const q of quadsOf(arrays, 0, strips)) expect(q.normal).toEqual([0, 1, 0]);
    // Rebuilt for another chunk, in place.
    const before = g.getAttribute('position').array;
    slot.build(generateChunk(7, 40));
    expect(g.getAttribute('position').array).toBe(before);
    slot.dispose();
    kit.dispose();
  });

  it('comes after the paddies’ levees, and these on Low before the strips whose water they hide, by the index alone (#327)', () => {
    const kit = createChunkKit(createLook(GOLDEN_HOUR), getBakedTextures());
    const slot = new MiddleSlot(kit, GROUND_COVER_DRAW);
    const { geometry } = slot.ground;
    const position = geometry.getAttribute('position').array;
    const drawn = (): number[] => {
      const index = geometry.index!;
      const quads: number[] = [];
      for (let i = 0; i < geometry.drawRange.count; i += 6) {
        const v = index.getX(i);
        expect(Array.from({ length: 6 }, (_, k) => index.getX(i + k))).toEqual([v, v + 1, v + 2, v, v + 2, v + 3]);
        quads.push(v / 4);
      }
      return quads;
    };
    const order = (chunk: ReturnType<typeof generateChunk>, low: boolean): void => {
      const quads = drawn();
      const counter = { count: 0, quad: () => counter.count++ };
      for (const s of chunk.middle.groundStrips) if (GROUND_COVER_DRAW[s.cover] === 'paddy') writeLevees(counter as unknown as GroundWriter, s, chunk.length);
      const strips = chunk.middle.groundStrips.filter((s) => GROUND_COVER_DRAW[s.cover] !== 'none' && GROUND_COVER_DRAW[s.cover] !== 'bank').length;
      expect(counter.count).toBeGreaterThan(0);
      // The levees lie after the strips in the vertices, whatever the order.
      const inOrder = quads.map((_, i) => i);
      const levees = inOrder.slice(strips, strips + counter.count);
      const kind = geometry.getAttribute('aKind').array;
      for (const q of levees) expect(kind[q * 4]).toBe(GROUND_KIND.levee);
      expect(quads).toEqual(low ? [...levees, ...inOrder.slice(0, strips), ...inOrder.slice(strips + levees.length)] : inOrder);
    };
    const [a, b] = [generateChunk(7, 2), generateChunk(7, 5)];
    slot.build(a);
    order(a, false);
    slot.nearestFirst(true);
    order(a, true);
    const written = position.slice();
    slot.build(b);
    order(b, true);
    slot.build(a);
    order(a, true);
    slot.nearestFirst(false);
    order(a, false);
    slot.build(b);
    order(b, false);
    slot.build(a);
    expect(position).toEqual(written);
    slot.dispose();
    kit.dispose();
  });

  it('takes its colours from the palette', () => {
    for (const c of [...GOLDEN_HOUR.track, ...LAND.ditch, LAND.ditchWater]) expect(Number.isInteger(c) && c >= 0 && c <= 0xffffff).toBe(true);
  });
});

describe('what keeps off the lanes, farm tracks and ditches', () => {
  const over = (boxes: readonly LandBox[], x0: number, x1: number, l0: number, l1: number): LandBox | undefined =>
    boxes.find((b) => Math.min(b.x1, x1) - Math.max(b.x0, x0) > 1e-6 && Math.min(b.lateral1, l1) - Math.max(b.lateral0, l0) > 1e-6);

  it('no ground strip, village lot (its house or vending machines) or tree overlaps one, over 200 seeds', () => {
    const problems: string[] = [];
    let strips = 0;
    let houses = 0;
    let trees = 0;
    for (let s = 0; s < 200; s++) {
      const seed = (s * 2654435761 + 3) >>> 0;
      // A village and a forest of each seed, and a stretch of the line.
      const from = (s * 53) % 300;
      for (let k = from; k < from + 8; k++) {
        const chunk = generateChunk(seed, k);
        const land = [...chunk.middle.roads, ...chunk.middle.ditches];
        const fail = (what: string, b: LandBox | undefined): void => {
          if (b && problems.length < 20) problems.push(`seed ${seed} chunk ${k}: ${what} on ${JSON.stringify(b)}`);
        };
        for (const g of chunk.middle.groundStrips) {
          strips++;
          fail(`${g.cover} strip ${g.parcel}`, over(land, g.x0, g.x1, g.lateral0, g.lateral1));
        }
        for (const h of chunk.middle.houses) {
          houses++;
          fail('house', over(land, h.x - h.halfX, h.x + h.halfX, h.lateral - h.halfLateral, h.lateral + h.halfLateral));
        }
        for (const v of chunk.middle.vendingMachines) fail('vending machine', over(land, v.x - 0.5, v.x + 0.5, v.lateral - 0.5, v.lateral + 0.5));
        for (const t of chunk.middle.trees) {
          trees++;
          fail(`${t.kind} tree`, over(land, t.x - t.crown, t.x + t.crown, t.lateral - treeDepth(t), t.lateral + treeDepth(t)));
        }
      }
    }
    expect(problems).toEqual([]);
    expect(strips).toBeGreaterThan(10_000);
    expect(houses).toBeGreaterThan(500);
    expect(trees).toBeGreaterThan(5000);
  }, 120_000);

  it('no grass clump stands on one, but between the ruts and at the edges of a farm track away from the line (#302), over 200 seeds', () => {
    const problems: string[] = [];
    let clumps = 0;
    for (let s = 0; s < 200; s++) {
      const seed = (s * 2654435761 + 9) >>> 0;
      const settings = PRESETS[s % 2 === 0 ? 'medium' : 'high'].grass;
      const chunk = generateChunk(seed, (s * 31) % 300);
      const land = [...chunk.middle.roads, ...chunk.middle.ditches];
      const table = grassTable(chunk, settings);
      for (let i = 0; i < table.clumps; i++) {
        const c = clumpAt(table, i, settings);
        if (!c) continue;
        clumps++;
        const b = land.find((r) => c.x > r.x0 && c.x < r.x1 && c.lateral > r.lateral0 && c.lateral < r.lateral1);
        if (b && b.kind === 'track' && b.axis === 'across' && Math.abs(Math.abs((c.x - b.x0) / (b.x1 - b.x0) - 0.5) - TRACK_RUTS.at) >= TRACK_RUTS.half) continue;
        if (b && problems.length < 20) problems.push(`seed ${seed} chunk ${chunk.index}: clump ${i} at ${c.x}, ${c.lateral} on ${JSON.stringify(b)}`);
      }
    }
    expect(problems).toEqual([]);
    expect(clumps).toBeGreaterThan(500_000);
  }, 120_000);
});
