import { describe, expect, it } from 'vitest';
import {
  BRIDGE_ABUTMENT_HALF_WIDTH,
  BRIDGE_PIER_CLEARANCE_M,
  BRIDGE_SPAN_MAX_M,
  CHUNK_LENGTH,
  FEATURE_CLEARANCE_M,
  RIVER_GRAVEL_M,
  RIVER_REACH_M,
  RIVER_VALLEY_LEVEL_TO_M,
  RIVER_WATER_LIFT_M,
} from '../config';
import { biomeWeights } from './biomes';
import { generateChunk, type ChunkDescription } from './generate';
import { footprints, gaugeIntrusion } from './gauge';
import { featuresIn, nextFeature, type LineFeature } from './line';
import {
  bridgeParts,
  channelEdges,
  floorHeight,
  generateBridgeParts,
  generateRivers,
  landSpans,
  RIVER_BRIDGE_MARGIN_M,
  RIVER_ROWS,
  riverRow,
  riverValley,
  VALLEY_KNOTS,
  valleyHeight,
  valleyKnots,
  valleyReach,
  valleyRow,
  waterHeight,
} from './river';

const SEEDS = [1, 7, 2024, 31337, 0xdeadbeef, 424242];
type Bridge = LineFeature & { kind: 'bridge' };

/** The first `count` bridges of a seed. */
function bridges(seed: number, count: number): Bridge[] {
  const out: Bridge[] = [];
  let from = 0;
  while (out.length < count) {
    const f = nextFeature(seed, 'bridge', from);
    if (!f || f.kind !== 'bridge') break;
    out.push(f);
    from = f.end;
  }
  return out;
}

/** The chunks a bridge overlaps, and one either side. */
function chunksAround(seed: number, bridge: Bridge): ChunkDescription[] {
  const out: ChunkDescription[] = [];
  for (let k = Math.floor(bridge.start / CHUNK_LENGTH) - 1; k <= Math.floor(bridge.end / CHUNK_LENGTH) + 1; k++) out.push(generateChunk(seed, k));
  return out;
}

describe('river valleys', () => {
  it('are deterministic: the same seed and bridge give the same valley and bridge, in any order', () => {
    for (const seed of SEEDS) {
      const [a, b] = bridges(seed, 2) as [Bridge, Bridge];
      const first = [riverValley(seed, a), bridgeParts(seed, a)];
      riverValley(seed, b);
      bridgeParts(seed, b);
      expect([riverValley(seed, a), bridgeParts(seed, a)]).toEqual(first);
      expect(JSON.parse(JSON.stringify(first))).toEqual(first);
      // Another seed lays the same stretch of line out differently.
      expect(riverValley(seed + 1, a)).not.toEqual(riverValley(seed, a));
    }
  });

  it('lie only in river-valley stretches, one under every bridge and nowhere else', () => {
    for (const seed of SEEDS) {
      let valleys = 0;
      for (let index = 0; index < 200; index++) {
        const chunk = generateChunk(seed, index);
        const bridgesHere = chunk.features.filter((f) => f.kind === 'bridge');
        // A valley whose dyke alone reaches in from the next chunk is here too.
        const under = chunk.middle.rivers.filter((v) => v.x1 > 0 && v.x0 < chunk.length);
        expect(under.map((v) => v.id)).toEqual(bridgesHere.map((f) => f.id));
        for (const v of under) {
          valleys++;
          for (let x = v.x0; x <= v.x1; x += 5) expect(biomeWeights(seed, chunk.start + x).river, `seed ${seed} at ${chunk.start + x}`).toBe(1);
        }
      }
      expect(valleys).toBeGreaterThan(0);
    }
  });

  it('pass under the line only beneath a bridge, inside it by the margin', () => {
    let checked = 0;
    for (const seed of SEEDS) {
      for (const bridge of bridges(seed, 12)) {
        const v = riverValley(seed, bridge);
        expect(v.x0).toBe(bridge.start);
        expect(v.x1).toBe(bridge.end);
        expect(v.channelX1 - v.channelX0).toBeGreaterThan(0);
        // Wherever the water is within the bridge's width of the track, it is inside the
        // bridge by RIVER_BRIDGE_MARGIN_M: a valley side, a pier's room and a gravel bank.
        for (let lateral = -BRIDGE_ABUTMENT_HALF_WIDTH; lateral <= BRIDGE_ABUTMENT_HALF_WIDTH; lateral += 0.4) {
          const [e0, e1] = channelEdges(v, lateral);
          expect(e0 - bridge.start).toBeGreaterThanOrEqual(RIVER_BRIDGE_MARGIN_M - 1e-9);
          expect(bridge.end - e1).toBeGreaterThanOrEqual(RIVER_BRIDGE_MARGIN_M - 1e-9);
        }
        // Out across the valley floor too, wherever it meanders.
        for (const lateral of RIVER_ROWS) {
          const [e0, e1] = channelEdges(v, lateral);
          expect(e0 - RIVER_GRAVEL_M).toBeGreaterThan(bridge.start);
          expect(e1 + RIVER_GRAVEL_M).toBeLessThan(bridge.end);
        }
        checked++;
      }
    }
    expect(checked).toBe(SEEDS.length * 12);
  });

  it('drop the ground to the river while the rail stays level, and rise back to the datum', () => {
    const row = valleyRow();
    for (const seed of SEEDS) {
      for (const bridge of bridges(seed, 4)) {
        const v = riverValley(seed, bridge);
        const middle = (v.channelX0 + v.channelX1) / 2;
        // Near the line, the water lies below the valley floor, which lies below the datum.
        expect(floorHeight(v, 0)).toBeLessThan(-3);
        expect(waterHeight(v, 0)).toBeLessThan(floorHeight(v, 0));
        expect(valleyHeight(v, middle, 0)).toBeLessThan(waterHeight(v, 0));
        // At the middle band's edge it is level with the far plain, and the water runs on just above it.
        expect(floorHeight(v, RIVER_VALLEY_LEVEL_TO_M)).toBeCloseTo(0, 12);
        expect(waterHeight(v, RIVER_REACH_M)).toBeCloseTo(RIVER_WATER_LIFT_M, 12);
        for (let r = 0; r < RIVER_ROWS.length; r++) {
          const lateral = riverRow(v, r);
          if (r > 0) expect(lateral).toBeGreaterThan(riverRow(v, r - 1));
          valleyKnots(v, lateral, row);
          const { x: xs, height: hs } = row;
          // The knots run along the line in order, from one end (a dyke's outer foot, or the abutment) to the other, at the datum there or a little under it.
          for (let k = 1; k < VALLEY_KNOTS; k++) expect(xs[k]).toBeGreaterThan(xs[k - 1] ?? Infinity);
          expect(Math.abs(xs[0]! - (v.x0 - valleyReach(v, 0)))).toBeLessThan(0.01);
          expect(Math.abs(xs[VALLEY_KNOTS - 1]! - (v.x1 + valleyReach(v, 1)))).toBeLessThan(0.01);
          for (const h of [hs[0]!, hs[VALLEY_KNOTS - 1]!]) {
            expect(h).toBeLessThanOrEqual(0);
            expect(h).toBeGreaterThanOrEqual(-0.1);
          }
          // The water's edges lie on the gravel, the water over the channel's bed.
          const [e0, e1] = channelEdges(v, lateral);
          expect(valleyHeight(v, e0, lateral)).toBeLessThan(waterHeight(v, lateral));
          expect(valleyHeight(v, e1, lateral)).toBeLessThan(waterHeight(v, lateral));
        }
        // The surface is continuous along the line: no step anywhere in it.
        for (const lateral of [0, 25, 90]) {
          let previous = valleyHeight(v, v.x0 - 7, lateral);
          for (let x = v.x0 - 7; x <= v.x1 + 7; x += 0.05) {
            const h = valleyHeight(v, x, lateral);
            expect(Math.abs(h - previous)).toBeLessThan(0.1);
            previous = h;
          }
        }
      }
    }
  });

  it('keep every ground strip, pole and fence post out of the valley, and every pier out of the water', () => {
    for (const seed of SEEDS) {
      for (const bridge of bridges(seed, 6)) {
        const v = riverValley(seed, bridge);
        for (const chunk of chunksAround(seed, bridge)) {
          const x0 = bridge.start - chunk.start;
          const x1 = bridge.end - chunk.start;
          for (const s of chunk.middle.groundStrips) expect(s.x1 <= x0 || s.x0 >= x1, `strip ${s.x0}–${s.x1}`).toBe(true);
          for (const p of chunk.near.poles) expect(p.x < x0 - FEATURE_CLEARANCE_M || p.x > x1 + FEATURE_CLEARANCE_M).toBe(true);
          for (const p of chunk.near.fencePosts) expect(p.x < x0 || p.x > x1).toBe(true);
        }
        // What stands on the ground stands clear of the water and its gravel banks.
        for (const p of bridgeParts(seed, bridge)) {
          if (p.kind !== 'pier' && p.kind !== 'abutment') continue;
          for (let lateral = p.lateral0; lateral <= p.lateral1; lateral += 0.5) {
            const [e0, e1] = channelEdges(v, lateral);
            expect(p.x1 <= e0 - RIVER_GRAVEL_M - BRIDGE_PIER_CLEARANCE_M + 1e-9 || p.x0 >= e1 + RIVER_GRAVEL_M + BRIDGE_PIER_CLEARANCE_M - 1e-9).toBe(true);
          }
        }
        // No other feature of the line lies in the valley.
        expect(featuresIn(seed, bridge.start, bridge.end)).toEqual([bridge]);
      }
    }
  });

  it('carry the girder on piers, no dry span longer than BRIDGE_SPAN_MAX_M, one abutment at each end', () => {
    for (const seed of SEEDS) {
      for (const bridge of bridges(seed, 6)) {
        const parts = bridgeParts(seed, bridge);
        const v = riverValley(seed, bridge);
        const abutments = parts.filter((p) => p.kind === 'abutment');
        expect(abutments.map((p) => [p.x0 === bridge.start, p.x1 === bridge.end])).toEqual([
          [true, false],
          [false, true],
        ]);
        const supports = parts
          .filter((p) => p.kind === 'pier' || p.kind === 'abutment')
          .map((p) => (p.kind === 'abutment' ? (p.x0 === bridge.start ? p.x1 : p.x0) : (p.x0 + p.x1) / 2))
          .sort((a, b) => a - b);
        for (let i = 1; i < supports.length; i++) {
          const a = supports[i - 1] ?? 0;
          const b = supports[i] ?? 0;
          // The one long span is over the water.
          if (a < v.channelX0 && b > v.channelX1) continue;
          expect(b - a).toBeLessThanOrEqual(BRIDGE_SPAN_MAX_M + 1e-9);
        }
        // Every pier reaches down into the ground under it, and up to the girder.
        const girder = parts.find((p) => p.kind === 'girder');
        for (const p of parts.filter((q) => q.kind === 'pier')) {
          expect(p.bottom).toBeLessThan(valleyHeight(v, (p.x0 + p.x1) / 2, 0));
          expect(p.top).toBe(girder?.bottom);
        }
      }
    }
  });

  it('cut bridges and valleys at chunk edges into parts that meet, each pier in one chunk', () => {
    for (const seed of SEEDS) {
      for (const bridge of bridges(seed, 4)) {
        const pieces = new Map<string, [number, number][]>();
        let piers = 0;
        for (const chunk of chunksAround(seed, bridge)) {
          expect(generateBridgeParts(seed, chunk.start, chunk.start + chunk.length)).toEqual(chunk.near.bridgeParts);
          expect(generateRivers(seed, chunk.start, chunk.start + chunk.length)).toEqual(chunk.middle.rivers);
          for (const p of chunk.near.bridgeParts) {
            if (p.kind === 'pier') piers++;
            if (p.kind === 'pier' || p.kind === 'abutment') continue;
            expect(p.x0).toBeGreaterThanOrEqual(0);
            expect(p.x1).toBeLessThanOrEqual(chunk.length);
            pieces.set(p.kind, [...(pieces.get(p.kind) ?? []), [chunk.start + p.x0, chunk.start + p.x1]]);
          }
          // Every chunk holds the valley's whole extent in its own frame.
          for (const v of chunk.middle.rivers) expect(v.x0 + chunk.start).toBeCloseTo(bridge.start, 6);
        }
        expect(piers).toBe(bridgeParts(seed, bridge).filter((p) => p.kind === 'pier').length);
        for (const [kind, spans] of pieces) {
          expect(spans[0]?.[0], kind).toBeCloseTo(bridge.start, 6);
          expect(spans.at(-1)?.[1], kind).toBeCloseTo(bridge.end, 6);
          for (let i = 1; i < spans.length; i++) expect(spans[i]?.[0]).toBe(spans[i - 1]?.[1]);
        }
      }
    }
  });

  it('keep every footprint of a bridge and its valley out of the structure gauge, over many seeds', () => {
    let checked = 0;
    const problems: string[] = [];
    for (let seed = 1; seed <= 40; seed++) {
      for (const bridge of bridges(seed, 3)) {
        for (const chunk of chunksAround(seed, bridge)) {
          for (const f of footprints(chunk)) {
            if (f.source !== 'near.bridgeParts' && f.source !== 'middle.rivers') continue;
            if (!(f.x1 >= f.x0 && f.lateral1 >= f.lateral0 && f.top >= f.bottom)) problems.push(`${f.kind} seed ${seed}: inverted box`);
            const part = gaugeIntrusion(f, chunk.start);
            if (part) problems.push(`${f.kind} of chunk ${chunk.index}, seed ${seed}: enters the ${part.name}`);
            checked++;
          }
        }
      }
    }
    expect(problems).toEqual([]);
    expect(checked).toBeGreaterThan(1000);
  });

  it('leave the fields only the land between the valleys', () => {
    expect(landSpans([], 0, 10)).toEqual([[0, 10]]);
    expect(landSpans([{ start: 2, end: 5 }], 0, 10)).toEqual([
      [0, 2],
      [5, 10],
    ]);
    expect(landSpans([{ start: -3, end: 4 }], 0, 10)).toEqual([[4, 10]]);
    expect(landSpans([{ start: 6, end: 30 }], 0, 10)).toEqual([[0, 6]]);
    expect(landSpans([{ start: -1, end: 11 }], 0, 10)).toEqual([]);
    expect(landSpans([{ start: 20, end: 30 }], 0, 10)).toEqual([[0, 10]]);
  });
});
