import { CROSSING_ROAD_LIFT_M, SEA_FRONT, SEA_WALL_GAP_MARGIN_M, SHORE_NEAR_M, VERGE_PLANT_WIDE } from '../config';
import { hash01, valueNoise1D } from '../sim/random';
import { segmentIndexAt } from './biomes';
import { seaWall, shoreLateral } from './coast';
import { type CoastFeature, COAST_PART_SIZE, hasFront, segmentCoasts, WHARF_LATERAL_M } from './coastFeatures';
import type { Tree } from './forests';
import type { FootprintSource } from './gauge';
import { featuresIn } from './line';
import { memoBySegment } from './memo';

/*
 * The way between the line and the sea (#301), at bays, harbours and some breakwaters: a lane along the coast, the high
 * sea wall beyond it (world/coast.ts, wallAt), and between the two a strip of grass with shrubs and silver grass, the tops of
 * which stand against the water. Pure functions of (seed, world position), no Three.js.
 *
 * At either end of the coast the lane turns with the wall and the shore and runs out along them, away from the line, on the land
 * kept free there (world/coast.ts, landReach). In a bay it comes up onto the harbour's wharf. Everywhere else it is a gravel track past
 * the turn, and narrows until the grass has it.
 */

const SALT_PLANT = 0x30151;
const SALT_RUN = 0x30161;

/** One cross-section of a lane: its two edges, world m along the line and lateral, the seaward one first, and how far along the lane it lies (m). */
export interface LaneEdge {
  readonly x0: number;
  readonly lateral0: number;
  readonly x1: number;
  readonly lateral1: number;
  readonly at: number;
  /** Whether it is a gravel track there and no longer paved. */
  readonly track: boolean;
}

/** How high the lane lies over the ground datum (m): over a crossing's road, which ends in it. */
export const LANE_TOP_M = CROSSING_ROAD_LIFT_M + 0.02;

const WALL_FACE_M = (seaWall(SHORE_NEAR_M, { front: 1, bay: 0 }) as { lateral0: number }).lateral0;
const LANE_MIDDLE_M = SEA_FRONT.laneM[0] + SEA_FRONT.laneM[1] / 2;

/** The wall's landward face past the end of a coast's core, and which way is inland of it there: `[metres past the end, lateral, inland past, inland lateral]`. */
function turnOf(seed: number, end: number, out: 1 | -1): [number, number, number, number][] {
  const face = (e: number): number => (shoreLateral(seed, end + out * e) ?? 1e4) - SHORE_NEAR_M + WALL_FACE_M;
  const points: [number, number, number, number][] = [];
  const step = 0.2;
  let gone = 0;
  let turned = 0;
  let before = face(0);
  points.push([0, before, 0, -1]);
  for (let e = step; before < SEA_FRONT.laneToM + 8; e += step) {
    const l = face(e);
    const long = Math.hypot(step, l - before);
    gone += long;
    // The normal of that piece, on the land's side; closer together where it swings round.
    if (gone >= 1.6 || Math.abs((l - before) / long - turned) > 0.12) {
      turned = (l - before) / long;
      points.push([e, l, (l - before) / long, -step / long]);
      gone = 0;
    }
    before = l;
  }
  return points;
}

/** How wide the lane is, as a share of its width, that runs out so far from the line (m) and comes to no harbour. */
function widthAt(lateral: number): number {
  const t = Math.min(Math.max((lateral - SEA_FRONT.trackM) / (SEA_FRONT.laneToM - SEA_FRONT.trackM), 0), 1);
  return 1 - 0.8 * t * t;
}

/** A sea front's lane, from its end on one side to its end on the other. */
function laneOf(seed: number, f: CoastFeature): LaneEdge[] {
  const whole = SEA_FRONT.laneM[1] / 2;
  const middle = WALL_FACE_M - LANE_MIDDLE_M;
  const [start, end] = f.core;
  const out: LaneEdge[] = [];
  const side = (at: number, way: 1 | -1): Omit<LaneEdge, 'at'>[] => {
    const edges: Omit<LaneEdge, 'at'>[] = [];
    // To under the foot of the wharf's ramp.
    const wharf = f.kind === 'bay' && way === -f.side;
    const to = wharf ? WHARF_LATERAL_M - COAST_PART_SIZE['wharf-head'][1] + 0.4 : SEA_FRONT.laneToM;
    for (const [e, l, ne, nl] of turnOf(seed, at, way)) {
      const place = (m: number): [number, number] => [at + way * (e + ne * m), l + nl * m];
      const half = wharf ? whole : whole * widthAt(l);
      const [a, b] = [place(middle - half), place(middle + half)];
      // The normal swings round faster than the wall goes on: only on, never back.
      const last = edges.at(-1);
      if (last && Math.hypot(b[0] - last.x1, b[1] - last.lateral1) < 0.35) continue;
      edges.push({ x0: a[0], lateral0: a[1], x1: b[0], lateral1: b[1], track: !wharf && l > SEA_FRONT.trackM });
      if (b[1] > to) break;
    }
    return edges;
  };
  const all = [...side(start, -1).reverse()];
  // Straight along the coast, in lengths that end where chunks do.
  for (let x = Math.ceil((start + 1) / 40) * 40; x < end - 1; x += 40) {
    all.push({ x0: x, lateral0: LANE_MIDDLE_M + whole, x1: x, lateral1: LANE_MIDDLE_M - whole, track: false });
  }
  all.push(...side(end, 1));
  let at = 0;
  all.forEach((e, i) => {
    const b = all[i - 1];
    if (b) at += Math.hypot((e.x0 + e.x1 - b.x0 - b.x1) / 2, (e.lateral0 + e.lateral1 - b.lateral0 - b.lateral1) / 2);
    out.push({ ...e, at });
  });
  return out;
}

/** What grows along a sea front. */
function plantsOf(seed: number, f: CoastFeature): Tree[] {
  const plants: Tree[] = [];
  const [start, end] = f.core;
  const roads = featuresIn(seed, start - 20, end + 20).filter((l) => l.kind === 'crossing');
  const clear = (x: number, half: number): boolean => roads.every((l) => x + half < l.start - SEA_WALL_GAP_MARGIN_M || x - half > l.end + SEA_WALL_GAP_MARGIN_M);
  const r = (n: number, k: number): number => hash01(seed, f.key + n * 16 + k, SALT_PLANT);
  const run = (k: number, x: number, m: number): number => valueNoise1D(seed, SALT_RUN + k, x / m);
  const foot = WALL_FACE_M - 0.3;
  const verge = SEA_FRONT.laneM[0] + SEA_FRONT.laneM[1];
  const grow = (n: number, x: number, lateral: number, tall = true): void => {
    const [shrub, plume] = tall ? [run(0, x, 13), run(1, x, 10)] : [0, 0];
    // Shrubs in clumps, silver grass in others, and rough grass at the feet of both and along the bare wall.
    if (shrub > 0.66 && r(n, 1) < 0.5) {
      const height = 1.2 + 1.5 * (shrub - 0.6) * 2.5 * (0.6 + 0.4 * r(n, 2));
      plants.push({ kind: 'bush', under: true, x, lateral: lateral + 0.35 * r(n, 3), height, crown: 0.72 * height, rotation: 0 });
    } else if (plume > 0.56 && shrub < 0.7 && r(n, 1) < 0.8) {
      const height = 1.5 + 1.1 * r(n, 2);
      plants.push({ kind: 'bush', verge: 'susuki', x, lateral: lateral + 0.4 * (r(n, 3) - 0.6), height, crown: (height * VERGE_PLANT_WIDE.susuki) / 2.12, rotation: 2 * Math.PI * r(n, 4) });
    }
    if (r(n, 5) < 0.82) {
      const height = 0.45 + 0.5 * r(n, 6);
      plants.push({ kind: 'bush', verge: 'weeds', x: x + 0.5, lateral: Math.max(lateral - 0.5 - 0.7 * r(n, 7), verge + 0.25), height, crown: (height * VERGE_PLANT_WIDE.weeds) / 2.12, rotation: 2 * Math.PI * r(n, 8) });
    }
  };
  const pitch = 1.5;
  let n = 0;
  for (let c = Math.ceil(start / pitch); (c + 1) * pitch <= end; c++, n++) {
    const x = (c + 0.15 + 0.7 * r(n, 0)) * pitch;
    if (clear(x, 0.8)) grow(n, x, foot - 0.4);
  }
  // Round the turns too, thinner, as far as they are seen for what they are.
  for (const [at, way] of [[start, -1], [end, 1]] as const) {
    for (const [e, l, ne, nl] of turnOf(seed, at, way)) {
      n++;
      if (l > 92 || e === 0 || r(n, 9) < 0.35) continue;
      // Where the wall begins to turn the sun grazes it: a tall plant there would throw its shadow over all of it in long bars.
      grow(n, at + way * (e + ne * 0.8), l + nl * 0.8, l > 47);
    }
  }
  return plants;
}

const laid = memoBySegment(6, (seed, k) => segmentCoasts(seed, k).filter((f) => hasFront(seed, f)).map((f) => ({ lane: laneOf(seed, f), plants: plantsOf(seed, f) })));

/** A length of a lane between two of its cross-sections. */
export interface LanePiece {
  readonly from: LaneEdge;
  readonly to: LaneEdge;
}

export interface SeaFront {
  readonly lanes: LanePiece[];
  readonly plants: Tree[];
}

/** The sea front in the chunk at `start`, chunk-local: what has its middle there. */
export function generateSeaFront(seed: number, start: number, length: number): SeaFront {
  const out: SeaFront = { lanes: [], plants: [] };
  const inside = (x: number): boolean => x >= start && x < start + length;
  const own = <T extends { x: number }>(items: readonly T[], to: T[]): void => {
    for (const item of items) if (inside(item.x)) to.push({ ...item, x: item.x - start });
  };
  for (let k = segmentIndexAt(seed, start); k <= segmentIndexAt(seed, start + length); k++) {
    for (const { lane, plants } of laid(seed, k)) {
      own(plants, out.plants);
      const local = (e: LaneEdge): LaneEdge => ({ ...e, x0: e.x0 - start, x1: e.x1 - start });
      lane.forEach((to, i) => {
        const from = lane[i - 1];
        if (from && inside((from.x0 + from.x1 + to.x0 + to.x1) / 4)) out.lanes.push({ from: local(from), to: local(to) });
      });
    }
  }
  return out;
}

export const laneFootprints: FootprintSource = (chunk, out) => {
  for (const { from, to } of chunk.middle.seaLanes) {
    const [xs, ls] = [[from.x0, from.x1, to.x0, to.x1], [from.lateral0, from.lateral1, to.lateral0, to.lateral1]];
    out.push({ source: 'middle.seaLanes', kind: 'sea-lane', x0: Math.min(...xs), x1: Math.max(...xs), lateral0: Math.min(...ls), lateral1: Math.max(...ls), bottom: 0, top: LANE_TOP_M });
  }
};
