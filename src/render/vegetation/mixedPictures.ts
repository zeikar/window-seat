import { WOOD_CARDS } from '../../config';
import type { Random } from '../../sim/random';
import { fibres, inside, scrub, sprays, upright } from './insidePaint';
import { clamp, type Clump, type Limb, mix, type Stroke, type TreePlan } from './treePlan';
import { depths, leaf, sword } from './waysidePictures';

/*
 * The pictures the bright mixed wood by the line is closed with (#351): a tall tree of its edge, seen from under its crown,
 * with its forks between the leaves; a young one; the brush at their feet; and, behind them, the wood going on, rank
 * behind rank in its own paler greens with the light in between.
 *
 * Their leaves lie in flat sprays one over the other, each light on top and dark beneath, with room between: what
 * tells them from the domes of a tree in the open. All are single cards: two triangles in place of a near tree's twenty.
 */

/** A flat spray of leaves, `r` half as wide, and the dark under it, which the one below stands off from. */
function spray(clumps: Clump[], x: number, y: number, r: number, z: number, half: number, rng: Random, deep = 0.15, thick = 0.4): void {
  const at = clamp(x, -Math.max(half - r * 1.45, 0), Math.max(half - r * 1.45, 0));
  const of = { x: at, y, rx: r * 1.5, ry: r * 0.7 };
  const own = rng.range(-0.05, 0.05);
  const put = (dx: number, dy: number, k: number, dark: number, over: number): void => {
    clumps.push({ x: clamp(at + dx * r, -Math.max(half - r * k * 1.45, 0), Math.max(half - r * k * 1.45, 0)), y: y + dy * r, z: z + over, rx: r * k, ry: r * thick * k ** 0.6, deep: deep + dark, leaf: r * 0.17, hang: 0, tone: own, of, turn: dark ? [0.5, 0.4] : [0.72, 0.35] });
  };
  put(rng.range(-0.1, 0.1), -0.62 * thick, 0.86, 0.8, -0.004);
  put(0, 0, 0.8, 0, 0);
  // Its ends droop, neither as far nor as low as the other.
  const droop = rng.range(0.12, 0.42);
  put(-rng.range(0.5, 0.72), -droop, rng.range(0.42, 0.56), 0, 0.001);
  put(rng.range(0.5, 0.72), droop - 0.56, rng.range(0.42, 0.56), 0, 0.001);
}

/** A whorl of leaves at a twig's end, `long` each: seen as leaves, where the sprays are masses. */
function whorl(out: Stroke[], x: number, y: number, long: number, n: number, tone: number, z: number, half: number, rng: Random): void {
  if (Math.abs(x) + long * 1.25 > half || y + long * 1.1 > 1) return;
  for (let i = 0; i < n; i++) {
    const a = mix(-0.35, Math.PI + 0.35, (i + rng.range(0.2, 0.8)) / n);
    leaf(out, x, y, long * rng.range(0.75, 1.1), long * 0.2, a, tone + rng.range(-0.07, 0.07), z + 0.001 * i);
  }
}

/** A row of masses from side to side, strayed. */
const along = (n: number, i: number, stray: number, rng: Random): number => ((i + 0.5 + rng.range(-stray, stray)) / n) * 2 - 1;

/** The brush at a wood's edge: shrubs in flat sprays over their own dark, or broad-leaved bamboo grass in whorls. */
export function brush(variant: number, rng: Random): TreePlan {
  const half = WOOD_CARDS.brush.wide / 2;
  const clumps: Clump[] = [];
  const strokes: Stroke[] = [];
  const peak = [-0.34, 0.3, -0.05][variant % 3]!;
  const tall = (u: number): number => (0.44 + 0.5 * Math.exp(-((u - peak) ** 2) / 0.16) + 0.1 * Math.sin(5 * u + variant)) * (1 - 0.7 * clamp((Math.abs(u) - 0.55) / 0.45) ** 2);
  depths(strokes, half, tall, 0.72, rng);
  if (variant % 3 === 2) {
    for (let i = 0; i < 26; i++) {
      const near = i / 25;
      const u = along(13, (i * 5) % 13, 0.4, rng) * 0.84;
      const high = tall(u) * mix(0.96, 0.4, near) * rng.range(0.85, 1);
      const long = rng.range(0.17, 0.25);
      const n = rng.int(5, 8);
      for (let k = 0; k < n; k++) {
        const lean = mix(-1.35, 1.35, (k + rng.range(0.25, 0.75)) / n);
        const room = Math.max((half - 0.03 - Math.sign(lean) * u * half) / Math.max(Math.abs(Math.sin(lean * 1.25)), 0.05), 0);
        sword(strokes, u * half, high * 0.72, Math.min(long * (1 - 0.15 * Math.abs(lean)), room, 0.94 - high * 0.72), lean, 0.5 * Math.sign(lean), rng.range(0.017, 0.024), (k % 2 ? 0.34 : 0.46) + rng.range(-0.05, 0.05), 0.26, -0.4 + near + 0.002 * k, false);
      }
    }
    return { clumps, limbs: [], strokes, crown: { x: 0, y: 0.4, rx: half, ry: 0.55 } };
  }
  // From the highest at the back down to the lowest before them.
  const rows = [{ n: 5, up: 0.9, r: 0.17, deep: 0.1 }, { n: 6, up: 0.66, r: 0.19, deep: 0 }, { n: 7, up: 0.42, r: 0.18, deep: 0.1 }, { n: 7, up: 0.2, r: 0.15, deep: 0.35 }] as const;
  rows.forEach(({ n, up, r, deep }, row) => {
    for (let i = 0; i < n; i++) {
      const u = along(n, (i * 3) % n, 0.35, rng) * 0.9;
      const size = r * rng.range(0.78, 1.15);
      const y = Math.max(tall(u) * up * rng.range(0.88, 1.06), size * 0.5);
      spray(clumps, u * half, y, size, -0.25 + 0.3 * row + 0.01 * i, half, rng, deep, 0.56);
      for (let k = 0; k < 2; k++) whorl(strokes, u * half + rng.range(-0.8, 0.8) * size, y + rng.range(0, 0.4) * size, rng.range(0.055, 0.085), 5, 0.6 - 0.1 * deep, -0.24 + 0.3 * row + 0.01 * i, half, rng);
    }
  });
  return { clumps, limbs: [], strokes, crown: { x: 0, y: 0.4, rx: half, ry: 0.6 } };
}

type Spot = readonly [x: number, y: number, r: number];
/** The young trees' stems: where each ends, and how it bends on its way there. */
const SAPLINGS: readonly (readonly (readonly [x: number, y: number, bow: number])[])[] = [
  [[0.05, 0.9, 0.05], [-0.24, 0.7, -0.07], [0.27, 0.56, 0.06]],
  [[-0.12, 0.91, -0.03], [0.22, 0.77, 0.08], [-0.3, 0.5, -0.05]],
];

/** A young tree in the wood's light: a thin stem forked low, and its leaves in loose whorls at its twigs' ends, with the wood to be seen between them. */
export function sapling(variant: number, rng: Random): TreePlan {
  const half = WOOD_CARDS.sapling.wide / 2;
  const clumps: Clump[] = [];
  const strokes: Stroke[] = [];
  const limbs: Limb[] = [];
  SAPLINGS[variant % SAPLINGS.length]!.forEach(([x, y, bow], stem) => {
    const foot = 0.012 * (stem - 1);
    limbs.push({ x0: foot, y0: 0.008, w0: 0.0085, x1: x, y1: y - 0.03, w1: 0.003, bow, z: -0.2, dim: 0.15 });
    const twigs = stem ? 5 : 8;
    for (let i = 0; i <= twigs; i++) {
      // From the lowest up, now to one side and now to the other; the last is the stem's own head.
      const t = i / twigs;
      const from = mix(0.42, 0.94, t);
      const sx = mix(foot, x, from) + bow * 4 * from * (1 - from);
      const sy = mix(0.008, y - 0.03, from);
      const side = (i + stem) % 2 ? 1 : -1;
      const out = i === twigs ? 0 : side * rng.range(0.08, 0.17) * (1.1 - 0.6 * t);
      const r = rng.range(0.055, 0.085) * (1.15 - 0.3 * t);
      const ex = clamp(sx + out, -half + r * 1.7, half - r * 1.7);
      const ey = i === twigs ? y : sy + rng.range(0.01, 0.05);
      const z = 0.1 * stem + 0.03 * i;
      if (out) limbs.push({ x0: sx, y0: sy, w0: 0.0035, x1: ex, y1: ey, w1: 0.0015, bow: 0, z: -0.21, dim: 0.15 });
      spray(clumps, ex, ey, r, z, half, rng, 0.05, 0.5);
      if (out) spray(clumps, mix(sx, ex, 0.35), ey - 0.01, r * 0.6, z - 0.02, half, rng, 0.3, 0.5);
      for (let k = 0; k < 5; k++) whorl(strokes, ex + rng.range(-1.1, 1.1) * r, ey + rng.range(-0.5, 0.35) * r, rng.range(0.032, 0.046), 5, 0.6, z + 0.01, half, rng);
    }
  });
  return { clumps, limbs, strokes, crown: { x: 0, y: 0.62, rx: half, ry: 0.4 } };
}

/** The edge's tall trees: trunk and forks (each from a point to a point, and how thick), and where the crown's sprays lie, the lowest hanging over the line. */
const OAKS: readonly { readonly limbs: readonly (readonly [x0: number, y0: number, x1: number, y1: number, w0: number, w1: number, bow: number])[]; readonly sprays: readonly Spot[] }[] = [
  {
    limbs: [[0, 0.008, 0.005, 0.27, 0.031, 0.024, 0.008], [0, 0.25, -0.17, 0.55, 0.019, 0.009, -0.03], [0.004, 0.25, 0.03, 0.6, 0.02, 0.01, 0.012], [0.01, 0.27, 0.21, 0.52, 0.015, 0.007, 0.035], [-0.1, 0.42, -0.32, 0.58, 0.009, 0.004, -0.02], [0.14, 0.43, 0.34, 0.6, 0.008, 0.003, 0.02]],
    sprays: [[0.02, 0.9, 0.15], [-0.2, 0.84, 0.15], [0.22, 0.83, 0.15], [-0.33, 0.71, 0.13], [0.06, 0.74, 0.16], [0.35, 0.69, 0.13], [-0.14, 0.66, 0.14], [0.21, 0.6, 0.12], [-0.34, 0.53, 0.12], [0.36, 0.49, 0.11], [-0.06, 0.53, 0.09], [-0.23, 0.42, 0.09], [0.24, 0.4, 0.08]],
  },
  {
    limbs: [[0, 0.008, -0.01, 0.33, 0.028, 0.021, -0.01], [-0.008, 0.31, 0.15, 0.62, 0.017, 0.008, 0.02], [-0.01, 0.32, -0.09, 0.66, 0.016, 0.008, -0.015], [-0.006, 0.24, -0.25, 0.49, 0.013, 0.006, -0.03], [0.07, 0.46, 0.33, 0.6, 0.009, 0.004, 0.025]],
    sprays: [[-0.07, 0.91, 0.14], [0.16, 0.87, 0.15], [-0.26, 0.79, 0.15], [0.32, 0.74, 0.14], [0.03, 0.76, 0.16], [-0.13, 0.65, 0.13], [0.17, 0.63, 0.14], [-0.35, 0.6, 0.12], [0.37, 0.55, 0.11], [-0.27, 0.45, 0.11], [0.1, 0.49, 0.1], [0.3, 0.42, 0.08]],
  },
];

/** A tall broadleaved tree of a wood's edge: a bare trunk, its forks going up between the leaves, and the crown in sprays one over the other, the dark of its inside behind them. */
export function oak(variant: number, rng: Random): TreePlan {
  const half = WOOD_CARDS.oak.wide / 2;
  const clumps: Clump[] = [];
  const strokes: Stroke[] = [];
  const { limbs: lines, sprays: spots } = OAKS[variant % OAKS.length]!;
  // Each fork ends within leaves of its own.
  lines.slice(1).forEach(([, , x, y], i) => spray(clumps, x + rng.range(-0.02, 0.02), y + 0.015, rng.range(0.085, 0.11), 0.4 + 0.01 * i, half, rng, 0.05, 0.55));
  const limbs: Limb[] = lines.map(([x0, y0, x1, y1, w0, w1, bow]) => ({ x0, y0, w0, x1, y1, w1, bow, z: -0.3, dim: 0.2 }));
  // Its roots, spread, and the bark's own lights along the trunk.
  for (const [u, up] of [[-0.055, 0.07], [0.05, 0.08], [0.022, 0.055]] as const) limbs.push({ x0: u, y0: 0.011, w0: 0.009, x1: 0, y1: up, w1: 0.027, bow: 0, z: -0.31, dim: 0.2 });
  fibres(strokes, 0, 0.026, 0.02, 0.28, 30, 0.3, -0.29, rng);
  // The crown's inside, dark, with the wood to be seen through it here and there.
  spots.forEach(([x, y, r], i) => {
    if (y > 0.47) clumps.push({ x: clamp(x * 0.84 + rng.range(-0.03, 0.03), -half + r * 1.3, half - r * 1.3), y: y - 0.05, z: -0.6 + 0.01 * i, rx: r * 1.05, ry: r * 0.62, deep: 1, leaf: r * 0.12, hang: 0, tone: 0, turn: [0.3, 0.3] });
  });
  spots.forEach(([x, y, r], i) => {
    const px = x + rng.range(-0.02, 0.02);
    const z = i % 3 === 1 ? -0.45 + 0.01 * i : 0.05 * i;
    spray(clumps, px, y, r * rng.range(0.9, 1.05), z, half, rng, i % 3 === 1 ? 0.45 : 0.1);
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * Math.PI * 2 + rng.next();
      spray(clumps, px + Math.cos(a) * r * 0.95, y + Math.sin(a) * r * 0.42, r * rng.range(0.34, 0.5), z + 0.006 * (k + 1), half, rng, i % 3 === 1 ? 0.4 : 0.1);
    }
    for (let k = 0; k < 4; k++) whorl(strokes, px + rng.range(-1.35, 1.35) * r, y + rng.range(-0.45, 0.3) * r, 0.02, 4, 0.55, z + 0.03, half, rng);
  });
  return { clumps, limbs, strokes, crown: { x: 0, y: 0.68, rx: half, ry: 0.36 } };
}

/** A trunk farther in, which may lean or fork. */
function bole(out: Stroke[], x: number, foot: number, top: number, lean: number, w: number, deep: number, half: number, z: number): void {
  const n = 9;
  const turn = Math.atan2(top - foot, lean);
  for (let i = 0; i < n; i++) {
    const at = (i + 0.5) / n;
    const px = x + lean * at;
    const long = Math.min(((top - foot) / n) * 0.95, half - Math.abs(px) - 0.012);
    if (long < 0.01) continue;
    out.push({ x: px, y: mix(foot, top, at), hl: long, hw: w * mix(1.15, 0.7, at), turn, ...inside(deep), z });
    // The light lies down one side of the nearer ones.
    if (w > 0.005) out.push({ x: px + w * 0.5, y: mix(foot, top, at), hl: long * 0.7, hw: w * 0.3, turn, ...inside(deep + 0.25, 0.6), z: z + 0.0001 });
  }
}

/** The mixed wood from within, as far as one sees: light and leaves far in, trunks in ranks before them, shrubs at their feet at no one height, and over them crowns that meet. */
export function mixedWall(variant: number, rng: Random): TreePlan {
  const half = WOOD_CARDS.mixedWall.wide / 2;
  const clumps: Clump[] = [];
  const strokes: Stroke[] = [];
  // What is painted within ends well before the picture's sides, where leaves hang to the ground over the next one: the light would end along a ruled line there.
  const place = (n: number, i: number, stray: number): number => along(n, i, stray, rng) * half * 0.84;
  const phase = rng.range(0, 6.28);
  const columns = 40;
  const open = (u: number): number => clamp(0.75 * Math.sin(u * 5 + phase) + 0.5 * Math.sin(u * 12 + 2.3 * phase), -1, 1) * clamp((0.8 - Math.abs(u)) * 5);
  for (let i = 0; i < columns; i++) {
    const u = ((i + 0.5) / columns) * 2 - 1;
    const side = clamp((Math.abs(u) - 0.8) / 0.2);
    upright(strokes, u * half * 0.86, 0.03, mix(0.74, 0.5, side) + rng.range(-0.03, 0.03), 0.03, 0.03, half, inside(mix(0.66 + 0.2 * open(u), 0.42, side), 0.5), -1 + 0.0002 * ((i * 7) % columns));
  }
  // The light itself stands in openings among the leaves far in, and runs down between the trunks to the ground there.
  for (let i = 0; i < 34; i++) {
    const x = place(34, (i * 7) % 34, 0.5);
    const more = open(x / half);
    if (more < -0.15) continue;
    sprays(strokes, x, rng.range(0.14, 0.6), rng.range(0.04, 0.075), 0.86 + 0.14 * more, -0.97, half, rng);
  }
  for (let i = 0; i < 30; i++) sprays(strokes, place(30, i, 0.5), 0.2 + 0.5 * rng.next() ** 0.6, rng.range(0.035, 0.07), rng.range(0.52, 0.68), -0.96 + 0.002 * (i % 9), half, rng);
  for (let i = 0; i < 60; i++) strokes.push({ x: place(60, i, 0.5), y: [0.02, 0.045][i % 2]!, hl: 0.07, hw: 0.024, turn: 0, ...inside([0.25, 0.4][i % 2]!), z: -0.95, rooted: true });
  const ranks = [{ n: 12, w: 0.0034, deep: 0.5, foot: 0.085, z: -0.85 }, { n: 7, w: 0.0058, deep: 0.3, foot: 0.055, z: -0.75 }, { n: 4, w: 0.0095, deep: 0.1, foot: 0.02, z: -0.65 }] as const;
  ranks.forEach(({ n, w, deep, foot, z }, rank) => {
    // What grows at the feet of each, in swells.
    for (let i = 0; i < 11; i++) scrub(strokes, place(11, i, 0.45), foot - 0.02, rng.range(0.04, 0.085), (i % 4 === rank ? rng.range(0.1, 0.15) : rng.range(0.02, 0.07)) * (1 - 0.2 * rank), deep + 0.08, z - 0.02, half, rng);
    for (let i = 0; i < n; i++) {
      const x = place(n, i, 0.4);
      const thick = w * rng.range(0.75, 1.3);
      const tone = deep + rng.range(-0.05, 0.05);
      const fork = rng.range(0.3, 0.46);
      const lean = rng.range(-0.02, 0.02);
      if (i % 3 === 1) {
        bole(strokes, x, foot, fork, lean, thick, tone, half, z);
        bole(strokes, x + lean, fork - 0.01, 0.76, rng.range(0.03, 0.06), thick * 0.7, tone, half, z);
        bole(strokes, x + lean, fork - 0.01, 0.76, rng.range(-0.06, -0.03), thick * 0.65, tone, half, z);
      } else bole(strokes, x, foot, 0.78, lean * 1.5, thick, tone, half, z);
    }
    // Its leaves hang before it, the nearer rank's the higher up, in masses with the light between them.
    for (let i = 0; i < 9; i++) for (let k = 0; k < 2; k++) sprays(strokes, place(9, i, 0.5), rng.range(0.44, 0.7) + 0.03 * rank, rng.range(0.05, 0.085), deep + 0.1, z + 0.02, half, rng);
  });
  // In its own leaves: low shrubs along its foot, and at its sides a young tree, leaves to the ground.
  for (let i = 0; i < 13; i++) spray(clumps, place(13, (i * 4) % 13, 0.45) * 1.1, rng.range(0.01, 0.035) + (i % 4 === 0 ? 0.035 : 0), rng.range(0.04, 0.075), -0.4 + 0.01 * i, half, rng, 0.35, 0.5);
  for (const u of [-0.85, 0.85]) for (let k = 0; k < 13; k++) spray(clumps, u * half + (k % 2 ? 1 : -1) * rng.range(0.02, 0.07), mix(0.62, 0.05, k / 12) + rng.range(-0.02, 0.02), rng.range(0.035, 0.075), -0.3 + 0.01 * k, half, rng, 0.3, 0.5);
  // The crowns: broad ones beside high ones, meeting, their hem at no one height.
  const crowns = variant % 2 ? [[-0.66, 0.74, 0.24], [-0.2, 0.92, 0.28], [0.28, 0.84, 0.23], [0.67, 0.71, 0.23]] as const : [[-0.67, 0.7, 0.23], [-0.32, 0.85, 0.23], [0.16, 0.925, 0.28], [0.64, 0.75, 0.25]] as const;
  crowns.forEach(([u, top, wide], i) => {
    const x = u * half;
    const hem = 0.66 + rng.range(-0.07, 0.06);
    // Close together at its top, or its head would float over the rest.
    const rows = [0, 0.13, 0.32, 0.6, 1];
    rows.forEach((t, row) => {
      const y = mix(top, Math.min(hem, top - 0.1), t);
      const reach = wide * half * 1.35 * Math.sqrt(1 - (1 - Math.min(t * 1.4 + 0.1, 1)) ** 2);
      for (const side of row === 0 ? [0] : row % 2 ? [-0.6, 0.6] : [-0.9, 0.05, 0.9]) spray(clumps, x + side * reach + rng.range(-0.02, 0.02), y + rng.range(-0.015, 0.015) - Math.abs(side) * 0.03, rng.range(0.07, 0.105), 0.1 * i + 0.02 * row, half, rng, 0.1 + 0.45 * t ** 2, 0.62);
    });
  });
  // The leaves behind them, so that no sky comes through under their tops.
  for (let i = 0; i < 12; i++) clumps.push({ x: clamp(place(12, i, 0.2), -half + 0.15, half - 0.15), y: rng.range(0.66, 0.74), z: -0.1, rx: 0.1, ry: 0.065, deep: 0.75, leaf: 0.014, hang: 0, tone: 0, turn: [0.3, 0.3] });
  return { clumps, limbs: [], strokes, crown: { x: 0, y: 0.66, rx: half, ry: 0.4 } };
}
