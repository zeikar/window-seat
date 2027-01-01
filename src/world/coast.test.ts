import { describe, expect, it } from 'vitest';
import {
  BEACH_WIDTH_M,
  COAST_LAND_MARGIN_M,
  CHUNK_LENGTH,
  OPEN_SEA,
  COAST_SAMPLE_STEP,
  COAST_SEA_THRESHOLD,
  RIDGE_LAYERS,
  SEA_OUTER_M,
  SEA_WALL_FADE_TO_M,
  SEA_WALL_GAP_MARGIN_M,
  SEA_WALL_HEIGHT_M,
  SEA_FRONT,
  SHORE_NEAR_M,
  VILLAGE_FEATURE_CLEARANCE_M,
} from '../config';
import { segmentStretches, stretchCore, type BiomeStretch } from './biomes';
import { beachFrom, coastWeight, generateShore, landReach, openSea, ridgeScale, seaWall, seaWallPieces, shoreForWeight, shoreLateral, turnBetween, WALL_INLAND_M, wallAt, waterlineOf } from './coast';
import { seaFrontAt } from './coastFeatures';
import { generateChunk } from './generate';
import { footprints, gaugeIntrusion } from './gauge';
import { nextFeature } from './line';
import { generateRivers } from './river';

const SEEDS = [1, 7, 2024, 31337, 0xdeadbeef];

/** The first `count` coast stretches of a seed. */
function coastStretches(seed: number, count: number): BiomeStretch[] {
  const out: BiomeStretch[] = [];
  for (let k = 0; out.length < count && k < 200; k++) for (const s of segmentStretches(seed, k)) if (s.biome === 'coast' && out.length < count) out.push(s);
  return out;
}

describe('the coast', () => {
  it('has the sea open past its ends, behind the nearest ridge, farther and farther out to none, and its own shore as it is (#301)', () => {
    for (const seed of SEEDS) {
      const [stretch] = coastStretches(seed, 1) as [BiomeStretch];
      const core = stretchCore(stretch);
      let past = 0;
      for (let x = core.start - 3500; x < core.end + 3500; x += 25) {
        const [shore, open] = [shoreLateral(seed, x), openSea(seed, x)];
        // Never nearer than the shore's own line or than the ridge, and never farther than the shore.
        if (shore !== null && shore <= OPEN_SEA.fromM) expect(open).toBe(shore);
        else if (open !== null) expect(open).toBeGreaterThanOrEqual(OPEN_SEA.fromM);
        if (shore !== null) expect(open).toBeLessThanOrEqual(shore);
        if (open !== shore) past++;
        const next = openSea(seed, x + 25);
        if (open !== null && next !== null && open >= OPEN_SEA.fromM && next >= OPEN_SEA.fromM) expect(Math.abs(next - open)).toBeLessThanOrEqual(25 / OPEN_SEA.slant + 1e-6 + (Math.max(open, next) > OPEN_SEA.toM ? Infinity : 0));
      }
      expect(past).toBeGreaterThan(50);
      // The middle of the window at the coast's end looks out over it: there is no land behind the ridge.
      expect(openSea(seed, core.end)).toBeLessThanOrEqual(OPEN_SEA.fromM);
      expect(openSea(seed, core.start)).toBeLessThanOrEqual(OPEN_SEA.fromM);
    }
  });

  it('brings each ridge layer down to the sea in headlands: over hills and saddles, the farther layer the longer (#194)', () => {
    const falls: number[][] = RIDGE_LAYERS.map(() => []);
    let saddles = 0;
    for (const seed of SEEDS) {
      const [stretch] = coastStretches(seed, 1) as [BiomeStretch];
      const from = stretch.start - 2000;
      for (const layer of RIDGE_LAYERS.keys()) {
        let previous = ridgeScale(seed, from, layer);
        let whole = from;
        let point = NaN;
        let least = 1;
        for (let d = from; d < stretch.end + 2000; d += 1) {
          const scale = ridgeScale(seed, d, layer);
          expect(scale).toBeGreaterThanOrEqual(0);
          expect(scale).toBeLessThanOrEqual(1);
          // Continuous, and nowhere a cliff.
          expect(Math.abs(scale - previous), `seed ${seed} layer ${layer} at ${d}`).toBeLessThan(0.02);
          previous = scale;
          if (Number.isNaN(point)) {
            if (scale === 1) [whole, least] = [d, 1];
            // Up again out of a saddle by a twentieth of the ridge, on its way down.
            if (scale > least + 0.05) [saddles, least] = [saddles + 1, scale];
            least = Math.min(least, scale);
            if (scale === 0) point = d;
          }
        }
        // Gone in the coast's core.
        const core = stretchCore(stretch);
        expect(ridgeScale(seed, (core.start + core.end) / 2, layer)).toBe(0);
        falls[layer]!.push(point - whole);
      }
    }
    // Each much longer than the coast's own blend, and longer the farther the layer.
    const mean = falls.map((f) => f.reduce((a, b) => a + b, 0) / f.length);
    expect(mean[0]).toBeGreaterThan(200);
    for (let i = 1; i < mean.length; i++) expect(mean[i]).toBeGreaterThan(1.3 * mean[i - 1]!);
    expect(saddles).toBeGreaterThan(0);
    expect(() => ridgeScale(1, 0, RIDGE_LAYERS.length)).toThrow(RangeError);
  });

  it('has sea wherever the coast weight is above its threshold, and only there', () => {
    let sea = 0;
    let land = 0;
    for (const seed of SEEDS) {
      for (const stretch of coastStretches(seed, 3)) {
        for (let d = stretch.start - 300; d < stretch.end + 300; d += 3) {
          const w = coastWeight(seed, d);
          const shore = shoreLateral(seed, d);
          if (w > COAST_SEA_THRESHOLD) {
            expect(shore, `seed ${seed} at ${d}`).not.toBeNull();
            expect(shore).toBeGreaterThanOrEqual(SHORE_NEAR_M);
            expect(shore).toBeLessThan(SEA_OUTER_M);
            sea++;
          } else {
            expect(shore).toBeNull();
            land++;
          }
        }
      }
    }
    expect(sea).toBeGreaterThan(100);
    expect(land).toBeGreaterThan(100);
  });

  it('brings the waterline in continuously as the weight rises, from the horizon to SHORE_NEAR_M', () => {
    expect(shoreForWeight(COAST_SEA_THRESHOLD)).toBeNull();
    expect(shoreForWeight(1)).toBe(SHORE_NEAR_M);
    expect(shoreForWeight(COAST_SEA_THRESHOLD + 1e-9)).toBeCloseTo(SEA_OUTER_M, 3);
    let previous = SEA_OUTER_M;
    for (let w = COAST_SEA_THRESHOLD + 0.001; w <= 1; w += 0.001) {
      const shore = shoreForWeight(w) ?? NaN;
      expect(shore).toBeLessThan(previous);
      expect(previous - shore).toBeLessThan(10);
      previous = shore;
    }
  });

  it('runs a beach along the waterline and a low sea wall behind it, fading out far from the line', () => {
    const near = seaWall(SHORE_NEAR_M);
    expect(near?.height).toBe(SEA_WALL_HEIGHT_M);
    expect(near?.lateral1).toBe(SHORE_NEAR_M - BEACH_WIDTH_M);
    expect(near?.lateral0).toBeLessThan(near?.lateral1 ?? 0);
    expect(seaWall(SEA_WALL_FADE_TO_M + BEACH_WIDTH_M + 10)).toBeNull();
    let previous = SEA_WALL_HEIGHT_M;
    for (let shore = SHORE_NEAR_M; shore < SEA_OUTER_M; shore += 0.5) {
      const h = seaWall(shore)?.height ?? 0;
      expect(h).toBeLessThanOrEqual(previous);
      expect(previous - h).toBeLessThan(0.05);
      previous = h;
    }
  });

  it('has a higher wall farther out along a sea front, the sand before it so much narrower, and in a bay the water at its foot (#301)', () => {
    const wall = seaWall(SHORE_NEAR_M, { front: 1, bay: 1 })!;
    expect(wall.height).toBeCloseTo(SEA_FRONT.heightM, 9);
    expect(wall.lateral1 - seaWall(SHORE_NEAR_M)!.lateral1).toBeCloseTo(SEA_FRONT.outM, 9);
    expect(beachFrom({ shore: SHORE_NEAR_M, front: 1 })).toBeCloseTo(wall.lateral1, 9);
    const water = waterlineOf({ shore: SHORE_NEAR_M, bay: 1 });
    expect(water).toBeGreaterThan(wall.lateral1);
    expect(water).toBeLessThan(wall.lateral1 + 4);
  });

  it('knows how far the shore has turned: not at all along the line, and nearly all the way where it runs out (#301)', () => {
    expect(turnBetween(55, 55, 55)).toBe(0);
    // Landward of a shore that runs away from the line as one goes on lies on ahead.
    expect(turnBetween(55, 55 + COAST_SAMPLE_STEP, 55 + 2 * COAST_SAMPLE_STEP)).toBeCloseTo(Math.SQRT1_2, 9);
    expect(turnBetween(1055, 555, 55)).toBeLessThan(-0.99);
    expect(turnBetween(null, 55, 55)).toBe(0);
  });

  it('samples the shoreline along a chunk on a grid shared with its neighbours, or not at all inland', () => {
    for (const seed of SEEDS) {
      const [stretch] = coastStretches(seed, 1) as [BiomeStretch];
      const first = Math.floor((stretch.start - 200) / CHUNK_LENGTH);
      let withSea = 0;
      for (let index = first; index < first + Math.ceil((stretch.end - stretch.start + 400) / CHUNK_LENGTH); index++) {
        const a = generateChunk(seed, index);
        const b = generateChunk(seed, index + 1);
        expect(a.middle.shore).toEqual(generateShore(seed, a.start, a.length));
        if (a.middle.shore.length === 0) {
          for (let x = 0; x <= CHUNK_LENGTH; x += COAST_SAMPLE_STEP) expect(shoreLateral(seed, a.start + x)).toBeNull();
          continue;
        }
        withSea++;
        expect(a.middle.shore).toHaveLength(CHUNK_LENGTH / COAST_SAMPLE_STEP + 1);
        a.middle.shore.forEach((s, i) => expect(s).toEqual({ x: i * COAST_SAMPLE_STEP, shore: shoreLateral(seed, a.start + s.x), turn: turnBetween(...[-1, 0, 1].map((k) => shoreLateral(seed, a.start + s.x + k * COAST_SAMPLE_STEP)) as [number | null, number | null, number | null]), ...(s.shore === null ? { front: 0, bay: 0 } : seaFrontAt(seed, a.start + s.x)) }));
        // The last sample of a chunk is the first of the next.
        if (b.middle.shore.length > 0) expect({ ...a.middle.shore.at(-1), x: 0 }).toEqual(b.middle.shore[0]);
      }
      expect(withSea).toBeGreaterThan(0);
    }
  });

  it('keeps every footprint of the beach, the sea and the sea wall out of the structure gauge', () => {
    let checked = 0;
    const problems: string[] = [];
    for (let seed = 1; seed <= 30; seed++) {
      for (const stretch of coastStretches(seed, 2)) {
        for (let index = Math.floor(stretch.start / CHUNK_LENGTH) - 1; index <= Math.floor(stretch.end / CHUNK_LENGTH) + 1; index++) {
          const chunk = generateChunk(seed, index);
          for (const f of footprints(chunk)) {
            if (f.source !== 'middle.shore') continue;
            const part = gaugeIntrusion(f, chunk.start);
            if (part) problems.push(`${f.kind} of chunk ${index}, seed ${seed}: enters the ${part.name}`);
            checked++;
          }
        }
      }
    }
    expect(problems).toEqual([]);
    expect(checked).toBeGreaterThan(1000);
  });

  it('sinks the sea wall into the bank at a coast’s ends, where the shore turns away, its last piece running on along the beach (#234)', () => {
    let ends = 0;
    for (const seed of SEEDS) {
      for (const stretch of coastStretches(seed, 1)) {
        for (let start = Math.floor(stretch.start / CHUNK_LENGTH - 2) * CHUNK_LENGTH; start < stretch.end + 2 * CHUNK_LENGTH; start += CHUNK_LENGTH) {
          for (const p of seaWallPieces(generateChunk(seed, start / CHUNK_LENGTH))) {
            for (const [here, other] of [[p.start, p.end], [p.end, p.start]] as const) {
              if (here.height > 0 || other.height <= 0) continue;
              ends++;
              // It was low before it ended, and ends as wide as it stood, behind the beach there.
              const at = start + (here === p.start ? p.x0 : p.x1);
              const { front } = seaFrontAt(seed, at);
              expect(other.height).toBeLessThan(front ? SEA_FRONT.heightM : SEA_WALL_HEIGHT_M);
              expect(here.lateral1 - here.lateral0).toBeCloseTo(other.lateral1 - other.lateral0, 9);
              expect(here.lateral1).toBeCloseTo(beachFrom({ shore: shoreLateral(seed, at)!, front }), 9);
            }
          }
        }
      }
    }
    expect(ends).toBeGreaterThan(4);
  });

  // In two parts, as all the seeds at once come near a test's time limit on a slow machine.
  it.each([[SEEDS.slice(0, 3)], [SEEDS.slice(3)]])('opens the sea wall over the road of every level crossing, the wall running whole elsewhere (seeds %j)', (seeds) => {
    let gapped = 0;
    let whole = 0;
    for (const seed of seeds) {
      for (let index = 0; index < 600; index++) {
        const chunk = generateChunk(seed, index);
        const samples = chunk.middle.shore;
        const pieces = seaWallPieces(chunk);
        // In a bay the road ends at the lane before the wall (world/seaFront.ts), which has no gap.
        const bay = samples.some((s) => s.bay > 0);
        const gaps = (bay ? [] : chunk.near.crossings).map((c) => [c.roadX0 - SEA_WALL_GAP_MARGIN_M, c.roadX1 + SEA_WALL_GAP_MARGIN_M] as const);
        // Where the wall stands, its pieces and the gaps cover each shoreline segment exactly once.
        let expected = 0;
        for (let i = 0; i + 1 < samples.length; i++) {
          const a = samples[i]!;
          const b = samples[i + 1]!;
          if (wallAt(a.shore, a).height <= 0 && wallAt(b.shore, b).height <= 0) continue;
          let open = 0;
          for (const [g0, g1] of gaps) open += Math.max(0, Math.min(g1, b.x) - Math.max(g0, a.x));
          expected += b.x - a.x - open;
        }
        const length = pieces.reduce((n, p) => n + (p.x1 - p.x0), 0);
        expect(length).toBeCloseTo(expected, 9);
        for (const p of pieces) {
          expect(p.x1).toBeGreaterThan(p.x0);
          // No piece of wall stands across a road.
          for (const [g0, g1] of gaps) expect(p.x1 <= g0 + 1e-9 || p.x0 >= g1 - 1e-9, `seed ${seed} chunk ${index}`).toBe(true);
          // An end cut by a gap shows its cross-section; one running on to the next piece does not.
          expect(p.capStart).toBe(gaps.some(([, g1]) => Math.abs(p.x0 - g1) < 1e-9));
          expect(p.capEnd).toBe(gaps.some(([g0]) => Math.abs(p.x1 - g0) < 1e-9));
          // Its cross-section is the wall's, between the samples either side.
          for (const [x, wall] of [[p.x0, p.start], [p.x1, p.end]] as const) {
            const i = Math.min(Math.floor(x / COAST_SAMPLE_STEP), samples.length - 2);
            const a = wallAt(samples[i]!.shore, samples[i]!);
            const b = wallAt(samples[i + 1]!.shore, samples[i + 1]!);
            const t = (x - samples[i]!.x) / COAST_SAMPLE_STEP;
            expect(wall.height).toBeCloseTo(a.height + (b.height - a.height) * t, 9);
            expect(wall.lateral0).toBeCloseTo(a.lateral0 + (b.lateral0 - a.lateral0) * t, 9);
          }
        }
        // The footprints match: a box round each piece, none over a road.
        const walls = footprints(chunk).filter((f) => f.kind === 'sea-wall');
        expect(walls).toHaveLength(pieces.length);
        for (const f of walls) for (const [g0, g1] of gaps) expect(f.x1 <= g0 + 1e-9 || f.x0 >= g1 - 1e-9).toBe(true);
        if (pieces.length === 0) continue;
        if (pieces.some((p) => p.capStart || p.capEnd)) gapped++;
        else whole++;
      }
    }
    // Crossings on the coast were there to open the wall, and walls without one to run whole.
    expect(gapped).toBeGreaterThan(10);
    expect(whole).toBeGreaterThan(10);
  });

  it('opens the wall where the first coast crossing of seed 7 runs to the beach', () => {
    // Seed 7's road at about 3829 m crosses the line in its first coast stretch's core.
    const chunk = generateChunk(7, 19);
    const [crossing] = chunk.near.crossings;
    expect(crossing).toBeDefined();
    const pieces = seaWallPieces(chunk);
    const before = pieces.find((p) => p.capEnd);
    const after = pieces.find((p) => p.capStart);
    expect(before?.x1).toBeCloseTo(crossing!.roadX0 - SEA_WALL_GAP_MARGIN_M, 9);
    expect(after?.x0).toBeCloseTo(crossing!.roadX1 + SEA_WALL_GAP_MARGIN_M, 9);
    expect(before!.end.height).toBeCloseTo(SEA_WALL_HEIGHT_M, 2);
  });

  // In halves, as a slow machine takes half its time limit for one.
  it.each([
    [1, SEEDS],
    [2, [2, 3, 8, 42, 99, 123]],
  ])('keeps every house, vending machine and tree inland of the sea wall and out of every river valley (half %i)', (_, seeds) => {
    const sources = ['middle.houses', 'middle.vendingMachines', 'middle.trees'];
    let nearSea = 0;
    let checked = 0;
    // Seed 8 grows a bush on the beach at chunk 213 unless culled: where a forest field meets the coast.
    for (const seed of seeds) {
      for (let index = 0; index < 400; index++) {
        const chunk = generateChunk(seed, index);
        const boxes = footprints(chunk).filter((f) => sources.includes(f.source));
        if (boxes.length === 0) continue;
        const valleys = generateRivers(seed, chunk.start, chunk.start + chunk.length);
        let seaInBand = false;
        for (const f of boxes) {
          checked++;
          // Along the whole box, every half metre: its far side stays inside the sea wall's landward face.
          for (let x = f.x0; x <= f.x1 + 1e-9; x += 0.5) {
            const shore = shoreLateral(seed, chunk.start + Math.min(x, f.x1));
            if (shore === null) continue;
            if (shore - WALL_INLAND_M < 200) seaInBand = true;
            expect(f.lateral1, `seed ${seed} chunk ${index} ${f.kind} at ${x}`).toBeLessThanOrEqual(shore - WALL_INLAND_M);
          }
          // Nothing stands in a river valley: under a bridge, its banks and the river's meander.
          for (const v of valleys) expect(f.x1 <= v.x0 || f.x0 >= v.x1, `seed ${seed} chunk ${index} ${f.kind} in a valley`).toBe(true);
        }
        if (seaInBand) nearSea++;
      }
    }
    expect(checked).toBeGreaterThan(5_000);
    // Houses or trees stood where the sea came into the middle band, so the cull was tested.
    expect(nearSea).toBeGreaterThan(0);
  });

  it('reaches inland content to the landward face of the sea wall less a margin, and everywhere without sea', () => {
    const [stretch] = coastStretches(7, 1) as [BiomeStretch];
    const core = stretchCore(stretch);
    const mid = (core.start + core.end) / 2;
    expect(landReach(7, mid)).toBeCloseTo(SHORE_NEAR_M - WALL_INLAND_M - COAST_LAND_MARGIN_M, 9);
    expect(landReach(7, stretch.start - 400)).toBe(Infinity);
  });

  it('keeps the beach, the sea and the sea wall clear of every station platform and its yard', () => {
    // Stations stand in the core of a village stretch (world/line.ts), where the coast's weight
    // is 0: no shoreline, so no beach, sea or sea wall, anywhere along a station's extent and
    // the clearance its yard keeps.
    let stations = 0;
    for (const seed of SEEDS) {
      let after = 0;
      for (let n = 0; n < 40; n++) {
        const station = nextFeature(seed, 'station', after);
        if (!station) break;
        after = station.end;
        stations++;
        for (let d = station.start - VILLAGE_FEATURE_CLEARANCE_M; d <= station.end + VILLAGE_FEATURE_CLEARANCE_M; d += 1) {
          expect(shoreLateral(seed, d), `seed ${seed} station ${station.id} at ${d}`).toBeNull();
        }
        const index = Math.floor((station.start + station.end) / 2 / CHUNK_LENGTH);
        const chunk = generateChunk(seed, index);
        expect(chunk.near.stations.length).toBeGreaterThan(0);
        expect(footprints(chunk).filter((f) => f.source === 'middle.shore')).toEqual([]);
      }
    }
    expect(stations).toBeGreaterThan(100);
  });
});
