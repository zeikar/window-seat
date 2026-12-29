import { GREAT_TREE, PLATFORM_BACK_LATERAL_M, PLATFORM_HEIGHT_M, STATION_BOARD_BOTTOM_M, STATION_BOARD_HEIGHT_M, STATION_BOARD_LATERAL_M, FACING, WOOD_CARDS } from '../config';
import { createRandom, hash, type Random } from '../sim/random';
import type { Tree, WoodCard } from './forests';
import type { StationMake } from './stationLooks';

/*
 * The great old tree behind some of the small stations (#300): a camphor by its form, broad and crooked. Pure; no Three.js.
 *
 * From the seat it is a few metres off, where a tree painted on a card or two would be a flat picture. So its wood is
 * laid out here as limbs in the round, crooked lines of points with a thickness (render/greatTreeMesh.ts puts bark on them),
 * and its leaves as clumps, each a painted card of its own, at as many depths as there are of them: one in the light on a
 * bough, smaller ones before the ends of its wood, and one in the shade behind. Between the clumps the sky shows. The window's top cuts its crown
 * at under four metres over the platform, near or far along the line; so what there is to see is below that, and above it only broad masses.
 *
 * It stands behind the platform's back, to one side, in one of four builds, never the same at two trees running (world/stationLooks.ts, treeBuild): a bough reaches along the line towards the stop, one out over the
 * platform, others away and up. The name board stays clear: no leaves come before one, nor lower than its top beside it.
 *
 * Lengths are metres: along the line from the stop, out from the platform's own track, and up from the ground.
 */

/** A point of a limb's middle, and its radius there. */
export interface LimbPoint {
  readonly x: number;
  readonly lateral: number;
  readonly y: number;
  readonly r: number;
}
export interface TreeLimb {
  readonly kind: 'trunk' | 'bough' | 'root';
  readonly points: readonly LimbPoint[];
}
/** A clump of leaves: its card's middle, foot and height, and its place in the order they are left out in (0–1). */
export interface LeafClump {
  readonly card: Extract<WoodCard, 'bough' | 'boughShade'>;
  readonly x: number;
  readonly lateral: number;
  readonly bottom: number;
  readonly height: number;
  readonly tone: number;
  readonly rank: number;
}
export interface GreatTree {
  /** Its trunk. */
  readonly x: number;
  readonly lateral: number;
  /** Which way along the line the stop is. */
  readonly inward: 1 | -1;
  readonly build: TreeBuild;
  readonly limbs: readonly TreeLimb[];
  readonly clumps: readonly LeafClump[];
}

const SALT = 0x6e7a;
/** Up from the platform; the bed's earth is level with it. */
const up = (m: number): number => PLATFORM_HEIGHT_M + m;

type Place = readonly [along: number, nearer: number, over: number];

/** A bough: its points as steps towards the stop, towards the train and up over the platform, with the radius at its foot and near its tip; and where on it leaves stand, how wide (m). */
interface Bough {
  readonly from: number;
  readonly to: number;
  readonly way: readonly Place[];
  readonly leaves: readonly (readonly [at: number, wide: number])[];
}
/** A build of tree. Its places are along the line towards the stop, towards the train and up over the platform (m), from its trunk's foot. */
interface Build {
  /** Its trunks, from the ground up: each a place and a girth there, in shares of the tree's. The first parts into boughs at its end. */
  readonly trunks: readonly (readonly (readonly [...Place, girth: number])[])[];
  readonly boughs: readonly Bough[];
  /** Smaller boughs off those: which, how far along it, their way from there. Leaves hang over the end of each. */
  readonly twigs: readonly { readonly of: number; readonly at: number; readonly way: Place }[];
  /** The broad masses of the crown, over what the window shows: where, and how wide. */
  readonly crown: readonly (readonly [...Place, wide: number])[];
}

export const TREE_BUILDS = ['broad', 'leaning', 'twin', 'upright'] as const;
export type TreeBuild = (typeof TREE_BUILDS)[number];

const BUILDS: Readonly<Record<TreeBuild, Build>> = {
  // One thick trunk that parts low, and a long bough along the platform towards the stop.
  broad: {
    trunks: [[[0, 0, -0.1, 1.5], [0.02, 0, 0.12, 1.26], [0.05, 0.02, 0.45, 1.05], [0.1, 0.05, 0.95, 0.94], [-0.02, 0.03, 1.4, 0.96], [-0.06, 0, 1.8, 1.04], [0, -0.05, 2.3, 0.72]]],
    boughs: [
      { from: 0.29, to: 0.06, way: [[0, 0, 1.7], [0.75, 0.45, 2.3], [1.65, 0.9, 2.34], [2.55, 1.25, 2.72], [3.5, 1.65, 2.62], [4.4, 1.95, 2.95]], leaves: [[0.5, 1.9], [0.78, 2.3]] },
      { from: 0.24, to: 0.05, way: [[0, 0.1, 1.85], [-0.42, 0.95, 2.6], [-0.12, 1.95, 2.85], [-0.65, 3.0, 3.1], [-0.35, 4.1, 3.4]], leaves: [[0.66, 2.2]] },
      { from: 0.25, to: 0.05, way: [[0, 0, 1.7], [-0.8, 0.2, 2.35], [-1.75, 0.55, 2.44], [-2.75, 0.75, 2.9], [-3.9, 1.05, 2.86], [-4.7, 1.2, 3.2]], leaves: [[0.5, 2.0], [0.8, 2.4]] },
      { from: 0.34, to: 0.08, way: [[0, 0, 1.8], [0.28, -0.15, 3.1], [-0.12, -0.2, 4.6], [0.25, 0, 6.3]], leaves: [] },
      { from: 0.24, to: 0.06, way: [[0, -0.1, 1.9], [0.7, -0.8, 2.9], [1.9, -1.2, 3.5], [2.7, -1.6, 4.5]], leaves: [[0.72, 2.5]] },
      { from: 0.2, to: 0.05, way: [[0.05, 0, 2.3], [-0.9, -0.5, 3.4], [-1.9, -0.7, 3.9], [-3, -0.9, 4.9]], leaves: [[0.7, 2.6]] },
    ],
    twigs: [
      { of: 0, at: 0.44, way: [0.7, 0.3, 0.7] },
      { of: 0, at: 0.64, way: [0.55, 0.45, -0.3] },
      { of: 0, at: 0.82, way: [0.75, -0.2, 0.6] },
      { of: 1, at: 0.45, way: [0.85, 0.35, 0.5] },
      { of: 1, at: 0.7, way: [-0.8, 0.3, 0.35] },
      { of: 2, at: 0.42, way: [-0.6, 0.45, 0.75] },
      { of: 2, at: 0.66, way: [-0.65, 0.4, -0.3] },
    ],
    crown: [[-3.6, 0.3, 4.5, 4.3], [-0.6, 0.9, 4.6, 4.6], [2.5, 0.4, 4.6, 4.4], [-2.2, -0.2, 6, 4.6], [1.2, -0.1, 6.1, 4.8], [-0.5, -0.1, 7.3, 4.2]],
  },
  // It has leant towards the stop all its life, and one low arm goes out from half way up it, nearly level.
  leaning: {
    trunks: [[[-0.1, 0, -0.1, 1.55], [-0.04, 0, 0.12, 1.24], [0.14, 0.02, 0.5, 1.02], [0.4, 0.05, 1, 0.92], [0.64, 0.07, 1.5, 0.88], [0.82, 0.05, 2, 0.88], [0.92, 0, 2.55, 0.64]]],
    boughs: [
      { from: 0.22, to: 0.05, way: [[0.5, 0.05, 1.3], [1.25, 0.12, 1.86], [2.1, 0.02, 1.94], [2.95, 0.2, 2.3], [3.75, 0.3, 2.26], [4.4, 0.42, 2.6]], leaves: [[0.62, 1.6], [0.86, 1.8]] },
      { from: 0.23, to: 0.05, way: [[0.85, 0.05, 2.1], [0.6, 0.95, 2.8], [1.05, 1.9, 2.95], [0.7, 2.9, 3.25], [1.1, 3.9, 3.4]], leaves: [[0.66, 2.3]] },
      { from: 0.24, to: 0.05, way: [[0.75, 0, 1.95], [-0.1, 0.3, 2.7], [-1.1, 0.5, 2.82], [-2.1, 0.85, 3.25], [-3.2, 1, 3.2], [-4.1, 1.2, 3.55]], leaves: [[0.5, 2.1], [0.8, 2.5]] },
      { from: 0.3, to: 0.08, way: [[0.9, 0, 2.25], [1.3, -0.15, 3.3], [1, -0.2, 4.6], [1.35, 0, 6.2]], leaves: [] },
      { from: 0.21, to: 0.05, way: [[0.95, -0.05, 2.4], [1.9, -0.5, 3.2], [3, -0.7, 3.55], [3.9, -1, 4.5]], leaves: [[0.68, 2.6]] },
    ],
    twigs: [
      { of: 0, at: 0.4, way: [0.6, 0.25, 0.6] },
      { of: 0, at: 0.62, way: [0.6, 0.3, 0.5] },
      { of: 1, at: 0.48, way: [-0.75, 0.3, 0.4] },
      { of: 1, at: 0.72, way: [0.8, 0.3, 0.3] },
      { of: 2, at: 0.44, way: [-0.6, 0.4, 0.6] },
      { of: 2, at: 0.66, way: [-0.6, 0.4, -0.28] },
      { of: 4, at: 0.5, way: [0.6, 0.35, 0.5] },
    ],
    crown: [[-2.6, 0.3, 4.6, 4.3], [0.4, 0.9, 4.7, 4.7], [3.4, 0.2, 4.7, 4.4], [-1, -0.2, 6, 4.6], [2.3, -0.1, 6.1, 4.8], [0.8, -0.1, 7.2, 4.2]],
  },
  // Two trunks out of one foot, drawn apart, with the sky between them.
  twin: {
    trunks: [
      [[0.24, 0.06, -0.1, 1.12], [0.3, 0.06, 0.14, 0.86], [0.42, 0.06, 0.6, 0.7], [0.66, 0.08, 1.25, 0.64], [0.88, 0.05, 1.9, 0.68], [1, 0, 2.4, 0.5]],
      [[-0.28, -0.06, -0.1, 1.05], [-0.34, -0.06, 0.14, 0.78], [-0.42, -0.08, 0.6, 0.62], [-0.52, -0.12, 1.3, 0.57], [-0.78, -0.14, 2.1, 0.55], [-0.98, -0.18, 2.75, 0.4]],
    ],
    boughs: [
      { from: 0.24, to: 0.05, way: [[0.95, 0, 2.05], [1.65, 0.4, 2.72], [2.55, 0.85, 2.78], [3.4, 1.15, 3.12], [4.3, 1.55, 3.06], [5, 1.8, 3.4]], leaves: [[0.46, 1.9], [0.78, 2.3]] },
      { from: 0.2, to: 0.05, way: [[0.9, 0.08, 1.95], [0.5, 0.9, 2.66], [0.85, 1.85, 2.9], [0.35, 2.85, 3.15], [0.6, 3.8, 3.4]], leaves: [[0.68, 2.2]] },
      { from: 0.21, to: 0.05, way: [[-0.85, -0.12, 2.2], [-1.6, 0.15, 2.8], [-2.55, 0.45, 2.84], [-3.5, 0.75, 3.25], [-4.5, 0.95, 3.2]], leaves: [[0.5, 2.1], [0.82, 2.4]] },
      { from: 0.24, to: 0.07, way: [[1, -0.05, 2.2], [1.15, -0.25, 3.3], [0.8, -0.25, 4.7], [1.1, 0, 6.2]], leaves: [] },
      { from: 0.2, to: 0.06, way: [[-0.96, -0.18, 2.5], [-1.3, -0.45, 3.7], [-1, -0.4, 5], [-1.4, -0.2, 6.3]], leaves: [[0.36, 2.2]] },
    ],
    twigs: [
      { of: 0, at: 0.38, way: [0.65, 0.3, 0.65] },
      { of: 0, at: 0.62, way: [0.55, 0.35, -0.3] },
      { of: 0, at: 0.8, way: [0.7, -0.2, 0.5] },
      { of: 1, at: 0.46, way: [0.8, 0.3, 0.45] },
      { of: 1, at: 0.72, way: [-0.75, 0.3, 0.3] },
      { of: 2, at: 0.42, way: [-0.55, 0.4, 0.65] },
      { of: 2, at: 0.66, way: [-0.6, 0.35, -0.3] },
    ],
    crown: [[-3.4, 0.2, 4.6, 4.3], [-0.2, 0.9, 4.8, 4.4], [2.9, 0.3, 4.7, 4.5], [-2, -0.3, 6.1, 4.6], [1.6, -0.2, 6.2, 4.8], [-0.2, -0.1, 7.4, 4.2]],
  },
  // Stout and upright to a high fork, with an old hollow in it, and its heaviest arm away from the stop.
  upright: {
    trunks: [[[0, 0, -0.1, 1.62], [0, 0, 0.12, 1.36], [-0.03, 0.02, 0.5, 1.14], [0.03, 0.03, 1, 1.05], [0.01, 0.02, 1.55, 1.02], [-0.05, 0, 2.15, 1.04], [-0.04, -0.05, 2.75, 0.8]]],
    boughs: [
      { from: 0.31, to: 0.06, way: [[-0.05, 0, 2.2], [-0.85, 0.3, 2.62], [-1.8, 0.7, 2.6], [-2.8, 0.95, 2.95], [-3.8, 1.3, 2.86], [-4.7, 1.5, 3.2]], leaves: [[0.5, 2.1], [0.8, 2.4]] },
      { from: 0.22, to: 0.05, way: [[0, 0, 2.35], [0.7, 0.25, 3], [1.55, 0.5, 3.04], [2.4, 0.85, 3.36], [3.2, 1.05, 3.3]], leaves: [[0.5, 2], [0.86, 2.2]] },
      { from: 0.21, to: 0.05, way: [[0, 0.1, 2.4], [0.4, 0.95, 3], [0.05, 1.9, 3.1], [0.5, 2.95, 3.35]], leaves: [[0.8, 2.2]] },
      { from: 0.32, to: 0.08, way: [[0, 0, 2.5], [0.2, -0.15, 3.6], [-0.15, -0.2, 4.9], [0.2, 0, 6.4]], leaves: [] },
      { from: 0.2, to: 0.05, way: [[-0.05, -0.05, 2.5], [-0.9, -0.5, 3.5], [-1.9, -0.7, 4], [-3, -0.9, 5]], leaves: [[0.68, 2.6]] },
    ],
    twigs: [
      { of: 0, at: 0.42, way: [-0.6, 0.4, 0.7] },
      { of: 0, at: 0.62, way: [-0.6, 0.4, -0.3] },
      { of: 0, at: 0.8, way: [-0.7, -0.2, 0.55] },
      { of: 1, at: 0.42, way: [0.6, 0.3, -0.22] },
      { of: 1, at: 0.66, way: [0.6, 0.35, 0.5] },
      { of: 2, at: 0.55, way: [-0.75, 0.3, 0.35] },
      { of: 2, at: 0.75, way: [0.75, 0.3, 0.2] },
    ],
    crown: [[-3.6, 0.3, 4.6, 4.3], [-0.5, 0.9, 4.9, 4.6], [2.5, 0.3, 4.8, 4.4], [-2.2, -0.2, 6.1, 4.6], [1.2, -0.1, 6.2, 4.8], [-0.5, -0.1, 7.4, 4.2]],
  },
};
/** The roots, over the earth of its bed: their way from the trunk, seen from above. */
const ROOTS: readonly (readonly [along: number, nearer: number])[] = [[1.3, 0.35], [0.62, 0.85], [-0.55, 0.9], [-1.35, 0.3], [-0.9, -0.55], [0.95, -0.6]];
/** Where the hollow of an upright one is, up its trunk over the platform (m), and how far round to the stop's side (rad). */
export const HOLLOW = { over: 1.22, turn: 0.3, high: 0.27, wide: 0.13 } as const;

/** The point `t` (0–1) of the way along a limb. */
function pointOf(points: readonly LimbPoint[], t: number): LimbPoint {
  const f = Math.min(Math.max(t, 0), 1) * (points.length - 1);
  const i = Math.min(Math.floor(f), points.length - 2);
  const [a, b, u] = [points[i]!, points[i + 1]!, f - i];
  const mix = (p: number, q: number): number => p + (q - p) * u;
  return { x: mix(a.x, b.x), lateral: mix(a.lateral, b.lateral), y: mix(a.y, b.y), r: mix(a.r, b.r) };
}

/** A limb drawn out past its last point to a tip as thin as a leaf's stalk. */
function tipped(points: LimbPoint[], long: number): LimbPoint[] {
  const [a, b] = [points.at(-2)!, points.at(-1)!];
  const k = long / Math.hypot(b.x - a.x, b.lateral - a.lateral, b.y - a.y);
  return [...points, { x: b.x + (b.x - a.x) * k, lateral: b.lateral + (b.lateral - a.lateral) * k, y: b.y + (b.y - a.y) * k, r: 0.006 }];
}

/** The great tree of station `k`, a `make` laid out with the shelter's side towards `side`, of this `build` (world/stations.ts, greatTreeOf). */
export function greatTree(seed: number, k: number, make: Exclude<StationMake, 'roof'>, side: 1 | -1, build: TreeBuild): GreatTree {
  const rng = createRandom(hash(seed, k, SALT));
  const form = BUILDS[build];
  const offset = GREAT_TREE.offsetM[make] * side;
  const inward = offset < 0 ? 1 : -1;
  const x = offset + rng.range(-0.25, 0.25);
  const lateral = GREAT_TREE.lateralM;
  // Each its own girth, and its fork a little higher or lower.
  const R = GREAT_TREE.radiusM * rng.range(0.86, 1.12);
  const tall = rng.range(-0.12, 0.2);
  const lean = rng.range(-0.08, 0.08);
  const raise = (over: number): number => over + tall * Math.min(Math.max(over / 2, 0), 1);
  const at = ([along, nearer, over]: Place, r: number): LimbPoint => ({ x: x + inward * along, lateral: lateral - nearer, y: up(raise(over)), r });
  const limbs: TreeLimb[] = form.trunks.map((points) => ({ kind: 'trunk', points: points.map(([a, n, h, g]) => at([a + lean * Math.min(Math.max(h, 0), 1), n, h], g * R)) }));
  const boughs = form.boughs.map(({ from, to, way }) => {
    const n = way.length - 1;
    const points = way.map((p, i) => {
      const stray = Math.min(i, 1.6) * 0.09;
      return at([p[0] + rng.range(-stray, stray), p[1] + rng.range(-stray, stray), p[2] + rng.range(-stray, stray) * 0.7], (from + (to - from) * (i / n) ** 0.62) * (R / GREAT_TREE.radiusM));
    });
    limbs.push({ kind: 'bough', points: tipped(points, 0.3) });
    return points;
  });
  const ends: LimbPoint[] = [];
  for (const { of, at: t, way } of form.twigs) {
    const a = pointOf(boughs[of]!, t);
    const [dx, dn, dy] = way.map((v) => v * rng.range(0.85, 1.15)) as [number, number, number];
    const r = a.r * 0.5;
    const kink = rng.range(-0.1, 0.1);
    const end = { x: a.x + inward * dx, lateral: a.lateral - dn, y: a.y + dy, r: 0.006 };
    limbs.push({ kind: 'bough', points: [{ ...a, r }, { x: a.x + inward * (dx * 0.5 + kink), lateral: a.lateral - dn * 0.45, y: a.y + dy * 0.62, r: r * 0.6 }, end] });
    ends.push(end);
  }
  const { riseM } = GREAT_TREE.bed;
  for (const [along, nearer] of ROOTS) {
    const s = rng.range(0.85, 1.1);
    const bend = rng.range(-0.18, 0.18);
    limbs.push({
      kind: 'root',
      points: [at([along * 0.24, nearer * 0.24, 0.34], R * 0.42), at([along * 0.5 * s, nearer * 0.5 * s, riseM * 0.75], R * 0.33), at([(along * 0.78 + bend * nearer) * s, (nearer * 0.78 - bend * along) * s, riseM * 0.35], R * 0.2), at([along * s, nearer * s, -0.09], R * 0.06)],
    });
  }
  return { x, lateral, inward, build, limbs, clumps: leaves(form, limbs, boughs, ends, at, make, inward, rng) };
}

/** How far a clump's leaves reach to either side of its middle at a height of its card (0–1), as a share of half its width: as its picture is cut (render/vegetation/standPictures.ts, OUTLINES). */
export const clumpReach = (up: number): number => (up < 0 || up > 1 ? 0 : up < 0.5 ? 0.62 + 0.76 * up : 1 - 0.88 * (up - 0.5));

/** Wood thicker than this is never cut by a clump's card (its radius, m), and how far off one stands from it. */
export const CUT_FROM_M = 0.03;
const CLEAR_M = 0.05;

/**
 * Its leaves: at each place of a bough one clump in the shade and one in the light on it, both behind the wood; and before it smaller ones over the end of
 * every bough and twig, so that none is seen to end. A card is flat and its wood is not: each stands wholly before or wholly behind
 * all the wood it lies over, and none hangs before the trunk or its fork.
 */
function leaves(form: Build, limbs: readonly TreeLimb[], boughs: readonly (readonly LimbPoint[])[], ends: readonly LimbPoint[], at: (p: Place, r: number) => LimbPoint, make: StationMake, inward: 1 | -1, rng: Random): LeafClump[] {
  const out: LeafClump[] = [];
  const boardM = make === 'hut' || make === 'block' || make === 'garden' ? FACING.boardM : STATION_BOARD_LATERAL_M;
  const overBoard = up(STATION_BOARD_BOTTOM_M + STATION_BOARD_HEIGHT_M + GREAT_TREE.overBoardM);
  // The wood as points close enough together that none slips by a card's edge.
  const wood = limbs.filter((l) => l.kind !== 'root').flatMap(({ points }) => {
    const n = Math.ceil((points.length - 1) * 10);
    return Array.from({ length: n + 1 }, (_, i) => pointOf(points, i / n)).filter((p) => p.r > CUT_FROM_M);
  });
  const trunk = wood.slice(0, form.trunks.reduce((n, t) => n + (t.length - 1) * 10 + 1, 0));
  const put = (card: LeafClump['card'], x: number, wanted: number, middle: number, wide: number, tone: number, rank: number, before = false): void => {
    const { wide: aspect } = WOOD_CARDS[card];
    const height = wide / aspect;
    const bottomAt = (l: number): number => Math.max(middle - height / 2, l < boardM + 0.3 ? overBoard : up(l > PLATFORM_BACK_LATERAL_M + 0.5 ? GREAT_TREE.hangBehindM : GREAT_TREE.hangM));
    let lateral = wanted;
    // Out of the way of one piece of wood it may come into another's.
    for (let moved = true, tries = 0; moved && tries < 40; tries++) {
      moved = false;
      // Before a board's front, or just behind it, they hang no lower than its top: the eye is lower, so they never come before it.
      const bottom = bottomAt(lateral);
      for (const p of wood) {
        const off = p.r + CLEAR_M;
        if (Math.abs(p.lateral - lateral) >= off - 1e-6) continue;
        // Over a card's edge by its thickness.
        const reach = Math.max(...[-1, 0, 1].map((s) => clumpReach((p.y + s * p.r - bottom) / height)));
        if (reach === 0 || Math.abs(p.x - x) > (reach * wide) / 2 + p.r) continue;
        lateral = p.lateral + (before ? -off : off);
        moved = true;
      }
    }
    const bottom = bottomAt(lateral);
    if (before && trunk.some((p) => p.lateral > lateral && Math.abs(p.x - x) < wide * 0.42 + p.r && p.y > bottom - 0.1 && p.y < bottom + height)) return;
    out.push({ card, x, lateral, bottom, height, tone, rank });
  };
  form.boughs.forEach(({ leaves: places }, b) => {
    const way = boughs[b]!;
    for (const [t, wide] of places) {
      const p = pointOf(way, t);
      const w = wide * rng.range(0.92, 1.1);
      const flip = rng.next() < 0.5 ? -1 : 1;
      put('boughShade', p.x + flip * 0.12 * w, p.lateral + 0.6, p.y + 0.24, w * 1.15, rng.range(0, 0.5), 0.1);
      // It stands on the bough and behind it, whose wood shows below and before the leaves.
      put('bough', p.x, p.lateral + 0.12, p.y + 0.5, w, rng.range(0.3, 0.8), 0.05);
      // Off its side by its foot, where the wood goes on in the open.
      put('bough', p.x + flip * 0.55 * w, p.lateral + 0.1, p.y + 0.12, w * 0.6, rng.range(0.4, 1), 0.6);
    }
    // Its end, in leaves on both sides; high up in the crown the broad masses have it.
    const tip = way.at(-1)!;
    const point = limbs[form.trunks.length + b]!.points.at(-1)!;
    if (tip.y > up(5.3)) return;
    const w = rng.range(1.1, 1.35);
    put('bough', tip.x + inward * 0.1, tip.lateral + 0.3, tip.y + 0.2, w * 1.45, rng.range(0.2, 0.7), 0.4);
    put('bough', tip.x, Math.min(tip.lateral - 0.12, point.lateral - 0.05), tip.y - 0.12, w, rng.range(0.5, 1), 0.06, true);
  });
  for (const [i, p] of ends.entries()) put('bough', p.x, p.lateral - 0.06, p.y + 0.02, rng.range(0.8, 1.05), rng.range(0.4, 1), 0.2 + 0.01 * i, true);
  for (const [i, [along, nearer, over, wide]] of form.crown.entries()) {
    const p = at([along + rng.range(-0.3, 0.3), nearer, over + rng.range(-0.15, 0.15)], 0);
    put('boughShade', p.x + inward * 0.4, p.lateral + 0.7, p.y - 0.25, wide, rng.range(0, 0.4), i < 2 ? 0.15 : 0.5);
    put('bough', p.x, p.lateral - 0.2, p.y + 0.2, wide * 0.94, rng.range(0.2, 0.8), 0.12);
  }
  return out;
}

/** A clump as one of the trees' cards, `x` along the line and `across` further out. */
export function clumpTree({ card, lateral, bottom, height, tone, rank }: LeafClump, x: number, across: number): Tree {
  return { kind: 'broadleaf', card, x, lateral: lateral + across, height, crown: (height * WOOD_CARDS[card].wide) / 2.12, rotation: 0, ground: bottom, tone, rank };
}
