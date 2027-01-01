import { VERGE_PLANT_WIDE } from '../../config';
import type { Random } from '../../sim/random';
import type { WaysidePlant } from '../../world/wayside';
import { clamp, mix, type Stroke, type TreePlan } from './treePlan';

/*
 * The pictures of what comes up by itself on a summer bank (#302, world/wayside.ts), right under the window and
 * so seen the closest of all: each a ragged clump with no two stems alike, dark and close at its foot, where one
 * looks into it, and lighter blade by blade to its tips. Broad leaves have a lit and a shaded half. What is in
 * flower has a few flowers, each large enough to be one.
 */

/** Tones under this are flowers (treePictures.ts, BLOOM). */
const BLOOM = 0.05;

export const WAYSIDE_OUTLINES: Readonly<Record<WaysidePlant, { readonly up: readonly [number, number, number]; readonly half: readonly [number, number, number] }>> = {
  grasses: { up: [0, 0.68, 0.975], half: [0.94, 0.93, 0.78] },
  broadleaves: { up: [0, 0.72, 0.955], half: [1.02, 0.91, 0.21] },
  shoots: { up: [0, 0.68, 0.965], half: [0.95, 0.97, 0.25] },
  goldenrod: { up: [0, 0.64, 0.96], half: [0.97, 0.95, 0.51] },
  daisies: { up: [0, 0.84, 0.94], half: [0.95, 0.91, 0.53] },
  dayflowers: { up: [0, 0.76, 0.88], half: [0.99, 0.89, 0.12] },
  horsetails: { up: [0, 0.52, 0.94], half: [0.90, 0.75, 0.44] },
  foxtails: { up: [0, 0.72, 0.895], half: [0.95, 0.89, 0.08] },
};

/** How far along a clump stands how high: its highest off its middle, lower to either side. */
export type Rise = (u: number) => number;
const rise = (peak: number, least: number, wide: number): Rise => (u) => (least + (1 - least) * Math.exp(-((u - peak) ** 2) / wide)) * (1 - 0.72 * clamp((Math.abs(u) - 0.6) / 0.4) ** 2);

/** A blade or a stem out of (x, y): `long`, setting out at `lean` from the upright and bowing on over by `bend`, in three pieces, each lighter than the one below. */
export function sword(out: Stroke[], x: number, y: number, long: number, lean: number, bend: number, wide: number, tone: number, lit: number, z: number, rooted = true): [number, number] {
  const third = long / 3;
  let px = x;
  let py = y;
  for (let i = 0; i < 3; i++) {
    const a = lean + bend * (i / 2) ** 1.4;
    const nx = px + Math.sin(a) * third;
    const ny = py + Math.cos(a) * third;
    out.push({ x: (px + nx) / 2, y: (py + ny) / 2, hl: third * [0.78, 0.74, 0.7][i]!, hw: wide * [0.8, 1, 0.72][i]!, turn: Math.PI / 2 - a, nx: clamp(0.55 * a, -0.5, 0.5), ny: 0.16 * i, tone: tone + lit * (i / 2), z: z + 0.0002 * i, rooted: rooted && i === 0 });
    px = nx;
    py = ny;
  }
  return [px, py];
}

/** A leaf from (x, y) towards `turn`, its upper half lit and its lower in its own shade. */
export function leaf(out: Stroke[], x: number, y: number, long: number, wide: number, turn: number, tone: number, z: number): void {
  const cx = x + Math.cos(turn) * long * 0.5;
  const cy = y + Math.sin(turn) * long * 0.5;
  const up = Math.cos(turn) >= 0 ? 1 : -1;
  out.push({ x: cx, y: cy, hl: long * 0.52, hw: wide, turn, nx: 0.45 * Math.cos(turn), ny: -0.25, tone: tone - 0.1, z });
  out.push({ x: cx - Math.sin(turn) * up * wide * 0.34, y: cy + Math.cos(turn) * up * wide * 0.34, hl: long * 0.45, hw: wide * 0.52, turn: turn + 0.05 * up, nx: 0.4 * Math.cos(turn), ny: 0.55, tone: tone + 0.1, z: z + 0.0003 });
}

/** The dark a clump stands in, to `high` of its rise and well within its sides, and along its foot short young growth leaning out over the ground: neither a gap under it nor a straight edge. */
export function depths(out: Stroke[], half: number, tall: Rise, high: number, rng: Random): void {
  const n = Math.round(half * 26);
  for (let i = 0; i < n; i++) {
    const u = ((i + rng.next()) / n) * 1.4 - 0.7;
    const h = Math.max(tall(u) * high * rng.range(0.7, 1.2) * (1 - 0.5 * u * u), 0.07);
    out.push({ x: u * half, y: h * 0.42, hl: h * 0.62, hw: 0.045, turn: Math.PI / 2 - u * 0.5 + rng.range(-0.25, 0.25), nx: 0.2 * u, ny: -0.35, tone: 0.24 + rng.range(-0.02, 0.05), z: -0.8, rooted: true });
  }
  const m = Math.round(half * 44);
  for (let i = 0; i < m; i++) {
    const u = ((i + rng.next()) / m) * 1.7 - 0.85;
    const lean = 0.7 * u + rng.range(-0.55, 0.55);
    const long = rng.range(0.08, 0.17) * (1.15 - 0.5 * Math.abs(u));
    out.push({ x: u * half + Math.sin(lean) * long * 0.4, y: long * 0.36, hl: long * 0.6, hw: rng.range(0.012, 0.02), turn: Math.PI / 2 - lean, nx: 0.3 * lean, ny: 0.1, tone: 0.4 + rng.range(-0.08, 0.14), z: 1.5 + 0.001 * i, rooted: true });
  }
}

/** Blades all through a clump, the shorter before the longer, dark ones and light by turns so that each stands off the next; now and then one much longer. */
function blades(out: Stroke[], half: number, tall: Rise, n: number, wide: number, rng: Random): void {
  for (let i = 0; i < n; i++) {
    const near = i / (n - 1);
    const u = rng.range(-0.76, 0.76);
    const x = u * half;
    const long = tall(u) * (i % 11 === 0 ? 1.12 : mix(0.98, 0.42, near) * rng.range(0.74, 1.08));
    const room = half - 0.08 - Math.abs(x);
    const lean = 0.42 * u + rng.range(-0.26, 0.26);
    const bend = (lean > 0 ? 1 : -1) * rng.range(0.1, 0.95);
    const most = Math.sign(lean) === Math.sign(x) ? room / Math.max(Math.sin(Math.min(Math.abs(lean) + 0.6 * Math.abs(bend), 1.5)), 0.1) : 2;
    sword(out, x, 0.012, Math.min(long, most, 0.93), lean, bend, wide * rng.range(0.7, 1.2), (i % 3 === 0 ? 0.3 : 0.44) + rng.range(-0.05, 0.05), rng.range(0.14, 0.46), -0.5 + near);
  }
}

/** Wild grass, some of it broad in the blade, with the first ears over it. */
function grasses(variant: number, rng: Random): TreePlan {
  const half = VERGE_PLANT_WIDE.grasses / 2;
  const tall = rise([-0.3, 0.25, 0.05][variant]!, [0.42, 0.5, 0.62][variant]!, [0.12, 0.2, 0.4][variant]!);
  const strokes: Stroke[] = [];
  depths(strokes, half, tall, 0.5, rng);
  blades(strokes, half, tall, 96, 0.016, rng);
  // A few leaves among it, low down.
  for (let i = 0; i < 9; i++) {
    const u = rng.range(-0.78, 0.78);
    const side = rng.next() < 0.5 ? -1 : 1;
    leaf(strokes, u * half, tall(u) * rng.range(0.12, 0.34), rng.range(0.1, 0.15), 0.036, side > 0 ? rng.range(0.2, 0.9) : Math.PI - rng.range(0.2, 0.9), 0.56 + rng.range(-0.06, 0.06), 0.52 + 0.001 * i);
  }
  return { clumps: [], limbs: [], strokes, crown: { x: 0, y: 0.4, rx: half, ry: 0.5 } };
}

/** Docks and their like: broad leaves close over the ground, in rosettes, one of them gone up. */
function broadleaves(variant: number, rng: Random): TreePlan {
  const half = VERGE_PLANT_WIDE.broadleaves / 2;
  const tall = rise([0.28, -0.32][variant]!, 0.42, 0.16);
  const strokes: Stroke[] = [];
  depths(strokes, half, tall, 0.62, rng);
  blades(strokes, half, (u) => tall(u) * 1.05, 24, 0.016, rng);
  const n = 46;
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    const u = rng.range(-0.86, 0.86);
    // From the top down: each lies over the one behind it.
    const y = tall(u) * mix(0.78, 0.08, t) * rng.range(0.85, 1.12);
    const long = mix(0.15, 0.24, t) * rng.range(0.8, 1.15);
    const side = u * half + rng.range(-0.4, 0.4) > 0 ? 1 : -1;
    const turn = side > 0 ? rng.range(0.1, 1.15) : Math.PI - rng.range(0.1, 1.15);
    const x = clamp(u * half, -half + long + 0.02, half - long - 0.02);
    leaf(strokes, x, Math.min(y, 0.92 - long), long, long * rng.range(0.25, 0.34), turn, 0.44 + 0.2 * (1 - t) + rng.range(-0.08, 0.08), 0.5 + 0.004 * i);
  }
  return { clumps: [], limbs: [], strokes, crown: { x: 0, y: 0.35, rx: half, ry: 0.5 } };
}

/** A stem of leaves out of the clump's foot, bowed a little: the largest leaves in its middle, turned every way, and at its head a rosette in the light. */
function stem(out: Stroke[], half: number, x0: number, long: number, lean: number, size: number, slim: number, leaves: number, near: number, rng: Random): void {
  const bow = rng.range(-0.12, 0.12);
  const at = (t: number): [number, number] => [clamp(x0 + Math.sin(lean) * long * t + bow * t * t * long, -half + 0.06, half - 0.06), 0.02 + Math.cos(lean) * long * t];
  const z = -0.4 + near;
  const [mx, my] = at(0.5);
  const [tx, ty] = at(1);
  strokesOf(out, x0, 0.02, mx, my, z - 0.01, true);
  strokesOf(out, mx, my, tx, ty, z - 0.01, false);
  let side = rng.next() < 0.5 ? 1 : -1;
  const n = Math.round(long * leaves);
  for (let k = 0; k < n; k++) {
    const t = clamp(0.14 + 0.8 * ((k + rng.range(-0.35, 0.35)) / (n - 1)), 0.1, 0.95);
    const [x, y] = at(t);
    side = rng.next() < 0.78 ? -side : side;
    const long1 = size * (0.62 + 0.75 * Math.sin(Math.PI * clamp(t * 0.95 + 0.08))) * rng.range(0.75, 1.2);
    const up = mix(-0.15, 0.85, t) + rng.range(-0.4, 0.4);
    const room = Math.max(half - 0.03 - Math.abs(x), 0.05);
    const fit = Math.min(long1, side * x > 0 ? room / Math.max(Math.cos(up), 0.2) : long1);
    leaf(out, x, clamp(y, fit * 0.6, 0.95 - fit), fit, fit * slim, side > 0 ? up : Math.PI - up, 0.34 + 0.27 * t + 0.08 * near + rng.range(-0.08, 0.08), z + 0.002 * k);
  }
  for (let k = 0; k < 5; k++) {
    const a = Math.PI / 2 + (k - 2) * 0.55 + rng.range(-0.15, 0.15);
    const fit = size * 0.62 * rng.range(0.85, 1.15);
    leaf(out, tx, Math.min(ty - 0.01, 0.96 - fit), fit, fit * slim * 1.05, a, 0.66 + rng.range(-0.05, 0.08), z + 0.1 + 0.002 * k);
  }
}
function strokesOf(out: Stroke[], x0: number, y0: number, x1: number, y1: number, z: number, rooted: boolean): void {
  out.push({ x: (x0 + x1) / 2, y: (y0 + y1) / 2, hl: Math.hypot(x1 - x0, y1 - y0) * 0.56, hw: 0.009, turn: Math.atan2(y1 - y0, x1 - x0), nx: 0.2, ny: 0, tone: 0.42, z, rooted });
}

/** Mugwort and the like: stems standing up apart out of one root, leafy all the way. */
function shoots(variant: number, rng: Random): TreePlan {
  const half = VERGE_PLANT_WIDE.shoots / 2;
  const strokes: Stroke[] = [];
  const tall = rise([-0.35, 0.3, 0.1][variant]!, [0.42, 0.4, 0.55][variant]!, 0.25);
  depths(strokes, half, tall, 0.42, rng);
  const stems = [8, 7, 10][variant]!;
  for (let i = 0; i < stems; i++) {
    const near = ((i * 3) % stems) / (stems - 1);
    const u = clamp(((i + 0.5) / stems) * 2 - 1 + rng.range(-0.16, 0.16), -0.9, 0.9);
    stem(strokes, half, u * half * 0.6, Math.min(tall(u) * mix(1, 0.66, near) * rng.range(0.82, 1.1), 0.86), u * 0.36 + rng.range(-0.12, 0.12), [0.16, 0.185, 0.14][variant]!, [0.27, 0.3, 0.2][variant]!, [15, 13, 20][variant]!, near, rng);
  }
  return { clumps: [], limbs: [], strokes, crown: { x: 0, y: 0.5, rx: half, ry: 0.5 } };
}

/** Goldenrod gone up over a man's head, not yet in flower: many stems close together, slim leaves all the way, their tips nodding. */
function goldenrod(variant: number, rng: Random): TreePlan {
  const half = VERGE_PLANT_WIDE.goldenrod / 2;
  const strokes: Stroke[] = [];
  const tall = rise([-0.2, 0.25][variant]!, 0.62, 0.35);
  depths(strokes, half, tall, 0.55, rng);
  const stems = [13, 11][variant]!;
  for (let i = 0; i < stems; i++) {
    const near = ((i * 5) % stems) / (stems - 1);
    const u = clamp(((i + 0.5) / stems) * 2 - 1 + rng.range(-0.1, 0.1), -0.92, 0.92);
    stem(strokes, half, u * half * 0.72, Math.min(tall(u) * mix(1, 0.72, near) * rng.range(0.85, 1.08), 0.9), u * 0.16 + rng.range(-0.06, 0.06), 0.085, 0.17, 34, near, rng);
  }
  return { clumps: [], limbs: [], strokes, crown: { x: 0, y: 0.5, rx: half, ry: 0.5 } };
}

/** Ox-eye daisies: thin stems out of the grass, here two together and there none, each with its white flower turned up to the light. */
function daisies(variant: number, rng: Random): TreePlan {
  const half = VERGE_PLANT_WIDE.daisies / 2;
  const strokes: Stroke[] = [];
  const low = rise([-0.2, 0.3][variant]!, 0.6, 0.3);
  depths(strokes, half, low, 0.42, rng);
  blades(strokes, half, (u) => 0.72 * low(u), 62, 0.017, rng);
  const n = [7, 5][variant]!;
  for (let i = 0; i < n; i++) {
    const u = ((i + 0.5) / n) * 2 - 1 + rng.range(-0.3, 0.3);
    const x = clamp(u * half * 0.84, -half + 0.13, half - 0.13);
    // High and low by turns, or their heads would stand in a string.
    const y = clamp(0.36 + 0.5 * ((i * 3 + 1) % n) / (n - 1) + rng.range(-0.06, 0.06), 0.3, 0.88);
    const z = 0.6 + 0.02 * ((i * 3) % n);
    const root = x * 0.7;
    strokes.push({ x: (x + root) / 2, y: y / 2, hl: y * 0.52, hw: 0.009, turn: Math.atan2(y, x - root), nx: 0.1, ny: 0, tone: 0.5, z: z - 0.01, rooted: true });
    const r = rng.range(0.052, 0.07);
    const flat = rng.range(0.5, 0.85);
    const tip = rng.range(-0.3, 0.3);
    for (let k = 0; k < 9; k++) {
      const a = (k / 9) * Math.PI * 2;
      const dx = Math.cos(a) * r;
      const dy = Math.sin(a) * r * flat;
      strokes.push({ x: x + dx * 0.55 - dy * tip * 0.3, y: y + dy * 0.55 + dx * tip, hl: r * 0.56, hw: r * 0.36, turn: Math.atan2(dy + dx * tip, dx), nx: 0.2 * Math.cos(a), ny: 0.5, tone: BLOOM, z: z + 0.0001 * k });
    }
    strokes.push({ x, y, hl: r * 0.42, hw: r * 0.42 * flat, turn: 0, nx: 0, ny: 0.5, tone: BLOOM, z: z + 0.001 });
    // Its eye, in its own shade: painted a leaf's yellow it would, from afar, take the white of the petals with it.
    strokes.push({ x, y, hl: r * 0.24, hw: r * 0.24 * flat, turn: 0, nx: -0.3, ny: -0.6, tone: BLOOM, z: z + 0.002 });
  }
  return { clumps: [], limbs: [], strokes, crown: { x: 0, y: 0.5, rx: half, ry: 0.5 } };
}

/** Dayflowers: a low tangle of leaves, its small blue flowers open over it till noon and after. */
function dayflowers(rng: Random): TreePlan {
  const half = VERGE_PLANT_WIDE.dayflowers / 2;
  const tall = rise(0.1, 0.6, 0.4);
  const strokes: Stroke[] = [];
  depths(strokes, half, tall, 0.6, rng);
  for (let i = 0; i < 74; i++) {
    const t = i / 73;
    const u = rng.range(-0.88, 0.88);
    const y = tall(u) * mix(0.82, 0.08, t) * rng.range(0.85, 1.1);
    const long = rng.range(0.16, 0.23);
    const side = i % 2 ? 1 : -1;
    const x = clamp(u * half, -half + long + 0.02, half - long - 0.02);
    leaf(strokes, x, Math.min(y, 0.9 - long * 0.7), long, long * 0.24, side > 0 ? rng.range(0, 0.9) : Math.PI - rng.range(0, 0.9), 0.46 + 0.2 * (1 - t) + rng.range(-0.08, 0.08), 0.004 * i);
  }
  for (let i = 0; i < 9; i++) {
    const u = ((i + 0.5) / 9) * 1.6 - 0.8 + rng.range(-0.06, 0.06);
    const x = u * half;
    const y = Math.min(tall(u) * rng.range(0.62, 0.98), 0.86);
    for (const side of [-1, 1]) strokes.push({ x: x + side * 0.034, y: y + 0.02, hl: 0.056, hw: 0.044, turn: Math.PI / 2 - side * 0.6, nx: 0.35 * side, ny: 0.4, tone: BLOOM, z: 0.7 + 0.001 * i });
    strokes.push({ x, y: y - 0.025, hl: 0.026, hw: 0.016, turn: Math.PI / 2, nx: 0, ny: 0.7, tone: 0.95, z: 0.71 + 0.001 * i });
  }
  return { clumps: [], limbs: [], strokes, crown: { x: 0, y: 0.4, rx: half, ry: 0.5 } };
}

/** Horsetail: a stand of thin green stems, at each joint a ring of needles, shorter to the top. */
function horsetails(rng: Random): TreePlan {
  const half = VERGE_PLANT_WIDE.horsetails / 2;
  const strokes: Stroke[] = [];
  const tall = rise(-0.15, 0.55, 0.3);
  depths(strokes, half, tall, 0.34, rng);
  for (let i = 0; i < 15; i++) {
    const near = ((i * 4) % 15) / 14;
    const u = ((i + 0.5) / 15) * 1.7 - 0.85 + rng.range(-0.05, 0.05);
    const x0 = u * half;
    const lean = rng.range(-0.12, 0.12);
    const long = Math.min(tall(u) * mix(1, 0.7, near) * rng.range(0.85, 1.08), 0.92);
    const z = -0.3 + near;
    strokes.push({ x: x0 + (Math.sin(lean) * long) / 2, y: long / 2, hl: long * 0.52, hw: 0.01, turn: Math.PI / 2 - lean, nx: 0.2, ny: 0, tone: 0.52, z, rooted: true });
    for (let y = 0.16; y < long - 0.05; y += 0.075) {
      const t = y / long;
      const reach = 0.13 * (1.05 - t) + 0.02;
      const x = x0 + Math.sin(lean) * y;
      for (const [side, up] of [[-1, 0.55], [1, 0.55], [-1, 0.95], [1, 0.95]] as const) {
        const room = Math.max(half - 0.02 - Math.abs(x), 0.03);
        const r = Math.min(reach, room);
        strokes.push({ x: x + (side * Math.cos(up) * r) / 2, y: y + (Math.sin(up) * r) / 2, hl: r * 0.55, hw: 0.0085, turn: side > 0 ? up : Math.PI - up, nx: 0.4 * side, ny: 0.3, tone: 0.44 + 0.24 * t + 0.06 * near + rng.range(-0.05, 0.05), z: z + 0.001 });
      }
    }
  }
  return { clumps: [], limbs: [], strokes, crown: { x: 0, y: 0.5, rx: half, ry: 0.5 } };
}

/** Foxtail: a tuft of grass, and out over it on thin stems the soft ears, nodding all one way. */
function foxtails(variant: number, rng: Random): TreePlan {
  const half = VERGE_PLANT_WIDE.foxtails / 2;
  const strokes: Stroke[] = [];
  const low = rise([0.1, -0.2][variant]!, 0.5, 0.3);
  depths(strokes, half, low, 0.34, rng);
  blades(strokes, half, (u) => 0.78 * low(u), 70, 0.018, rng);
  const n = [8, 6][variant]!;
  for (let i = 0; i < n; i++) {
    const u = ((i + 0.5) / n) * 1.7 - 0.85 + rng.range(-0.07, 0.07);
    const lean = 0.2 * u + 0.1 + rng.range(-0.08, 0.08);
    const long = 0.44 + 0.34 * (((i * 3 + 1) % n) / (n - 1)) + rng.range(-0.04, 0.04);
    const root = clamp(u * half * 0.8, -half + 0.1, half - 0.34);
    const z = 0.5 + 0.01 * ((i * 3) % n);
    const [x, y] = sword(strokes, root, 0.02, long, lean, 0.35, 0.008, 0.46, 0.08, z);
    let px = x;
    let py = y;
    for (let k = 0; k < 6; k++) {
      const a = lean + 0.4 + 0.24 * k;
      const fat = [0.7, 0.95, 1, 0.92, 0.74, 0.5][k]!;
      strokes.push({ x: px, y: Math.min(py, 0.94), hl: 0.034, hw: 0.024 * fat, turn: Math.PI / 2 - a, nx: 0.3, ny: 0.45, tone: BLOOM, z: z + 0.001 * k });
      px += Math.sin(a) * 0.027;
      py += Math.cos(a) * 0.027;
    }
  }
  return { clumps: [], limbs: [], strokes, crown: { x: 0, y: 0.5, rx: half, ry: 0.5 } };
}

export const WAYSIDE_PLANS: Readonly<Record<WaysidePlant, (rng: Random, variant: number) => TreePlan>> = {
  grasses: (rng, v) => grasses(v, rng), broadleaves: (rng, v) => broadleaves(v, rng), shoots: (rng, v) => shoots(v, rng), goldenrod: (rng, v) => goldenrod(v, rng), daisies: (rng, v) => daisies(v, rng),
  dayflowers, horsetails, foxtails: (rng, v) => foxtails(v, rng),
};
/** How many pictures of each there are. */
export const WAYSIDE_VARIANTS: Readonly<Record<WaysidePlant, number>> = { grasses: 3, broadleaves: 2, shoots: 3, goldenrod: 2, daisies: 2, dayflowers: 1, horsetails: 1, foxtails: 2 };
