import { HEDGE_CARDS, YARD_CROPS } from '../../config';
import type { Random } from '../../sim/random';
import type { HedgeCard, YardCrop } from '../../world/forests';
import { sword } from './waysidePictures';
import { clamp, type Clump, type Crown, mix, type Stroke, type TreePlan } from './treePlan';

/*
 * The pictures of a hamlet's hedges and of what grows about its houses (world/yards.ts).
 *
 * - A hedge is masses of leaves on a dark ground, light along its top and dark at its foot. Clipped, its
 *   top is level but for the shoots of this summer; let go, it goes up and down in humps, each with its own
 *   light, and shoots stand out of it. `…End` is one seen end-on, for a hedge that runs away from the line.
 * - A garden's crops are told apart at thirty metres by how they stand: corn in blades with tassels over it,
 *   cucumbers in a wall of leaves on crossed canes, tomatoes in columns with red in them, aubergines low and
 *   round, taro in great hanging leaves, sunflowers with their heads over all. Of the lowest, cabbages and greens are
 *   round pale heads side by side, spring onions upright blue-green blades, and sweet potatoes a dark mat of leaves.
 */

/** The zinnias by the houses are the verge's daisies and the grass at the walls its grasses (treeCards.ts): neither has a picture of its own. */
export type YardStyle = HedgeCard | Exclude<YardCrop, 'hana' | 'tuft'>;

const wideOf = <K extends string>(of: Readonly<Record<K, { readonly wide: number }>>): Record<K, number> => Object.fromEntries(Object.entries<{ readonly wide: number }>(of).map(([k, { wide }]) => [k, wide])) as Record<K, number>;
const { hana: _hana, tuft: _tuft, ...OWN } = YARD_CROPS;
export const YARD_ASPECT: Record<YardStyle, number> = { ...wideOf(HEDGE_CARDS), ...wideOf(OWN) };

export const YARD_OUTLINES: Readonly<Record<YardStyle, { readonly up: readonly [number, number, number]; readonly half: readonly [number, number, number] }>> = {
  trim: { up: [0, 0.5, 0.91], half: [0.98, 0.98, 0.96] },
  trimEnd: { up: [0, 0.5, 0.91], half: [0.97, 0.98, 0.95] },
  grown: { up: [0, 0.75, 0.94], half: [0.97, 0.98, 0.76] },
  grownEnd: { up: [0, 0.7, 0.94], half: [0.95, 0.97, 0.82] },
  corn: { up: [0, 0.5, 0.955], half: [0.88, 0.98, 0.8] },
  cucumber: { up: [0, 0.5, 0.985], half: [0.88, 0.84, 0.84] },
  tomato: { up: [0, 0.5, 0.985], half: [0.9, 0.86, 0.66] },
  aubergine: { up: [0, 0.5, 0.865], half: [1, 1, 0.96] },
  taro: { up: [0, 0.6, 0.91], half: [0.93, 0.95, 0.95] },
  himawari: { up: [0, 0.6, 0.97], half: [0.92, 0.93, 0.8] },
  glory: { up: [0, 0.45, 0.96], half: [0.85, 0.96, 0.6] },
  greens: { up: [0, 0.5, 0.88], half: [0.96, 0.97, 0.9] },
  negi: { up: [0, 0.5, 0.955], half: [0.95, 0.95, 0.9] },
  imo: { up: [0, 0.5, 0.955], half: [0.95, 0.96, 0.9] },
  ajisai: { up: [0, 0.45, 0.925], half: [0.99, 0.96, 0.5] },
  potted: { up: [0, 0.5, 0.92], half: [0.67, 0.81, 0.74] },
};

/** How much broader the strokes of the dark at the foot are in a low crop's ranks, which are drawn half as large and more than once: fine ones cost the start of the ride its time (TREE_PAINT_BUDGET_MS) and are not seen. */
const IN_RANK = 3;

/** What meets the ground: dark growth cut off at the foot, so no light shows under it. */
function foot(out: Stroke[], half: number, high: number, tone: number, rng: Random, broad = 1): void {
  const n = Math.max(3, Math.round((half * 26) / broad));
  const long = 0.055 * broad;
  for (let i = 0; i < n; i++) {
    const x = (((i + 0.5) / n) * 2 - 1) * (half - long * 1.25);
    for (const y of broad > 1 ? [0.5 * high] : [0.02, high * 0.5, high]) out.push({ x, y: y + rng.range(-0.01, 0.01), hl: long, hw: broad > 1 ? 0.5 * high + 0.05 : 0.04, turn: rng.range(-0.5, 0.5) / broad, nx: 0, ny: -0.7, tone, z: -0.95, rooted: true });
  }
}

/** A stalk or a cane from (x0, y0) to (x1, y1), in short lengths: a long one near the picture's side would reach out of it, and be left out. */
function rod(out: Stroke[], [x0, y0]: readonly [number, number], [x1, y1]: readonly [number, number], hw: number, tone: number, z: number, nx = 0.25): void {
  const run = Math.hypot(x1 - x0, y1 - y0);
  const n = Math.max(1, Math.ceil(run / 0.1));
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) / n;
    out.push({ x: mix(x0, x1, t), y: mix(y0, y1, t), hl: (run / n) * 0.85, hw, turn: Math.atan2(y1 - y0, x1 - x0), nx, ny: 0.1, tone, z, rooted: i === 0 && y0 < 0.05 });
  }
}

/** The dark a row of stalks stands in, `high` up. */
function gloom(out: Stroke[], half: number, high: number, rng: Random, broad = 1): void {
  const n = Math.round((half * 20) / broad);
  for (let i = 0; i < n; i++) {
    const x = ((i / (n - 1)) * 2 - 1) * (half - 0.07 - 0.05 * broad);
    for (let y = 0.03; y < high; y += broad > 1 ? 0.15 : 0.1) out.push({ x: x + rng.range(-0.02, 0.02), y: y + rng.range(-0.02, 0.02), hl: broad > 1 ? 0.13 : 0.1, hw: 0.05 * broad, turn: Math.PI / 2 + rng.range(-0.3, 0.3), nx: 0, ny: -0.5, tone: 0.25 + rng.range(-0.02, 0.04), z: -0.9, rooted: y < 0.1 });
  }
}

/** A shoot of new leaves standing out of a hedge's top. */
function shoot(out: Stroke[], x: number, y: number, long: number, lean: number, tone: number, rng: Random): void {
  for (let k = 0; k < 4; k++) {
    const t = k / 3;
    const side = k % 2 ? 1 : -1;
    out.push({ x: x + Math.sin(lean) * long * t + side * 0.012, y: y + Math.cos(lean) * long * t, hl: 0.03 - 0.005 * t, hw: 0.013, turn: Math.PI / 2 - lean - side * 0.6, nx: 0.35 * side, ny: 0.45, tone: tone + 0.05 * t + rng.range(-0.04, 0.04), z: 0.9 });
  }
}

/** A clipped hedge, `half` wide either side: rows of small masses in one level face, turned up along its top. */
function trimmed(half: number, variant: number, rng: Random): TreePlan {
  const clumps: Clump[] = [];
  const strokes: Stroke[] = [];
  foot(strokes, half, 0.12, 0.24, rng);
  const across = (pitch: number): number => Math.max(2, Math.round((half * 2) / pitch));
  const row = (y: number, pitch: number, rx: number, ry: number, deep: number, z: number, up: number, stray: number, within = 1): void => {
    const n = across(pitch);
    for (let i = 0; i < n; i++) {
      const x = (((i + 0.5 + rng.range(-0.3, 0.3)) / n) * 2 - 1) * half * within;
      const r = rx * rng.range(0.85, 1.15);
      const at = y + rng.range(-stray, stray);
      // Its face is flat, and takes the light as one; its top is turned to the sky.
      const of: Crown = { x: x + rng.range(-0.3, 0.3), y: at - up, rx: 1, ry: 0.5 };
      clumps.push({ x: clamp(x, r * 1.05 - half, half - r * 1.05), y: at, z: z + 0.001 * ((i * 7) % n), rx: r, ry: ry * rng.range(0.9, 1.1), deep, leaf: 0.034, hang: 0, tone: rng.range(-0.05, 0.05), of, turn: [0.42, 0.75] });
    }
  };
  // The dark between its leaves, then its face from the foot up, each row over the one below.
  for (const y of [0.16, 0.42, 0.68]) row(y, 0.24, 0.15, 0.15, 1.05, -0.8, -0.2, 0.01, 1 - 0.2 / half);
  row(0.17, 0.26, 0.13, 0.11, 0.95, 0, -0.18, 0.02);
  row(0.36, 0.25, 0.125, 0.1, 0.72, 0.1, -0.08, 0.03);
  row(0.55, 0.23, 0.12, 0.095, 0.45, 0.2, 0.02, 0.03);
  row(0.695, 0.21, 0.11, 0.085, 0.2, 0.3, 0.14, 0.02);
  row(0.785, 0.17, 0.09, 0.062, -0.1, 0.4, 0.4, 0.014);
  const shoots = Math.round(half * (variant % 2 ? 7 : 4));
  for (let i = 0; i < shoots; i++) shoot(strokes, rng.range(-0.86, 0.86) * half, 0.822, rng.range(0.03, 0.07), rng.range(-0.4, 0.4), 0.66, rng);
  return { clumps, limbs: [], strokes, crown: { x: 0, y: 0.45, rx: half, ry: 0.5 } };
}

/** A hedge let go: humps of different heights run together, the shoots of a few summers over them. */
function overgrown(half: number, rng: Random): TreePlan {
  const clumps: Clump[] = [];
  const strokes: Stroke[] = [];
  foot(strokes, half, 0.1, 0.24, rng);
  const n = Math.max(1, Math.round(half * 3.4));
  const tallest = rng.int(0, n);
  for (let i = 0; i < n; i++) {
    const at = n === 1 ? rng.range(-0.06, 0.06) : (((i + 0.5 + rng.range(-0.22, 0.22)) / n) * 2 - 1) * half;
    const top = i === tallest ? rng.range(0.8, 0.84) : rng.range(0.6, 0.78);
    const wide = Math.min((half * 1.25) / n + 0.05, half * 0.8) * rng.range(0.9, 1.15);
    const of: Crown = { x: at, y: top * 0.6, rx: wide * 1.05, ry: top * 0.55 };
    const put = (u: number, y: number, r: number, deep: number, z: number): void => {
      clumps.push({ x: clamp(at + u * wide, r * 1.05 - half, half - r * 1.05), y, z: z + 0.012 * i, rx: r, ry: r * rng.range(0.7, 0.82), deep, leaf: 0.036, hang: 0, tone: rng.range(-0.05, 0.05), of, turn: [0.42, 0.62] });
    };
    for (const [u, v] of [[-0.55, 0.28], [0.55, 0.3], [0, 0.55], [-0.3, 0.8], [0.35, 0.78]] as const) put(u, top * v, wide * 0.55, 1, -0.6);
    put(-0.5, 0.17, wide * 0.45, 0.95, 0.05);
    put(0.5, 0.18, wide * 0.45, 0.95, 0.06);
    put(-0.45, top * 0.48, wide * 0.48, 0.5, 0.15);
    put(0.48, top * 0.44, wide * 0.46, 0.55, 0.16);
    put(rng.range(-0.2, 0.2), top * 0.62, wide * 0.52, 0.2, 0.3);
    put(-0.34, top * 0.83, wide * 0.36, 0.05, 0.35);
    put(0.36, top * 0.8, wide * 0.36, 0.08, 0.36);
    put(rng.range(-0.12, 0.12), top - wide * 0.26, wide * 0.36, -0.08, 0.4);
    for (let k = 0; k < 4; k++) {
      const u = rng.range(-0.75, 0.75);
      shoot(strokes, clamp(at + u * wide, 0.12 - half, half - 0.12), top * (1 - 0.24 * u * u) - 0.02, rng.range(0.04, Math.min(0.09, 0.868 - top)), rng.range(-0.35, 0.35) + 0.4 * u, 0.62, rng);
    }
  }
  return { clumps, limbs: [], strokes, crown: { x: 0, y: 0.45, rx: half, ry: 0.5 } };
}

/** What a verge plant has in the wood's place (treePictures.ts): here a tassel, a cane, a fruit or a flower. */
const BLOOM = 0.05;

/** A leaf on its stalk's side, setting out upwards at `from` the upright and hanging over: an inner and an outer half. */
function hanging(out: Stroke[], x: number, y: number, long: number, side: number, wide: number, tone: number, z: number): void {
  const a = Math.PI / 2 - side * 0.75;
  const b = Math.PI / 2 - side * 1.75;
  const mx = x + Math.cos(a) * long * 0.5;
  const my = y + Math.sin(a) * long * 0.5;
  out.push({ x: (x + mx) / 2, y: (y + my) / 2, hl: long * 0.33, hw: wide, turn: a, nx: 0.35 * side, ny: 0.35, tone, z });
  out.push({ x: mx + Math.cos(b) * long * 0.22, y: my + Math.sin(b) * long * 0.22, hl: long * 0.31, hw: wide * 0.85, turn: b, nx: 0.5 * side, ny: 0.1, tone: tone - 0.08, z: z + 0.001 });
}

/** Sweetcorn: a rank of stalks, their long leaves hanging over each other to both sides, and a tassel on each. */
function corn(rng: Random): TreePlan {
  const half = YARD_ASPECT.corn / 2;
  const strokes: Stroke[] = [];
  const n = 8;
  gloom(strokes, half * 0.94, 0.52, rng);
  for (let i = 0; i < n; i++) {
    const front = i % 2 === 0;
    const x = (((i + 0.5 + rng.range(-0.2, 0.2)) / n) * 2 - 1) * half * 0.74;
    const top = rng.range(0.7, 0.83) * (front ? 0.96 : 1);
    const z = (front ? 0.2 : -0.2) + 0.01 * i;
    rod(strokes, [x, 0], [x, top + 0.02], 0.013, front ? 0.5 : 0.36, z);
    const leaves = 7;
    for (let k = 0; k < leaves; k++) {
      const t = 0.16 + (0.78 * k) / (leaves - 1);
      const side = (k + i) % 2 ? 1 : -1;
      const long = Math.min(rng.range(0.24, 0.32) * (1 - 0.35 * t), (half - 0.03 - side * x) / 0.86);
      hanging(strokes, x, top * t, long, side, 0.019, clamp((front ? 0.42 : 0.3) + 0.3 * t + rng.range(-0.06, 0.06), 0.22, 0.85), z + 0.002 * k);
    }
    // Its tassel: a spike, and thin arms bowing off it.
    for (const [a, from, long] of [[0.02, 0.06, 0.07], [-0.75, 0.02, 0.045], [0.8, 0.03, 0.045], [-0.5, 0.05, 0.04], [0.45, 0.06, 0.04]] as const) strokes.push({ x: x + Math.sin(a) * long * 0.8, y: top + from + Math.cos(a) * long * 0.8, hl: long, hw: 0.0065, turn: Math.PI / 2 - a, nx: 0.3 * Math.sign(a), ny: 0.2, tone: BLOOM, z: z + 0.02 });
    // An ear or two against the stalk, in its husk.
    if (front) strokes.push({ x: x + 0.022, y: top * 0.5, hl: 0.055, hw: 0.02, turn: 1.2, nx: 0.4, ny: 0.3, tone: 0.78, z: z + 0.03 });
  }
  return { clumps: [], limbs: [], strokes, crown: { x: 0, y: 0.5, rx: half, ry: 0.5 } };
}

/** Cucumbers: crossed canes under a ridge pole, drawn in towards it, and a vine up each pair, its leaves open enough to show the canes and what is behind. */
function cucumber(rng: Random): TreePlan {
  const half = YARD_ASPECT.cucumber / 2;
  const clumps: Clump[] = [];
  const strokes: Stroke[] = [];
  foot(strokes, half * 0.9, 0.06, 0.24, rng);
  const pairs = 4;
  const high = [0.86, 0.66, 0.8, 0.72];
  const turn = rng.int(0, pairs);
  for (let i = 0; i < pairs; i++) {
    const u = ((i + 0.5) / pairs) * 2 - 1;
    const x = (y: number): number => u * half * mix(0.98, 0.74, y);
    const top = high[(i + turn) % pairs]! + rng.range(-0.03, 0.03);
    for (const s of [-1, 1]) rod(strokes, [x(0) - s * 0.085, 0.02], [x(1) + s * 0.04, 0.95], s > 0 ? 0.019 : 0.0125, BLOOM, s > 0 ? 0.67 : -0.2, 0.3 * s);
    // Its dark middle, then leaves one by one, close at the foot and thinning upwards.
    for (let j = 0; j < 4; j++) {
      const t = j / 3;
      const rx = mix(0.13, 0.085, t);
      const y = mix(0.12, top - 0.2, t);
      clumps.push({ x: clamp(x(y) + rng.range(-0.03, 0.03), rx * 1.1 - half, half - rx * 1.1), y, z: -0.3 + 0.05 * j, rx, ry: 0.1, deep: mix(0.95, 0.5, t), leaf: 0.045, hang: 0, tone: rng.range(-0.05, 0.05) });
    }
    for (let k = 0; k < 17; k++) {
      const t = (k + 0.5) / 17;
      const r = rng.range(0.042, 0.06);
      const y = mix(0.07, top - r, t);
      const at = clamp(x(y) + rng.range(-1, 1) * mix(0.15, 0.055, t), r * 2 - half, half - r * 2);
      const about = -Math.PI / 2 + rng.range(-0.7, 0.7);
      // Each broad, its tip hanging.
      for (const s of [-1, 1]) strokes.push({ x: at + s * r * 0.4, y, hl: r, hw: r * 0.68, turn: about + s * 0.5, nx: 0.35 * s, ny: 0.15 + 0.35 * t, tone: clamp(0.34 + 0.3 * t + 0.06 * s + rng.range(-0.08, 0.12), 0.24, 0.85), z: 0.3 + 0.025 * ((k * 7) % 17) });
    }
  }
  rod(strokes, [-half * 0.84, 0.9], [half * 0.8, 0.915], 0.0145, BLOOM, 0.68);
  return { clumps, limbs: [], strokes, crown: { x: 0, y: 0.4, rx: half, ry: 0.55 } };
}

/** Tomatoes: each plant up its own cane in a ragged column, with fruit in clusters down it. */
function tomato(rng: Random): TreePlan {
  const half = YARD_ASPECT.tomato / 2;
  const clumps: Clump[] = [];
  const strokes: Stroke[] = [];
  const n = 4;
  for (let i = 0; i < n; i++) {
    const x = (((i + 0.5 + rng.range(-0.1, 0.1)) / n) * 2 - 1) * half * 0.86;
    const top = rng.range(0.64, 0.88);
    const of: Crown = { x, y: top * 0.55, rx: 0.17, ry: top * 0.5 };
    for (let j = 0; j < 6; j++) {
      const t = j / 5;
      const rx = mix(0.13, 0.09, t * t) * rng.range(0.8, 1.15);
      clumps.push({ x: clamp(x + rng.range(-0.06, 0.06), rx * 1.1 - half, half - rx * 1.1), y: mix(0.13, top - 0.06, t), z: -0.1 + 0.1 * j + 0.01 * i, rx, ry: 0.088, deep: mix(0.8, 0.1, t), leaf: 0.034, hang: 0, tone: rng.range(-0.05, 0.05), of, turn: [0.5, 0.5] });
    }
    strokes.push({ x, y: 0.05, hl: 0.07, hw: 0.05, turn: Math.PI / 2, nx: 0, ny: -0.5, tone: 0.25, z: -0.5, rooted: true });
    // The cane's tip, bare over the leaves.
    rod(strokes, [x - 0.01, top - 0.04], [x + 0.01, 0.95], 0.0095, 0.72, -0.2);
    for (let j = 0; j < 4; j++) {
      const y = mix(0.2, top * 0.72, j / 3) + rng.range(-0.02, 0.02);
      const at = x + (j % 2 ? 1 : -1) * rng.range(0.03, 0.075);
      for (const [dx, dy] of [[0, 0], [0.034, -0.022], [-0.008, -0.045]] as const) for (const turn of [0.4, 1.97]) strokes.push({ x: at + dx, y: y + dy, hl: 0.027, hw: 0.025, turn, nx: 0.2, ny: 0.4 - 8 * Math.abs(dy), tone: BLOOM, z: 0.8 + 0.01 * j });
    }
  }
  return { clumps, limbs: [], strokes, crown: { x: 0, y: 0.45, rx: half, ry: 0.5 } };
}

/**
 * A bed of a low crop as it lies under the train's window: ranks of it one behind another, each `size` of the picture high, the
 * farthest at its top. Its card leans back over the bed (Tree.deep), so that each rank stands where it grows.
 */
function plot(rank: (half: number, rng: Random) => TreePlan, of: YardStyle, rows: number, size: number, rng: Random): TreePlan {
  const half = YARD_ASPECT[of] / 2;
  const clumps: Clump[] = [];
  const strokes: Stroke[] = [];
  for (let k = 0; k < rows; k++) {
    // None as long as the next, nor set out in line with it: the bed's end is uneven.
    const long = half * rng.range(0.9, 0.97);
    const dx = (half - long) * (k % 2 ? -0.9 : 0.9);
    const up = (1 - size) * (1 - k / (rows - 1));
    const at = <T extends { x: number; y: number }>(p: T): T => ({ ...p, x: p.x * size + dx, y: p.y * size + up });
    const own = rank(long / size, rng);
    for (const c of own.clumps) clumps.push({ ...at(c), z: c.z + 4 * k, rx: c.rx * size, ry: c.ry * size, leaf: c.leaf * size, of: c.of && { ...at(c.of), rx: c.of.rx * size, ry: c.of.ry * size } });
    for (const d of own.strokes ?? []) strokes.push({ ...at(d), z: d.z + 4 * k, hl: d.hl * size, hw: d.hw * size, rooted: d.rooted && k === rows - 1 });
  }
  return { clumps, limbs: [], strokes, crown: { x: 0, y: 0.5, rx: half, ry: 0.6 } };
}

/** Aubergines: low round bushes of broad dull leaves, the fruit hanging dark under them. */
function aubergine(half: number, rng: Random): TreePlan {
  const clumps: Clump[] = [];
  const strokes: Stroke[] = [];
  foot(strokes, half * 0.9, 0.06, 0.24, rng, IN_RANK);
  const n = Math.round(half * 4);
  for (let i = 0; i < n; i++) {
    const x = (((i + 0.5 + rng.range(-0.1, 0.1)) / n) * 2 - 1) * (half - 0.1);
    const top = rng.range(0.68, 0.84);
    const of: Crown = { x, y: top * 0.5, rx: 0.3, ry: top * 0.55 };
    for (const [u, v, r, deep] of [[-0.14, 0.3, 0.17, 0.85], [0.14, 0.32, 0.17, 0.85], [0, 0.55, 0.18, 0.4], [-0.09, 0.78, 0.13, 0.1], [0.1, 0.72, 0.13, 0.15]] as const) clumps.push({ x: clamp(x + u, r * 1.1 - half, half - r * 1.1), y: top * v, z: -0.2 + v + 0.01 * i, rx: r, ry: r * 0.72, deep, leaf: 0.07, hang: 0, tone: rng.range(-0.04, 0.04), of, turn: [0.5, 0.5] });
    for (let k = 0; k < 3; k++) {
      const at = x + rng.range(-0.17, 0.17);
      strokes.push({ x: clamp(at, 0.1 - half, half - 0.1), y: top * rng.range(0.24, 0.55), hl: 0.075, hw: 0.034, turn: Math.PI / 2 + rng.range(-0.25, 0.25), nx: 0.3, ny: 0.2, tone: BLOOM, z: 0.9 });
    }
  }
  return { clumps, limbs: [], strokes, crown: { x: 0, y: 0.4, rx: half, ry: 0.5 } };
}

/** Taro: great leaves on long stalks, each hanging by its middle with its tip down, light on the upper ones and dark under them. */
function taro(half: number, rng: Random): TreePlan {
  const strokes: Stroke[] = [];
  gloom(strokes, half * 0.88, 0.4, rng, IN_RANK);
  const n = 2 * Math.round(half * 9) + 1;
  for (let i = 0; i < n; i++) {
    const u = ((0.5 + i * 0.618) % 1) * 2 - 1;
    const t = i / (n - 1);
    const long = rng.range(0.15, 0.19);
    const x = clamp(u * (half - 0.12), long - half + 0.02, half - long - 0.02);
    // The far ones high, the near ones lower.
    const y = clamp(mix(0.78, 0.34, t) + 0.06 * Math.sin(9 * u) + rng.range(-0.05, 0.05), 0.24, 0.765);
    const side = u < 0 ? -1 : 1;
    const tone = clamp(mix(0.5, 0.62, rng.next()) - (y < 0.45 ? 0.12 : 0), 0.3, 0.8);
    const z = -0.5 + t;
    // The far ones' stalks are behind the near ones' leaves.
    if (t > 0.4) rod(strokes, [x * 0.84, 0], [x, y], 0.013, 0.42, z - 0.01);
    // Two lobes and the blade between them, tip down and out.
    const down = -Math.PI / 2 + side * rng.range(0.35, 0.8);
    for (const s of [-1, 1]) strokes.push({ x: x + Math.cos(down + s * 0.45) * long * 0.22, y: y + Math.sin(down + s * 0.45) * long * 0.22, hl: long * 0.8, hw: long * 0.42, turn: down + s * 0.22, nx: 0.4 * side + 0.25 * s, ny: 0.45, tone: tone + 0.06 * s, z: z + 0.001 * (s + 1) });
    strokes.push({ x: x + Math.cos(down) * long * 0.2, y: y + Math.sin(down) * long * 0.2, hl: long * 0.6, hw: 0.007, turn: down, nx: 0.3 * side, ny: 0.6, tone: clamp(tone + 0.2, 0, 0.9), z: z + 0.004 });
  }
  return { clumps: [], limbs: [], strokes, crown: { x: 0, y: 0.45, rx: half, ry: 0.5 } };
}

/** Sunflowers: a few, their great heads turned to the light, broad leaves down their stalks. */
function himawari(variant: number, rng: Random): TreePlan {
  const half = YARD_ASPECT.himawari / 2;
  const strokes: Stroke[] = [];
  gloom(strokes, half * 0.9, 0.24, rng);
  const at = [[-0.62, 0.74], [-0.2, 0.86], [0.24, 0.7], [0.62, 0.8]] as const;
  at.forEach(([u, high], i) => {
    const x = (variant % 2 ? -u : u) * half + rng.range(-0.015, 0.015);
    const y = high + rng.range(-0.02, 0.015);
    const z = 0.1 * i;
    rod(strokes, [x, 0], [x, y], 0.013, 0.45, z);
    for (let k = 0; k < 6; k++) {
      const t = 0.12 + 0.13 * k;
      const side = (k + i) % 2 ? 1 : -1;
      const long = Math.min(rng.range(0.13, 0.17), half - 0.02 - side * x);
      for (const s of [-1, 1]) strokes.push({ x: x + side * long * 0.5, y: y * t + 0.02 + 0.012 * s, hl: long * 0.54, hw: 0.036, turn: side * (-0.25 + 0.12 * s), nx: 0.3 * side, ny: 0.3 + 0.2 * s, tone: clamp(0.34 + 0.3 * t + 0.06 * s, 0.24, 0.8), z: z + 0.002 * k });
    }
    const r = rng.range(0.082, 0.098);
    for (let k = 0; k < 11; k++) {
      const a = (k / 11) * Math.PI * 2 + 0.2 * i;
      strokes.push({ x: x + Math.cos(a) * r * 0.66, y: y + Math.sin(a) * r * 0.66, hl: r * 0.42, hw: r * 0.3, turn: a, nx: 0.4 * Math.cos(a), ny: 0.35 + 0.35 * Math.sin(a), tone: BLOOM, z: z + 0.05 });
    }
    for (const turn of [0, 1.05, 2.1]) strokes.push({ x, y, hl: r * 0.5, hw: r * 0.44, turn, nx: 0, ny: -0.4, tone: 0.21, z: z + 0.06 });
  });
  return { clumps: [], limbs: [], strokes, crown: { x: 0, y: 0.5, rx: half, ry: 0.5 } };
}

/** Morning glory up its canes, out of a pot. */
function glory(rng: Random): TreePlan {
  const half = YARD_ASPECT.glory / 2;
  const clumps: Clump[] = [];
  const strokes: Stroke[] = [];
  for (let k = 0; k < 6; k++) strokes.push({ x: (k / 5 - 0.5) * 0.17, y: 0.08, hl: 0.13, hw: 0.028, turn: Math.PI / 2 - (k / 5 - 0.5) * 0.3, nx: (k / 5 - 0.5) * 1.6, ny: 0, tone: 0.24, z: 0.5, rooted: true });
  for (let j = 0; j < 6; j++) {
    const t = j / 5;
    const rx = mix(0.125, 0.08, t) * rng.range(0.92, 1.08);
    clumps.push({ x: rng.range(-0.03, 0.03), y: mix(0.26, 0.82, t), z: 0.05 * j, rx, ry: 0.085, deep: mix(0.6, 0.1, t), leaf: 0.034, hang: 0, tone: rng.range(-0.04, 0.04) });
  }
  for (let k = 0; k < 9; k++) {
    const t = (k + 0.5) / 9;
    const x = (k % 2 ? 1 : -1) * rng.range(0.03, 0.12) * (1.1 - 0.4 * t);
    const y = mix(0.26, 0.86, t);
    for (const turn of [0, 1.05, 2.1]) strokes.push({ x, y, hl: 0.043, hw: 0.036, turn, nx: 0.1, ny: 0.45, tone: BLOOM, z: 0.7 + 0.01 * k });
  }
  return { clumps, limbs: [], strokes, crown: { x: 0, y: 0.5, rx: half, ry: 0.5 } };
}

/** Cabbages and young greens: a row of heads, the outer leaves thrown open round a pale heart. */
function greens(half: number, rng: Random): TreePlan {
  const strokes: Stroke[] = [];
  foot(strokes, half * 0.93, 0.08, 0.24, rng, IN_RANK);
  const n = Math.round(half * 2.1);
  for (let i = 0; i < n; i++) {
    const wide = (half * 2) / n;
    const x = -half + (i + 0.5) * wide + rng.range(-0.03, 0.03);
    const top = rng.range(0.74, 0.9);
    const r = wide * 0.5;
    const z = 0.02 * ((i * 3) % n);
    // The outer leaves, low and dark, first; then a ring of lighter ones, and the heart.
    for (const [count, long, lift, tone, broad, at] of [[7, 1, 0.02, 0.33, 0.15, 0], [6, 0.84, 0.16, 0.5, 0.15, 0.2], [4, 0.62, 0.34, 0.68, 0.14, 0.4]] as const) {
      for (let k = 0; k < count; k++) {
        const u = ((k + 0.5) / count) * 2 - 1 + rng.range(-0.06, 0.06);
        const a = Math.PI / 2 - u * 1.35;
        const reach = long * (Math.abs(u) > 0.5 ? r * 0.98 : top * 0.62);
        const cx = clamp(x + Math.cos(a) * reach * 0.55, 0.12 - half, half - 0.12);
        const cy = clamp(lift * top + 0.1 + Math.sin(a) * reach * 0.5, 0.08, top);
        strokes.push({ x: cx, y: cy, hl: Math.min(reach * 0.5, 0.2), hw: broad, turn: a, nx: 0.55 * u, ny: 0.1 + 0.5 * (1 - Math.abs(u)), tone: clamp(tone - 0.12 * Math.abs(u) + rng.range(-0.05, 0.05), 0.24, 0.9), z: z + at + 0.001 * k });
      }
    }
    for (const s of [-1, 1]) strokes.push({ x: x + s * 0.05, y: top * 0.68, hl: 0.12, hw: 0.1, turn: Math.PI / 2 - s * 0.5, nx: 0.3 * s, ny: 0.7, tone: 0.84 - 0.08 * s, z: z + 0.7 + 0.01 * s });
  }
  return { clumps: [], limbs: [], strokes, crown: { x: 0, y: 0.45, rx: half, ry: 0.5 } };
}

/** Spring onions: a close rank of upright blades, each bent over a little at its tip. */
function negi(half: number, rng: Random): TreePlan {
  const strokes: Stroke[] = [];
  gloom(strokes, half * 0.95, 0.3, rng, IN_RANK);
  const n = Math.round(half * 15);
  for (let i = 0; i < n; i++) {
    const near = (i * 17) % n / n;
    const x = (((i + 0.5 + rng.range(-0.4, 0.4)) / n) * 2 - 1) * (half - 0.17);
    const long = rng.range(0.62, 0.86) * (1 - 0.22 * near);
    const lean = rng.range(-0.2, 0.2);
    sword(strokes, x, 0.02, long, clamp(lean, -(half - 0.06 + x) / long, (half - 0.06 - x) / long), lean * 1.3, 0.03, 0.34 + 0.16 * near, 0.32, near);
  }
  return { clumps: [], limbs: [], strokes, crown: { x: 0, y: 0.5, rx: half, ry: 0.5 } };
}

/** Sweet potatoes: their runners in a dark mat over the ridge, heart-shaped leaves lit one by one on it. */
function imo(half: number, rng: Random): TreePlan {
  const clumps: Clump[] = [];
  const strokes: Stroke[] = [];
  foot(strokes, half * 0.94, 0.12, 0.24, rng, IN_RANK);
  // The mat, in masses of leaves, its top uneven.
  const n = Math.round(half * 3.3);
  for (let i = 0; i < n; i++) {
    const u = ((i + 0.5) / n) * 2 - 1;
    const end = 1 - 0.3 * clamp((Math.abs(u) - 0.75) / 0.25);
    for (const [v, deep] of [[0.3, 0.75], [0.56 + 0.07 * Math.sin(5.3 * u + 1), 0.25]] as const) clumps.push({ x: clamp(u * half + rng.range(-0.05, 0.05), 0.26 - half, half - 0.26), y: v * end, z: -0.4 + v, rx: 0.24, ry: 0.19, deep, leaf: 0.07, hang: 0, tone: rng.range(-0.05, 0.05) });
  }
  const lit = Math.round(half * 8);
  for (let i = 0; i < lit; i++) {
    const u = (((i * 0.618) % 1) * 2 - 1);
    const y = rng.range(0.2, 0.74) * (1 - 0.3 * clamp((Math.abs(u) - 0.75) / 0.25));
    const r = rng.range(0.1, 0.135);
    const about = -Math.PI / 2 + rng.range(-0.9, 0.9);
    for (const s of [-1, 1]) strokes.push({ x: u * (half - 0.17) + s * r * 0.34, y: Math.max(y, r), hl: r, hw: r * 0.62, turn: about + s * 0.35, nx: 0.35 * s + 0.2 * u, ny: 0.2 + 0.5 * y, tone: clamp(0.34 + 0.4 * y + 0.07 * s + rng.range(-0.1, 0.1), 0.24, 0.85), z: 1 + 0.01 * i + 0.002 * s });
  }
  return { clumps, limbs: [], strokes, crown: { x: 0, y: 0.4, rx: half, ry: 0.5 } };
}

/** A garden's hydrangea: a low broad bush, its leaves down to the ground on all sides so that two run together, and great heads of blossom over it, each lit on its own. */
function ajisai(rng: Random): TreePlan {
  const half = YARD_ASPECT.ajisai / 2;
  const clumps: Clump[] = [];
  const strokes: Stroke[] = [];
  // Grass has come up about its foot, so that it stands on no line.
  for (let i = 0; i < 18; i++) sword(strokes, ((i + rng.range(0.1, 0.9)) / 9 - 1) * (half - 0.1), 0.01, rng.range(0.1, 0.2), rng.range(-0.5, 0.5), rng.range(-0.3, 0.3), 0.017, 0.4, 0.3, 0.5 + 0.01 * i);
  for (const [u, v, r, deep, z] of [[-0.56, 0.36, 0.21, 0.75, -0.4], [0.58, 0.34, 0.2, 0.75, -0.4], [-0.15, 0.62, 0.25, 0.55, -0.35], [0.3, 0.6, 0.23, 0.6, -0.3], [-0.74, 0.17, 0.15, 0.4, 0], [0.76, 0.16, 0.14, 0.4, 0], [-0.3, 0.3, 0.23, 0.45, 0.05], [0.28, 0.28, 0.23, 0.45, 0.1], [0, 0.13, 0.18, 0.6, 0.2], [-0.5, 0.12, 0.15, 0.6, 0.2], [0.5, 0.11, 0.15, 0.6, 0.2]] as const) {
    clumps.push({ x: clamp(u * half, r * 1.05 - half, half - r * 1.05), y: v, z, rx: r, ry: r * 0.78, deep, leaf: 0.055, hang: 0, tone: rng.range(-0.03, 0.03) });
  }
  const heads: readonly (readonly [u: number, v: number, r: number])[] = [[-0.2, 0.785, 0.13], [0.26, 0.755, 0.14], [-0.5, 0.64, 0.12], [0.56, 0.54, 0.12], [0.02, 0.55, 0.15], [-0.34, 0.42, 0.12], [0.38, 0.4, 0.13], [-0.74, 0.34, 0.1], [0.76, 0.28, 0.1], [0.06, 0.28, 0.1]];
  heads.forEach(([u, v, r], i) => {
    const x = u * half + rng.range(-0.02, 0.02);
    const y = v + rng.range(-0.02, 0.02);
    for (let k = 0; k < 15; k++) {
      const a = k * 2.4;
      const d = Math.sqrt(k / 15);
      strokes.push({ x: x + Math.cos(a) * d * r, y: y + Math.sin(a) * d * r * 0.8, hl: r * 0.44, hw: r * 0.38, turn: a, nx: 0.8 * Math.cos(a) * d, ny: 0.2 + 0.7 * Math.sin(a) * d, tone: BLOOM, z: 0.4 + 0.02 * i });
    }
  });
  return { clumps, limbs: [], strokes, crown: { x: 0, y: 0.35, rx: half, ry: 0.6 } };
}

/** Two clay pots by a door, a round bush in one and long leaves in the other. */
function potted(rng: Random): TreePlan {
  const half = YARD_ASPECT.potted / 2;
  const clumps: Clump[] = [];
  const strokes: Stroke[] = [];
  const pot = (x: number, high: number, wide: number, z: number): void => {
    const n = 7;
    for (let k = 0; k < n; k++) {
      const u = (k / (n - 1)) * 2 - 1;
      strokes.push({ x: x + u * wide * 0.8, y: high * 0.5, hl: high * 0.53, hw: wide * 0.24, turn: Math.PI / 2 - u * 0.16, nx: 0.75 * u, ny: 0.1, tone: BLOOM, z: z + 0.01 * k, rooted: true });
    }
    // Its rim, in the light.
    for (const s of [-1, 1]) strokes.push({ x: x + s * wide * 0.5, y: high * 0.97, hl: wide * 0.62, hw: 0.028, turn: 0, nx: 0.3 * s, ny: 0.8, tone: BLOOM, z: z + 0.1 });
  };
  pot(-half * 0.48, 0.36, 0.19, 0.5);
  pot(half * 0.5, 0.3, 0.16, 0.6);
  for (const [dx, y, r, deep] of [[-0.1, 0.5, 0.15, 0.6], [0.12, 0.52, 0.15, 0.6], [0, 0.66, 0.16, 0.25], [-0.07, 0.78, 0.12, 0.05], [0.09, 0.76, 0.11, 0.1]] as const) clumps.push({ x: -half * 0.48 + dx, y, z: 0.7 + y, rx: r, ry: r * 0.75, deep, leaf: 0.045, hang: 0, tone: rng.range(-0.03, 0.03) });
  for (let k = 0; k < 15; k++) {
    const u = ((k * 4) % 15) / 7 - 1;
    sword(strokes, half * 0.5 + u * 0.09, 0.28, rng.range(0.4, 0.56) * (1 - 0.25 * Math.abs(u)), 0.35 * u, 0.5 * u, 0.026, 0.4 + 0.02 * (k % 5), 0.3, 1 + 0.01 * k, false);
  }
  return { clumps, limbs: [], strokes, crown: { x: 0, y: 0.5, rx: half, ry: 0.5 } };
}

const half = (style: YardStyle): number => YARD_ASPECT[style] / 2;
export const YARD_PLANS: Record<YardStyle, (rng: Random, variant: number) => TreePlan> = {
  trim: (rng, v) => trimmed(half('trim'), v, rng),
  trimEnd: (rng, v) => trimmed(half('trimEnd'), v, rng),
  grown: (rng) => overgrown(half('grown'), rng),
  grownEnd: (rng) => overgrown(half('grownEnd'), rng),
  corn, cucumber, tomato, himawari: (rng, v) => himawari(v, rng), glory, ajisai, potted,
  aubergine: (rng) => plot(aubergine, 'aubergine', 2, 0.64, rng),
  taro: (rng) => plot(taro, 'taro', 2, 0.68, rng),
  greens: (rng) => plot(greens, 'greens', 3, 0.5, rng),
  negi: (rng) => plot(negi, 'negi', 3, 0.56, rng),
  imo: (rng) => plot(imo, 'imo', 3, 0.5, rng),
};
