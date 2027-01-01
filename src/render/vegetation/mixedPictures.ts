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

/** A whorl of leaves at a twig's end, `long` each: seen as leaves, where the sprays are masses. `low` tells how far round under it they reach (rad). */
function whorl(out: Stroke[], x: number, y: number, long: number, n: number, tone: number, z: number, half: number, rng: Random, low = 0.35): void {
  if (Math.abs(x) + long * 1.25 > half || y + long * 1.1 > 1) return;
  for (let i = 0; i < n; i++) {
    const a = mix(-low, Math.PI + low, (i + rng.range(0.25, 0.75)) / n);
    leaf(out, x, y, long * rng.range(0.75, 1.1), long * 0.24, a, tone + rng.range(-0.07, 0.07), z + 0.001 * i);
  }
}

/**
 * A bough's whole mass of leaves, `r` half as wide, which takes the light as one: bright along its top, dark below, where the next one stands out
 * from it. Single whorls break its edge, those on top in the full light. A crown is a few of these and the dark between them; many small ones would be a pattern.
 */
function mass(clumps: Clump[], strokes: Stroke[], x: number, y: number, r: number, z: number, half: number, rng: Random, { deep = 0.15, long = 0.03, whorls = 11, flat = 1 } = {}): void {
  const room = Math.max(half - r * 1.3, 0);
  const at = clamp(x, -room, room);
  const of = { x: at, y: y - 0.06 * r, rx: r * 1.5, ry: r * 0.78 * flat };
  const own = rng.range(-0.04, 0.04);
  const lean = rng.range(-0.1, 0.1);
  const put = (dx: number, dy: number, k: number, thick: number, dark: number, over: number): void => {
    clumps.push({ x: at + dx * r, y: y + (dy * flat + lean * dx) * r, z: z + over, rx: r * k, ry: r * k * thick * flat, deep: deep + dark, leaf: r * k * (k > 0.6 ? 0.085 : 0.15), hang: 0, tone: own, of, turn: [0.4, 0.74] });
  };
  put(rng.range(-0.08, 0.08), -0.34, 0.8, 0.5, 0.75, -0.004);
  put(0, 0, 0.84, 0.56, 0.1, 0);
  put(-0.62, rng.range(-0.3, -0.12), rng.range(0.44, 0.54), 0.56, 0.1, 0.001);
  put(0.62, rng.range(-0.3, -0.12), rng.range(0.44, 0.54), 0.56, 0.1, 0.001);
  put(rng.range(-0.42, -0.2), rng.range(0.16, 0.28), rng.range(0.44, 0.54), 0.6, 0, 0.002);
  put(rng.range(0.2, 0.42), rng.range(0.1, 0.24), rng.range(0.4, 0.5), 0.6, 0, 0.002);
  for (let i = 0; i < whorls; i++) {
    // Round its edge from one end over its top to the other, and a few below it.
    const a = mix(-0.5, Math.PI + 0.5, (i + rng.range(0.1, 0.9)) / whorls);
    const up = Math.sin(a);
    whorl(strokes, at + Math.cos(a) * r * rng.range(0.85, 1.08), y + (up * (up > 0 ? 0.5 : 0.42) * flat + lean * Math.cos(a)) * r * rng.range(0.75, 1.02), long * rng.range(0.7, 1.3), 3 + (i % 3), mix(0.44, 0.72, clamp(up + 0.3)) - 0.15 * deep, z + 0.003, half, rng, 0.5);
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
  // From the highest at the back down to the lowest before them: a few rounded shrubs, each with its own light.
  const rows = [{ n: 3, up: 0.8, r: 0.26, deep: 0.15 }, { n: 4, up: 0.52, r: 0.25, deep: 0.05 }, { n: 5, up: 0.26, r: 0.19, deep: 0.5 }] as const;
  rows.forEach(({ n, up, r, deep }, row) => {
    for (let i = 0; i < n; i++) {
      const u = along(n, (i * 3) % n, 0.3, rng) * 0.92;
      const size = r * rng.range(0.75, 1.15);
      mass(clumps, strokes, u * half, Math.max(tall(u) * up * rng.range(0.9, 1.08), size * 0.5), size, -0.25 + 0.3 * row + 0.02 * i, half, rng, { deep, long: 0.075, whorls: 7, flat: 1.3 });
    }
  });
  return { clumps, limbs: [], strokes, crown: { x: 0, y: 0.4, rx: half, ry: 0.6 } };
}

type Spot = readonly [x: number, y: number, r: number];

/** The young trees: their stems' heads, and where their leaves gather, the highest first. */
const SAPLINGS: readonly { readonly stems: readonly Spot[]; readonly leaves: readonly Spot[] }[] = [
  { stems: [[0.06, 0.86, 0.04], [-0.2, 0.56, -0.05]], leaves: [[0.07, 0.87, 0.115], [-0.07, 0.72, 0.13], [0.19, 0.67, 0.125], [-0.24, 0.57, 0.115], [0.03, 0.55, 0.14], [0.27, 0.46, 0.105], [-0.14, 0.4, 0.12]] },
  { stems: [[-0.1, 0.88, -0.03], [0.2, 0.68, 0.06]], leaves: [[-0.1, 0.88, 0.11], [-0.2, 0.74, 0.12], [0.02, 0.71, 0.125], [0.21, 0.69, 0.11], [-0.09, 0.56, 0.135], [0.26, 0.52, 0.11], [-0.27, 0.46, 0.105], [0.09, 0.41, 0.12]] },
];

/** A young tree in the wood's light: thin stems forked low, loose masses of leaves about them with the wood to be seen between, and at its sides single twigs bowed under two rows of leaves. */
export function sapling(variant: number, rng: Random): TreePlan {
  const half = WOOD_CARDS.sapling.wide / 2;
  const clumps: Clump[] = [];
  const strokes: Stroke[] = [];
  const { stems, leaves } = SAPLINGS[variant % SAPLINGS.length]!;
  const limbs: Limb[] = stems.map(([x, y, bow], i) => ({ x0: 0.012 * (i - 0.5), y0: 0.008, w0: 0.0085, x1: x, y1: y - 0.03, w1: 0.003, bow, z: -0.2, dim: 0.15 }));
  leaves.forEach(([x, y, r], i) => {
    const z = 0.05 * i;
    const size = r * rng.range(0.92, 1.1);
    mass(clumps, strokes, x + rng.range(-0.015, 0.015), y + rng.range(-0.015, 0.015), size, z, half, rng, { deep: 0.1, long: 0.05, whorls: 7, flat: 1.25 });
    // A bough to it from the stem, lower down.
    const from = (y - 0.14) / stems[0]![1];
    if (i) limbs.push({ x0: stems[0]![0] * from + stems[0]![2] * Math.sin(from * Math.PI), y0: y - 0.14, w0: 0.0035, x1: x, y1: y, w1: 0.0015, bow: 0, z: -0.21, dim: 0.15 });
    const side = Math.sign(x);
    if (Math.abs(x) < 0.15) return;
    let px = x + side * size * 0.5;
    let py = y + size * 0.1;
    let a = rng.range(0.1, 0.5);
    for (let k = 0; k < 4; k++) {
      px += side * Math.cos(a) * 0.036;
      py += Math.sin(a) * 0.036;
      a -= 0.34;
      for (const at of k === 3 ? [0.8, 0, -0.8] : [0.9, -0.9]) leaf(strokes, px, py, 0.066, 0.016, side > 0 ? a + at : Math.PI - a - at, at > 0 ? 0.62 : 0.48, z + 0.01 + 0.001 * k);
    }
  });
  return { clumps, limbs, strokes, crown: { x: 0, y: 0.62, rx: half, ry: 0.4 } };
}

/** The edge's tall trees: trunk and forks (each from a point to a point, and how thick), and where its crown's boughs hang their leaves, the highest first and the lowest over the line, no two as large. */
const OAKS: readonly { readonly limbs: readonly (readonly [x0: number, y0: number, x1: number, y1: number, w0: number, w1: number, bow: number])[]; readonly sprays: readonly Spot[] }[] = [
  {
    limbs: [[0, 0.008, 0.005, 0.27, 0.031, 0.024, 0.008], [0, 0.25, -0.17, 0.55, 0.019, 0.009, -0.03], [0.004, 0.25, 0.03, 0.6, 0.02, 0.01, 0.012], [0.01, 0.27, 0.21, 0.52, 0.015, 0.007, 0.035], [-0.124, 0.42, -0.31, 0.56, 0.008, 0.004, -0.02], [0.168, 0.43, 0.34, 0.58, 0.007, 0.003, 0.015]],
    sprays: [[0.03, 0.9, 0.15], [-0.19, 0.83, 0.17], [0.24, 0.79, 0.16], [0.02, 0.73, 0.2], [-0.33, 0.67, 0.13], [0.34, 0.62, 0.14], [-0.13, 0.57, 0.17], [0.16, 0.53, 0.13], [-0.34, 0.47, 0.12], [0.35, 0.43, 0.1]],
  },
  {
    limbs: [[0, 0.008, -0.01, 0.33, 0.028, 0.021, -0.01], [-0.008, 0.31, 0.15, 0.62, 0.017, 0.008, 0.02], [-0.01, 0.32, -0.09, 0.66, 0.016, 0.008, -0.015], [-0.006, 0.24, -0.25, 0.49, 0.013, 0.006, -0.03], [0.088, 0.46, 0.33, 0.58, 0.008, 0.004, 0.02]],
    sprays: [[-0.06, 0.91, 0.14], [0.17, 0.85, 0.18], [-0.24, 0.79, 0.17], [0.35, 0.69, 0.12], [0.06, 0.7, 0.2], [-0.34, 0.62, 0.14], [0.24, 0.57, 0.16], [-0.1, 0.56, 0.13], [-0.32, 0.44, 0.13], [0.34, 0.45, 0.11]],
  },
];

/** A tall broadleaved tree of a wood's edge: a bare trunk, its forks going up between the leaves, and the crown in a few broad boughs one over the other, the dark of its inside behind them. */
export function oak(variant: number, rng: Random): TreePlan {
  const half = WOOD_CARDS.oak.wide / 2;
  const clumps: Clump[] = [];
  const strokes: Stroke[] = [];
  const { limbs: lines, sprays: spots } = OAKS[variant % OAKS.length]!;
  // Each fork ends within leaves of its own.
  lines.slice(1).forEach(([, , x, y], i) => spray(clumps, x + rng.range(-0.01, 0.01), y - 0.005, rng.range(0.095, 0.115), -0.02 + 0.001 * i, half, rng, 0.45, 0.8));
  const limbs: Limb[] = lines.map(([x0, y0, x1, y1, w0, w1, bow], i) => ({ x0, y0, w0, x1, y1, w1: i ? w1 * 0.4 : w1, bow, z: -0.3, dim: 0.2 }));
  // Its roots, spread, and the bark's own lights along the trunk.
  for (const [u, up] of [[-0.055, 0.07], [0.05, 0.08], [0.022, 0.055]] as const) limbs.push({ x0: u, y0: 0.011, w0: 0.009, x1: 0, y1: up, w1: 0.027, bow: 0, z: -0.31, dim: 0.2 });
  fibres(strokes, 0, 0.026, 0.02, 0.28, 30, 0.3, -0.29, rng);
  // The sun on its bark, where it comes through the leaves: down the side turned to it in broken runs, wide at one place and a thread at the next.
  const side = variant % 2 ? -1 : 1;
  const [, , kx] = lines[0]!;
  const middle = side > 0 ? 0.13 : 0.17;
  for (let i = 0; i < 16; i++) {
    const y = rng.range(0.05, 0.25);
    const near = Math.exp(-(((y - middle) / 0.045) ** 2));
    strokes.push({ x: (kx * y) / 0.3 + side * (0.017 - 0.012 * near * rng.next()), y, hl: rng.range(0.012, 0.03), hw: mix(0.0015, 0.0045, near), turn: Math.PI / 2 + rng.range(-0.1, 0.1), nx: side * 0.35, ny: rng.range(0.36, 0.56), tone: 0.06, z: -0.285 });
  }
  const [fx, fy, tx, ty, , , bend] = lines[side > 0 ? 3 : 1]!;
  for (let i = 0; i < 5; i++) {
    const t = rng.range(0.2, 0.6);
    strokes.push({ x: mix(fx, tx, t) + bend * Math.sin(t * Math.PI), y: mix(fy, ty, t) + 0.005, hl: rng.range(0.012, 0.026), hw: 0.0025, turn: Math.atan2(ty - fy, tx - fx + bend * Math.PI * Math.cos(t * Math.PI)), nx: side * 0.2, ny: rng.range(0.36, 0.56), tone: 0.06, z: -0.285 });
  }
  // The crown's inside, dark, with the wood to be seen through it here and there.
  spots.forEach(([x, y, r], i) => {
    if (y > 0.5) clumps.push({ x: clamp(x * 0.84 + rng.range(-0.03, 0.03), -half + r * 1.3, half - r * 1.3), y: y - 0.05, z: -0.6 + 0.01 * i, rx: r * 0.95, ry: r * 0.6, deep: 1, leaf: r * 0.08, hang: 0, tone: 0, turn: [0.3, 0.3] });
  });
  spots.forEach(([x, y, r], i) => mass(clumps, strokes, x + rng.range(-0.02, 0.02), y + rng.range(-0.01, 0.01), r * rng.range(0.94, 1.05), 0.05 * i, half, rng, { deep: y > 0.5 ? 0.1 : 0.2 }));
  // A fork goes out of sight among leaves, a few low on it and more towards its end: cut off by the flat dark under a bough it would look sawn off.
  for (const [x0, y0, x1, y1, , , bow] of lines.slice(1)) {
    for (let i = 0; i < 9; i++) {
      const t = mix(0.82, 0.46, ((i + rng.range(0.1, 0.9)) / 9) ** 1.4);
      const side = (i % 3) - 1;
      whorl(strokes, mix(x0, x1, t) + bow * Math.sin(t * Math.PI) + side * rng.range(0.006, 0.016), mix(y0, y1, t) + rng.range(-0.008, 0.008), rng.range(0.018, 0.028), 4 + (i % 2), rng.range(0.26, 0.42), 0.6, half, rng, 0.9);
    }
  }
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
    // The nearer the darker: against the light far in they are what tells how deep it is.
    out.push({ x: px, y: mix(foot, top, at), hl: long, hw: w * mix(1.15, 0.7, at), turn, ...inside(deep, mix(0.2, 0.5, clamp(deep / 0.36))), z });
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
    upright(strokes, u * half * 0.86, 0.03, mix(0.74, 0.5, side) + rng.range(-0.03, 0.03), 0.03, 0.03, half, inside(mix(0.5 + 0.2 * open(u), 0.34, side), 0.5), -1 + 0.0002 * ((i * 7) % columns));
  }
  // The light itself stands in openings among the leaves far in, and runs down between the trunks to the ground there.
  for (let i = 0; i < 34; i++) {
    const x = place(34, (i * 7) % 34, 0.5);
    const more = open(x / half);
    if (more < 0.1) continue;
    sprays(strokes, x, rng.range(0.2, 0.62), rng.range(0.035, 0.07), 0.74 + 0.26 * more, -0.97, half, rng);
  }
  for (let i = 0; i < 44; i++) sprays(strokes, place(44, (i * 7) % 44, 0.5), 0.14 + 0.56 * rng.next() ** 0.7, rng.range(0.035, 0.075), [0.3, 0.42, 0.56][i % 3]! + rng.range(-0.05, 0.05), -0.96 + 0.002 * (i % 9), half, rng);
  for (let i = 0; i < 60; i++) strokes.push({ x: place(60, i, 0.5), y: [0.02, 0.045][i % 2]!, hl: 0.07, hw: 0.024, turn: 0, ...inside([0.25, 0.4][i % 2]!), z: -0.95, rooted: true });
  const ranks = [{ n: 12, w: 0.0036, deep: 0.36, foot: 0.085, z: -0.85 }, { n: 7, w: 0.0064, deep: 0.2, foot: 0.055, z: -0.75 }, { n: 4, w: 0.0105, deep: 0.04, foot: 0.02, z: -0.65 }] as const;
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
    const hem = [0.6, 0.71, 0.64, 0.73][i]! + rng.range(-0.03, 0.03);
    // Close together at its top, or its head would float over the rest.
    const rows = [0, 0.13, 0.32, 0.6, 1];
    rows.forEach((t, row) => {
      const y = mix(top, Math.min(hem, top - 0.1), t);
      const reach = wide * half * 1.35 * Math.sqrt(1 - (1 - Math.min(t * 1.4 + 0.1, 1)) ** 2);
      for (const side of row === 0 ? [0] : row % 2 ? [-0.6, 0.6] : [-0.9, 0.05, 0.9]) spray(clumps, x + side * reach + rng.range(-0.02, 0.02), y + rng.range(-0.015, 0.015) - Math.abs(side) * 0.03, rng.range(0.07, 0.105), 0.1 * i + 0.02 * row, half, rng, 0.1 + 0.45 * t ** 2, 0.62);
    });
  });
  // Here and there a bough of theirs hangs lower than the rest, before the trunks: their hem would be a line along the wood.
  for (let i = 0; i < 5; i++) {
    const x = place(5, i, 0.35);
    const y = rng.range(0.47, 0.6);
    for (let k = 0; k < 3; k++) spray(clumps, x + (k - 1) * rng.range(0.05, 0.08), y + 0.075 * (k % 2) + rng.range(-0.01, 0.01), rng.range(0.055, 0.085), 0.02 * k, half, rng, 0.4, 0.55);
  }
  // The leaves behind them, so that no sky comes through under their tops.
  for (let i = 0; i < 12; i++) clumps.push({ x: clamp(place(12, i, 0.2), -half + 0.15, half - 0.15), y: 0.695 + 0.05 * Math.sin(i * 1.9 + phase) + rng.range(-0.02, 0.02), z: -0.1, rx: 0.1, ry: 0.065, deep: 0.75, leaf: 0.014, hang: 0, tone: 0, turn: [0.3, 0.3] });
  return { clumps, limbs: [], strokes, crown: { x: 0, y: 0.66, rx: half, ry: 0.4 } };
}
