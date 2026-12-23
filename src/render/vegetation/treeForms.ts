import { TREE_FORMS, TREE_WIND, WIND } from '../../config';
import { createRandom, hash, type Random } from '../../sim/random';
import type { Tree } from '../../world/forests';

/*
 * A tree's form (#65; PLAN §6, "Vegetation"): the masses its crown is made of, and its trunk.
 * Pure, no Three.js: render/forests.ts draws every tree of a chunk as instances of these parts,
 * on Low as solid leaf-edged shapes and from Medium up as cards of leaves
 * (render/vegetation/foliage.ts).
 *
 * The window always looks the same way, straight out across the line, so a tree is composed as a
 * painter would: flat masses facing the line, each at its own depth, overlapping. As the train
 * passes they slide over one another by their depths, and nothing turns, flips or swaps places.
 *
 * Every tree is its own: a hash of the seed and its place in the world picks its habit (round,
 * upright or spreading; a slim sugi or a fuller hinoki), its lean, its masses' sizes and places
 * and its green, between its kind's two ends (palette.ts, FOREST). A crown stays inside the
 * description's radius and height, the wind's bend included (TREE_WIND).
 */

/** What a part is painted as: broad leaves, a conifer's sprays, a bamboo's plumes, or bark. */
export const PART_KIND = { broadleaf: 0, conifer: 1, bamboo: 2, bark: 3 } as const;
export type PartKind = (typeof PART_KIND)[keyof typeof PART_KIND];

/**
 * One mass of leaves, or a length of trunk, in the chunk's frame (`x` along the line, `y` up,
 * `z` = −lateral). A mass is an ellipse about its centre; a trunk stands on its centre, rising
 * `ry` from it.
 */
export interface TreePart {
  kind: PartKind;
  x: number;
  y: number;
  z: number;
  /** Half its width and height (m), turned by `roll` (rad) about the axis facing the line. */
  rx: number;
  ry: number;
  roll: number;
  /**
   * Which way its middle faces: out of the crown's centre, in units of its own size (`oz` towards
   * the line). A point of the mass faces that way plus its own offset from the middle
   * ({@link partNormal}), so a crown shades as one round mass whatever it is made of.
   */
  ox: number;
  oy: number;
  oz: number;
  /** The tree's green, from its kind's cool end (0) to its warm end (1). */
  tone: number;
  /** How light its leaves are painted: 0 deep under the crown, 1 at its top. */
  light: number;
  /** Its own number in [0, 1): its leaves' layout and the phase of their flutter. */
  seed: number;
}

/** How much more a mass turns the light than the crown's own curve, so the masses read apart. */
const MASS_CURVE = 1.25;
/** How far a mass's middle turns towards the line (`oz`). */
const FACING = 0.95;

/** The normal of a part at `(u, v)` of its ellipse (−1…1 across its width and height), not yet unit: linear, so it runs on evenly from one card to the next. */
export function partNormal(p: Readonly<TreePart>, u: number, v: number, out: { x: number; y: number; z: number }): typeof out {
  const c = Math.cos(p.roll);
  const s = Math.sin(p.roll);
  out.x = p.ox + MASS_CURVE * (c * u - s * v);
  out.y = p.oy + MASS_CURVE * (s * u + c * v);
  out.z = p.oz;
  return out;
}

export { MASS_CURVE };

/** How far the wind may carry a point `y` metres up (m): the bend under the strongest gust, and the flutter. */
export function treeSway(y: number): number {
  return TREE_WIND.bendM * (WIND.lean + WIND.gust) * (Math.max(y, 0) / TREE_WIND.atM) ** TREE_WIND.power + TREE_WIND.flutterM;
}

/** Which of a tree's three forms it is drawn in, by its distance from the line: 0 the fullest. */
export function treeRow(lateral: number): 0 | 1 | 2 {
  return lateral < TREE_FORMS.rowsM[0] ? 0 : lateral < TREE_FORMS.rowsM[1] ? 1 : 2;
}

/** A mass of a crown: its place (shares of the crown's half-width, half-height and radius) and its size. */
type Mass = readonly [u: number, v: number, depth: number, size: number];

// Largest first; the farther rows take the first few, a little larger.
const CROWN_MASSES: readonly (readonly Mass[])[] = [
  // A round crown: a heart, a head, shoulders of different height, and skirts.
  [
    [0.02, -0.06, -0.2, 0.62],
    [-0.44, 0.1, 0.02, 0.5],
    [0.48, -0.08, 0.06, 0.48],
    [0.14, 0.5, -0.05, 0.48],
    [-0.3, 0.52, -0.3, 0.36],
    [0.5, 0.36, -0.35, 0.34],
    [0.16, -0.46, 0.36, 0.4],
    [-0.52, -0.42, 0.24, 0.34],
  ],
  // An upright one, a flame leaning on its tallest mass.
  [
    [0, -0.12, -0.1, 0.6],
    [0.12, 0.46, -0.05, 0.52],
    [-0.36, 0.14, 0.12, 0.48],
    [0.42, -0.2, 0.2, 0.46],
    [-0.3, -0.5, 0.3, 0.42],
    [0.36, 0.2, -0.3, 0.38],
    [-0.12, 0.6, -0.3, 0.34],
    [0.2, -0.58, 0.4, 0.34],
  ],
  // A spreading one: clouds of leaves out along its boughs, open between.
  [
    [-0.14, 0.2, -0.2, 0.52],
    [0.5, 0.1, 0, 0.46],
    [-0.58, -0.08, 0.12, 0.4],
    [0.2, 0.46, -0.32, 0.44],
    [-0.4, 0.5, -0.28, 0.36],
    [0.1, -0.34, 0.3, 0.38],
    [0.62, -0.34, 0.3, 0.32],
    [-0.6, -0.52, 0.34, 0.28],
  ],
];
const MASSES_BY_ROW = [8, 5, 3] as const;

const part: TreePart = { kind: 0, x: 0, y: 0, z: 0, rx: 0, ry: 0, roll: 0, ox: 0, oy: 0, oz: 0, tone: 0, light: 0, seed: 0 };

const clamp = (v: number, lo: number, hi: number): number => Math.min(Math.max(v, lo), hi);

const SALT_TREE_FORM = 0x9c01;
/** Trees within the same stretch of a wood share a leaning, slim or full, cool or warm (m). */
const STAND_M = 70;
const SALT_STAND_FORM = 0x9c02;

/**
 * The parts of tree `t` of a chunk starting at `start` (world m), each passed to `emit` in one
 * reused object, copied by whoever keeps it. The same tree is the same parts in every chunk
 * build, on every preset.
 */
export function treeParts(t: Tree, seed: number, start: number, emit: (p: Readonly<TreePart>) => void): void {
  const cx = Math.round((start + t.x) * 100);
  const rng = createRandom(hash(hash(seed, cx, SALT_TREE_FORM), Math.round(t.lateral * 100), SALT_TREE_FORM));
  const stand = hash(seed, Math.floor((start + t.x) / STAND_M), SALT_STAND_FORM + treeRow(t.lateral)) / 4294967296;
  switch (t.kind) {
    case 'cedar':
      return conifer(t, rng, stand, emit);
    case 'bamboo':
      return bamboo(t, rng, emit);
    case 'bush':
      return t.fruit ? crown(t, rng, 0, 0.3, emit) : bush(t, rng, emit);
    case 'broadleaf': {
      const h = rng.next();
      return crown(t, rng, h < 0.42 ? 0 : h < 0.68 ? 1 : 2, [0.24, 0.17, 0.34][h < 0.42 ? 0 : h < 0.68 ? 1 : 2] as number, emit);
    }
  }
}

/** Put a mass into the crown's room (inside its radius and under its top, the wind's bend allowed for) and emit it. */
function putMass(t: Tree, emit: (p: Readonly<TreePart>) => void): void {
  const c = Math.abs(Math.cos(part.roll));
  const s = Math.abs(Math.sin(part.roll));
  const room = t.crown - treeSway(t.height);
  const top = t.height - TREE_WIND.flutterM;
  let ex = Math.hypot(part.rx * c, part.ry * s);
  let ey = Math.hypot(part.rx * s, part.ry * c);
  // A mass's cards, side by side, reach a touch past its ellipse where it is turned.
  ex = ex * 1.03 + 0.25 * part.ry * s;
  ey = ey * 1.03 + 0.25 * part.rx * s;
  const fit = Math.min(1, room / ex, (0.5 * t.height) / ey);
  part.rx *= fit;
  part.ry *= fit;
  ex *= fit;
  ey *= fit;
  part.x = clamp(part.x, t.x - room + ex, t.x + room - ex);
  part.y = Math.min(part.y, top - ey);
  part.z = clamp(part.z, -t.lateral - room, -t.lateral + room);
  part.tone = clamp(part.tone, 0, 1);
  part.light = clamp(part.light, 0, 1);
  emit(part);
}

/** A length of trunk or bough from (x0, y0) to (x1, y1), at depth `z`. */
function putWood(x0: number, y0: number, x1: number, y1: number, z: number, width: number, tone: number, emit: (p: Readonly<TreePart>) => void, rng: Random): void {
  const length = Math.hypot(x1 - x0, y1 - y0);
  part.kind = PART_KIND.bark;
  part.x = x0;
  part.y = y0;
  part.z = z;
  part.rx = width;
  part.ry = length;
  part.roll = -Math.atan2(x1 - x0, y1 - y0);
  part.ox = 0;
  part.oy = 0;
  part.oz = 0.6;
  part.tone = tone;
  part.light = 0.5;
  part.seed = rng.next();
  emit(part);
}

/** A broadleaf crown of one habit, on a trunk clear up to `clear` of its height. */
function crown(t: Tree, rng: Random, habit: 0 | 1 | 2, clear: number, emit: (p: Readonly<TreePart>) => void): void {
  const row = treeRow(t.lateral);
  const H = t.height;
  const room = t.crown - treeSway(H);
  const wide = ([0.92, 0.72, 0.98][habit] as number) * rng.range(0.88, 1);
  const a = room * wide;
  const base = H * clear * rng.range(0.8, 1.2);
  const v = (H - base) / 2;
  const midY = base + v;
  // The whole crown leans off its trunk, as far as its room lets it.
  const lean = (room - a) * rng.range(-1, 1) * 0.9;
  const midX = t.x + lean;
  const tone = clamp(rng.next() * 0.85 + rng.range(-0.1, 0.25), 0, 1);
  // Mirrored for half of them.
  const side = rng.next() < 0.5 ? -1 : 1;
  const masses = CROWN_MASSES[habit] as readonly Mass[];
  // An orchard's little trees need no more than five.
  const count = Math.min(MASSES_BY_ROW[row] as number, t.fruit ? 5 : masses.length);
  // One of the smaller masses is missing: its gap is the crown's own.
  const gone = row === 0 ? 3 + rng.int(0, count - 3) : -1;
  const grow = ([1, 1.1, 1.3][row] as number);
  const trunk = Math.min(0.09 + H * 0.017, 0.3);
  const forkY = midY - v * 0.25;
  const forkX = t.x + lean * 0.6 + rng.range(-0.04, 0.04) * H;
  for (let i = 0; i < count; i++) {
    const [u0, v0, depth, size] = masses[i] as Mass;
    const u = side * u0 + rng.range(-0.12, 0.12);
    const w = v0 + rng.range(-0.12, 0.12);
    const s = size * grow * rng.range(0.84, 1.14);
    const seedOf = rng.next();
    const roll = rng.range(-0.35, 0.35);
    const toneOf = tone + rng.range(-0.14, 0.14);
    if (i === gone) continue;
    part.kind = PART_KIND.broadleaf;
    part.x = midX + u * a;
    part.y = midY + w * v;
    part.z = -t.lateral + depth * room;
    part.rx = s * a * 1.14;
    part.ry = s * v;
    part.roll = roll;
    const r = Math.sqrt(part.rx * part.ry);
    part.ox = (u * a) / r * 0.8;
    part.oy = (w * v) / r * 0.8 + 0.12;
    part.oz = FACING;
    part.tone = toneOf;
    part.light = 0.5 + 0.38 * w + rng.range(-0.14, 0.14);
    part.seed = seedOf;
    putMass(t, emit);
    // A bough out to each of the great side masses, where the train passes close.
    if (row === 0 && !t.fruit && (i === 1 || i === 2)) {
      putWood(forkX, forkY - v * 0.16 * i, midX + u * a * 0.8, midY + w * v, -t.lateral - 0.12 * room, trunk * 0.5, 0, emit, rng);
    }
  }
  putWood(t.x, 0, forkX, forkY + v * 0.2, -t.lateral - 0.1 * room, trunk, 0, emit, rng);
}

/** Tiers of a conifer, by row. */
const TIERS_BY_ROW = [9, 5, 4] as const;

/** A sugi or a hinoki: a straight trunk and drooping tiers of sprays, narrowing to its tip, none quite level or in line. */
function conifer(t: Tree, rng: Random, stand: number, emit: (p: Readonly<TreePart>) => void): void {
  const row = treeRow(t.lateral);
  const H = t.height;
  const room = t.crown - treeSway(H);
  // A stand is mostly one of the two: the sugi slim and dark, the hinoki fuller, rounder and warmer.
  const full = clamp(stand * 0.8 + rng.next() * 0.35, 0, 1);
  const wide = room * (0.7 + 0.28 * full) * rng.range(0.9, 1.02);
  const shape = 0.9 + 0.5 * full;
  const clear = H * rng.range(0.1, 0.24);
  const base = t.low ? clear * 0.15 : clear;
  const lean = (room - wide) * rng.range(-0.8, 0.8);
  const tone = clamp(0.12 + 0.6 * full + rng.range(-0.16, 0.2), 0, 1);
  const tiers = TIERS_BY_ROW[row] as number;
  const d = (H - base) / tiers;
  let swing = rng.next() < 0.5 ? -1 : 1;
  for (let i = 0; i < tiers; i++) {
    const f = (i + 0.5) / tiers;
    // The crown's half-width here, each tier's its own.
    const w = wide * (1 - 0.88 * f ** shape) * rng.range(0.86, 1.08);
    const off = swing * rng.range(0.02, 0.16) * w;
    swing = -swing;
    part.kind = PART_KIND.conifer;
    part.x = t.x + lean * f + off;
    part.y = base + d * (i + 0.6) + rng.range(-0.14, 0.14) * d;
    // Each tier hangs over the one below.
    part.z = -t.lateral + room * (0.45 * f - 0.1) + rng.range(-0.08, 0.08) * room;
    part.rx = Math.max(w, 0.045 * H);
    part.ry = d * rng.range(1.15, 1.4) * (row === 2 ? 0.8 : 1);
    part.roll = rng.range(-0.1, 0.1) + off / Math.max(w, 0.1) * 0.25;
    if (i === tiers - 1) {
      // The tip: slim, up to the tree's height.
      part.rx *= 0.9;
      part.ry = d * 1.25;
      part.y = H;
    }
    part.ox = off / part.rx;
    part.oy = 0.25;
    part.oz = 0.55;
    part.tone = tone + rng.range(-0.08, 0.08);
    part.light = 0.34 + 0.42 * f + rng.range(-0.12, 0.12);
    part.seed = rng.next();
    putMass(t, emit);
    // A stray branch, out past the tier's own edge.
    if (row === 0 && i > 0 && i < tiers - 2 && rng.next() < 0.45) {
      const way = rng.next() < 0.5 ? -1 : 1;
      part.x = t.x + lean * f + way * w * 0.7;
      part.y += rng.range(-0.3, 0.3) * d;
      part.rx = w * 0.5;
      part.ry = d * 0.8;
      part.roll = way * -0.3;
      part.ox = way * 1.4;
      part.seed = rng.next();
      putMass(t, emit);
    }
  }
  const trunk = 0.1 + H * 0.011;
  if (row < 2 || t.low) putWood(t.x, 0, t.x + lean * 0.5, H * 0.55, -t.lateral - 0.2 * room, trunk, 0, emit, rng);
}

/** A clump of bamboo: slim culms from one root, each arching over under its own plumes. */
function bamboo(t: Tree, rng: Random, emit: (p: Readonly<TreePart>) => void): void {
  const row = treeRow(t.lateral);
  const H = t.height;
  const room = t.crown - treeSway(H);
  const plumes = [5, 4, 3][row] as number;
  const tone = rng.range(0.1, 0.9);
  for (let i = 0; i < plumes; i++) {
    const f = plumes > 1 ? i / (plumes - 1) : 0.5;
    const u = (f * 2 - 1) * 0.62 + rng.range(-0.16, 0.16);
    const tall = 1 - 0.34 * Math.abs(u) * rng.next() - (i % 2) * 0.12;
    const ry = H * rng.range(0.2, 0.27);
    part.kind = PART_KIND.bamboo;
    part.x = t.x + u * room;
    part.y = H * tall - ry;
    part.z = -t.lateral + (i % 2 ? 0.3 : -0.2) * room;
    part.rx = room * rng.range(0.42, 0.58);
    part.ry = ry;
    // Drooping outwards.
    part.roll = -u * 0.3;
    part.ox = u * 1.1;
    part.oy = 0.35;
    part.oz = FACING;
    part.tone = tone + rng.range(-0.2, 0.2);
    part.light = 0.6 + rng.range(-0.18, 0.18);
    part.seed = rng.next();
    putMass(t, emit);
    if (row < 2 && i < 3 - row) putWood(t.x + u * 0.25 * room, 0, t.x + u * 0.8 * room, H * 0.62, -t.lateral - 0.25 * room, 0.055, 1, emit, rng);
  }
}

/** Undergrowth: a low heap of one to three masses, its foot in the grass. */
function bush(t: Tree, rng: Random, emit: (p: Readonly<TreePart>) => void): void {
  const row = treeRow(t.lateral);
  const H = t.height;
  const room = t.crown - treeSway(H);
  const n = 3 - row;
  const tone = rng.next();
  const side = rng.next() < 0.5 ? -1 : 1;
  for (let i = 0; i < n; i++) {
    const u = n === 1 ? 0 : side * ([-0.2, 0.5, -0.6][i] as number);
    const size = n === 1 ? 0.95 : ([0.74, 0.5, 0.42][i] as number);
    part.kind = PART_KIND.broadleaf;
    part.x = t.x + u * room + rng.range(-0.08, 0.08) * room;
    part.rx = room * size;
    part.ry = H * (n === 1 ? 0.5 : ([0.48, 0.36, 0.3][i] as number)) * rng.range(0.86, 1.04);
    part.y = part.ry * 0.9;
    part.z = -t.lateral + (i - 0.5) * 0.35 * room;
    part.roll = rng.range(-0.15, 0.15);
    part.ox = u * 1.2;
    part.oy = 0.3;
    part.oz = FACING;
    part.tone = tone * 0.8 + rng.range(-0.1, 0.1);
    part.light = 0.4 - 0.1 * i + rng.range(-0.1, 0.1);
    part.seed = rng.next();
    putMass(t, emit);
  }
}
