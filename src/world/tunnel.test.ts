import { describe, expect, it } from 'vitest';
import {
  CHUNK_LENGTH,
  FENCE_LATERAL,
  GAUGE_BODY_HALF_WIDTH,
  MOUNTAIN_RIDGE_RAISE,
  POLE_LATERAL,
  PORTAL_FACE_LATERAL,
  RIDGE_LAYERS,
  TUNNEL_DARKNESS_RAMP_M,
  TUNNEL_HIDDEN_VIEW_HALF_M,
  TUNNEL_HILL_OUTER,
  TUNNEL_HILL_SINK_M,
  TUNNEL_HILL_VARIATION,
  TUNNEL_LAMP_END_MARGIN_M,
  TUNNEL_LAMP_SPACING_M,
  TUNNEL_WALL_LATERAL,
} from '../config';
import { biomeWeights } from './biomes';
import { generateChunk, ridgeHeight } from './generate';
import { footprints, gaugeIntrusion, type Footprint } from './gauge';
import { featuresIn, nextFeature, type LineFeature } from './line';
import {
  generateTunnelHills,
  generateTunnelNear,
  mountainRidgeScale,
  TUNNEL_HILL_INNER,
  TUNNEL_HILL_REACH,
  tunnelDarkness,
  tunnelHidesView,
  tunnelHillHeight,
  tunnelLampOffsets,
  tunnelLampPositions,
  tunnelSection,
} from './tunnel';

const SEEDS = Array.from({ length: 24 }, (_, i) => (i * 2654435761 + 7) >>> 0);
const TUNNEL_SOURCES = ['near.tunnelWalls', 'near.tunnelLamps', 'near.tunnelPortals', 'middle.tunnelHills'];

/** The first `n` tunnels of a seed from distance 0. */
function tunnels(seed: number, n: number): LineFeature[] {
  const out: LineFeature[] = [];
  let from = 0;
  while (out.length < n) {
    const t = nextFeature(seed, 'tunnel', from);
    if (!t) break;
    out.push(t);
    from = t.end;
  }
  return out;
}

/** Chunk indices whose content a tunnel's objects (its hill's flanks included) reach. */
function chunksAround(t: LineFeature): number[] {
  const first = Math.floor((t.start - TUNNEL_HILL_REACH) / CHUNK_LENGTH);
  const last = Math.floor((t.end + TUNNEL_HILL_REACH) / CHUNK_LENGTH);
  return Array.from({ length: last - first + 1 }, (_, i) => first + i);
}

describe('tunnel darkness', () => {
  const h = TUNNEL_DARKNESS_RAMP_M / 2;

  it('is 0 outside every tunnel, 1 deep inside, and in [0, 1] everywhere', () => {
    for (const seed of SEEDS) {
      for (const t of tunnels(seed, 4)) {
        for (const d of [t.start - h - 0.01, t.start - 50, t.end + h + 0.01, t.end + 60]) {
          if (featuresIn(seed, d - h, d + h).some((f) => f.kind === 'tunnel')) continue;
          expect(tunnelDarkness(seed, d), `seed ${seed} at ${d}`).toBe(0);
        }
        for (let d = t.start + h; d <= t.end - h; d += 7.3) expect(tunnelDarkness(seed, d)).toBe(1);
      }
      for (let d = -5000; d < 30_000; d += 37.7) {
        const v = tunnelDarkness(seed, d);
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
      }
    }
  });

  it('rises monotonically through each entrance and falls through each exit, partial at the portal', () => {
    for (const seed of SEEDS) {
      for (const t of tunnels(seed, 3)) {
        let previous = -1;
        for (let d = t.start - 2 * h; d <= t.start + 2 * h; d += 0.05) {
          const v = tunnelDarkness(seed, d);
          expect(v, `seed ${seed} entrance at ${d}`).toBeGreaterThanOrEqual(previous);
          previous = v;
        }
        previous = 2;
        for (let d = t.end - 2 * h; d <= t.end + 2 * h; d += 0.05) {
          const v = tunnelDarkness(seed, d);
          expect(v, `seed ${seed} exit at ${d}`).toBeLessThanOrEqual(previous);
          previous = v;
        }
        expect(tunnelDarkness(seed, t.start)).toBeCloseTo(0.5, 9);
        expect(tunnelDarkness(seed, t.end)).toBeCloseTo(0.5, 9);
      }
    }
  });

  it('is continuous along the line and across chunk edges, a function of distance alone', () => {
    // A smoothstep over the ramp: its slope is at most 1.5 / ramp.
    const maxSlope = 1.5 / TUNNEL_DARKNESS_RAMP_M;
    for (const seed of SEEDS.slice(0, 8)) {
      for (const t of tunnels(seed, 2)) {
        for (let d = t.start - 20; d < t.start + 20; d += 0.01) {
          expect(Math.abs(tunnelDarkness(seed, d + 0.01) - tunnelDarkness(seed, d))).toBeLessThanOrEqual(maxSlope * 0.01 + 1e-12);
        }
        for (let k = Math.floor(t.start / CHUNK_LENGTH); k <= Math.ceil(t.end / CHUNK_LENGTH); k++) {
          const edge = k * CHUNK_LENGTH;
          expect(Math.abs(tunnelDarkness(seed, edge) - tunnelDarkness(seed, edge - 1e-6))).toBeLessThan(1e-6);
        }
      }
      // Asked in any order, the same values.
      const ds = Array.from({ length: 200 }, (_, i) => 1000 + i * 13.7);
      const forward = ds.map((d) => tunnelDarkness(seed, d));
      const backward = [...ds].reverse().map((d) => tunnelDarkness(seed, d)).reverse();
      expect(backward).toEqual(forward);
    }
  });

  it('hides the view beyond the wall only where the wall fills the window, in full darkness', () => {
    for (const seed of SEEDS.slice(0, 8)) {
      const [t] = tunnels(seed, 1);
      expect(t).toBeDefined();
      const { start, end } = t!;
      expect(tunnelHidesView(seed, start + TUNNEL_HIDDEN_VIEW_HALF_M)).toBe(true);
      expect(tunnelHidesView(seed, (start + end) / 2)).toBe(true);
      expect(tunnelHidesView(seed, start + TUNNEL_HIDDEN_VIEW_HALF_M - 0.01)).toBe(false);
      expect(tunnelHidesView(seed, end - TUNNEL_HIDDEN_VIEW_HALF_M + 0.01)).toBe(false);
      expect(tunnelHidesView(seed, start - 1)).toBe(false);
      for (let d = start - 10; d < end + 10; d += 0.5) if (tunnelHidesView(seed, d)) expect(tunnelDarkness(seed, d)).toBe(1);
    }
  });
});

describe('tunnel lining, lamps and portals', () => {
  it('spaces the lamps evenly, centred in the tunnel, clear of the portals', () => {
    for (const length of [150, 151.3, 392.09, 500, 800]) {
      const { first, count } = tunnelLampOffsets(length);
      expect(count).toBeGreaterThan(0);
      expect(first).toBeGreaterThanOrEqual(TUNNEL_LAMP_END_MARGIN_M);
      const last = first + (count - 1) * TUNNEL_LAMP_SPACING_M;
      expect(last).toBeLessThanOrEqual(length - TUNNEL_LAMP_END_MARGIN_M + 1e-9);
      expect(first).toBeCloseTo(length - last, 9);
      // No room for another lamp.
      expect(last + TUNNEL_LAMP_SPACING_M).toBeGreaterThan(length - TUNNEL_LAMP_END_MARGIN_M);
    }
  });

  it('gives each tunnel its lining across chunks without a gap, and each lamp and portal to exactly one chunk', () => {
    for (const seed of SEEDS.slice(0, 10)) {
      for (const t of tunnels(seed, 2)) {
        const first = Math.floor(t.start / CHUNK_LENGTH);
        const last = Math.floor(t.end / CHUNK_LENGTH);
        const walls: [number, number][] = [];
        const lamps: number[] = [];
        const portals: string[] = [];
        for (let k = first - 1; k <= last + 1; k++) {
          const start = k * CHUNK_LENGTH;
          const near = generateTunnelNear(seed, start, CHUNK_LENGTH);
          // Matches the chunk description.
          expect(generateChunk(seed, k).near.tunnelWalls).toEqual(near.tunnelWalls);
          for (const w of near.tunnelWalls.filter((w) => w.id === t.id)) {
            expect(w.x0).toBeGreaterThanOrEqual(0);
            expect(w.x1).toBeLessThanOrEqual(CHUNK_LENGTH);
            walls.push([start + w.x0, start + w.x1]);
          }
          for (const l of near.tunnelLamps.filter((l) => l.id === t.id)) {
            expect(l.x >= 0 && l.x < CHUNK_LENGTH).toBe(true);
            lamps.push(start + l.x);
          }
          for (const p of near.tunnelPortals.filter((p) => p.id === t.id)) portals.push(`${p.side} ${start + p.x}`);
        }
        expect(walls[0]![0]).toBeCloseTo(t.start, 6);
        expect(walls.at(-1)![1]).toBeCloseTo(t.end, 6);
        for (let i = 1; i < walls.length; i++) expect(walls[i]![0]).toBeCloseTo(walls[i - 1]![1], 6);
        const expected = tunnelLampPositions(t);
        expect(lamps).toHaveLength(expected.length);
        lamps.forEach((p, i) => expect(p).toBeCloseTo(expected[i]!, 6));
        expect(portals).toHaveLength(2);
        expect(portals[0]).toMatch(/^entrance /);
        expect(Number(portals[0]!.split(' ')[1])).toBeCloseTo(t.start, 6);
        expect(Number(portals[1]!.split(' ')[1])).toBeCloseTo(t.end, 6);
      }
    }
  });

  it('runs the lining up the wall beside the window and over the track as an arch', () => {
    const section = tunnelSection();
    expect(section[0]).toEqual([TUNNEL_WALL_LATERAL, expect.any(Number)]);
    expect(section.at(-1)![0]).toBe(0);
    for (const [lateral] of section) expect(lateral).toBeLessThanOrEqual(TUNNEL_WALL_LATERAL + 1e-9);
    for (let i = 1; i < section.length; i++) expect(section[i]![1]).toBeGreaterThan(section[i - 1]![1]);
    expect(TUNNEL_WALL_LATERAL).toBeGreaterThan(GAUGE_BODY_HALF_WIDTH);
  });
});

describe('tunnel hills', () => {
  it('stays between its sink and its footprint top, and is gone beyond its reach', () => {
    for (const seed of SEEDS.slice(0, 6)) {
      for (const t of tunnels(seed, 2)) {
        const [hill] = generateTunnelHills(seed, t.start, CHUNK_LENGTH).filter((h) => h.id === t.id);
        expect(hill).toBeDefined();
        const { peak, phase } = hill!;
        const length = t.end - t.start;
        for (let u = -TUNNEL_HILL_REACH - 20; u < length + TUNNEL_HILL_REACH + 20; u += 9.7) {
          for (let l = 0; l <= TUNNEL_HILL_OUTER + 5; l += 3.1) {
            const height = tunnelHillHeight(length, peak, phase, u, l);
            expect(height).toBeGreaterThanOrEqual(-TUNNEL_HILL_SINK_M - 1e-9);
            expect(height).toBeLessThanOrEqual(peak * (1 + TUNNEL_HILL_VARIATION) + 1e-9);
            if (u < -TUNNEL_HILL_REACH || u > length + TUNNEL_HILL_REACH || l < TUNNEL_HILL_INNER) {
              expect(height).toBe(-TUNNEL_HILL_SINK_M);
            }
          }
        }
        // Outside the tunnel, near the track (where the poles and the fence stand), there is no hill.
        for (const l of [FENCE_LATERAL, POLE_LATERAL, PORTAL_FACE_LATERAL]) {
          expect(tunnelHillHeight(length, peak, phase, -0.01, l)).toBe(-TUNNEL_HILL_SINK_M);
          expect(tunnelHillHeight(length, peak, phase, length + 0.01, l)).toBe(-TUNNEL_HILL_SINK_M);
          expect(tunnelHillHeight(length, peak, phase, length / 2, l)).toBeGreaterThan(5);
        }
      }
    }
  });

  it.each([1, 2, 3])('has no house, vending machine or tree standing on it, over many seeds (part %i of 3)', (part) => {
    const sources = ['middle.houses', 'middle.vendingMachines', 'middle.trees'];
    const problems: string[] = [];
    let checked = 0;
    let hills = 0;
    for (let seed = part; seed <= 150; seed += 3) {
      for (const t of tunnels(seed, 4)) {
        hills++;
        for (const index of chunksAround(t)) {
          const chunk = generateChunk(seed, index);
          const hill = chunk.middle.tunnelHills.find((h) => h.id === t.id);
          if (!hill) continue;
          const length = hill.x1 - hill.x0;
          for (const box of footprints(chunk).filter((f: Footprint) => sources.includes(f.source))) {
            checked++;
            // The hill reaches furthest at the box's outermost lateral still on it (short of its outer foot).
            const outer = Math.max(box.lateral0, Math.min(box.lateral1, TUNNEL_HILL_OUTER - 0.01));
            const laterals = [box.lateral0, (box.lateral0 + box.lateral1) / 2, outer, box.lateral1];
            const xs = [box.x0, (box.x0 + box.x1) / 2, box.x1];
            const on = laterals.some((l) =>
              xs.some((x) => tunnelHillHeight(length, hill.peak, hill.phase, x - hill.x0, l) > -TUNNEL_HILL_SINK_M),
            );
            if (on) problems.push(`${box.kind} at ${chunk.start + box.x0} m, ${box.lateral0} m out, seed ${seed}`);
          }
        }
      }
    }
    expect(problems.slice(0, 10)).toEqual([]);
    expect(hills).toBeGreaterThan(100);
    expect(checked).toBeGreaterThan(334);
  });

  it('leaves every crossing clear of its flanks (a road reaches the middle band edge), over many seeds', () => {
    const problems: string[] = [];
    let pairs = 0;
    for (let seed = 1; seed <= 300; seed++) {
      const features = featuresIn(seed, 0, 30_000);
      const crossings = features.filter((f) => f.kind === 'crossing');
      for (const t of features.filter((f) => f.kind === 'tunnel')) {
        for (const c of crossings) {
          pairs++;
          if (c.end > t.start - TUNNEL_HILL_REACH && c.start < t.end + TUNNEL_HILL_REACH) {
            problems.push(`crossing ${c.start}–${c.end} m by tunnel ${t.start}–${t.end} m, seed ${seed}`);
          }
        }
      }
    }
    expect(problems).toEqual([]);
    expect(pairs).toBeGreaterThan(1000);
  });
});

describe('tunnel footprints', () => {
  it('keeps every lining, lamp, portal and hill out of the structure gauge, over many seeds', () => {
    const problems: string[] = [];
    const seen = new Set<string>();
    let checked = 0;
    for (const seed of SEEDS) {
      for (const t of tunnels(seed, 2)) {
        for (const index of chunksAround(t)) {
          const chunk = generateChunk(seed, index);
          for (const box of footprints(chunk).filter((f: Footprint) => TUNNEL_SOURCES.includes(f.source))) {
            seen.add(box.source);
            const where = `${box.kind} of chunk ${index}, seed ${seed}`;
            if (!(box.x1 >= box.x0 && box.lateral1 >= box.lateral0 && box.top >= box.bottom)) problems.push(`${where}: inverted`);
            const part = gaugeIntrusion(box, chunk.start);
            if (part) problems.push(`${where}: enters the ${part.name}`);
            checked++;
          }
        }
      }
    }
    expect(problems).toEqual([]);
    expect([...seen].sort()).toEqual([...TUNNEL_SOURCES].sort());
    expect(checked).toBeGreaterThan(1000);
  });
});

describe('mountain ridges', () => {
  it('rise with the mountain weight, round every tunnel, and nowhere else', () => {
    for (const seed of SEEDS.slice(0, 6)) {
      for (const t of tunnels(seed, 2)) {
        const mid = (t.start + t.end) / 2;
        expect(biomeWeights(seed, mid).mountain).toBe(1);
        RIDGE_LAYERS.forEach((_, layer) => {
          expect(mountainRidgeScale(seed, layer, mid)).toBeCloseTo(1 + (MOUNTAIN_RIDGE_RAISE[layer] ?? 0), 12);
        });
      }
      for (let d = 0; d < 20_000; d += 97) {
        const w = biomeWeights(seed, d).mountain;
        for (let layer = 0; layer < RIDGE_LAYERS.length; layer++) {
          const s = mountainRidgeScale(seed, layer, d);
          expect(s).toBeCloseTo(1 + (MOUNTAIN_RIDGE_RAISE[layer] ?? 0) * w, 12);
          if (w === 0) expect(s).toBe(1);
        }
      }
    }
    // The raised ridges stay continuous along the line: 1 m apart, heights barely move.
    for (let d = 1000; d < 2500; d += 1) {
      for (let layer = 0; layer < RIDGE_LAYERS.length; layer++) {
        expect(Math.abs(ridgeHeight(7, layer, d + 1) - ridgeHeight(7, layer, d))).toBeLessThan(3);
      }
    }
  });
});
