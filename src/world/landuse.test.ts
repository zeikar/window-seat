import { describe, expect, it } from 'vitest';
import {
  CHUNK_LENGTH,
  COAST_LAND_STEP_M,
  FARMLAND,
  FIELD_BANK,
  GROUND_ROW_EDGES,
  HAMLET_LOT_MIN_DEPTH_M,
  HOUSE_LOT_M,
  LANDUSE_BLOCK_JITTER,
  LANDUSE_BLOCK_M,
  LANDUSE_DITCH_WIDTH_M,
  LANDUSE_PARCEL_MIN_DEPTH_M,
  LANDUSE_PARCEL_MIN_LENGTH_M,
  LANDUSE_ROW_EDGE_JITTER_M,
  LANDUSE_ROW_EDGES,
  LANDUSE_TRACK_INNER_M,
  LANDUSE_TRACK_WIDTH_M,
  LANDUSE_VERGE,
  MIDDLE_BAND_MAX,
  MIDDLE_BAND_MIN,
  STATION_YARD_LATERAL_M,
  TUNNEL_HILL_OUTER,
  VILLAGE_FEATURE_CLEARANCE_M,
} from '../config';
import { biomeWeights, segmentStart, segmentStretches } from './biomes';
import { landReach, landReachOver } from './coast';
import { chunkStart, generateChunk } from './generate';
import { gaugeIntrusion, type Footprint } from './gauge';
import {
  frontsRoad,
  generateLandUse,
  LANE_INNER,
  landDitchFootprints,
  landParcelFootprints,
  landRoadFootprints,
  landUseAt,
  landUseIn,
  MAX_LAND_DITCHES_PER_CHUNK,
  MAX_LAND_PARCELS_PER_CHUNK,
  MAX_LAND_ROADS_PER_CHUNK,
  PARCEL_KINDS,
  standsOnOpenField,
  type LandBox,
  type LandItem,
  type LandParcel,
  type LandRoad,
  type LandUse,
} from './landuse';
import { featuresIn, nextFeature, type LineFeature } from './line';
import { tunnelHillReach } from './tunnel';
import { clearOfFeatures } from './villages';

/** 200 seeds spread over the uint32 range, and where along the line each one's run of chunks starts. */
const SEEDS = Array.from({ length: 200 }, (_, i) => (Math.imul(i + 1, 0x9e3779b1) >>> 0) % 0xffffffff);
const RUN_STARTS = [-40, 0, 37, 5000, -123_456, 1_000_000];
/** Seeds for the heavier geometric sweeps. */
const SWEEP_SEEDS = SEEDS.slice(0, 30);
const EPS = 1e-6;

const items = (l: LandUse): LandItem[] => [...l.roads, ...l.ditches, ...l.parcels];
const area = (a: LandBox, b: LandBox): boolean =>
  Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) > EPS && Math.min(a.lateral1, b.lateral1) - Math.max(a.lateral0, b.lateral0) > EPS;
/** Whether two rectangles share an edge along a positive length. */
const adjoin = (a: LandBox, b: LandBox): boolean => {
  const alongX = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
  const alongL = Math.min(a.lateral1, b.lateral1) - Math.max(a.lateral0, b.lateral0);
  const touchX = Math.abs(a.x1 - b.x0) <= EPS || Math.abs(b.x1 - a.x0) <= EPS;
  const touchL = Math.abs(a.lateral1 - b.lateral0) <= EPS || Math.abs(b.lateral1 - a.lateral0) <= EPS;
  return (touchX && alongL > EPS) || (touchL && alongX > EPS);
};

/** An item moved along the line by `by` (m), its lot with it. */
function moved<T extends LandItem>(item: T, by: number): T {
  const box = <B extends LandBox>(b: B): B => ({ ...b, x0: b.x0 + by, x1: b.x1 + by });
  if ('shrine' in item && item.shrine) {
    const { gate, hall, swept } = item.shrine;
    return { ...box(item), shrine: { ...item.shrine, gate: { ...gate, x: gate.x + by }, hall: { ...hall, x: hall.x + by }, swept: swept.map(box) } };
  }
  if ('sacred' in item && item.sacred) {
    const g = item.sacred;
    return { ...box(item), sacred: { ...g, apron: box(g.apron), path: g.path.map(box), rise: box(g.rise), axis: g.axis + by, hall: g.hall + by } };
  }
  if ('farm' in item && item.farm) return { ...box(item), farm: { ...item.farm, yard: box(item.farm.yard) } };
  if (!('lot' in item) || !item.lot) return box(item);
  const { entrance, yard, garden } = item.lot;
  return { ...box(item), lot: { ...item.lot, entrance: { ...entrance, x: entrance.x + by }, yard: yard && box(yard), garden: box(garden) } };
}

/** Whether two plain values are the same, their numbers within 1e-6. */
function alike(a: unknown, b: unknown): boolean {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) < 1e-6;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return a === b;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => alike((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/** A small seeded PRNG for sample points (mulberry32). */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * World spans to sweep for a seed: from before the station the ride opens at through the opening (a crossing, a tunnel and a station), the next
 * segment, and round the first coast stretch and the first bridge, if any are near.
 */
function spansOf(seed: number): [number, number][] {
  const out: [number, number][] = [[-1000, segmentStart(seed, 2)]];
  for (let k = 2; k < 12; k++) {
    const coast = segmentStretches(seed, k).find((s) => s.biome === 'coast');
    if (coast) {
      out.push([coast.start - 400, coast.end + 400]);
      break;
    }
  }
  const bridge = nextFeature(seed, 'bridge', segmentStart(seed, 2), 10);
  if (bridge) out.push([bridge.start - 400, bridge.end + 400]);
  return out;
}

/** The items of a world span, sorted by x0, with a lookup of those holding a point. */
function indexed(list: readonly LandItem[]): { sorted: LandItem[]; at: (x: number, lateral: number) => LandItem[] } {
  const sorted = [...list].sort((a, b) => a.x0 - b.x0);
  const longest = Math.max(...sorted.map((i) => i.x1 - i.x0));
  return {
    sorted,
    at(x, lateral) {
      let lo = 0;
      let hi = sorted.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if ((sorted[mid] as LandItem).x0 < x - longest) lo = mid + 1;
        else hi = mid;
      }
      const out: LandItem[] = [];
      for (let i = lo; i < sorted.length && (sorted[i] as LandItem).x0 <= x; i++) {
        const it = sorted[i] as LandItem;
        if (x >= it.x0 && x < it.x1 && lateral >= it.lateral0 && lateral < it.lateral1) out.push(it);
      }
      return out;
    },
  };
}

/** The deepest a parcel can be across the line (m): the outer row at its shallowest edge. */
const DEEPEST = MIDDLE_BAND_MAX - (LANDUSE_ROW_EDGES[1] ?? 0);
/** How far along the line an exclusion's cut may leave land out beyond it (m): a dropped piece and the coast's sampling. */
const ROUND_ALONG = LANDUSE_PARCEL_MIN_LENGTH_M + 2 * COAST_LAND_STEP_M;

/**
 * Whether a point must be covered by the layout: it lies clear of every exclusion village
 * content keeps out of (world/villages.ts), rounded out by what the layout may leave beside an
 * exclusion: a piece shorter than a parcel along the line, and across it a whole parcel's depth
 * (a tunnel's flank and the coast cut a parcel by its outer edge), or the inner row beside a
 * station's yard.
 */
function mustBeLand(features: readonly LineFeature[], reach: (x0: number, x1: number) => number, x: number, lateral: number): boolean {
  const c = VILLAGE_FEATURE_CLEARANCE_M + ROUND_ALONG;
  for (const f of features) {
    if (f.kind === 'crossing') continue;
    if (f.kind === 'station' && lateral >= STATION_YARD_LATERAL_M + LANDUSE_ROW_EDGE_JITTER_M) continue;
    const reach = f.kind === 'tunnel' ? tunnelHillReach(Math.min(lateral + DEEPEST, TUNNEL_HILL_OUTER)) : 0;
    if (x > f.start - reach - c && x < f.end + reach + c) return false;
  }
  return lateral + DEEPEST < reach(x - ROUND_ALONG, x + ROUND_ALONG);
}

/**
 * A lower bound of landReachOver(x0, x1) for a seed, from landReach cached on the
 * COAST_LAND_STEP_M grid one step beyond both ends: landReach is monotone between grid points
 * (the coast weight rises or falls through a transition), so the least grid value bounds it.
 */
function reachBelow(seed: number): (x0: number, x1: number) => number {
  const cache = new Map<number, number>();
  return (x0, x1) => {
    let r = Infinity;
    for (let m = Math.floor(x0 / COAST_LAND_STEP_M); m <= Math.ceil(x1 / COAST_LAND_STEP_M); m++) {
      let v = cache.get(m);
      if (v === undefined) {
        v = landReach(seed, m * COAST_LAND_STEP_M);
        cache.set(m, v);
      }
      r = Math.min(r, v);
    }
    return r;
  };
}

describe('land use', () => {
  // In two halves, each well inside CI's time for one test.
  it.each([1, 2])('is deterministic: the same chunks whatever came first, and a span is its chunks joined (200 seeds × 50 chunks, half %i)', (half) => {
    let compared = 0;
    const problems: string[] = [];
    SEEDS.forEach((seed, n) => {
      if (n % 2 !== half - 1) return;
      const from = RUN_STARTS[n % RUN_STARTS.length] as number;
      const forward: LandUse[] = [];
      for (let k = from; k < from + 50; k++) forward.push(generateLandUse(seed, chunkStart(k), chunkStart(k + 1)));
      // Other seeds and places in between push this seed's segments out of the cache.
      for (let j = 0; j < 12; j++) landUseIn((seed + 1 + j) >>> 0, chunkStart(from) + j * 3000, chunkStart(from) + j * 3000 + 1);
      for (let k = from + 49; k >= from; k--) {
        const again = generateLandUse(seed, chunkStart(k), chunkStart(k + 1));
        if (JSON.stringify(again) !== JSON.stringify(forward[k - from])) problems.push(`chunk ${k}, seed ${seed}: differs`);
        compared++;
      }
      // The span in one piece holds exactly the items of its chunks, each whole and with its id.
      const whole = landUseIn(seed, chunkStart(from), chunkStart(from + 50));
      for (const kind of ['roads', 'ditches', 'parcels'] as const) {
        const joined = new Map<number, LandItem>();
        forward.forEach((chunk, i) => {
          const start = chunkStart(from + i);
          for (const item of chunk[kind]) {
            const world = moved(item, start);
            const seen = joined.get(item.id);
            // An item cut by a chunk edge is the same item in both chunks.
            if (seen && !alike(seen, world)) problems.push(`${kind} ${item.id}, seed ${seed}: differs between chunks`);
            if (!seen) joined.set(item.id, world);
          }
        });
        if (joined.size !== whole[kind].length) problems.push(`${kind}, seed ${seed}: ${joined.size} joined, ${whole[kind].length} whole`);
        for (const item of whole[kind]) {
          const got = joined.get(item.id);
          if (!got || !alike(got, item)) problems.push(`${kind} ${item.id}, seed ${seed}: not as in the span`);
        }
      }
    });
    expect(problems).toEqual([]);
    expect(compared).toBe((SEEDS.length / 2) * 50);
  });

  it('is what a chunk description holds, as plain JSON-able data', () => {
    for (const seed of SEEDS.slice(0, 5)) {
      for (const k of [-3, 0, 4, 17]) {
        const chunk = generateChunk(seed, k);
        const land = generateLandUse(seed, chunk.start, chunk.start + chunk.length);
        expect(chunk.middle.roads).toEqual(land.roads);
        expect(chunk.middle.ditches).toEqual(land.ditches);
        expect(chunk.middle.parcels).toEqual(land.parcels);
        expect(JSON.parse(JSON.stringify(land))).toEqual(land);
        // Every item overlaps the chunk.
        for (const i of items(land)) expect(i.x1 > 0 && i.x0 < chunk.length).toBe(true);
      }
    }
  });

  it('covers every land point of the middle band with exactly one road, track, ditch or parcel, and none overlap', () => {
    let covered = 0;
    let required = 0;
    let points = 0;
    const overlaps: string[] = [];
    const gaps: string[] = [];
    for (const seed of SWEEP_SEEDS) {
      const random = prng(seed);
      for (const [from, to] of spansOf(seed)) {
        const land = landUseIn(seed, from, to);
        const { sorted, at } = indexed(items(land));
        // No two items overlap by any area.
        for (let i = 0; i < sorted.length; i++) {
          const a = sorted[i] as LandItem;
          for (let j = i + 1; j < sorted.length && (sorted[j] as LandItem).x0 < a.x1; j++) {
            const b = sorted[j] as LandItem;
            if (area(a, b)) overlaps.push(`${a.kind} ${a.id} and ${b.kind} ${b.id}, seed ${seed}`);
          }
        }
        const features = featuresIn(seed, from - 400, to + 400);
        const reach = reachBelow(seed);
        for (let n = 0; n < 4000; n++) {
          const x = from + 300 + random() * (to - from - 600);
          const lateral = MIDDLE_BAND_MIN + random() * (MIDDLE_BAND_MAX - MIDDLE_BAND_MIN);
          const here = at(x, lateral);
          points++;
          if (here.length > 1) overlaps.push(`${here.length} items at ${x}, ${lateral}, seed ${seed}`);
          if (here.length === 1) covered++;
          if (!mustBeLand(features, reach, x, lateral)) continue;
          required++;
          if (here.length === 0) gaps.push(`nothing at ${x}, ${lateral}, seed ${seed}`);
        }
      }
    }
    expect(overlaps).toEqual([]);
    expect(gaps).toEqual([]);
    // The spans hold the exclusions, yet most sample points must be land, and are.
    expect(required / points).toBeGreaterThan(0.4);
    expect(covered).toBeGreaterThanOrEqual(required);
  });

  it('keeps everything but the crossings\u2019 lanes out of the exclusions village content keeps out of (the cross tracks, their ditches and a hamlet\u2019s lanes pass a station\u2019s yard)', () => {
    let checked = 0;
    const problems: string[] = [];
    for (const seed of SWEEP_SEEDS) {
      for (const [from, to] of spansOf(seed)) {
        const land = landUseIn(seed, from, to);
        const features = featuresIn(seed, from - 600, to + 600).filter((f) => f.kind !== 'crossing');
        for (const i of items(land)) {
          const where = `${i.kind} ${i.id} at ${i.x0}–${i.x1}, ${i.lateral0}–${i.lateral1}, seed ${seed}`;
          if (!(i.x1 > i.x0 && i.lateral1 > i.lateral0)) problems.push(`${where}: empty`);
          if (i.kind === 'lane' && i.crossing !== null) continue;
          // A cross track (paved, through a hamlet) comes in from the railway's land, and with its
          // ditches passes a station's yard, as a hamlet's lanes do.
          const across = 'axis' in i && i.axis === 'across';
          const inner = (i.kind === 'track' || i.kind === 'lane') && across ? LANDUSE_TRACK_INNER_M : MIDDLE_BAND_MIN;
          if (i.lateral0 < inner - EPS || i.lateral1 > MIDDLE_BAND_MAX + EPS) problems.push(`${where}: outside the band`);
          const keepOut = across || i.kind === 'lane' ? features.filter((f) => f.kind !== 'station') : features;
          if (!clearOfFeatures(keepOut, i.x0, i.x1, i.lateral0, i.lateral1)) problems.push(`${where}: in a feature's exclusion`);
          if (i.lateral1 > landReachOver(seed, i.x0, i.x1)) problems.push(`${where}: beyond the coast's land reach`);
          checked++;
        }
      }
    }
    expect(problems).toEqual([]);
    expect(checked).toBeGreaterThan(10_000);
  });

  it("continues every crossing's road as a lane from the embankment to MIDDLE_BAND_MAX, in every chunk it crosses", () => {
    let lanes = 0;
    for (const seed of SEEDS.slice(0, 60)) {
      for (const f of featuresIn(seed, -2000, 12_000)) {
        if (f.kind !== 'crossing') continue;
        const world = landUseIn(seed, f.roadStart, f.roadEnd).roads.filter((r) => r.crossing === f.id);
        expect(world).toEqual([
          { id: world[0]?.id, kind: 'lane', axis: 'across', crossing: f.id, x0: f.roadStart, x1: f.roadEnd, lateral0: LANE_INNER, lateral1: MIDDLE_BAND_MAX },
        ]);
        // The lane starts where the crossing road's ramp meets the ground, inside the middle band's edge.
        expect(LANE_INNER).toBeLessThan(MIDDLE_BAND_MIN);
        for (let k = Math.floor(f.roadStart / CHUNK_LENGTH); chunkStart(k) < f.roadEnd; k++) {
          const chunk = generateChunk(seed, k);
          const lane = chunk.middle.roads.find((r) => r.crossing === f.id);
          const road = chunk.near.crossings.find((c) => c.id === f.id);
          expect(lane && road).toBeTruthy();
          expect(lane?.x0).toBeCloseTo(road?.roadX0 ?? Number.NaN, 9);
          expect(lane?.x1).toBeCloseTo(road?.roadX1 ?? Number.NaN, 9);
        }
        lanes++;
      }
    }
    expect(lanes).toBeGreaterThan(200);
  });

  it('runs cross tracks across the band at block boundaries and parallel tracks near the row edges', () => {
    const rowEdges = GROUND_ROW_EDGES.slice(1, -1);
    expect(LANDUSE_ROW_EDGES).toEqual(rowEdges);
    expect(LANDUSE_ROW_EDGES[0]).toBeGreaterThanOrEqual(STATION_YARD_LATERAL_M);
    let across = 0;
    let along = 0;
    for (const seed of SWEEP_SEEDS) {
      const land = landUseIn(seed, 0, segmentStart(seed, 3));
      const cross = land.roads.filter((r) => r.axis === 'across').sort((a, b) => a.x0 - b.x0);
      for (const r of land.roads) {
        if (r.kind === 'lane') continue;
        if (r.axis === 'across') {
          expect(r.x1 - r.x0).toBeCloseTo(LANDUSE_TRACK_WIDTH_M, 9);
          across++;
        } else {
          expect(r.lateral1 - r.lateral0).toBeCloseTo(LANDUSE_TRACK_WIDTH_M, 9);
          // Within a row edge's jitter, its ditch possibly between.
          const near = LANDUSE_ROW_EDGES.some((e) => r.lateral0 >= e - EPS && r.lateral0 <= e + LANDUSE_ROW_EDGE_JITTER_M + LANDUSE_DITCH_WIDTH_M + EPS);
          expect(near, `track at ${r.lateral0}`).toBe(true);
          along++;
        }
      }
      // Blocks are long enough for a parcel, and no longer than a few nominal blocks.
      for (let i = 0; i + 1 < cross.length; i++) {
        const gap = (cross[i + 1] as LandRoad).x0 - (cross[i] as LandRoad).x1;
        if (gap > 0) expect(gap).toBeGreaterThan(LANDUSE_PARCEL_MIN_LENGTH_M);
      }
    }
    expect(across).toBeGreaterThan(500);
    expect(along).toBeGreaterThan(300);
  });

  it('ends every farm track and every lane of a hamlet at another road, the railway\u2019s land, the band\u2019s outer edge or where the land ends: never in a field', () => {
    const ends = { joined: 0, railway: 0, outer: 0, landEnds: 0 };
    const problems: string[] = [];
    for (const seed of SWEEP_SEEDS) {
      const reach = reachBelow(seed);
      for (const [from, to] of spansOf(seed)) {
        const land = landUseIn(seed, from - 300, to + 300);
        const features = featuresIn(seed, from - 700, to + 700);
        const { at } = indexed(items(land));
        /** What lies just beyond an end, at (x, lateral): another road, no land the layout must cover, or a dead end. */
        const beyond = (t: LandRoad, end: string, x: number, lateral: number): void => {
          const here = at(x, lateral);
          if (here.some((i) => i.kind === 'lane' || i.kind === 'track')) ends.joined++;
          else if (here.length === 0 && !mustBeLand(features, reach, x, lateral)) ends.landEnds++;
          else problems.push(`${t.axis} ${t.kind} ${t.id}'s ${end} end, seed ${seed}: ${here.map((i) => i.kind).join(', ') || 'a gap'} beyond it at ${x}, ${lateral}`);
        };
        for (const t of land.roads) {
          if (t.crossing !== null || t.x0 < from || t.x1 > to) continue;
          const midX = (t.x0 + t.x1) / 2;
          const midL = (t.lateral0 + t.lateral1) / 2;
          if (t.axis === 'across') {
            // Its near end comes in over the near band's grass from the railway's land, beyond the poles.
            // A hamlet's lane out from another road starts there.
            if (Math.abs(t.lateral0 - LANDUSE_TRACK_INNER_M) < EPS) ends.railway++;
            else if (t.kind === 'lane') beyond(t, 'near', midX, t.lateral0 - 0.5);
            else problems.push(`across track ${t.id}, seed ${seed}: starts at ${t.lateral0}`);
            if (t.lateral1 >= MIDDLE_BAND_MAX - EPS) ends.outer++;
            else beyond(t, 'far', midX, t.lateral1 + 0.5);
          } else {
            beyond(t, '-x', t.x0 - 0.5, midL);
            beyond(t, '+x', t.x1 + 0.5, midL);
          }
        }
      }
    }
    expect(problems).toEqual([]);
    // Most ends join a road or reach the band's edges; some meet an exclusion or the shore.
    expect(ends.railway).toBeGreaterThan(500);
    expect(ends.joined).toBeGreaterThan(500);
    expect(ends.outer).toBeGreaterThan(300);
    expect(ends.landEnds).toBeGreaterThan(0);
    expect(ends.landEnds).toBeLessThan(ends.joined / 4);
  });

  it('puts a ditch beside every farm track, piped where a hamlet\u2019s lots line it, and borders every paddy block with a road or track and a ditch', () => {
    let tracks = 0;
    let paddies = 0;
    let ditched = 0;
    const problems: string[] = [];
    for (const seed of SWEEP_SEEDS) {
      for (const [from, to] of spansOf(seed)) {
        // Wider than the span, so the items beside its edge items are there too.
        const land = landUseIn(seed, from - 300, to + 300);
        const { at } = indexed(items(land));
        const features = featuresIn(seed, from - 700, to + 700);
        const reach = reachBelow(seed);
        const inSpan = (i: LandBox): boolean => i.x0 >= from && i.x1 <= to;
        for (const t of land.roads) {
          if (t.kind !== 'track' || !inSpan(t)) continue;
          tracks++;
          const mine = land.ditches.filter((d) => d.track === t.id);
          if (!mine.every((d) => adjoin(d, t))) problems.push(`track ${t.id}, seed ${seed}: a ditch of it away from it`);
          if (t.axis === 'along') {
            if (mine.length === 0) problems.push(`track ${t.id}, seed ${seed}: no ditch beside it`);
            // A parallel track's ditch runs its whole length.
            const length = mine.reduce((s, d) => s + d.x1 - d.x0, 0);
            if (Math.abs(length - (t.x1 - t.x0)) > EPS) problems.push(`track ${t.id}, seed ${seed}: ditch ${length} of ${t.x1 - t.x0}`);
            continue;
          }
          // A cross track's ditch runs its whole length after it (+x), and before it where it has
          // one there, but where a parallel track runs over it and along a hamlet's rows, whose
          // lots (or lanes, or land an exclusion takes) come up to the track.
          const sides = [...new Set([1, ...mine.map((d) => (d.x0 >= t.x1 - EPS ? 1 : -1))])];
          for (let l = Math.max(t.lateral0, MIDDLE_BAND_MIN) + 0.25; l < t.lateral1; l += 0.5) {
            for (const side of sides) {
              const x = side > 0 ? t.x1 + LANDUSE_DITCH_WIDTH_M / 2 : t.x0 - LANDUSE_DITCH_WIDTH_M / 2;
              const here = at(x, l)[0];
              const ok = here
                ? (here.kind === 'ditch' && here.track === t.id) || ('axis' in here && here.axis === 'along') || here.kind === 'hamlet' || here.kind === 'lane'
                : !mustBeLand(features, reach, x, l);
              if (here?.kind === 'ditch') ditched++;
              if (!ok) problems.push(`track ${t.id} at ${l}, seed ${seed}: ${here?.kind ?? 'nothing'} beside it`);
            }
          }
        }
        for (const p of land.parcels) {
          if (p.kind !== 'paddy' || !inSpan(p)) continue;
          paddies++;
          // By a road itself, or by the grassy plot (world/props.ts), the farm's land (world/farmland.ts) or the shrine's grove (world/fieldGrove.ts) at its end that lies along one.
          const road =
            land.roads.some((r) => adjoin(p, r)) ||
            land.parcels.some((v) => {
              const by = v.plot?.road ?? v.farm?.road ?? v.sacred?.road;
              return by !== undefined && adjoin(p, v) && land.roads.some((r) => r.id === by && adjoin(v, r));
            });
          const ditch = land.ditches.some((d) => adjoin(p, d));
          if (!road || !ditch) problems.push(`paddy ${p.id}, seed ${seed}: road ${road}, ditch ${ditch}`);
        }
      }
    }
    expect(problems).toEqual([]);
    expect(tracks).toBeGreaterThan(1000);
    expect(paddies).toBeGreaterThan(1000);
    expect(ditched).toBeGreaterThan(50_000);
  });

  it('makes every parcel at least the minimum size, of a kind drawn from the biomes at its centre', () => {
    const kinds = new Set<string>();
    let parcels = 0;
    for (const seed of SWEEP_SEEDS) {
      for (const [from, to] of spansOf(seed)) {
        for (const p of landUseIn(seed, from, to).parcels) {
          parcels++;
          kinds.add(p.kind);
          // A hamlet's parcels are its lots (world/hamlets.test.ts), and its land without any; a
          // verge plot and a farm's land are a field's end, and a bank is the strip along a field's near edge.
          const [length, depth] = p.kind === 'hamlet' ? [HOUSE_LOT_M, Math.min(HOUSE_LOT_M, HAMLET_LOT_MIN_DEPTH_M)] : [p.kind === 'verge' ? LANDUSE_VERGE.widthM : p.kind === 'farm' ? FARMLAND.glassM[0] : LANDUSE_PARCEL_MIN_LENGTH_M, p.kind === 'bank' ? FIELD_BANK.widthM : LANDUSE_PARCEL_MIN_DEPTH_M];
          expect(p.x1 - p.x0).toBeGreaterThanOrEqual(length - EPS);
          expect(p.lateral1 - p.lateral0).toBeGreaterThanOrEqual(depth - EPS);
          const w = biomeWeights(seed, (p.x0 + p.x1) / 2);
          const where = `${p.kind} ${p.id}, seed ${seed}: ${JSON.stringify(w)}`;
          const woods = w.forest + w.mountain;
          switch (p.kind) {
            case 'paddy':
              // Or in a clearing in the woods (config.ts, CLEARING), as below.
              expect(w.paddies + w.river + woods, where).toBeGreaterThan(0);
              break;
            case 'field':
            case 'verge':
            case 'farm':
            case 'bank':
              // Or in a clearing in the woods (config.ts, CLEARING).
              expect(w.paddies + w.river + w.coast + woods, where).toBeGreaterThan(0);
              break;
            case 'hamlet':
              // Its biome is drawn at its block's middle: a lot lies whole where the village is, but
              // the hamlet's land without one may reach past where the village ends.
              if (p.lot) {
                expect(Math.min(biomeWeights(seed, p.x0).village, biomeWeights(seed, p.x1).village), where).toBeGreaterThan(0);
              } else {
                const reach = LANDUSE_BLOCK_M * (1 + LANDUSE_BLOCK_JITTER);
                const near = [-reach, -reach / 2, 0, reach / 2, reach].map((d) => biomeWeights(seed, (p.x0 + p.x1) / 2 + d).village);
                expect(Math.max(...near), where).toBeGreaterThan(0);
              }
              break;
            case 'forest':
              expect(woods, where).toBeGreaterThan(0);
              break;
            case 'orchard':
            case 'grove':
              // A shrine's stands out in the fields (world/fieldGrove.ts); any other where the woods meet open land.
              if (p.sacred) {
                expect(w.paddies + w.river + w.coast + woods, where).toBeGreaterThan(0);
                break;
              }
              expect(woods, where).toBeGreaterThan(0);
              expect(woods, where).toBeLessThan(1);
              break;
          }
        }
      }
    }
    expect(parcels).toBeGreaterThan(5000);
    expect([...kinds].sort()).toEqual([...PARCEL_KINDS].sort());
  });

  it('stays well within the per-chunk pools of roads, ditches and parcels', () => {
    // Sized from measured maxima with headroom (world/landuse.ts): a sample of chunks stays
    // within 80% of each, and no pool is more than about three times what it needs.
    const most = { roads: 0, ditches: 0, parcels: 0 };
    for (let seed = 0; seed < 60; seed++) {
      for (let k = -20; k < 230; k++) {
        const land = generateLandUse(seed * 7919 + 3, chunkStart(k), chunkStart(k + 1));
        most.roads = Math.max(most.roads, land.roads.length);
        most.ditches = Math.max(most.ditches, land.ditches.length);
        most.parcels = Math.max(most.parcels, land.parcels.length);
      }
    }
    const pools = { roads: MAX_LAND_ROADS_PER_CHUNK, ditches: MAX_LAND_DITCHES_PER_CHUNK, parcels: MAX_LAND_PARCELS_PER_CHUNK };
    for (const kind of ['roads', 'ditches', 'parcels'] as const) {
      expect(most[kind], kind).toBeLessThanOrEqual(0.8 * pools[kind]);
      expect(most[kind], kind).toBeGreaterThan(0.3 * pools[kind]);
    }
  });

  it('keeps every road, ditch and parcel out of the structure gauge', () => {
    let checked = 0;
    for (const seed of SEEDS.slice(0, 25)) {
      for (let k = -5; k < 60; k++) {
        const chunk = generateChunk(seed, k);
        const out: Footprint[] = [];
        landRoadFootprints(chunk, out);
        landDitchFootprints(chunk, out);
        landParcelFootprints(chunk, out);
        expect(out.length).toBe(chunk.middle.roads.length + chunk.middle.ditches.length + chunk.middle.parcels.length);
        for (const f of out) {
          expect(f.x1 > f.x0 && f.lateral1 > f.lateral0 && f.top >= f.bottom, `${f.kind} of chunk ${k}`).toBe(true);
          expect(f.x0 >= 0 && f.x1 <= chunk.length).toBe(true);
          expect(gaugeIntrusion(f, chunk.start), `${f.kind} of chunk ${k}, seed ${seed}`).toBeNull();
          checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(20_000);
  });

  it('answers landUseAt with the item holding a point, and null outside the band', () => {
    for (const seed of SWEEP_SEEDS.slice(0, 8)) {
      const random = prng(seed ^ 0x55);
      const land = landUseIn(seed, 0, 8000);
      const { at } = indexed(items(land));
      for (let n = 0; n < 2000; n++) {
        const x = 300 + random() * 7400;
        const lateral = 5 + random() * 150;
        expect(landUseAt(seed, x, lateral)).toBe(at(x, lateral)[0] ?? null);
      }
      expect(landUseAt(seed, 1000, MIDDLE_BAND_MAX + 1)).toBeNull();
      expect(landUseAt(seed, 1000, 2)).toBeNull();
    }
  });
});

describe('land-use invariant helpers', () => {
  const parcel = (kind: LandParcel['kind'], x0: number, x1: number, lateral0: number, lateral1: number): LandParcel => ({ id: 0, kind, x0, x1, lateral0, lateral1 });
  const road = (kind: LandRoad['kind'], x0: number, x1: number, lateral0: number, lateral1: number, axis: LandRoad['axis'] = 'across'): LandRoad => ({
    id: 1,
    kind,
    axis,
    crossing: null,
    x0,
    x1,
    lateral0,
    lateral1,
  });

  it('tells a box on open field cover from one in a hamlet, a grove, on a road or beside a field', () => {
    const land: LandItem[] = [
      parcel('paddy', 0, 50, 20, 48),
      parcel('field', 50, 100, 20, 48),
      parcel('hamlet', 0, 100, 52, 90),
      parcel('grove', 100, 150, 20, 90),
      road('track', 0, 100, 48, 51, 'along'),
      { id: 2, kind: 'ditch', axis: 'along', track: 1, x0: 0, x1: 100, lateral0: 51, lateral1: 52 },
    ];
    // In a hamlet's land, or a grove: not on open field.
    expect(standsOnOpenField(land, { x0: 10, x1: 20, lateral0: 60, lateral1: 70 })).toBe(false);
    expect(standsOnOpenField(land, { x0: 110, x1: 120, lateral0: 30, lateral1: 40 })).toBe(false);
    // Touching a paddy's edge only, or on the track beside it: not on it.
    expect(standsOnOpenField(land, { x0: 10, x1: 20, lateral0: 48, lateral1: 50 })).toBe(false);
    expect(standsOnOpenField(land, { x0: 100, x1: 110, lateral0: 30, lateral1: 40 })).toBe(false);
    // Failing cases: inside a paddy or a dry field, or reaching into one from the hamlet.
    expect(standsOnOpenField(land, { x0: 10, x1: 20, lateral0: 30, lateral1: 40 })).toBe(true);
    expect(standsOnOpenField(land, { x0: 60, x1: 70, lateral0: 25, lateral1: 30 })).toBe(true);
    expect(standsOnOpenField(land, { x0: 10, x1: 20, lateral0: 47, lateral1: 60 })).toBe(true);
    expect(standsOnOpenField(land, { x0: 95, x1: 105, lateral0: 30, lateral1: 40 })).toBe(true);
  });

  it('finds the road a house fronts, and none for a house set back, turned away, askew or off to the side', () => {
    // A lane across the band at x 100–105, a farm track along the line at lateral 60–63.
    const lane = road('lane', 100, 105, 10, 150);
    const track = { ...road('track', 0, 100, 60, 63, 'along'), id: 7 };
    const land: LandItem[] = [lane, track, parcel('hamlet', 0, 100, 63, 90)];
    // A house with its front to +x (rotation π/2): its front wall's middle 3 m from the lane.
    const facingLane = { x: 97, lateral: 80, halfWidth: 4, rotation: Math.PI / 2 };
    expect(frontsRoad(land, facingLane)).toBe(lane);
    // Facing the line (rotation 0), 2 m beyond the parallel track.
    expect(frontsRoad(land, { x: 50, lateral: 65, halfWidth: 5, rotation: 0 })).toBe(track);
    // Jittered within the allowance still fronts.
    expect(frontsRoad(land, { ...facingLane, rotation: Math.PI / 2 + (8 * Math.PI) / 180 })).toBe(lane);
    // Only lanes asked for: the track doesn't count.
    expect(frontsRoad(land, { x: 50, lateral: 65, halfWidth: 5, rotation: 0 }, undefined, undefined, ['lane'])).toBeNull();
    // Failing cases: set back too far, facing away, askew, the road off to the side, reaching into it.
    expect(frontsRoad(land, { ...facingLane, x: 90 })).toBeNull();
    expect(frontsRoad(land, { ...facingLane, rotation: -Math.PI / 2 })).toBeNull();
    expect(frontsRoad(land, { ...facingLane, rotation: Math.PI / 4 })).toBeNull();
    expect(frontsRoad(land, { x: 150, lateral: 65, halfWidth: 5, rotation: 0 })).toBeNull();
    expect(frontsRoad(land, { ...facingLane, x: 101 })).toBeNull();
    // A ditch is no road.
    const ditch: LandItem = { id: 3, kind: 'ditch', axis: 'along', track: 7, x0: 0, x1: 100, lateral0: 60, lateral1: 63 };
    expect(frontsRoad([ditch], { x: 50, lateral: 65, halfWidth: 5, rotation: 0 })).toBeNull();
  });
});
