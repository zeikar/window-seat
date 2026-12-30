import { FIELD_GROVE, LANDUSE_PARCEL_MIN_LENGTH_M, SHRINE_GATE, SHRINE_HALL, WOOD_CARDS } from '../config';
import { hash, hash01 } from '../sim/random';
import type { Tree, WoodCard } from './forests';
import type { FootprintSource } from './gauge';
import { landUseIn, type LandBox, type LandParcel, type LandRoad } from './landuse';

/*
 * A shrine's grove out in the fields (#302): one great clump of old broad trees over open paddies, far higher than all round
 * it, on a rise walled with stone, with a gate, a few steps between two stone lanterns and a small hall under the boughs at its foot. Pure functions
 * of (seed, world position), no Three.js.
 *
 * - Its land is a parcel of its own, the end of a farmland block's middle row along the cross track after it, as a farm's is (world/farmland.ts);
 *   the land's layout (world/landuse.ts) gives a segment of the line one at most, so never two are in one view.
 * - It faces the line. A strip of rough grass runs along its front, with a trodden path from the track to the gate. Behind it stands the rise.
 * - Its trees are too large for one picture each: like the great tree by a platform (world/greatTree.ts) each is a trunk in the round and its
 *   leaves in clumps, painted cards at depths of their own: dark ones low and behind, light ones on its crown's heads, larger than
 *   any other tree's, so that from across the paddies it is a few broad masses in the light over deep shade.
 * - The hills of leaves stand on their trunks alone; what closes the grove behind and lets no sky through under them is a row of shade,
 *   and below it the dark undergrowth at the back of the rise (render/groveShapes.ts).
 */

export interface FieldGrove {
  /** The road along its +x side, whence its path comes. */
  readonly road: number;
  /** Its gate is of stone, or painted. */
  readonly stone: boolean;
  /** The strip along its front, in rough grass, and in it the trodden path from the track to the gate and up to the steps. */
  readonly apron: LandBox;
  readonly path: readonly LandBox[];
  /** The walled rise, and how high it is (m). */
  readonly rise: LandBox;
  readonly riseM: number;
  /** Where along the line its gate and its steps are, one behind the other, and where the hall is, to one side of the stair's head. */
  readonly axis: number;
  readonly hall: number;
}

export const GROVE_PART_KINDS = ['torii', 'toriiStone', 'hall', 'lantern', 'steps', 'trunk'] as const;
export type GrovePartKind = (typeof GROVE_PART_KINDS)[number];
/** What stands there, in a chunk's frame: its middle, its foot, its turn and its size against its shape's. */
export interface GrovePart {
  readonly kind: GrovePartKind;
  readonly x: number;
  readonly lateral: number;
  readonly y: number;
  readonly rotation: number;
  readonly scale: number;
}
/** A grove as a chunk draws it: the walled rise and all that stands in the grove but its leaves. */
export interface GroveScene {
  readonly rise: LandBox;
  readonly riseM: number;
  /** What its stones are drawn from. */
  readonly key: number;
  readonly parts: readonly GrovePart[];
}

const SALT = 0x30241;
const SALT_TREE = 0x30281;
const between = ([a, b]: readonly [number, number], r: number): number => a + (b - a) * r;

/** How far up a trunk's shape reaches at scale 1, and how thick it is over its roots (m). */
export const TRUNK = { height: 9, radius: 0.62 } as const;
/** How far in from each of its front corners the rise is rounded off (m). */
export const RISE_ROUND_M = 3;

/** Whether a segment has one at all. */
export const wantsGrove = (seed: number, segment: number): boolean => hash01(seed, segment, SALT) < FIELD_GROVE.share;

/**
 * The grove's land in one block's middle row, cut off the ends of `mine` (that row's parcels, each shortened here) along the road
 * `after` it; null, and nothing cut, where there is no room. `banks` along their near edges end where it begins.
 */
export function cutGrove(seed: number, block: number, mine: readonly LandParcel[], after: LandRoad, banks: readonly LandBox[]): Omit<LandParcel, 'id'> | null {
  const r = (k: number): number => hash01(seed, block, SALT + 1 + k);
  const { lengthM, leastDepthM, apronM, riseM, edgeM, pathM } = FIELD_GROVE;
  const length = between(lengthM, r(0));
  if (mine.length === 0 || mine.some((p) => (p.kind !== 'paddy' && p.kind !== 'field') || Math.abs(p.x1 - after.x0) > 1e-6 || p.x1 - p.x0 < LANDUSE_PARCEL_MIN_LENGTH_M + length)) return null;
  const x1 = after.x0;
  const x0 = x1 - length;
  const over = banks.filter((b) => b.x1 > x0 && b.x0 < x1);
  const lateral0 = Math.min(...[...mine, ...over].map((p) => p.lateral0));
  const lateral1 = Math.max(...mine.map((p) => p.lateral1));
  if (lateral1 - lateral0 < leastDepthM || after.lateral0 > lateral0 || after.lateral1 < lateral1) return null;
  for (const p of [...mine, ...over]) p.x1 = x0;
  const side = r(1) < 0.5 ? -1 : 1;
  const axis = x0 + length * (0.5 - side * (0.08 + 0.1 * r(4)));
  const rise: LandBox = { x0: x0 + edgeM, x1: x1 - edgeM, lateral0: lateral0 + apronM, lateral1: lateral1 - edgeM };
  const lane = lateral0 + 1.1;
  return {
    kind: 'grove',
    x0,
    x1,
    lateral0,
    lateral1,
    sacred: {
      road: after.id,
      stone: r(2) < 0.6,
      apron: { x0, x1, lateral0, lateral1: rise.lateral0 },
      path: [
        { x0: axis - pathM / 2, x1, lateral0: lane, lateral1: lane + pathM },
        { x0: axis - pathM / 2, x1: axis + pathM / 2, lateral0: lane + pathM, lateral1: rise.lateral0 },
      ],
      rise,
      riseM: between(riseM, r(3)),
      axis,
      hall: axis + side * (6.4 + r(5)),
    },
  };
}

/** One of its trees: where its trunk stands, how high its top is over the rise, and how wide its crown spreads. */
interface OldTree {
  readonly x: number;
  readonly lateral: number;
  readonly height: number;
  readonly spread: number;
  /** Whether its foot is seen: one before the others. */
  readonly front: boolean;
}

/** The old trees of a grove, in its parcel's frame: the highest behind the hall, off its axis, falling away to both ends. */
function oldTrees(seed: number, id: number, g: FieldGrove): OldTree[] {
  const r = (k: number): number => hash01(seed, id, SALT_TREE + k);
  const { rise } = g;
  const width = rise.x1 - rise.x0;
  const depth = rise.lateral1 - rise.lateral0;
  const { treeM } = FIELD_GROVE;
  // Where the highest stands, to one side of the hall.
  const peak = (g.hall - rise.x0) / width + (r(0) < 0.5 ? -1 : 1) * (0.1 + 0.08 * r(1));
  const out: OldTree[] = [];
  const add = (at: number, back: number, k: number, front: boolean): void => {
    const [a, b, c] = [r(k), r(k + 1), r(k + 2)];
    const off = Math.abs(at - peak);
    const height = treeM[0] + (treeM[1] - treeM[0]) * Math.max(1 - 1.9 * off * off * 2 - 0.3 * a, 0) - (front ? 3.5 : 0);
    const spread = height * (0.4 + 0.06 * b);
    const x = Math.min(Math.max(rise.x0 + at * width + (c - 0.5) * 2.4, rise.x0 + spread * 0.82), rise.x1 - spread * 0.82);
    out.push({ x, lateral: rise.lateral0 + back * depth, height, spread, front });
  };
  for (const [i, at] of [0.13, 0.38, 0.62, 0.87].entries()) add(at, 0.5 + 0.18 * r(8 + i), 16 + i * 4, false);
  // And before them, on both sides of the stair and the hall, whose roof looks out between.
  const [low, high] = [Math.min(g.axis, g.hall), Math.max(g.axis, g.hall)].map((x) => (x - rise.x0) / width) as [number, number];
  add(low - 0.17 - 0.05 * r(12), 0.17, 40, true);
  add(high + 0.17 + 0.05 * r(13), 0.18, 44, true);
  return out;
}

/** The leaves of a grove as cards, in its parcel's frame. */
export function groveTrees(seed: number, p: LandParcel, g: FieldGrove): Tree[] {
  const out: Tree[] = [];
  const { rise, riseM } = g;
  let n = 0;
  const roll = (): number => hash01(seed, p.id, SALT_TREE + 256 + n++);
  const put = (card: Extract<WoodCard, 'bough' | 'boughShade'>, x: number, lateral: number, middle: number, wide: number, tone: number, rank: number): void => {
    const height = wide / WOOD_CARDS[card].wide;
    const crown = wide / 2.12;
    // Over its own land, all of it.
    out.push({
      kind: 'broadleaf', card, height, crown, rotation: 0, tone, rank,
      x: Math.min(Math.max(x, p.x0 + crown), p.x1 - crown),
      lateral: Math.min(Math.max(lateral, rise.lateral0 - 1.2), rise.lateral1),
      ground: Math.max(middle - height / 2, 0.1),
    });
  };
  for (const t of oldTrees(seed, p.id, g)) {
    const { spread: s, height: h } = t;
    const up = (share: number): number => riseM + share * h;
    // Its shade: the crown's underside and its depth, behind all its light, and some of it before its trunk, which goes up into its ragged foot.
    put('boughShade', t.x, t.lateral + 1.6, up(0.56), s * 2.05, 0.2 + 0.3 * roll(), 0.02);
    put('boughShade', t.x - s * 0.5, t.lateral + 0.9, up(0.44), s * 1.25, 0.1 + 0.3 * roll(), 0.05);
    put('boughShade', t.x + s * 0.5, t.lateral + 1.1, up(0.45), s * 1.25, 0.1 + 0.3 * roll(), 0.05);
    // Behind where it parts, so that no sky shows between its boughs.
    put('boughShade', t.x + 0.05 * s, t.lateral + 2.2, up(0.37), s * 1.2, 0.1 * roll(), 0.04);
    put('boughShade', t.x + s * (0.1 + 0.16 * roll()), t.lateral - 1.5, up(0.45 + 0.04 * roll()), s * 0.95, 0.1 + 0.3 * roll(), 0.02);
    put('boughShade', t.x - s * (0.16 + 0.16 * roll()), t.lateral - 1.8, up(0.47 + 0.05 * roll()), s * 0.85, 0.1 + 0.3 * roll(), 0.02);
    // Its light: heads of leaves from its shoulders up to its top, each lower one before the one over it.
    const heads: readonly (readonly [number, number, number, number])[] = [
      [0, 0.84, 1.15, -0.2], [-0.42, 0.73, 1.0, -0.8], [0.44, 0.71, 1.02, -1.1], [0.04, 0.6, 1.15, -2.2], [-0.68, 0.53, 0.82, -1.9], [0.7, 0.51, 0.84, -2.1],
    ];
    for (const [i, [along, over, wide, before]] of heads.entries()) {
      put('bough', t.x + s * (along + (roll() - 0.5) * 0.16), t.lateral + before - 0.4 * roll(), up(over + (roll() - 0.5) * 0.05), s * wide * (0.92 + 0.2 * roll()), 0.25 + 0.6 * roll(), i < 4 ? 0.04 : 0.3);
    }
  }
  // What closes it behind and at its ends: low shade, down to the rise.
  const width = rise.x1 - rise.x0;
  const across = 6;
  for (let i = 0; i < across; i++) {
    const x = rise.x0 + ((i + 0.5) / across) * width;
    put('boughShade', x + (roll() - 0.5) * 2, rise.lateral1 - 2.2 - 2 * roll(), riseM + 3.4 + roll(), (width / across) * 2.4, 0.2 * roll(), 0.03);
  }
  // The hall's own dark, close behind its roof.
  put('boughShade', g.hall, rise.lateral0 + 10.5, riseM + 4.4, 13, 0.1, 0.03);
  // What grows along the wall's top and at its foot, but where the stair and the hall look out: its line is broken all along.
  const low = (x: number, lateral: number, height: number, ground: number): void => {
    const crown = height * (0.75 + 0.35 * roll());
    if (x - crown < p.x0 + 0.3 || x + crown > p.x1 - 0.3) return;
    // Not over the steps, nor before a lantern.
    if (Math.abs(x - g.axis) < LANTERN_ASIDE_M + 0.7 + crown) return;
    out.push({ kind: 'bush', under: true, x, lateral, height, crown, rotation: 0, ...(ground > 0 ? { ground } : {}), tone: roll(), rank: 0.1 + 0.8 * roll() });
  };
  for (let x = rise.x0 + 1; x < rise.x1; x += 2.1 + 1.9 * roll()) {
    const hall = Math.abs(x - g.hall) < 3.6;
    const corner = Math.min(x - rise.x0, rise.x1 - x) < RISE_ROUND_M + 0.6;
    if (roll() < 0.72 && !corner) low(x, rise.lateral0 + 0.8 + roll(), hall ? 0.9 : 1.5 + 1.7 * roll() ** 2, riseM - 0.1);
    if (roll() < 0.5) low(x + 1, rise.lateral0 - 0.7 - 0.7 * roll(), 0.8 + 0.8 * roll(), 0);
  }
  // Its rounded corners are buried in what grows there, and along its sides ferns and bushes stand on the wall and at its foot.
  for (const [x, side] of [[rise.x0, 1], [rise.x1, -1]] as const) {
    low(x + side * 1.3, rise.lateral0 + 0.3, 1.5 + 0.6 * roll(), 0);
    low(x + side * 0.7, rise.lateral0 + 1.9, 1.7 + 0.5 * roll(), 0);
    for (let l = rise.lateral0 + 4.5; l < rise.lateral1 - 1; l += 2.6 + 1.8 * roll()) {
      if (roll() < 0.8) low(x + side * (1.3 + 0.8 * roll()), l, 1 + 1.4 * roll() ** 2, riseM - 0.1);
      if (roll() < 0.45) low(x - side * 0.3, l + 1, 0.8 + 0.6 * roll(), 0);
    }
  }
  // Trees that nothing is seen of but their shadow: the clumps have none of their own (render/vegetation/treeCards.ts).
  for (const [i, t] of oldTrees(seed, p.id, g).entries()) {
    if (i > 3) break;
    out.push({ kind: 'broadleaf', shadowOnly: true, x: t.x, lateral: t.lateral, height: t.height * 0.84, crown: t.spread * 0.8, rotation: 0, ground: riseM, tone: 0.1, rank: 0 });
  }
  return out;
}

/** How far to either side of the steps' middle the lanterns stand: out past the gate's pillars, so that each is seen whole before the wall (m). */
export const LANTERN_ASIDE_M = 3.9;

/** What stands in a grove but its leaves, in its parcel's frame. */
export function groveScene(seed: number, p: LandParcel, g: FieldGrove): GroveScene {
  const { rise, riseM, axis, hall, stone } = g;
  const { gateScale, hallScale, lanternScale } = FIELD_GROVE;
  const at = (kind: GrovePartKind, x: number, lateral: number, y: number, scale = 1, rotation = 0): GrovePart => ({ kind, x, lateral, y, rotation, scale });
  const parts: GrovePart[] = [
    at(stone ? 'toriiStone' : 'torii', axis, rise.lateral0 - 2.9, 0, gateScale),
    at('steps', axis, rise.lateral0, 0, riseM),
    at('lantern', axis - LANTERN_ASIDE_M, rise.lateral0 - 1.3, 0, lanternScale),
    at('lantern', axis + LANTERN_ASIDE_M, rise.lateral0 - 1.3, 0, lanternScale),
    at('hall', hall, rise.lateral0 + 1.9 + (SHRINE_HALL.depth / 2 + SHRINE_HALL.overhang) * hallScale, riseM, hallScale),
  ];
  for (const [i, t] of oldTrees(seed, p.id, g).entries()) {
    parts.push(at('trunk', t.x, t.lateral, riseM, (t.height * 0.56) / TRUNK.height, hash01(seed, p.id, SALT_TREE + 200 + i) * Math.PI * 2));
  }
  return { rise, riseM, key: hash(seed, p.id, SALT_TREE + 220), parts };
}

/** The scenes of the groves whose rises have their middles in [start, end) (world m), chunk-local to `start`. */
export function generateGroves(seed: number, start: number, end: number): GroveScene[] {
  const out: GroveScene[] = [];
  for (const p of landUseIn(seed, start, end).parcels) {
    if (!p.sacred) continue;
    const { rise, riseM, key, parts } = groveScene(seed, p, p.sacred);
    const middle = (rise.x0 + rise.x1) / 2;
    if (middle < start || middle >= end) continue;
    out.push({ rise: { ...rise, x0: rise.x0 - start, x1: rise.x1 - start }, riseM, key, parts: parts.map((q) => ({ ...q, x: q.x - start })) });
  }
  return out;
}

/** Half the room each of its parts takes along the line and across it, and its height, at scale 1 (m). */
const ROOM: Readonly<Record<GrovePartKind, readonly [number, number, number]>> = {
  torii: [SHRINE_GATE.width / 2, SHRINE_GATE.depth / 2, SHRINE_GATE.height],
  toriiStone: [SHRINE_GATE.width / 2, SHRINE_GATE.depth / 2, SHRINE_GATE.height],
  hall: [SHRINE_HALL.width / 2 + SHRINE_HALL.overhang, SHRINE_HALL.depth / 2 + SHRINE_HALL.overhang, SHRINE_HALL.height],
  lantern: [FIELD_GROVE.lantern.width / 2, FIELD_GROVE.lantern.width / 2, FIELD_GROVE.lantern.height],
  steps: [FIELD_GROVE.steps.width / 2 + 0.3, 2.4, 1],
  trunk: [2.6, 2.6, TRUNK.height],
};

/** The groves' footprints: the walled rise, and the box round each thing standing there. */
export const fieldGroveFootprints: FootprintSource = (chunk, out) => {
  for (const { rise, riseM, parts } of chunk.middle.groves) {
    out.push({ source: 'middle.groves', kind: 'grove-rise', ...rise, bottom: 0, top: riseM });
    for (const q of parts) {
      const [x, l, top] = ROOM[q.kind];
      const k = q.kind === 'steps' ? 1 : q.scale;
      out.push({ source: 'middle.groves', kind: `grove-${q.kind}`, x0: q.x - x * k, x1: q.x + x * k, lateral0: q.lateral - l * k, lateral1: q.lateral + l * k, bottom: q.y, top: q.y + top * q.scale });
    }
  }
};
