import {
  CHUNK_LENGTH,
  FEATURE_CLEARANCE_M,
  FENCE_BROKEN,
  FENCE_HALF_M,
  FENCE_HEIGHT_M,
  FENCE_JITTER_M,
  FENCE_LATERAL,
  FENCE_LEAN_M,
  FENCE_ODDS,
  FENCE_POST_RADIUS,
  FENCE_POST_SPACING,
  FENCE_RAIL_HEIGHTS,
  FENCE_RAIL_SIZE,
  FENCE_WIRES,
  FOOT_WEEDS,
  LINE_POSTS,
  PORTAL_FACE_LATERAL,
  VERGE,
  VERGE_GROUND,
  VERGE_HYDRANGEAS,
  VERGE_DAYLILIES,
  VERGE_ODDS,
  VERGE_PLANTS,
  VERGE_TROUGH,
} from '../config';
import { hash01, valueNoise1D } from '../sim/random';
import { biomeWeights, dominantBiome } from './biomes';
import type { Tree } from './forests';
import type { FootprintSource } from './gauge';
import { type Cutting, cuttingsIn } from './cutting';
import { landUseIn, overlapsAny, type LandBox, type LandParcel, type LandRoad } from './landuse';
import { featuresIn, type LineFeature } from './line';
import { memoBySegment } from './memo';
import { tunnelHillReach } from './tunnel';
import type { WaysidePlant } from './wayside';

/*
 * The railway's verge (#196): the strip under the window, between the track and the first fields. Pure;
 * no Three.js.
 *
 * It goes by in stretches of 100 to 400 m, each a kind of neglect: mown short, a shoulder of ballast,
 * wild flowers, silver grass, kudzu; each with a fence of its own along it, or, more often, none.
 * Which comes where is a function of the seed and the place alone, weighed by what lies beyond
 * (config.ts, VERGE_ODDS), and no two stretches running are alike. Over them, by what stands there:
 * hydrangeas beside the crossings and stations, daylilies along the paddies, the line's posts.
 *
 * Everything keeps clear of the crossings, stations, bridges, tunnels and their hills, and of the
 * roads that come in over the verge. The plants are trees of a kind (world/forests.ts, `verge`) and
 * are drawn among them, on their cards (render/forests.ts); the fence, the posts and the cable trough
 * in the near band (render/ChunkBuilder.ts, render/fence.ts).
 */

export type VergeKind = keyof typeof VERGE_GROUND;
export type FenceKind = 'concrete' | 'sleepers' | 'mesh' | 'ranch';
/** The verge's plants, the wild growth between them (world/wayside.ts), and the reeds of the same make that stand along the rivers (world/riverside.ts). */
export type VergePlant = 'susuki' | 'weeds' | 'kudzu' | 'hydrangea' | 'daylilies' | 'reeds' | WaysidePlant;

/** One stretch of the verge, in world distances (m). */
export interface VergeStretch {
  readonly index: number;
  readonly start: number;
  readonly end: number;
  readonly kind: VergeKind;
  readonly fence: FenceKind | null;
}

/** A fence's post, and what runs on from it. */
export interface FencePost {
  /** Global fence post index along the line. */
  index: number;
  kind: FenceKind;
  x: number;
  lateral: number;
  height: number;
  /** How far its top leans along the line (m). */
  lean: number;
  /** Where the next post of the run stands (chunk-local x, past the chunk's end for the last), its height and its lean; null where the run ends. */
  next: { x: number; height: number; lean: number } | null;
  /** Its wires or rails to that one are down. */
  broken: boolean;
}

/** One of the line's own posts: a distance post, or a gradient post with an arm to either side, each rising (1), level (0) or falling (−1). */
export interface LinePost {
  kind: 'distance' | 'gradient';
  x: number;
  lateral: number;
  height: number;
  arms: readonly [number, number] | null;
}

/** A piece of the cables' concrete trough, clipped to the chunk. */
export interface Trough {
  x0: number;
  x1: number;
  lateral0: number;
  lateral1: number;
  height: number;
}

const SALT_CELL = 0xb001;
const SALT_KIND = 0xb002;
const SALT_FENCE_KIND = 0xb003;
const SALT_POST_X = 0xb011;
const SALT_POST_HEIGHT = 0xb012;
const SALT_POST_LEAN = 0xb013;
const SALT_BAY = 0xb014;
const SALT_HEDGE = 0xb021;
const SALT_HEDGE_RUN = 0xb022;
const SALT_DAYLILIES = 0xb023;
const SALT_GRADIENT = 0xb031;
const SALT_FOOT = 0xb041;
/** The plants' rows: each its own streams, SALT_ROW + 16 · row + n. */
const SALT_ROW = 0xb100;

/** Where stretch `k` begins (m). */
function cellStart(seed: number, k: number): number {
  return k * VERGE.cellM + (hash01(seed, k, SALT_CELL) * 2 - 1) * VERGE.strayM;
}

function pick<K extends string>(odds: Readonly<Record<K, number>>, at: number, without: readonly K[] = []): K {
  const kinds = (Object.keys(odds) as K[]).filter((k) => odds[k] > 0 && !without.includes(k));
  let r = at * kinds.reduce((sum, k) => sum + odds[k], 0);
  for (const k of kinds) if ((r -= odds[k]) < 0) return k;
  return kinds[kinds.length - 1]!;
}

const biomeAt = (seed: number, k: number) => dominantBiome(biomeWeights(seed, (cellStart(seed, k) + cellStart(seed, k + 1)) / 2));
const kindOf = (seed: number, k: number, without: readonly VergeKind[] = []): VergeKind => pick(VERGE_ODDS[biomeAt(seed, k)], hash01(seed, k, SALT_KIND), without);

const stretchOf = memoBySegment(12, (seed, k): VergeStretch => {
  // Every other stretch goes by its own odds, and those between by theirs less their neighbours'.
  const kind = k % 2 === 0 ? kindOf(seed, k) : kindOf(seed, k, [kindOf(seed, k - 1), kindOf(seed, k + 1)]);
  const odds = FENCE_ODDS[biomeAt(seed, k)];
  // Kudzu has more often had something to climb.
  const fence = pick(kind === 'kudzu' ? { ...odds, none: odds.none * 0.4 } : odds, hash01(seed, k, SALT_FENCE_KIND));
  return Object.freeze({ index: k, start: cellStart(seed, k), end: cellStart(seed, k + 1), kind, fence: fence === 'none' ? null : fence });
});

/** The stretch of the verge at a world distance. */
export function vergeAt(seed: number, distance: number): VergeStretch {
  let k = Math.floor(distance / VERGE.cellM);
  if (cellStart(seed, k) > distance) k--;
  else if (cellStart(seed, k + 1) <= distance) k++;
  return stretchOf(seed, k);
}

/** The stretches overlapping [from, to), in order. */
export function vergeStretches(seed: number, from: number, to: number): VergeStretch[] {
  const out = [vergeAt(seed, from)];
  while (out.at(-1)!.end < to) out.push(stretchOf(seed, out.at(-1)!.index + 1));
  return out;
}

/** How much ballast lies on the verge at a world distance, and how dry its grass is (0–1): a stretch's own, run into the next's over some 25 m. */
export function vergeGround(seed: number, distance: number): { ballast: number; dry: number } {
  const here = vergeAt(seed, distance);
  const before = distance - here.start < here.end - distance;
  const other = stretchOf(seed, here.index + (before ? -1 : 1));
  const t = Math.min(0.5 + Math.min(distance - here.start, here.end - distance) / 25, 1);
  const a = VERGE_GROUND[here.kind];
  const b = VERGE_GROUND[other.kind];
  return { ballast: b.ballast + (a.ballast - b.ballast) * t, dry: b.dry + (a.dry - b.dry) * t };
}

// The fence.

/** How far a fence post's centre keeps from a feature's extent: the clearance plus its half-width (m). */
const FENCE_KEEP = FEATURE_CLEARANCE_M + FENCE_POST_RADIUS;

interface Post {
  readonly at: number;
  readonly kind: FenceKind;
}

/** Fence post `k`, if one is built: its stretch has a fence, and it stands clear of every feature and cutting. */
function fencePost(seed: number, k: number, features: readonly LineFeature[], cuttings: readonly Cutting[]): Post | null {
  const kind = vergeAt(seed, k * FENCE_POST_SPACING).fence;
  if (!kind) return null;
  const at = k * FENCE_POST_SPACING + (hash01(seed, k, SALT_POST_X) * 2 - 1) * FENCE_JITTER_M[kind];
  for (const f of features) if (at > f.start - FENCE_KEEP && at < f.end + FENCE_KEEP) return null;
  for (const c of cuttings) if (at > c.x0 - FENCE_KEEP && at < c.x1 + FENCE_KEEP) return null;
  return { at, kind };
}

function postShape(seed: number, k: number, kind: FenceKind): { height: number; lean: number } {
  const [low, high] = FENCE_HEIGHT_M[kind];
  return { height: low + (high - low) * hash01(seed, k, SALT_POST_HEIGHT), lean: (hash01(seed, k, SALT_POST_LEAN) * 2 - 1) * FENCE_LEAN_M[kind] };
}

export function generateFence(seed: number, start: number, end: number): FencePost[] {
  const posts: FencePost[] = [];
  const features = featuresIn(seed, start - 2 * FENCE_POST_SPACING, end + 3 * FENCE_POST_SPACING);
  const cuttings = cuttingsIn(seed, start - 2 * FENCE_POST_SPACING, end + 3 * FENCE_POST_SPACING);
  for (let k = Math.floor(start / FENCE_POST_SPACING) - 1; (k - 1) * FENCE_POST_SPACING < end; k++) {
    const post = fencePost(seed, k, features, cuttings);
    if (!post || post.at < start || post.at >= end) continue;
    const after = fencePost(seed, k + 1, features, cuttings);
    const next = after?.kind === post.kind ? { x: after.at - start, ...postShape(seed, k + 1, post.kind) } : null;
    posts.push({ index: k, kind: post.kind, x: post.at - start, lateral: FENCE_LATERAL, ...postShape(seed, k, post.kind), next, broken: post.kind !== 'mesh' && hash01(seed, k, SALT_BAY) < FENCE_BROKEN });
  }
  return posts;
}

// What is in the way.

/** The place of one thing the verge's keep clear of; a farm track that comes in across the line, whose grass what is low may stand on (world/wayside.ts), is told by itself. */
export interface InTheWay extends LandBox {
  readonly track?: LandRoad;
}

const ALL = { lateral0: -Infinity, lateral1: Infinity };

/**
 * What the verge's things keep clear of over [from, to], in world distances: the whole extent of every
 * station (with its loop), crossing, bridge and tunnel, every road that comes in over the verge, and the
 * cuttings' banks, by `margin` (m) either side.
 */
export function inTheWay(seed: number, from: number, to: number, margin: number): InTheWay[] {
  const boxes: InTheWay[] = [];
  for (const f of featuresIn(seed, from - 200, to + 200)) {
    const { start, end } = f.kind === 'station' && f.loop ? f.loop : f;
    boxes.push({ x0: start - margin, x1: end + margin, ...ALL });
    // Out from its portals' faces a tunnel's hill comes down over the verge.
    if (f.kind === 'tunnel') {
      const reach = tunnelHillReach(VERGE.outer) + margin;
      boxes.push({ x0: start - reach, x1: end + reach, lateral0: PORTAL_FACE_LATERAL - 1.5, lateral1: Infinity });
    }
  }
  for (const r of landUseIn(seed, from - margin, to + margin).roads) {
    if (r.lateral0 < VERGE.outer) boxes.push({ x0: r.x0 - margin, x1: r.x1 + margin, lateral0: r.lateral0 - margin, lateral1: r.lateral1 + margin, ...(r.kind === 'track' && r.axis === 'across' ? { track: r } : {}) });
  }
  // A cutting's bank stands over it from the fence on.
  for (const c of cuttingsIn(seed, from - margin, to + margin)) boxes.push({ x0: c.x0 - margin, x1: c.x1 + margin, lateral0: CUTTING_FROM - margin, lateral1: Infinity });
  return boxes;
}

let boxesFor = '';
let boxesKept: readonly InTheWay[] = [];
/** What the plants over [start, end) keep clear of. The verge's own and what grows wild between them ask one after the other. */
export function plantBoxes(seed: number, start: number, end: number): readonly InTheWay[] {
  const key = `${seed} ${start} ${end}`;
  if (key !== boxesFor) boxesKept = inTheWay(seed, start - 4, end + 4, 0.35);
  boxesFor = key;
  return boxesKept;
}

/** How far out a cutting takes the verge: its fence too. */
const CUTTING_FROM = 10.6;

// What grows on it.

interface Row {
  readonly plant: VergePlant;
  readonly pitchM: number;
  readonly share: number;
  readonly from: number;
  readonly to: number;
  readonly heightM: readonly [number, number];
  readonly wide: readonly [number, number];
  readonly drift: readonly [number, number] | null;
}

const smooth = (t: number): number => {
  const x = Math.min(Math.max(t, 0), 1);
  return x * x * (3 - 2 * x);
};

/** The plants' rows by number, so that each has streams of its own wherever it grows. */
const ROWS: Row[] = [...Object.values(VERGE_PLANTS).flat(), VERGE_HYDRANGEAS.row, ...VERGE_DAYLILIES.rows];

/** Plant a row over [x0, x1), of which this chunk owns [start, end): chunk-local into `out`. */
function plant(out: Tree[], seed: number, row: Row, x0: number, x1: number, start: number, end: number, boxes: readonly LandBox[]): void {
  const salt = SALT_ROW + 16 * ROWS.indexOf(row);
  const from = Math.max(x0, start);
  const to = Math.min(x1, end);
  for (let k = Math.floor(from / row.pitchM) - 1; k * row.pitchM < to; k++) {
    if (hash01(seed, k, salt) >= row.share) continue;
    const x = (k + 0.9 * hash01(seed, k, salt + 1)) * row.pitchM;
    if (x < from || x >= to) continue;
    // Lower towards the ends of its drift, and of the stretch.
    const full = row.drift ? smooth((valueNoise1D(seed, salt + 2, x / row.drift[0]) - row.drift[1]) / 0.22) : 1;
    if (full <= 0) continue;
    const ends = smooth(Math.min(x - x0, x1 - x) / 9);
    const height = (row.heightM[0] + (row.heightM[1] - row.heightM[0]) * hash01(seed, k, salt + 3)) * (0.55 + 0.45 * Math.min(full, ends));
    const crown = height * (row.wide[0] + (row.wide[1] - row.wide[0]) * hash01(seed, k, salt + 4));
    const lateral = row.from + (row.to - row.from) * hash01(seed, k, salt + 5);
    if (overlapsAny(boxes, x - crown, x + crown, lateral - 0.1, lateral + 0.1)) continue;
    out.push({ kind: 'bush', verge: row.plant, x: x - start, lateral, height, crown, rotation: 0 });
  }
}

/** What a mower goes round: where it stands, and a number of its own. */
export interface Foot {
  readonly x: number;
  readonly lateral: number;
  readonly key: number;
}

/** The kinds of stretch whose posts stand out of bare ground; in the others there is enough about them. */
const BARE: ReadonlySet<VergeKind> = new Set(['mown', 'gravel']);

/** The weeds at the feet of posts (chunk-local) in a bare stretch, on a share of them: most behind the post, some before it. Each is its post's chunk's. */
export function weedsAt(seed: number, start: number, feet: readonly Foot[]): Tree[] {
  const { share, heightM, wide, asideM, behindM } = FOOT_WEEDS;
  return feet.flatMap(({ x, lateral, key }): Tree[] => {
    const r = (n: number): number => hash01(seed, key, SALT_FOOT + n);
    if (r(0) >= share || !BARE.has(vergeAt(seed, start + x).kind)) return [];
    const height = heightM[0] + (heightM[1] - heightM[0]) * r(1);
    const crown = height * (wide[0] + (wide[1] - wide[0]) * r(2));
    return [{ kind: 'bush', verge: 'weeds', x: x + (2 * r(3) - 1) * asideM, lateral: lateral + (r(4) < 0.68 ? behindM : -behindM), height, crown, rotation: 0 }];
  });
}

/** Where a hedge of hydrangeas stands, by each crossing and station's ends, in world distances. */
export function hedges(seed: number, start: number, end: number): [number, number][] {
  const out: [number, number][] = [];
  const reach = VERGE_HYDRANGEAS.fromM + VERGE_HYDRANGEAS.runM[1];
  for (const f of featuresIn(seed, start - reach - 100, end + reach + 100)) {
    if (f.kind !== 'crossing' && f.kind !== 'station') continue;
    const over = f.kind === 'station' && f.loop ? f.loop : f;
    for (const side of [0, 1]) {
      if (hash01(seed, f.id * 2 + side, SALT_HEDGE) >= VERGE_HYDRANGEAS.share) continue;
      const [least, most] = VERGE_HYDRANGEAS.runM;
      const run = least + (most - least) * hash01(seed, f.id * 2 + side, SALT_HEDGE_RUN);
      out.push(side === 0 ? [over.start - VERGE_HYDRANGEAS.fromM - run, over.start - VERGE_HYDRANGEAS.fromM] : [over.end + VERGE_HYDRANGEAS.fromM, over.end + VERGE_HYDRANGEAS.fromM + run]);
    }
  }
  return out;
}

const flowered = (seed: number, p: LandParcel): boolean => p.kind === 'paddy' && p.lateral0 < VERGE.outer + 5 && hash01(seed, p.id, SALT_DAYLILIES) < VERGE_DAYLILIES.share;

/** Every plant of the verge whose foot is in [start, end), chunk-local. */
export function generateVergePlants(seed: number, start: number, end: number): Tree[] {
  const out: Tree[] = [];
  const boxes = plantBoxes(seed, start, end);
  const stretches = vergeStretches(seed, start, end);
  for (const s of stretches) for (const row of VERGE_PLANTS[s.kind]) plant(out, seed, row, s.start, s.end, start, end, boxes);
  const beds = hedges(seed, start, end);
  for (const p of landUseIn(seed, start, end).parcels) {
    if (!flowered(seed, p)) continue;
    for (const s of stretches) {
      if (s.kind === 'mown') continue;
      for (const row of VERGE_DAYLILIES.rows) plant(out, seed, row, Math.max(s.start, p.x0), Math.min(s.end, p.x1), start, end, boxes);
    }
  }
  // Nothing wild stands in a hedge's place, before it or among it.
  const kept = beds.length === 0 ? out : out.filter((t) => t.lateral > 15.2 || !beds.some(([x0, x1]) => start + t.x + t.crown > x0 && start + t.x - t.crown < x1));
  for (const [x0, x1] of beds) if (x1 > start && x0 < end) plant(kept, seed, VERGE_HYDRANGEAS.row, x0, x1, start, end, boxes);
  const feet = [
    ...generateFence(seed, start, end).map((p) => ({ x: p.x, lateral: p.lateral, key: p.index * 4 })),
    ...generateLinePosts(seed, start, end).map((p) => ({ x: p.x, lateral: p.lateral, key: Math.round(p.x + start) * 4 + 1 })),
  ];
  kept.push(...weedsAt(seed, start, feet));
  return kept;
}

// The railway's own things.

export function generateTroughs(seed: number, start: number, end: number): Trough[] {
  const stretches = vergeStretches(seed, start, end).filter((s) => VERGE_GROUND[s.kind].trough);
  if (stretches.length === 0) return [];
  const lateral0 = VERGE_TROUGH.lateral - VERGE_TROUGH.widthM / 2;
  const lateral1 = lateral0 + VERGE_TROUGH.widthM;
  const cuts = inTheWay(seed, start, end, 0.25).filter((b) => b.lateral0 < lateral1 && b.lateral1 > lateral0).sort((a, b) => a.x0 - b.x0);
  const out: Trough[] = [];
  const piece = (x0: number, x1: number): void => {
    if (x1 > x0) out.push({ x0: x0 - start, x1: x1 - start, lateral0, lateral1, height: VERGE_TROUGH.heightM });
  };
  for (const s of stretches) {
    let at = Math.max(s.start, start);
    const to = Math.min(s.end, end);
    for (const c of cuts) {
      if (c.x1 <= at || c.x0 >= to) continue;
      piece(at, c.x0);
      at = c.x1;
    }
    piece(at, to);
  }
  return out;
}

export function generateLinePosts(seed: number, start: number, end: number): LinePost[] {
  const out: LinePost[] = [];
  const { lateral, everyM, gradientM, armM } = LINE_POSTS;
  let boxes: LandBox[] | null = null;
  const stands = (x: number): boolean => x >= start && x < end && !overlapsAny((boxes ??= inTheWay(seed, start - 2, end + 2, 0.5)), x - armM, x + armM, lateral - 0.2, lateral + 0.2);
  for (let k = Math.ceil(start / everyM); k * everyM < end; k++) {
    if (stands(k * everyM)) out.push({ kind: 'distance', x: k * everyM - start, lateral, height: LINE_POSTS.distanceM, arms: null });
  }
  for (let k = Math.floor(start / gradientM); k * gradientM < end; k++) {
    const r = (n: number): number => hash01(seed, k, SALT_GRADIENT + n);
    const x = (k + 0.15 + 0.7 * r(0)) * gradientM;
    if (r(1) >= LINE_POSTS.share || !stands(x) || out.some((p) => Math.abs(p.x + start - x) < 3)) continue;
    // Its one arm is not the other's: the gradient changes there.
    const near = Math.floor(r(2) * 3) - 1;
    out.push({ kind: 'gradient', x: x - start, lateral, height: LINE_POSTS.gradientHeightM, arms: [near, near === 0 ? (r(3) < 0.5 ? -1 : 1) : 0] });
  }
  return out;
}

/** The most fence posts, line posts and pieces of trough one chunk has. */
export const MAX_FENCE_POSTS = Math.ceil(CHUNK_LENGTH / FENCE_POST_SPACING) + 2;
export const MAX_LINE_POSTS = Math.ceil(CHUNK_LENGTH / LINE_POSTS.everyM) + Math.ceil(CHUNK_LENGTH / LINE_POSTS.gradientM) + 1;
export const MAX_TROUGHS = 10;

export const fenceFootprints: FootprintSource = (chunk, out) => {
  for (const p of chunk.near.fencePosts) {
    const [along, across] = FENCE_HALF_M[p.kind];
    out.push({
      source: 'near.fencePosts',
      kind: 'fence-post',
      x0: p.x - along - Math.abs(p.lean),
      x1: p.x + along + Math.abs(p.lean),
      lateral0: p.lateral - across,
      lateral1: p.lateral + across,
      bottom: 0,
      top: p.height,
    });
    if (!p.next || p.broken) continue;
    const half = p.kind === 'ranch' ? FENCE_RAIL_SIZE / 2 : FENCE_WIRES[p.kind].radius;
    const heights: readonly number[] = p.kind === 'ranch' ? FENCE_RAIL_HEIGHTS : FENCE_WIRES[p.kind].up.map((u) => u * Math.min(p.height, p.next!.height));
    out.push({
      source: 'near.fencePosts',
      kind: 'fence-rail',
      x0: p.x,
      x1: p.next.x,
      lateral0: p.lateral - across - half,
      lateral1: p.lateral + across,
      bottom: Math.min(...heights) * 0.9 - half,
      top: Math.max(p.height, p.next.height),
    });
  }
};

export const linePostFootprints: FootprintSource = (chunk, out) => {
  for (const p of chunk.near.linePosts) {
    const half = p.arms ? LINE_POSTS.armM : LINE_POSTS.halfM;
    out.push({ source: 'near.linePosts', kind: 'line-post', x0: p.x - half, x1: p.x + half, lateral0: p.lateral - LINE_POSTS.halfM, lateral1: p.lateral + LINE_POSTS.halfM, bottom: 0, top: p.height });
  }
};

export const troughFootprints: FootprintSource = (chunk, out) => {
  for (const { height, ...box } of chunk.near.troughs) out.push({ source: 'near.troughs', kind: 'trough', ...box, bottom: 0, top: height });
};

export const vergePlantFootprints: FootprintSource = (chunk, out) => {
  for (const t of chunk.near.vergePlants) {
    out.push({ source: 'near.vergePlants', kind: `verge-${t.verge}`, x0: t.x - t.crown, x1: t.x + t.crown, lateral0: t.lateral - 0.1, lateral1: t.lateral + 0.1, bottom: 0, top: t.height });
  }
};
