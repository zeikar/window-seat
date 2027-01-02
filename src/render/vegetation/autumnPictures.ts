import { VERGE_PLANT_WIDE, YARD_CROPS } from '../../config';
import type { Random } from '../../sim/random';
import { depths, sword } from './waysidePictures';
import { strewn } from './strewn';
import { clamp, type Limb, mix, type SeasonPicture, type SeasonPictures, type Stroke, type TreePlan } from './treePlan';

/*
 * Autumn's own pictures (#366), each in the boxes of a style of summer's (treePlan.ts, SeasonPicture): sheaves drying on a rack in
 * the kudzu's, spider lilies in the daylilies' and the dayflowers', cosmos in the hydrangeas', and a persimmon in the fruit tree's and one
 * of the round trees'. All other trees and plants have summer's picture, in autumn's paints.
 */

/** What is painted in a plant's flowers' paint, and not its leaves' (treePictures.ts). */
const BLOOM = 0.05;
const UP = Math.PI / 2;

/**
 * Sheaves of rice hung by their middle over a pole between two pairs of crossed legs, close side by side: round and light over the pole, each with
 * its own light side and the dark between it and the next, and below the ears, ragged. The next span's picture goes on where this one's legs stand.
 */
function rack(variant: number, rng: Random): TreePlan {
  const half = VERGE_PLANT_WIDE.kudzu / 2;
  const reach = half * 0.9;
  const strokes: Stroke[] = [];
  const pole = 0.8;
  for (const side of [-1, 1]) {
    // The legs, crossed just over the pole.
    for (const lean of [-1, 1]) for (let j = 0; j < 6; j++) {
      const t = (j + 0.5) / 6;
      strokes.push({ x: side * (reach - 0.06) + lean * mix(0.13, -0.012, t), y: t * 0.87, hl: 0.085, hw: 0.017, turn: UP + lean * 0.16, nx: 0.25 * lean, ny: 0.1, tone: BLOOM, z: lean < 0 ? -0.8 : 0.35, rooted: j === 0 });
    }
  }
  for (let i = 0; i < 12; i++) strokes.push({ x: ((i + 0.5) / 12 * 2 - 1) * (reach - 0.05), y: pole + 0.005, hl: 0.11, hw: 0.026, turn: 0, nx: 0, ny: 0.7, tone: BLOOM, z: -0.7 });
  const n = 17;
  // One of the two has its pole's end bare.
  for (let i = 0; i < n - 2 * variant; i++) {
    const x = ((i + 0.5) / n * 2 - 1) * (reach - 0.02) + rng.range(-0.008, 0.008);
    const long = rng.range(0.4, 0.49);
    const w = reach / n;
    const z = -0.3 + 0.02 * ((i * 5) % n);
    const own = rng.range(-0.05, 0.05);
    const low = pole - long;
    // The dark within it and under its neighbours, the body of straw, its light side.
    strokes.push({ x, y: pole - long * 0.44, hl: long * 0.52, hw: w * 1.2, turn: UP, nx: 0, ny: -0.6, tone: 0.24, z: z - 0.01 });
    strokes.push({ x, y: pole - long * 0.42, hl: long * 0.47, hw: w * 0.9, turn: UP + rng.range(-0.04, 0.04), nx: 0.2, ny: -0.05, tone: 0.5 + own, z });
    strokes.push({ x: x + w * 0.3, y: pole - long * 0.32, hl: long * 0.34, hw: w * 0.42, turn: UP, nx: 0.5, ny: 0.35, tone: 0.72 + own, z: z + 0.002 });
    // Round over the pole.
    strokes.push({ x, y: pole + 0.012, hl: 0.055, hw: w * 0.98, turn: UP, nx: 0.1, ny: 0.8, tone: 0.86 + own, z: z + 0.004 });
    // The ears: heavy, spread a little, darker.
    for (let k = 0; k < 4; k++) {
      const u = (k - 1.5) / 1.5;
      strokes.push({ x: x + u * w * 0.95, y: low + rng.range(0, 0.05), hl: rng.range(0.055, 0.085), hw: w * 0.34, turn: UP + 0.28 * u + rng.range(-0.08, 0.08), nx: 0.3 * u, ny: -0.1, tone: (k % 2 ? 0.55 : 0.36) + own, z: z + 0.005 + 0.0003 * k });
    }
  }
  return { clumps: [], limbs: [], strokes, crown: { x: 0, y: 0.5, rx: half, ry: 0.5 } };
}

/** Red spider lilies: bare stems close together out of short grass, no leaf on any, and on each a wheel of narrow petals curled back, the long stamens curving up out of it. */
function lilies(half: number, n: number, rng: Random): TreePlan {
  const strokes: Stroke[] = [];
  const r = 0.145;
  const top = 0.95 - r * 1.25;
  depths(strokes, half * 0.58, () => 0.4, 0.7, rng);
  for (let i = 0; i < 16; i++) sword(strokes, rng.range(-0.5, 0.5) * half, 0.01, rng.range(0.2, 0.36), rng.range(-0.4, 0.4), rng.range(-0.5, 0.5), 0.018, 0.42, 0.25, 0.1 + 0.001 * i);
  for (let i = 0; i < n; i++) {
    const near = ((i * 3) % n) / (n - 1);
    const u = ((i + 0.5 + rng.range(-0.25, 0.25)) / n) * 2 - 1;
    const x = u * (half - r * 1.75);
    const y = Math.min(mix(top, 0.42, near) + rng.range(-0.04, 0.04), top);
    const z = 0.2 + near;
    strokes.push({ x: x * 0.985, y: y / 2, hl: y * 0.52, hw: 0.013, turn: UP, nx: 0.2, ny: 0.1, tone: 0.5, z, rooted: true });
    // Its dark heart, the petals out and back from it, and over all the stamens.
    strokes.push({ x, y: y - 0.01, hl: r * 0.6, hw: r * 0.34, turn: 0, nx: 0, ny: -1, tone: BLOOM, z: z + 0.001 });
    for (let k = 0; k < 8; k++) {
      const a = -0.5 + (k / 7) * (Math.PI + 1) + rng.range(-0.1, 0.1);
      const side = Math.cos(a) >= 0 ? 1 : -1;
      strokes.push({ x: x + Math.cos(a) * r * 0.52, y: y + Math.sin(a) * r * 0.42, hl: r * 0.46, hw: r * 0.2, turn: a, nx: 0.35 * Math.cos(a), ny: 0.1 + 0.8 * Math.sin(a), tone: BLOOM, z: z + 0.002 });
      strokes.push({ x: x + Math.cos(a) * r * 0.98, y: y + Math.sin(a) * r * 0.8 - 0.012, hl: r * 0.26, hw: r * 0.15, turn: a - side * 0.9, nx: 0.35 * Math.cos(a), ny: 0.7, tone: BLOOM, z: z + 0.003 });
    }
    for (let k = 0; k < 6; k++) {
      const s = (k - 2.5) / 2.5;
      strokes.push({ x: x + s * r * 1.15, y: y + r * (0.62 + 0.3 * (1 - s * s)), hl: r * 0.5, hw: 0.0095, turn: UP - s * 0.75, nx: 0.2 * s, ny: 0.8, tone: BLOOM, z: z + 0.004 });
    }
  }
  return { clumps: [], limbs: [], strokes, crown: { x: 0, y: 0.5, rx: half, ry: 0.5 } };
}

/** Cosmos: a cloud of thread-fine leaves on thin stems that lean all ways, and over and through it wide open flowers of eight broad petals, the eye a dot of light. */
function cosmos(half: number, rng: Random): TreePlan {
  const strokes: Stroke[] = [];
  const dome = (u: number): number => 0.62 * (1 - 0.5 * u * u);
  depths(strokes, half * 0.78, dome, 0.75, rng);
  for (let i = 0; i < 48; i++) {
    const u = rng.range(-0.7, 0.7);
    sword(strokes, u * half * 0.84, 0.01, Math.min(dome(u) * rng.range(0.55, 1.15), 0.72), 0.35 * u + rng.range(-0.22, 0.22), rng.range(-0.4, 0.4), 0.011, 0.42 + rng.range(-0.08, 0.08), rng.range(0.15, 0.4), -0.4 + 0.01 * i);
  }
  const at: readonly (readonly [number, number])[] = [[-0.66, 0.44], [-0.44, 0.66], [-0.17, 0.79], [0.12, 0.68], [0.38, 0.76], [0.62, 0.52], [-0.28, 0.5], [0.3, 0.5], [0.02, 0.5], [-0.55, 0.26], [0.5, 0.3], [-0.1, 0.33], [0.2, 0.26]];
  at.forEach(([u, v], i) => {
    const x = u * half * 0.88 + rng.range(-0.02, 0.02);
    const y = v + rng.range(-0.02, 0.02);
    const r = rng.range(0.072, 0.092);
    // Turned a little to one side or up: an oval.
    const flat = rng.range(0.62, 0.95);
    const z = 1 + 0.02 * i;
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2 + 0.3 * i;
      strokes.push({ x: x + Math.cos(a) * r * 0.58, y: y + Math.sin(a) * r * 0.58 * flat, hl: r * 0.46, hw: r * 0.3, turn: a, nx: 0.35 * Math.cos(a), ny: 0.45 + 0.35 * Math.sin(a), tone: BLOOM, z });
    }
    strokes.push({ x, y, hl: r * 0.24, hw: r * 0.22, turn: 0, nx: 0.3, ny: 0.8, tone: 1, z: z + 0.01 });
  });
  return { clumps: [], limbs: [], strokes, crown: { x: 0, y: 0.4, rx: half, ry: 0.5 } };
}

/** A persimmon that has dropped most of its leaves: dark crooked boughs against the light, its fruit all over them, and a few leaves left. */
function persimmon(rng: Random, summer: TreePlan): TreePlan {
  const { crown } = summer;
  const half = crown.rx / 0.95;
  const limbs: Limb[] = [];
  const strokes: Stroke[] = [];
  const wood = -0.31;
  const fruits: [number, number][] = [];
  /** A twig as two strokes, kinked between them. */
  const twig = (x0: number, y0: number, x1: number, y1: number, w: number): void => {
    const long = Math.hypot(x1 - x0, y1 - y0);
    const kink = long * rng.range(0.08, 0.2) * (rng.next() < 0.5 ? -1 : 1);
    const mx = (x0 + x1) / 2 - ((y1 - y0) / long) * kink;
    const my = (y0 + y1) / 2 + ((x1 - x0) / long) * kink;
    for (const [ax, ay, bx, by, thin] of [[x0, y0, mx, my, 1], [mx, my, x1, y1, 0.75]] as const) {
      strokes.push({ x: (ax + bx) / 2, y: (ay + by) / 2, hl: Math.hypot(bx - ax, by - ay) * 0.6, hw: w * thin, turn: Math.atan2(by - ay, bx - ax), nx: 0.2, ny: 0.1, tone: BLOOM, z: 0.1 });
    }
  };
  const bough = (x0: number, y0: number, x1: number, y1: number, w: number, depth: number): void => {
    if (depth === 0) limbs.push({ x0, y0, w0: w, x1, y1, w1: w * 0.55, bow: (x1 > x0 ? 1 : -1) * rng.range(0.008, 0.03), z: wood });
    else twig(x0, y0, x1, y1, w);
    if (depth > 0) fruits.push([x1, y1]);
    if (depth >= 2) return;
    const turn = Math.atan2(y1 - y0, x1 - x0);
    const long = Math.hypot(x1 - x0, y1 - y0);
    for (const side of depth === 0 ? [-1, 1, 0.15] : [-1, 1]) {
      const a = turn + side * rng.range(0.42, 0.85);
      const l = long * rng.range(0.56, 0.78);
      bough(x1, y1, clamp(x1 + Math.cos(a) * l, -half + 0.07, half - 0.07), clamp(y1 + Math.sin(a) * l, 0.34, 0.93), w * 0.55, depth + 1);
    }
  };
  limbs.push({ x0: 0, y0: 0.012, w0: 0.04, x1: 0.012, y1: 0.3, w1: 0.026, bow: 0.012, z: wood });
  for (const [x, y] of [[-0.24, 0.46], [0.26, 0.5], [-0.07, 0.62]] as const) bough(0.012, 0.29, x + rng.range(-0.02, 0.02), y + rng.range(-0.02, 0.02), 0.021, 0);
  // Every fork and every twig's end has one or two hanging from it.
  fruits.forEach(([x, y], i) => {
    for (let k = 0; k < (i % 4 === 0 ? 2 : 1); k++) {
      const r = rng.range(0.023, 0.028);
      const px = x + (k ? 0.05 : 0) * (i % 2 ? 1 : -1);
      const py = Math.max(y - 0.03 - 0.02 * k, 0.33);
      strokes.push({ x: px, y: py, hl: r * 1.06, hw: r, turn: 0, nx: 0, ny: -0.3, tone: 0.56, z: 0.5 });
      strokes.push({ x: px + r * 0.22, y: py + r * 0.24, hl: r * 0.6, hw: r * 0.52, turn: 0.4, nx: 0.5, ny: 0.7, tone: 0.95, z: 0.51 });
    }
  });
  const clumps = summer.clumps.filter((c, i) => c.z > -0.25 && i % 7 === 2).slice(0, 5).map((c) => ({ ...c, rx: c.rx * 0.5, ry: c.ry * 0.42, deep: 0.5 }));
  return { clumps, limbs, strokes, crown };
}

const persimmonOf = (variants?: readonly number[]): SeasonPicture => ({ ...(variants ? { variants } : {}), plan: (rng, _variant, summer) => persimmon(rng, summer()) });

/** By the style whose boxes each takes; all others are summer's. */
export const AUTUMN_PICTURES: SeasonPictures = {
  kudzu: { outline: 'greens', plan: (rng, variant) => rack(variant, rng) },
  daylilies: { plan: (rng) => lilies(VERGE_PLANT_WIDE.daylilies / 2, 7, rng) },
  dayflowers: { outline: 'daylilies', plan: (rng) => lilies(VERGE_PLANT_WIDE.dayflowers / 2, 5, rng) },
  hydrangea: { plan: (rng) => cosmos(VERGE_PLANT_WIDE.hydrangea / 2, rng) },
  ajisai: { plan: (rng) => cosmos(YARD_CROPS.ajisai.wide / 2, rng) },
  // Leaves under the trees that drop them.
  tomato: { plan: (rng) => strewn(rng, YARD_CROPS.tomato.wide / 2, [0, 0.5, 0.985], [0.9, 0.86, 0.66]) },
  fruit: persimmonOf(),
  round: persimmonOf([1]),
};
