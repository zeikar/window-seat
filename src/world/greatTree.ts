import { GREAT_TREE, PLATFORM_HEIGHT_M, STATION_BOARD_BOTTOM_M, STATION_BOARD_HEIGHT_M, STATION_BOARD_LATERAL_M, FACING, WOOD_CARDS } from '../config';
import { createRandom, hash, type Random } from '../sim/random';
import type { Tree, WoodCard } from './forests';
import type { StationMake } from './stationLooks';

/*
 * The great old tree behind some of the small stations (#300): a camphor by its form, broad and crooked. Pure; no Three.js.
 *
 * From the seat it is a few metres off, where a tree painted on a card or two would be a flat picture. So its wood is
 * laid out here as limbs in the round, crooked lines of points with a thickness (render/greatTreeMesh.ts puts bark on them),
 * and its leaves as clumps, each a painted card of its own, at as many depths as there are of them: one in the light on a
 * bough, smaller ones before it, and one in the shade behind. Between the clumps the sky shows. The window's top cuts its crown
 * at under four metres over the platform, near or far along the line; so what there is to see is below that, and above it only broad masses.
 *
 * It stands behind the platform's back, to one side: a bough reaches along the line towards the stop, one out over the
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
  readonly limbs: readonly TreeLimb[];
  readonly clumps: readonly LeafClump[];
}

const SALT = 0x6e7a;
/** Up from the platform; the bed's earth is level with it. */
const up = (m: number): number => PLATFORM_HEIGHT_M + m;

type Place = readonly [along: number, nearer: number, over: number];

/** Its boughs: each from the fork or from an earlier one, its points as steps towards the stop, towards the train and up over the platform, with the radius at both ends; and where on it leaves stand, how wide (m). */
const BOUGHS: readonly { readonly from: number; readonly to: number; readonly way: readonly Place[]; readonly leaves: readonly (readonly [at: number, wide: number])[] }[] = [
  // Along the platform, towards the stop.
  { from: 0.29, to: 0.06, way: [[0, 0, 1.7], [0.75, 0.45, 2.3], [1.65, 1.0, 2.34], [2.55, 1.45, 2.72], [3.5, 1.95, 2.62], [4.5, 2.3, 2.95]], leaves: [[0.46, 1.9], [0.74, 2.3], [1, 2.1]] },
  // Out over it.
  { from: 0.24, to: 0.05, way: [[0, 0.1, 1.85], [-0.42, 0.95, 2.6], [-0.12, 1.95, 2.85], [-0.65, 3.0, 3.1], [-0.35, 4.1, 3.4]], leaves: [[0.6, 2.2], [0.86, 2.2]] },
  // Away from the stop.
  { from: 0.25, to: 0.05, way: [[0, 0, 1.7], [-0.8, 0.2, 2.35], [-1.75, 0.55, 2.44], [-2.75, 0.75, 2.9], [-3.9, 1.05, 2.86], [-4.9, 1.2, 3.2]], leaves: [[0.46, 2.0], [0.74, 2.4], [1, 2.2]] },
  // Up, the trunk going on, and one back over the land.
  { from: 0.34, to: 0.08, way: [[0, 0, 1.8], [0.28, -0.15, 3.1], [-0.12, -0.2, 4.6], [0.25, 0, 6.3]], leaves: [] },
  { from: 0.24, to: 0.06, way: [[0, -0.1, 1.9], [0.7, -0.8, 2.9], [1.9, -1.2, 3.5], [2.7, -1.6, 4.5]], leaves: [[0.72, 2.5]] },
  { from: 0.2, to: 0.05, way: [[0.05, 0, 2.3], [-0.9, -0.5, 3.4], [-1.9, -0.7, 3.9], [-3, -0.9, 4.9]], leaves: [[0.7, 2.6]] },
];
/** Smaller boughs off those: which, how far along it, their way from there. */
const TWIGS: readonly { readonly of: number; readonly at: number; readonly way: Place }[] = [
  { of: 0, at: 0.42, way: [0.75, 0.3, 0.75] },
  { of: 0, at: 0.62, way: [0.55, 0.55, -0.32] },
  { of: 0, at: 0.8, way: [0.75, -0.2, 0.6] },
  { of: 1, at: 0.45, way: [0.85, 0.35, 0.5] },
  { of: 1, at: 0.7, way: [-0.8, 0.3, 0.35] },
  { of: 2, at: 0.4, way: [-0.6, 0.45, 0.8] },
  { of: 2, at: 0.64, way: [-0.65, 0.5, -0.3] },
  { of: 2, at: 0.82, way: [-0.7, -0.2, 0.65] },
];
/** The broad masses of the crown, over what the window shows: where (as a bough's points), and how wide. */
const CROWN: readonly (readonly [...Place, number])[] = [
  [-3.6, 0.3, 4.5, 4.3], [-0.6, 0.9, 4.6, 4.6], [2.5, 0.4, 4.6, 4.4], [-2.2, -0.2, 6, 4.6], [1.2, -0.1, 6.1, 4.8], [-0.5, -0.1, 7.3, 4.2],
];
/** The roots, over the earth of its bed: their way from the trunk, seen from above. */
const ROOTS: readonly (readonly [along: number, nearer: number])[] = [[1.3, 0.35], [0.62, 0.85], [-0.55, 0.9], [-1.35, 0.3], [-0.9, -0.55], [0.95, -0.6]];

/** The point `t` (0–1) of the way along a limb. */
function pointOf(points: readonly LimbPoint[], t: number): LimbPoint {
  const f = Math.min(Math.max(t, 0), 1) * (points.length - 1);
  const i = Math.min(Math.floor(f), points.length - 2);
  const [a, b, u] = [points[i]!, points[i + 1]!, f - i];
  const mix = (p: number, q: number): number => p + (q - p) * u;
  return { x: mix(a.x, b.x), lateral: mix(a.lateral, b.lateral), y: mix(a.y, b.y), r: mix(a.r, b.r) };
}

/** The great tree of station `k`, a `make` laid out with the shelter's side towards `side` (world/stations.ts, greatTreeOf). */
export function greatTree(seed: number, k: number, make: Exclude<StationMake, 'roof'>, side: 1 | -1): GreatTree {
  const rng = createRandom(hash(seed, k, SALT));
  const offset = GREAT_TREE.offsetM[make] * side;
  const inward = offset < 0 ? 1 : -1;
  const x = offset + rng.range(-0.25, 0.25);
  const lateral = GREAT_TREE.lateralM;
  const at = ([along, nearer, over]: Place, r: number): LimbPoint => ({ x: x + inward * along, lateral: lateral - nearer, y: up(over), r });
  const R = GREAT_TREE.radiusM * rng.range(0.94, 1.08);
  const lean = rng.range(-0.08, 0.08);
  const limbs: TreeLimb[] = [
    {
      kind: 'trunk',
      points: [[0, 0, -0.1, 1.5], [0.02, 0, 0.12, 1.26], [0.05 + lean, 0.02, 0.45, 1.05], [0.1 + 1.6 * lean, 0.05, 0.95, 0.94], [-0.02 + lean, 0.03, 1.4, 0.96], [-0.06, 0, GREAT_TREE.forkM - 0.15, 1.04], [0, -0.05, GREAT_TREE.forkM + 0.35, 0.72]].map(([a, n, h, r]) => at([a!, n!, h!], r! * R)),
    },
  ];
  const boughs = BOUGHS.map(({ from, to, way }) => {
    const n = way.length - 1;
    const points = way.map((p, i) => {
      const stray = Math.min(i, 1.6) * 0.09;
      return at([p[0] + rng.range(-stray, stray), p[1] + rng.range(-stray, stray), p[2] + rng.range(-stray, stray) * 0.7], from + (to - from) * (i / n) ** 0.75);
    });
    limbs.push({ kind: 'bough', points });
    return points;
  });
  for (const { of, at: t, way } of TWIGS) {
    const a = pointOf(boughs[of]!, t);
    const [dx, dn, dy] = way.map((v) => v * rng.range(0.85, 1.15)) as [number, number, number];
    const r = a.r * 0.55;
    const kink = rng.range(-0.1, 0.1);
    limbs.push({ kind: 'bough', points: [{ ...a, r }, { x: a.x + inward * (dx * 0.5 + kink), lateral: a.lateral - dn * 0.45, y: a.y + dy * 0.62, r: r * 0.75 }, { x: a.x + inward * dx, lateral: a.lateral - dn, y: a.y + dy, r: 0.022 }] });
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
  return { x, lateral, inward, limbs, clumps: leaves(boughs, at, make, inward, rng) };
}

/** Its leaves: at each place of a bough one clump behind in the shade, one in the light on it, and smaller ones before it and past its sides. */
function leaves(boughs: readonly (readonly LimbPoint[])[], at: (p: Place, r: number) => LimbPoint, make: StationMake, inward: 1 | -1, rng: Random): LeafClump[] {
  const out: LeafClump[] = [];
  const boardM = make === 'hut' || make === 'block' || make === 'garden' ? FACING.boardM : STATION_BOARD_LATERAL_M;
  const overBoard = up(STATION_BOARD_BOTTOM_M + STATION_BOARD_HEIGHT_M + GREAT_TREE.overBoardM);
  const put = (card: LeafClump['card'], x: number, lateral: number, middle: number, wide: number, tone: number, rank: number): void => {
    const height = wide / WOOD_CARDS[card].wide;
    // Before a board's front, or just behind it, they hang no lower than its top: the eye is lower, so they never come before it.
    const least = lateral < boardM + 0.3 ? overBoard : up(GREAT_TREE.hangM);
    out.push({ card, x, lateral, bottom: Math.max(middle - height / 2, least), height, tone, rank });
  };
  BOUGHS.forEach(({ leaves: places }, b) => {
    for (const [t, wide] of places) {
      const p = pointOf(boughs[b]!, t);
      const w = wide * rng.range(0.92, 1.1);
      const flip = rng.next() < 0.5 ? -1 : 1;
      put('boughShade', p.x + flip * 0.12 * w, p.lateral + 0.6, p.y + 0.24, w * 1.15, rng.range(0, 0.5), 0.1);
      // It stands on the bough and behind it, whose wood shows below and before the leaves.
      put('bough', p.x, p.lateral + 0.2, p.y + 0.5, w, rng.range(0.3, 0.8), 0.05);
      put('bough', p.x - flip * 0.5 * w, p.lateral - 0.42, p.y + 0.3, w * 0.55, rng.range(0.5, 1), 0.5);
      put('bough', p.x + flip * 0.52 * w, p.lateral - 0.3, p.y - 0.08, w * 0.5, rng.range(0.4, 1), 0.7);
    }
  });
  for (const [along, nearer, over, wide] of CROWN) {
    const p = at([along + rng.range(-0.3, 0.3), nearer, over + rng.range(-0.15, 0.15)], 0);
    put('boughShade', p.x + inward * 0.4, p.lateral + 0.7, p.y - 0.25, wide, rng.range(0, 0.4), 0.15);
    put('bough', p.x, p.lateral - 0.2, p.y + 0.2, wide * 0.94, rng.range(0.2, 0.8), 0.12);
  }
  return out;
}

/** A clump as one of the trees' cards, `x` along the line and `across` further out. */
export function clumpTree({ card, lateral, bottom, height, tone, rank }: LeafClump, x: number, across: number): Tree {
  return { kind: 'broadleaf', card, x, lateral: lateral + across, height, crown: (height * WOOD_CARDS[card].wide) / 2.12, rotation: 0, ground: bottom, tone, rank };
}
