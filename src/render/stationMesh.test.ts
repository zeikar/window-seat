import { describe, expect, it } from 'vitest';
import {
  CHUNK_LENGTH,
  HUT,
  PLATFORM_COPING_M,
  PLATFORM_EDGE_LATERAL_M,
  PLATFORM_HEIGHT_M,
  PLATFORM_SLAB_M,
  PLATFORM_TACTILE_M,
  STATION_RAFTER_WIDTH_M,
  STATION_RAILING_SIZE_M,
  STATION_SEAM_OVERLAP_M,
} from '../config';
import { SEASONS, type Season } from '../sim/season';
import { gaugeIntrusion } from '../world/gauge';
import { loopIntrusion } from '../world/loop';
import { generateChunk, type ChunkDescription } from '../world/generate';
import { nextStop, type StationFeature } from '../world/line';
import { stationLook } from '../world/stationLooks';
import { HUT_ROOFS, STATION_PROP_KINDS, type StationHutProp, type StationProp } from '../world/stations';
import { hutBoards, hutFittings, hutFrame } from './hutMesh';
import { GLORIES } from './fronts/glory';
import { FRONT_CELLS, FRONT_NAMES, MATTE_FROM, type FrontName } from './fronts/layout';
import { CLUMPS, type ClumpName } from './fronts/plants';
import { bandCell, frontCell, paintCell, panelCell, plantCell, DECK_PANELS, PIECE_INSET_PX, STATION_ATLAS_HEIGHT, STATION_ATLAS_SIZE, swatchCell, type AtlasCell } from './stationAtlas';
import { FRAMES, wagonBody, wagonFittings } from './stationMakes';
import { HOUSE_LAMPS } from './houseMesh';
import { SNOW_EDGE_U } from './snow';
import { LAND } from './surface';
import { litCell, MAX_RAFTERS, MAX_STATION_QUADS, STATION_LAMP_KIND, STATION_LAMPS, TrimWriter, writeStation } from './stationMesh';

// The station's one mesh: every quad faces where its normal says, stays with its props and out of
// the gauge, lies in its atlas cell, and runs on across chunk edges with no gap and no end face.

/** The first `count` stations of a seed's line. */
function stations(seed: number, count: number): StationFeature[] {
  const out: StationFeature[] = [];
  let after = -1;
  while (out.length < count) {
    const f = nextStop(seed, after);
    out.push(f);
    after = f.stop;
  }
  return out;
}

interface Quad {
  readonly corners: readonly (readonly [number, number, number])[];
  readonly normal: readonly [number, number, number];
  readonly uv: readonly (readonly [number, number])[];
}
interface Built {
  readonly chunk: ChunkDescription;
  readonly quads: Quad[];
  readonly small: number;
  readonly outlined: number;
  readonly casting: number;
}

const writer = new TrimWriter(MAX_STATION_QUADS);
function build(chunk: ChunkDescription, season?: Season): Built {
  const parts = writeStation(writer, chunk, season);
  expect(writer.dropped).toBe(0);
  const at = (a: Float32Array, v: number, n: number): number[] => [...a.subarray(v * n, v * n + n)];
  const quads = Array.from({ length: writer.count }, (_, q): Quad => ({
    corners: [0, 1, 2, 3].map((i) => at(writer.position, q * 4 + i, 3) as [number, number, number]),
    normal: at(writer.normal, q * 4, 3) as [number, number, number],
    uv: [0, 1, 2, 3].map((i) => at(writer.uv, q * 4 + i, 2) as [number, number]),
  }));
  return { chunk, quads, ...parts };
}
const chunksOf = (seed: number, f: StationFeature): ChunkDescription[] => {
  const out: ChunkDescription[] = [];
  for (let i = Math.floor(f.start / CHUNK_LENGTH); i * CHUNK_LENGTH < f.end; i++) out.push(generateChunk(seed, i));
  return out;
};
const LINE = [7, 11, 12345].flatMap((seed) => stations(seed, 10).map((f) => ({ f, look: stationLook(seed, f.segment), chunks: chunksOf(seed, f).map((c) => build(c)) })));
const built = LINE.map(({ chunks }) => chunks);

const xs = (q: Quad): [number, number] => [Math.min(...q.corners.map((c) => c[0])), Math.max(...q.corners.map((c) => c[0]))];
const laterals = (q: Quad): [number, number] => [Math.min(...q.corners.map((c) => -c[2])), Math.max(...q.corners.map((c) => -c[2]))];
const inCell = (q: Quad, cell: AtlasCell): boolean =>
  q.uv.every(([u, v]) => u >= cell.u0 - 1e-6 && u <= cell.u1 + 1e-6 && v >= cell.v0 - 1e-6 && v <= cell.v1 + 1e-6);

describe('the station mesh', () => {
  it('is looked at here at every make, with everything a station may have', () => {
    expect(new Set(LINE.map(({ look }) => look.make)).size).toBe(9);
    const kinds = new Set(built.flat().flatMap(({ chunk }) => chunk.near.stations.map((p) => p.kind)));
    expect([...kinds].sort()).toEqual([...STATION_PROP_KINDS].sort());
  });

  it('fits its fixed arrays with room to spare, outlines part of it and casts shadows from a little more', () => {
    for (const { quads, outlined, casting } of built.flat()) {
      expect(quads.length).toBeLessThan(MAX_STATION_QUADS);
      expect(outlined).toBeGreaterThan(0);
      expect(casting).toBeGreaterThan(outlined);
      expect(casting).toBeLessThan(quads.length);
    }
  });

  it('drops nothing at any station of many lines, and in no other season has more than in summer', () => {
    let most = 0;
    for (let i = 0; i < 12; i++) {
      const seed = (i * 2654435761 + 7) >>> 0;
      for (const f of stations(seed, 9)) {
        for (const chunk of chunksOf(seed, f)) {
          writeStation(writer, chunk);
          expect(writer.dropped).toBe(0);
          const { count } = writer;
          most = Math.max(most, count);
          for (const season of ['spring', 'autumn', 'winter'] as const) {
            writeStation(writer, chunk, season);
            expect(writer.count, `${season}, ${f.stop}`).toBeLessThanOrEqual(count);
          }
        }
      }
    }
    // With room left in the arrays.
    expect(most).toBeLessThan(MAX_STATION_QUADS * 0.95);
  });

  it('has in no other season what grows in summer alone, in winter none but the hedge, and never more of a mesh than in summer (#363)', () => {
    const cells = (names: readonly FrontName[]): AtlasCell[] => names.map((n) => ((CLUMPS as readonly FrontName[]).includes(n) ? plantCell(n as ClumpName) : frontCell(n)));
    const summers = cells(['sunflower', 'sunflowerBud', 'sunflowerLeaf', 'hydrangeaBlue', 'hydrangeaViolet', 'gloryLeaf', 'gloryLeafDeep']);
    const plain = cells(['geranium', 'marigold', 'petunia', 'border']);
    const showing = (quads: readonly Quad[], of: readonly AtlasCell[]): number => of.filter((cell) => quads.some((q) => inCell(q, cell))).length;
    const seen = { summer: 0, autumn: 0, spring: 0 };
    for (const { chunk, quads, outlined, casting } of built.flat()) {
      const hedge = quads.filter((q) => inCell(q, plantCell('hedge'))).length;
      for (const season of SEASONS) {
        const now = build(chunk, season);
        // Summer is what there is when nobody asks.
        if (season === 'summer') expect(now.quads).toEqual(quads);
        else expect(showing(now.quads, summers), season).toBe(0);
        if (season === 'winter') expect(showing(now.quads, plain)).toBe(0);
        else seen[season] += season === 'summer' ? showing(now.quads, summers) : showing(now.quads, plain);
        expect(now.quads.length, season).toBeLessThanOrEqual(quads.length);
        expect([now.outlined <= outlined, now.casting <= casting], season).toEqual([true, true]);
        if (chunk.near.stations.some((p) => p.style.back === 'hedge')) expect(now.quads.filter((q) => inCell(q, plantCell('hedge'))), season).toHaveLength(hedge);
      }
    }
    for (const n of Object.values(seen)) expect(n).toBeGreaterThan(10);
  });

  it('winds every quad to face along its normal, all of unit length', () => {
    for (const { quads } of built.flat()) {
      for (const { corners: [a, b, c, d], normal } of quads) {
        const u = c!.map((v, i) => v - a![i]!) as [number, number, number];
        const w = d!.map((v, i) => v - b![i]!) as [number, number, number];
        const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]] as const;
        expect(Math.hypot(...normal)).toBeCloseTo(1, 4);
        expect(n[0] * normal[0] + n[1] * normal[1] + n[2] * normal[2]).toBeGreaterThan(0);
      }
    }
  });

  it('keeps every vertex above the ground, by its platform and out of the structure gauge', () => {
    for (const { f, chunk, quads } of LINE.flatMap(({ f, chunks }) => chunks.map((c) => ({ f, ...c })))) {
      const platform = chunk.near.stations.find((p) => p.kind === 'platform')!;
      // To the platform's back, or that of what stands past it, a house, a forecourt or a great tree.
      const back = Math.max(...chunk.near.stations.map((p) => p.lateral1));
      if (['roof', 'hut'].includes(platform.style.make) && !platform.style.forecourt && !platform.style.tree) expect(back).toBe(platform.lateral1);
      // A thing standing at a chunk's edge is whole in the chunk its middle is in.
      const from = Math.min(...chunk.near.stations.map((p) => p.x0));
      const to = Math.max(...chunk.near.stations.map((p) => p.x1));
      for (const quad of quads) {
        const [[x0, x1], [lateral0, lateral1]] = [xs(quad), laterals(quad)];
        const heights = quad.corners.map((c) => c[1]);
        const box = { source: 'near.stations', kind: 'quad', x0, x1, lateral0, lateral1, bottom: Math.min(...heights), top: Math.max(...heights) };
        expect(gaugeIntrusion(box, chunk.start)?.name).toBeUndefined();
        expect(loopIntrusion(box, chunk.start, f)?.name).toBeUndefined();
        // By its platform: across the loop where the doors open on the left.
        expect(lateral0).toBeGreaterThanOrEqual(platform.lateral0 - 1e-3);
        expect(x0).toBeGreaterThanOrEqual(from - STATION_SEAM_OVERLAP_M - 1e-3);
        expect(x1).toBeLessThanOrEqual(to + STATION_SEAM_OVERLAP_M + 1e-3);
        expect(box.bottom).toBeGreaterThanOrEqual(-1e-3);
        expect(lateral1).toBeLessThanOrEqual(back + (back > platform.lateral1 + 1 ? 2 : 0.02));
      }
    }
  });

  it('lays turf and bark piece by piece from well inside their pictures, so that no edge of a piece shows in its smaller levels', () => {
    for (const name of ['turf', 'bark'] as const) {
      const cell = frontCell(name);
      const [du, dv] = [PIECE_INSET_PX - 0.6, PIECE_INSET_PX - 0.6].map((px, i) => px / [STATION_ATLAS_SIZE, STATION_ATLAS_HEIGHT][i]!) as [number, number];
      let laid = 0;
      for (const { quads } of built.flat()) {
        for (const { uv } of quads) {
          // A lamp's kind and moment go in whole numbers under the place (surface.ts, lampU).
          const at = uv.map(([u, v]) => [u - Math.floor(u), v] as const);
          if (!at.every(([u, v]) => u > cell.u0 && u < cell.u1 && v > cell.v0 && v < cell.v1)) continue;
          laid++;
          for (const [u, v] of at) {
            expect(Math.min(u - cell.u0, cell.u1 - u)).toBeGreaterThan(du);
            expect(Math.min(v - cell.v0, cell.v1 - v)).toBeGreaterThan(dv);
          }
        }
      }
      expect(laid, name).toBeGreaterThan(200);
    }
  });

  it('writes the pots, too small for a map of shadows, before all else', () => {
    let pots = 0;
    for (const { chunk, quads, small } of built.flat()) {
      const row = chunk.near.stations.filter((p) => p.kind === 'pots');
      expect(small > 0).toBe(row.length > 0);
      pots += row.length;
      for (const q of quads.slice(0, small)) expect(row.some((p) => xs(q)[0] > p.x0 - 0.3 && xs(q)[1] < p.x1 + 0.3 && laterals(q)[0] > p.lateral0 - 0.2 && laterals(q)[1] < p.lateral1 + 0.3)).toBe(true);
    }
    expect(pots).toBeGreaterThan(3);
  });

  it('lays tactile paving the whole length of the platform, behind the white line, level with its top', () => {
    const dots = bandCell('dots');
    for (const { chunk, quads } of built.flat()) {
      const platform = chunk.near.stations.find((p) => p.kind === 'platform')!;
      const l0 = platform.across + PLATFORM_EDGE_LATERAL_M + PLATFORM_COPING_M;
      const paving = quads.filter((q) => q.normal[1] > 0.99 && Math.abs(laterals(q)[0] - l0) < 1e-3 && q.uv.every(([, v]) => v >= dots.v0 - 1e-6 && v <= dots.v1 + 1e-6));
      const edge = paving.filter((q) => Math.abs(laterals(q)[1] - l0 - PLATFORM_TACTILE_M) < 1e-3);
      expect(edge.length).toBe(1);
      expect(xs(edge[0]!)[0]).toBeCloseTo(platform.x0, 3);
      expect(xs(edge[0]!)[1]).toBeCloseTo(platform.x1, 3);
      for (const [, y] of edge[0]!.corners) expect(y).toBeCloseTo(PLATFORM_HEIGHT_M, 4);
    }
  });

  it('draws every rafter of a roof once, over all its chunks', () => {
    let roofs = 0;
    for (const { look, chunks } of LINE) {
      if (!look.roofed) continue; // No roof but a hut's, below, or a house's.
      roofs++;
      const cell = FRAMES[look.frame].beam;
      const undersides = chunks.flatMap(({ quads }) =>
        quads.filter((q) => q.normal[1] < -0.9 && inCell(q, cell) && Math.abs(xs(q)[1] - xs(q)[0] - STATION_RAFTER_WIDTH_M) < 1e-3),
      );
      expect(undersides.length).toBe(MAX_RAFTERS);
    }
    expect(roofs).toBeGreaterThan(2);
  });

  it('lays a white lip along a waiting hut’s eaves in winter, and leaves its roof’s seams under the snow (#368)', () => {
    const hut = built.flat().flatMap(({ chunk }) => chunk.near.stations).find((p): p is StationHutProp => p.kind === 'hut')!;
    const draw = (planted: TrimWriter['planted']): { edges: number; deepest: number; quads: number } => {
      const was = writer.planted;
      Object.assign(writer, { planted, count: 0, across: 0 });
      hutFrame(writer, hut);
      const frame = writer.count;
      hutFittings(writer, hut);
      let [edges, deepest] = [0, 0];
      for (let i = 0; i < writer.count; i++) {
        // What the surfaces' shader takes for snow.
        if (!(writer.uv[i * 8]! > SNOW_EDGE_U / 2 && writer.uv[i * 8]! < 2 * SNOW_EDGE_U)) continue;
        edges++;
        const ys = [0, 1, 2, 3].map((c) => writer.position[(i * 4 + c) * 3 + 1]!);
        expect(Math.min(...ys)).toBeGreaterThan(hut.bottom + 1.8);
        deepest = Math.max(deepest, Math.max(...ys) - Math.min(...ys));
      }
      const quads = writer.count - frame;
      Object.assign(writer, { planted: was });
      return { edges, deepest, quads };
    };
    const [summer, winter] = [draw('summers'), draw('bare')];
    expect(summer.edges).toBe(0);
    expect(winter.edges).toBeGreaterThan(3);
    expect(winter.deepest).toBeGreaterThan(0.1);
    expect(winter.quads).toBeLessThan(summer.quads);
  });

  it('draws a waiting hut inside its box, in the paint of its roof, however it is built', () => {
    const base = built.flat().flatMap(({ chunk }) => chunk.near.stations).find((p): p is StationHutProp => p.kind === 'hut')!;
    const seen = new Map<string, number>();
    for (const roof of HUT_ROOFS) {
      for (const halfOpen of [false, true]) {
        for (const side of [-1, 1] as const) {
          const hut: StationHutProp = { ...base, look: { roof, halfOpen, side } };
          writer.count = 0;
          writer.across = 0;
          hutFrame(writer, hut);
          hutBoards(writer, hut);
          hutFittings(writer, hut);
          expect(writer.dropped).toBe(0);
          let [lo, hi] = [Infinity, -Infinity];
          for (let i = 0; i < writer.count * 4; i++) {
            const [x, y, z] = [0, 1, 2].map((n) => writer.position[i * 3 + n]!) as [number, number, number];
            // Bargeboards, caps and drip edges stand a few centimetres proud of the box.
            expect(x).toBeGreaterThan(hut.x0 - 0.04);
            expect(x).toBeLessThan(hut.x1 + 0.04);
            expect(y).toBeGreaterThanOrEqual(hut.bottom - 1e-3);
            expect(y).toBeLessThan(hut.top + 0.04);
            expect(-z).toBeGreaterThan(hut.lateral0 - 0.03);
            expect(-z).toBeLessThan(hut.lateral1 + 0.03);
            [lo, hi] = [Math.min(lo, y), Math.max(hi, y)];
          }
          expect(lo).toBeCloseTo(hut.bottom, 3);
          expect(hi).toBeGreaterThan(hut.top - 0.02);
          seen.set(`${roof} ${halfOpen} ${side}`, writer.count);
        }
      }
    }
    // The boarded half is more; the side it stands on and its paint are not.
    for (const roof of HUT_ROOFS) {
      expect(seen.get(`${roof} true 1`)).toBe(seen.get(`${roof} true -1`));
      expect(seen.get(`${roof} true 1`)!).toBeGreaterThan(seen.get(`${roof} false 1`)!);
    }
    expect(HUT.topM).toBeGreaterThan(HUT.eavesM);
  });

  it('draws an old wagon whose paint flakes off its boards and never over a window, with nothing of its doorway through the roof (#331)', () => {
    const found = built.flat().flatMap(({ chunk }) => chunk.near.stations).find((p) => p.kind === 'wagon')!;
    const quadsFrom = (from: number): Quad[] =>
      Array.from({ length: writer.count - from }, (_, q): Quad => {
        const at = (a: Float32Array, i: number, n: number): number[] => [...a.subarray(((from + q) * 4 + i) * n, ((from + q) * 4 + i) * n + n)];
        return { corners: [0, 1, 2, 3].map((i) => at(writer.position, i, 3) as [number, number, number]), normal: at(writer.normal, 0, 3) as [number, number, number], uv: [0, 1, 2, 3].map((i) => at(writer.uv, i, 2) as [number, number]) };
      });
    const ys = (q: Quad): [number, number] => [Math.min(...q.corners.map((c) => c[1])), Math.max(...q.corners.map((c) => c[1]))];
    const glass = litCell(swatchCell('glass'), 'room', 0.14);
    const flaked = [swatchCell('undercoat'), swatchCell('rust')];
    for (const side of [1, -1] as const) {
      for (let segment = 0; segment < 40; segment++) {
        const p = { ...found, segment, style: { ...found.style, side, age: 2 as const } } as StationProp;
        writer.count = 0;
        wagonBody(writer, p);
        const body = quadsFrom(0);
        const from = writer.count;
        wagonFittings(writer, p);
        const fittings = quadsFrom(from);
        // How high the roof is over a place across it.
        const roof = body.filter((q) => q.normal[1] > 0.5 && xs(q)[0] <= p.x0 + 1e-3 && xs(q)[1] >= p.x1 - 1e-3 && ys(q)[1] > p.top - 0.31);
        const over = (l: number): number => {
          for (const q of roof) {
            const [a, b] = [q.corners[0]!, q.corners[2]!];
            const t = (-l - a[2]) / (b[2] - a[2]);
            if (t >= 0 && t <= 1) return a[1] + (b[1] - a[1]) * t;
          }
          return Infinity;
        };
        expect(roof.length).toBeGreaterThan(3);
        for (const q of fittings) for (const [, y, z] of q.corners) if (-z > p.lateral0 + 0.01) expect(y, `${side} ${segment}: a wall through the roof`).toBeLessThan(over(-z));
        const panes = fittings.filter((q) => inCell(q, glass));
        const frames = fittings.filter((q) => inCell(q, paintCell('railing')));
        expect(panes.length).toBeGreaterThan(1);
        const round = panes.map((g) => {
          const frame = frames.find((q) => xs(q)[0] < xs(g)[0] - 0.03 && xs(q)[1] > xs(g)[1] + 0.03 && ys(q)[0] < ys(g)[0] - 0.03 && ys(q)[1] > ys(g)[1] + 0.03);
          expect(frame, `${side} ${segment}: a pane with no frame`).toBeDefined();
          expect(laterals(frame!)[0]).toBeGreaterThan(laterals(g)[0]);
          // And before the wall or the door it is on.
          const before = body.filter((q) => q.normal[2] > 0.5 && xs(q)[0] < xs(g)[0] && xs(q)[1] > xs(g)[1] && ys(q)[0] < ys(g)[0] && ys(q)[1] > ys(g)[1]);
          for (const q of before) expect(laterals(q)[0], `${side} ${segment}: a frame behind its wall`).toBeGreaterThan(laterals(frame!)[1]);
          return frame!;
        });
        const flakes = fittings.filter((q) => flaked.some((c) => inCell(q, c)) && ys(q)[0] > p.bottom + 0.55 && ys(q)[1] < p.top - 0.35);
        expect(flakes.length).toBeGreaterThan(6);
        for (const q of flakes) for (const f of round) {
          expect(xs(q)[1] <= xs(f)[0] || xs(q)[0] >= xs(f)[1] || ys(q)[1] <= ys(f)[0] || ys(q)[0] >= ys(f)[1], `${side} ${segment}: a flake on a window`).toBe(true);
        }
        // Nor in the plane of the pale band, which it would tear.
        const band = fittings.filter((q) => inCell(q, swatchCell('plaster')));
        for (const q of flakes) for (const b of band) expect(Math.abs(laterals(q)[0] - laterals(b)[0])).toBeGreaterThan(0.003);
      }
    }
  });

  it('meets the next chunk at a cut: slabs end on the edge at a joint, long pieces run past it, and neither has an end face', () => {
    const deck = [...Array.from({ length: DECK_PANELS }, (_, i) => panelCell('deck', i)), swatchCell('asphalt'), swatchCell('earth')];
    let cuts = 0;
    expect(CHUNK_LENGTH % PLATFORM_SLAB_M).toBe(0);
    for (const chunks of built) {
      for (let i = 0; i + 1 < chunks.length; i++) {
        const [a, b] = [chunks[i]!, chunks[i + 1]!];
        const length = a.chunk.length;
        cuts++;
        // A station house or a wagon over the edge, whole in one of the two.
        const over = ({ chunk }: Built, edge: number): boolean => chunk.near.stations.some((p) => (p.kind === 'house' || p.kind === 'wagon') && p.x0 < edge && p.x1 > edge);
        const taken = over(a, length) || over(b, 0);
        for (const [side, edge, out] of [[a, length, 1], [b, 0, -1]] as const) {
          const slabs = side.quads.filter((q) => q.normal[1] > 0.99 && Math.abs(q.corners[0]![1] - PLATFORM_HEIGHT_M) < 1e-3 && deck.some((c) => inCell(q, c)));
          const reach = slabs.map((q) => xs(q)[out > 0 ? 1 : 0]);
          expect(out > 0 ? Math.max(...reach) : Math.min(...reach)).toBeCloseTo(edge, 3);
          // The strip of dirt under the joint, the rails and the beams: past the edge by the overlap, never more.
          // (But for what stands over the edge, whole in the chunk its middle is in, as a railing post may.)
          const standing = side.chunk.near.stations.filter((p) => !['platform', 'roof', 'railing'].includes(p.kind));
          const laterals = (q: Quad): number[] => q.corners.map((c) => -c[2]);
          const inside = (q: Quad): boolean => standing.some((p) => xs(q)[0] >= p.x0 - 0.1 && xs(q)[1] <= p.x1 + 0.1 && Math.min(...laterals(q)) >= p.lateral0 - 0.1 && Math.max(...laterals(q)) <= p.lateral1 + 0.1) || xs(q).every((x) => Math.abs(Math.abs(x - edge) - STATION_RAILING_SIZE_M / 2) < 1e-3);
          const past = side.quads.filter((q) => out * (xs(q)[out > 0 ? 1 : 0] - edge) > 1e-3 && !inside(q));
          // The face and the top of each piece that goes on, and of no other: the platform's body; the low kerb, and on it two rails, or
          // the one hedge or course of stone there is instead, but where a house or a wagon stands in their line; and a roof's beams besides.
          const { back, roofed } = side.chunk.near.stations[0]!.style;
          const pieces = 1 + (taken ? 0 : { rails: 3, pickets: 3, hedge: 2, brick: 2 }[back]);
          if (roofed) expect(past.length).toBeGreaterThanOrEqual(2 * pieces);
          else expect(past, `${back}, ${taken}`).toHaveLength(2 * pieces);
          for (const q of past) {
            expect(Math.abs(xs(q)[out > 0 ? 1 : 0] - edge)).toBeCloseTo(STATION_SEAM_OVERLAP_M, 3);
            expect(Math.abs(q.normal[0]), 'an end face at a cut').toBeLessThan(0.5);
          }
          const dirt = side.quads.filter((q) => q.normal[1] > 0.99 && inCell(q, paintCell('joint')) && Math.abs(xs(q)[out > 0 ? 1 : 0] - edge - out * STATION_SEAM_OVERLAP_M) < 1e-3);
          expect(dirt).toHaveLength(1);
          expect(dirt[0]!.corners[0]![1]).toBeLessThan(PLATFORM_HEIGHT_M);
          expect(dirt[0]!.corners[0]![1]).toBeGreaterThan(PLATFORM_HEIGHT_M - 0.01);
        }
      }
    }
    expect(cuts).toBeGreaterThan(3);
  });

  it('wears no kept station, and every other in its joints, on its posts and at its edge', () => {
    // What age brings, by its paints; none of them is anything else's.
    const worn = (['moss', 'mossDark', 'crack', 'damp', 'mended', 'rust', 'rustDark', 'undercoat', 'bareWood', 'bladeTip', 'blade', 'bladeDark'] as const).map(swatchCell);
    const drawn = FRONT_NAMES.filter((name) => FRONT_CELLS[name][1] >= MATTE_FROM && name !== 'bark').map(frontCell);
    for (const { look, chunks } of LINE) {
      const n = chunks.flatMap(({ quads }) => quads).filter((q) => [...worn, ...drawn].some((cell) => inCell(q, cell))).length;
      if (look.age === 0) expect(n, look.make).toBe(0);
      else expect(n, look.make).toBeGreaterThan(150);
    }
  });

  it('shuts its morning glories towards the evening, one after another, and has them open by day', () => {
    const { flower } = STATION_LAMP_KIND;
    const { x, y, z, w: shine } = STATION_LAMPS[flower]!;
    // Over to the picture below, with no light of its own.
    expect([x, z, shine]).toEqual([0, 0, 0]);
    for (const name of GLORIES) {
      const [open, shut] = [frontCell(name), frontCell(`${name}Shut`)];
      expect(open.v0 + y).toBeCloseTo(shut.v0, 6);
      expect(open.u0).toBe(shut.u0);
    }
  });

  it('has a mark for the land behind it that no lamp shares: beyond the lamps’ light, and with no puddles', () => {
    const { land } = STATION_LAMP_KIND;
    const { x, y, z, w: shine } = STATION_LAMPS[land]!;
    expect([x, y, z, shine]).toEqual([0, 0, -LAND, LAND]);
    // No other kind of lamp, nor any house's, is taken for it.
    for (const k of [...STATION_LAMPS.filter((_, i) => i !== land), ...HOUSE_LAMPS]) expect(k.z < 0 && k.z > -2 * LAND).toBe(false);
  });
});
