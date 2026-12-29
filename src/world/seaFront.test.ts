import { describe, expect, it } from 'vitest';
import { CHUNK_LENGTH, SEA_FRONT, SHORE_NEAR_M } from '../config';
import { seaWall, shoreLateral, WALL_INLAND_M } from './coast';
import { COAST_PART_SIZE, coastFeaturesIn, hasFront } from './coastFeatures';
import { footprints, gaugeIntrusion } from './gauge';
import { generateChunk } from './generate';
import { featuresIn } from './line';
import { generateSeaFront, LANE_TOP_M } from './seaFront';

// The way between the line and the sea (#301).

const SEEDS = [1, 7, 11, 42, 2024];
const fronts = SEEDS.flatMap((seed) => coastFeaturesIn(seed, 0, 80_000).filter((f) => hasFront(seed, f)).map((f) => ({ seed, f })));
const WALL = seaWall(SHORE_NEAR_M, { front: 1, bay: 0 })!;

/** Everything of a sea front, in world metres. */
function whole(seed: number, from: number, to: number): ReturnType<typeof generateSeaFront> {
  const out: ReturnType<typeof generateSeaFront> = { lanes: [], plants: [] };
  for (let i = Math.floor(from / CHUNK_LENGTH); i * CHUNK_LENGTH < to; i++) {
    const start = i * CHUNK_LENGTH;
    const own = generateSeaFront(seed, start, CHUNK_LENGTH);
    out.lanes.push(...own.lanes.map(({ from: a, to: b }) => ({ from: { ...a, x0: a.x0 + start, x1: a.x1 + start }, to: { ...b, x0: b.x0 + start, x1: b.x1 + start } })));
    out.plants.push(...own.plants.map((p) => ({ ...p, x: p.x + start })));
  }
  return out;
}

describe('the sea front (#301)', () => {
  it('has a lane whole from one end to the other, its width everywhere, on land and clear of the wall', () => {
    expect(fronts.length).toBeGreaterThan(15);
    for (const { seed, f } of fronts) {
      const { lanes } = whole(seed, f.core[0] - 150, f.core[1] + 150);
      expect(lanes.length).toBeGreaterThan(15);
      // One lane: each piece begins where the last ended.
      const sorted = [...lanes].sort((a, b) => a.from.at - b.from.at);
      sorted.forEach((p, i) => {
        const before = sorted[i - 1];
        if (before) expect(p.from).toEqual(before.to);
        for (const e of [p.from, p.to]) {
          // Its whole width as far as it is paved; then the gravel narrows, farther and farther out.
          const wide = Math.hypot(e.x1 - e.x0, e.lateral1 - e.lateral0);
          if (!e.track) expect(wide).toBeCloseTo(SEA_FRONT.laneM[1], 6);
          else {
            expect(e.lateral0).toBeGreaterThan(SEA_FRONT.trackM);
            expect(wide).toBeLessThanOrEqual(SEA_FRONT.laneM[1] + 1e-6);
            expect(wide).toBeGreaterThan(0.6);
          }
          for (const [x, lateral] of [[e.x0, e.lateral0], [e.x1, e.lateral1]] as const) {
            const shore = shoreLateral(seed, x);
            expect(shore === null ? Infinity : shore - WALL_INLAND_M + SEA_FRONT.outM, `seed ${seed} at ${x}`).toBeGreaterThan(lateral + 0.5);
          }
        }
      });
      // Out along the shore at both its ends, away from the line: in a bay up to the ramp of its wharf, else a track that narrows till it is lost.
      for (const [way, e] of [[-1, sorted[0]!.from], [1, sorted.at(-1)!.to]] as const) {
        expect(Math.max(e.lateral0, e.lateral1)).toBeGreaterThan(100);
        if (f.kind !== 'bay' || way === f.side) {
          expect(e.track).toBe(true);
          expect(Math.hypot(e.x1 - e.x0, e.lateral1 - e.lateral0)).toBeLessThan(0.3 * SEA_FRONT.laneM[1]);
          continue;
        }
        expect(e.track).toBe(false);
        const head = Array.from({ length: 4 }, (_, i) => Math.floor(e.x0 / CHUNK_LENGTH) - 1 + i).flatMap((i) => generateChunk(seed, i).middle.coastParts.filter((p) => p.kind === 'wharf-head').map((p) => ({ ...p, x: p.x + i * CHUNK_LENGTH })));
        expect(head).toHaveLength(1);
        const [halfX, halfZ] = COAST_PART_SIZE['wharf-head'];
        const under = Math.max(e.lateral0, e.lateral1) - (head[0]!.lateral - halfZ);
        expect(under).toBeGreaterThan(0);
        expect(under).toBeLessThan(2.5);
        for (const x of [e.x0, e.x1]) expect(Math.abs(x - head[0]!.x)).toBeLessThan(halfX);
      }
    }
  });

  it('grows shrubs and grass between the lane and the wall alone, none in a crossing’s gap', () => {
    const kinds = new Set<string>();
    for (const { seed, f } of fronts) {
      const { plants } = whole(seed, f.core[0], f.core[1]);
      expect(plants.length).toBeGreaterThan(40);
      const roads = featuresIn(seed, f.core[0], f.core[1]).filter((l) => l.kind === 'crossing');
      for (const p of plants) {
        kinds.add(p.verge ?? 'shrub');
        if (p.x < f.core[0] || p.x > f.core[1]) continue;
        expect(p.lateral).toBeGreaterThan(SEA_FRONT.laneM[0] + SEA_FRONT.laneM[1]);
        expect(p.lateral).toBeLessThan(WALL.lateral0 + 0.01);
        for (const road of roads) expect(p.x < road.start || p.x > road.end).toBe(true);
      }
    }
    expect(kinds).toEqual(new Set(['shrub', 'susuki', 'weeds']));
  });

  it('keeps everything else off its lane, and itself out of the gauge', () => {
    const problems: string[] = [];
    let pieces = 0;
    for (const { seed, f } of fronts) {
      for (let i = Math.floor((f.core[0] - 100) / CHUNK_LENGTH); i * CHUNK_LENGTH < f.core[1] + 100; i++) {
        const chunk = generateChunk(seed, i);
        const boxes = footprints(chunk);
        const lanes = boxes.filter((b) => b.source === 'middle.seaLanes');
        const others = boxes.filter((b) => ['middle.houses', 'middle.trees', 'middle.vendingMachines', 'middle.props', 'middle.farmThings', 'middle.fieldThings', 'middle.greenhouses'].includes(b.source));
        pieces += lanes.length;
        for (const lane of lanes) {
          expect(lane.top).toBeCloseTo(LANE_TOP_M, 9);
          if (gaugeIntrusion(lane, chunk.start)) problems.push(`lane of chunk ${i}, seed ${seed} in the gauge`);
          for (const b of others) {
            if (b.x0 < lane.x1 && b.x1 > lane.x0 && b.lateral0 < lane.lateral1 && b.lateral1 > lane.lateral0) problems.push(`${b.kind} on the lane, chunk ${i}, seed ${seed}`);
          }
        }
      }
    }
    expect(problems).toEqual([]);
    expect(pieces).toBeGreaterThan(500);
  });
});
