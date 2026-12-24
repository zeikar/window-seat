import { WOOD_CARDS } from '../../config';
import type { Random } from '../../sim/random';
import type { WoodCard } from '../../world/forests';
import { clamp, type Clump, type Crown, type Limb, mix, type Stroke, type TreePlan } from './treePlan';

/*
 * The pictures a wood is closed with (#197): the tall trees of its edge, bare a long way up, the wall
 * of trunks and leaves behind them that the eye goes into and not through, and the ferns at their feet.
 *
 * A wall is one card for some fifteen metres of wood. It is dark below and light only along its
 * ragged top, and its trunks are little lighter than what lies between them: they go by fast, and
 * a hard edge every metre would flicker.
 */

export const STAND_ASPECT = Object.fromEntries(Object.entries(WOOD_CARDS).map(([card, { wide }]) => [card, wide])) as Record<WoodCard, number>;

export const STAND_OUTLINES: Readonly<Record<WoodCard, { readonly up: readonly [number, number, number]; readonly half: readonly [number, number, number] }>> = {
  stand: { up: [0, 0.5, 1], half: [0.3, 1, 0.3] },
  cane: { up: [0, 0.6, 1], half: [0.62, 1, 0.8] },
  sugiWall: { up: [0, 0.66, 1], half: [1, 1, 0.45] },
  caneWall: { up: [0, 0.66, 1], half: [1, 1, 0.45] },
  leafWall: { up: [0, 0.66, 1], half: [1, 1, 0.45] },
  ferns: { up: [0, 0.45, 1], half: [0.95, 1, 0.7] },
  willow: { up: [0, 0.42, 1], half: [0.75, 1, 0.62] },
};

/** Bark's long fibres along an upright trunk: darker and lighter runs, by how the light takes them. */
function fibres(out: Stroke[], x: number, w: number, y0: number, y1: number, n: number, dim: number, z: number, rng: Random): void {
  for (let i = 0; i < n; i++) {
    const u = rng.range(-0.8, 0.8);
    const long = rng.range(0.02, 0.05);
    out.push({ x: x + u * w, y: mix(y0 + long, y1 - long, rng.next()), hl: long, hw: w * rng.range(0.1, 0.22), turn: Math.PI / 2, nx: clamp(0.5 * u + rng.range(-0.35, 0.35), -0.9, 0.9), ny: -dim, tone: rng.range(0.02, 0.1), z });
  }
}

/** One of a plantation's sugi: a straight trunk, bare for half its height but for a few dead stubs, under a narrow crown of hanging boughs. */
function stand(rng: Random): TreePlan {
  const half = STAND_ASPECT.stand / 2;
  const w = rng.range(0.0105, 0.0125);
  const base = rng.range(0.42, 0.5);
  const limbs: Limb[] = [
    { x0: 0, y0: 0.004, w0: w * 1.5, x1: 0, y1: 0.07, w1: w, bow: 0, z: 0 },
    { x0: 0, y0: 0.05, w0: w, x1: 0, y1: 0.88, w1: w * 0.35, bow: 0, z: 0 },
  ];
  const strokes: Stroke[] = [];
  fibres(strokes, 0, w, 0.02, base + 0.06, 46, 0, 0.001, rng);
  for (let i = 0; i < 7; i++) {
    const y = rng.range(base - 0.16, base + 0.06);
    const side = i % 2 ? 1 : -1;
    const long = rng.range(0.012, 0.03);
    strokes.push({ x: side * (w + long * 0.8), y: y - 0.004, hl: long, hw: 0.0022, turn: side * -0.25, nx: 0, ny: -0.2, tone: 0.04, z: -0.01 });
  }
  const clumps: Clump[] = [];
  const tiers = 11;
  let sway = rng.next() < 0.5 ? 1 : -1;
  for (let i = 0; i < tiers; i++) {
    const f = i / (tiers - 1);
    const y = mix(base, 0.945, f);
    const wide = half * 0.86 * (1 - f) ** 0.62 * mix(0.62, 1, Math.min(f * 4, 1)) * rng.range(0.85, 1.08) + 0.012;
    sway = -sway;
    const of: Crown = { x: 0, y: 0.72, rx: wide * 1.1, ry: 0.4 };
    const put = (x: number, rx: number, z: number, deep: number): void => {
      const r = Math.max(rx, 0.018);
      clumps.push({ x: clamp(x, -half + r * 1.3, half - r * 1.3), y: y - Math.abs(x) * 0.3 + rng.range(-0.008, 0.008), z, rx: r, ry: mix(0.045, 0.036, f), deep, leaf: 0.0075, hang: 0.9, tone: rng.range(-0.05, 0.05), of, turn: [0.34, 0.74] });
    };
    const lean = sway * rng.range(0.1, 0.35) * wide;
    // Its lowest boughs are dark: they hang under all the rest.
    const shade = 0.8 * clamp(1 - f / 0.3);
    if (f < 0.9) for (const u of [-0.55, 0.55]) put(u * wide + lean, wide * 0.5, -0.6, 0.95 + 0.2 * shade);
    // Gaps in the first tiers show the trunk going on up.
    if (f > 0.16 || rng.next() < 0.5) put(lean * 1.6, wide * rng.range(0.45, 0.62), 0.2, 0.25 + shade);
    if (f > 0.2) for (const u of [-0.55, 0.55]) put(u * wide - lean * 0.5, wide * rng.range(0.38, 0.5), 0.1 + 0.02 * i, 0.3 + shade);
  }
  clumps.push({ x: 0, y: 0.957, z: 0.3, rx: 0.016, ry: 0.028, deep: 0.1, leaf: 0.0075, hang: 0.9, tone: 0 });
  return { clumps, limbs, strokes, crown: { x: 0, y: 0.72, rx: half, ry: 0.4 } };
}

/** The dark a wall is made of: masses turned from the light, to its foot. */
function gloom(clumps: Clump[], half: number, top: number, columns: number, rows: number, hang: number, rng: Random): void {
  const rx = (half * 2) / columns;
  // Turned down and away: over any of them the wood above goes on.
  const of: Crown = { x: 0, y: 3, rx: 4, ry: 1.2 };
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < columns; i++) {
      const u = ((i + 0.5 + (j % 2 ? 0.25 : -0.25)) / columns) * 2 - 1;
      clumps.push({ x: clamp(u * half, -half + rx * 1.05, half - rx * 1.05), y: mix(0.06, top, j / (rows - 1)) + rng.range(-0.02, 0.02), z: -0.9 + 0.01 * j, rx, ry: (top / rows) * 1.25, deep: 1.15, leaf: 0.016, hang, tone: 0, of, turn: [0.3, 0.8] });
    }
  }
}

/** A plantation from within: ranks of trunks, each fainter than the last, on a dark that goes on, and over them the crowns' ragged edge. */
function sugiWall(rng: Random): TreePlan {
  const half = STAND_ASPECT.sugiWall / 2;
  const clumps: Clump[] = [];
  const limbs: Limb[] = [];
  const strokes: Stroke[] = [];
  gloom(clumps, half, 0.74, 5, 8, 0.9, rng);
  const ranks = [{ n: 7, w: 0.0055, dim: 0.95, z: -0.5 }, { n: 5, w: 0.0085, dim: 0.85, z: -0.4 }] as const;
  for (const { n, w, dim, z } of ranks) {
    for (let i = 0; i < n; i++) {
      const x = (((i + 0.5 + rng.range(-0.34, 0.34)) / n) * 2 - 1) * half * 0.95;
      const thick = w * rng.range(0.85, 1.15);
      limbs.push({ x0: x, y0: 0.03, w0: thick * 1.15, x1: x + rng.range(-0.006, 0.006), y1: rng.range(0.62, 0.76), w1: thick * 0.7, bow: 0, z, dim });
      fibres(strokes, x, thick, 0.05, 0.5, 6, dim, z + 0.001, rng);
    }
  }
  // The undergrowth between them, hardly seen.
  for (let i = 0; i < 9; i++) {
    const u = -0.86 + (i / 8) * 1.72 + rng.range(-0.06, 0.06);
    const rx = rng.range(0.045, 0.075);
    clumps.push({ x: clamp(u * half, -half + rx * 1.2, half - rx * 1.2), y: rng.range(0.03, 0.05), z: -0.2 + 0.01 * i, rx, ry: rx * 0.6, deep: 0.8, leaf: 0.013, hang: 0, tone: rng.range(-0.05, 0.05), of: { x: 0, y: 0.4, rx: 1, ry: 0.5 }, turn: [0.5, 0.6] });
  }
  // The crowns: a dark hem of hanging boughs, and tops of all heights, the tallest off its middle.
  const tops = [-0.82, -0.47, -0.14, 0.22, 0.52, 0.84];
  tops.forEach((u, i) => {
    const x = (u + rng.range(-0.06, 0.06)) * half;
    const top = mix(0.965, 0.72, Math.max(Math.abs(u) - 0.35, 0) / 0.5) - rng.range(0, 0.07);
    const wide = half * rng.range(0.24, 0.32);
    const tiers = 9;
    for (let j = 0; j < tiers; j++) {
      const f = j / (tiers - 1);
      const y = mix(0.5 + rng.range(-0.03, 0.03), top - 0.02, f);
      const r = Math.max(wide * (1 - f) ** 0.75, 0.016);
      const px = x + (j % 2 ? 1 : -1) * r * 0.25;
      clumps.push({ x: clamp(px, -half + r * 1.25, half - r * 1.25), y, z: 0.05 * i + 0.004 * j, rx: r, ry: mix(0.05, 0.034, f), deep: 1.15 * clamp(1 - f / 0.62), leaf: 0.0075, hang: 0.9, tone: rng.range(-0.05, 0.04), of: { x, y: 0.74, rx: wide * 1.2, ry: 0.24 }, turn: [0.34, 0.74] });
    }
  });
  return { clumps, limbs, strokes, crown: { x: 0, y: 0.7, rx: half, ry: 0.4 } };
}

/** A culm of bamboo: green in a wood's light, ringed at its joints. */
function culm(out: Stroke[], x: number, lean: number, top: number, w: number, tone: number, dim: number, z: number, rng: Random): void {
  const n = 11;
  let px = x;
  let py = 0.01;
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    const nx = x + lean * t ** 2.2;
    const ny = mix(0.01, top, t);
    const thin = w * mix(1.05, 0.45, t);
    out.push({ x: (px + nx) / 2, y: (py + ny) / 2, hl: Math.hypot(nx - px, ny - py) * 0.8, hw: thin * 1.15, turn: Math.atan2(ny - py, nx - px), nx: 0, ny: -dim, tone, z });
    out.push({ x: (px + nx) / 2 + thin * 0.35, y: (py + ny) / 2, hl: Math.hypot(nx - px, ny - py) * 0.62, hw: thin * 0.45, turn: Math.atan2(ny - py, nx - px), nx: 0.5, ny: -dim * 0.8, tone: tone + 0.1, z: z + 0.0001 });
    if (i < n) out.push({ x: nx, y: ny + rng.range(-0.006, 0.006), hl: thin * 1.5, hw: Math.max(thin * 0.45, 0.0016), turn: 0, nx: 0, ny: -0.5, tone: 0.24, z: z + 0.0002 });
    px = nx;
    py = ny;
  }
}

/** The plumes at a culm's head: small hanging sprays, light on top. */
function plumes(clumps: Clump[], x: number, y0: number, y1: number, n: number, reach: number, half: number, deep: number, z: number, rng: Random): void {
  for (let k = 0; k < n; k++) {
    const t = n > 1 ? k / (n - 1) : 1;
    const rx = reach * rng.range(0.6, 1) * mix(0.85, 1, 1 - Math.abs(t - 0.5));
    clumps.push({
      x: clamp(x + rng.range(-0.6, 0.6) * reach, -half + rx * 1.25, half - rx * 1.25), y: Math.min(mix(y0, y1, t) + rng.range(-0.015, 0.015), 0.93), z: z + 0.002 * k, rx, ry: rng.range(0.036, 0.052),
      deep: deep + 0.7 * (1 - t) * (1 - t), leaf: 0.0095, hang: 0.7, tone: rng.range(-0.06, 0.06), of: { x, y: 0.72, rx: reach * 1.6, ry: 0.32 }, turn: [0.45, 0.6],
    });
  }
}

/** A few culms of a bamboo grove's edge: green and bare to above one's head, the plumes meeting far up. */
function cane(variant: number, rng: Random): TreePlan {
  const half = STAND_ASPECT.cane / 2;
  const clumps: Clump[] = [];
  const strokes: Stroke[] = [];
  const n = [6, 5][variant % 2]!;
  for (let i = 0; i < n; i++) {
    const u = ((i + 0.5) / n) * 2 - 1 + rng.range(-0.12, 0.12);
    const x = u * half * 0.56;
    const lean = (rng.next() < 0.5 ? -1 : 1) * rng.range(0.01, 0.07);
    const top = rng.range(0.8, 0.95);
    const back = i % 2 === 1;
    culm(strokes, x, lean, top, rng.range(0.0036, 0.0048), back ? 0.46 : 0.6, back ? 0.4 : 0.12, back ? -0.5 : 0.1, rng);
    plumes(clumps, x + lean, rng.range(0.44, 0.56), top - 0.01, 8, half * 0.32, half, back ? 0.5 : 0.12, back ? -0.45 : 0.2, rng);
  }
  return { clumps, limbs: [], strokes, crown: { x: 0, y: 0.7, rx: half, ry: 0.4 } };
}

/** A grove from within: culm behind culm, close together, the light coming down green through the plumes. */
function caneWall(rng: Random): TreePlan {
  const half = STAND_ASPECT.caneWall / 2;
  const clumps: Clump[] = [];
  const strokes: Stroke[] = [];
  gloom(clumps, half, 0.72, 5, 8, 0.8, rng);
  for (const { n, w, tone, dim, z } of [{ n: 19, w: 0.0026, tone: 0.32, dim: 0.75, z: -0.5 }, { n: 12, w: 0.0034, tone: 0.42, dim: 0.5, z: -0.4 }]) {
    for (let i = 0; i < n; i++) {
      const x = (((i + 0.5 + rng.range(-0.4, 0.4)) / n) * 2 - 1) * half * 0.93;
      culm(strokes, x, rng.range(-0.02, 0.02), rng.range(0.66, 0.78), w * rng.range(0.85, 1.15), tone, dim, z, rng);
    }
  }
  for (let i = 0; i < 11; i++) {
    const u = -0.86 + (i / 10) * 1.72 + rng.range(-0.05, 0.05);
    const top = mix(0.92, 0.7, Math.max(Math.abs(u) - 0.35, 0) / 0.55) - rng.range(0, 0.08);
    plumes(clumps, u * half, 0.5 + rng.range(-0.04, 0.04), top, 6, half * rng.range(0.17, 0.24), half, 0.35, 0.02 * ((i * 4) % 11), rng);
  }
  return { clumps, limbs: [], strokes, crown: { x: 0, y: 0.7, rx: half, ry: 0.4 } };
}

/** Evergreen broadleaves shoulder to shoulder, crown over crown down to the ground, with dark holes between where one would go in. */
function leafWall(rng: Random): TreePlan {
  const half = STAND_ASPECT.leafWall / 2;
  const clumps: Clump[] = [];
  const limbs: Limb[] = [];
  gloom(clumps, half, 0.7, 4, 6, 0, rng);
  for (let i = 0; i < 5; i++) {
    const x = (((i + 0.5 + rng.range(-0.3, 0.3)) / 5) * 2 - 1) * half * 0.9;
    limbs.push({ x0: x, y0: 0.02, w0: 0.011, x1: x + rng.range(-0.07, 0.07), y1: 0.5, w1: 0.005, bow: rng.range(-0.02, 0.02), z: -0.5, dim: 0.7 });
  }
  const crowns: { x: number; y: number; r: number; low: boolean }[] = [];
  for (const [n, y, r, off] of [[4, 0.76, 0.2, 0], [3, 0.52, 0.19, 0.4], [4, 0.27, 0.13, 0.1], [6, 0.09, 0.075, 0]] as const) {
    for (let i = 0; i < n; i++) {
      const u = ((i + 0.5 + off * 0.5 + rng.range(-0.24, 0.24)) / n) * 2 - 1;
      crowns.push({ x: u * half * 0.86, y: y - (y > 0.6 ? 0.24 * Math.max(Math.abs(u) - 0.3, 0) : 0) + rng.range(-0.05, 0.05), r: r * rng.range(0.82, 1.1), low: y < 0.2 });
    }
  }
  crowns.forEach((c, i) => {
    const z = i * 0.03;
    const own = rng.range(-0.08, 0.06);
    const deep = 0.75 * clamp(1 - c.y / 0.62);
    const of: Crown = { x: c.x, y: c.y - 0.02, rx: c.r * 1.15, ry: c.r * 0.95 };
    const put = (u: number, v: number, k: number, dark: number, dz: number): void => {
      const rx = c.r * k;
      const ry = rx * 0.76;
      clumps.push({ x: clamp(c.x + u * c.r, -half + rx * 1.2, half - rx * 1.2), y: Math.min(c.y + v * c.r, 0.985 - ry * 1.3), z: z + dz, rx, ry, deep: deep + dark, leaf: 0.014, hang: 0, tone: own, of, turn: [0.45, 0.62] });
    };
    put(0.1, -0.35, 0.95, 0.6, 0);
    put(0, 0.05, 0.86, 0.15, 0.004);
    for (let k = 0; k < 4; k++) {
      const a = rng.range(-0.35, Math.PI + 0.35);
      put(Math.cos(a) * 0.66, Math.sin(a) * 0.5 + 0.05, rng.range(0.34, 0.54), 0.1, 0.006 + 0.001 * k);
    }
  });
  return { clumps, limbs, crown: { x: 0, y: 0.55, rx: half, ry: 0.5 } };
}

/** Ferns: a rosette or two of long arching fronds with their own dark between them, each a lance of leaflets drawing in to its tip, light along the top of it and dark under. */
function ferns(variant: number, rng: Random): TreePlan {
  const half = STAND_ASPECT.ferns / 2;
  const strokes: Stroke[] = [];
  const plants = variant % 2 ? [-0.46, 0.4] : [0];
  plants.forEach((u, p) => {
    const x0 = (u + rng.range(-0.03, 0.03)) * half;
    const size = (variant % 2 ? [0.74, 0.88] : [1])[p]!;
    const reach = Math.min(half - Math.abs(x0) - 0.02, 1.08 * size);
    for (let k = 0; k < 7; k++) strokes.push({ x: x0 + rng.range(-0.22, 0.22) * size, y: 0.11 * size, hl: 0.16 * size, hw: 0.075 * size, turn: rng.range(-0.4, 0.4), nx: 0, ny: -0.8, tone: 0.2, z: -0.8 });
    const sides = [0.12, -0.22, 0.42, -0.52, 0.7, -0.78, 0.95, -0.98, 0.3, -0.36];
    sides.forEach((at0, k) => {
      const side = at0 + rng.range(-0.05, 0.05);
      const back = k < 3;
      const across = side * reach;
      // The last two point this way, and are seen short.
      const high = size * (k > 7 ? 0.5 : back ? 0.95 : 1.02 - 0.66 * Math.abs(side)) * rng.range(0.88, 1);
      const tone = (back ? 0.3 : k % 2 ? 0.4 : 0.6) + rng.range(-0.04, 0.05);
      const z = (back ? -0.4 : 0) + 0.03 * k;
      // Up steeply out of the middle, and over.
      const at = (t: number): readonly [number, number] => [x0 + across * (0.25 * t + 0.75 * t * t), 0.03 + high * (1 - (1 - t) ** 1.7) * (1 - 0.36 * Math.abs(side) * t * t)];
      const steps = 15;
      for (let i = 3; i < steps; i++) {
        const t = i / steps;
        const [x, y] = at(t);
        const [ax, ay] = at(t + 0.03);
        const turn = Math.atan2(ay - y, ax - x);
        const leaf = 0.105 * size * Math.sin(Math.PI * Math.min(t ** 0.85, 0.96)) ** 0.9;
        for (const s of [-1, 1]) {
          const a = turn + s * 1.2;
          const above = Math.sin(a) > 0;
          strokes.push({ x: x + Math.cos(a) * leaf * 0.5, y: Math.max(y + Math.sin(a) * leaf * 0.5, 0.04), hl: leaf * 0.62, hw: 0.027 * size, turn: a, nx: 0.6 * side, ny: above ? 0.4 : -0.7, tone: Math.max(tone + (above ? 0.1 : -0.2), 0.2), z: z + 0.0005 * i + (above ? 0.0002 : 0) });
        }
      }
    });
  });
  return { clumps: [], limbs: [], strokes, crown: { x: 0, y: 0.4, rx: half, ry: 0.6 } };
}

/** A willow on a river's bank: a short leaning trunk, boughs that rise and arch over, and from them the leaves in long hanging curtains, light where they turn over the top and dark within. */
function willow(rng: Random): TreePlan {
  const half = STAND_ASPECT.willow / 2;
  const clumps: Clump[] = [];
  const strokes: Stroke[] = [];
  const wood = -0.2;
  const limbs: Limb[] = [
    { x0: -0.05, y0: 0.008, w0: 0.042, x1: 0.0, y1: 0.34, w1: 0.028, bow: 0.03, z: wood },
    { x0: 0, y0: 0.32, w0: 0.026, x1: -0.2, y1: 0.7, w1: 0.009, bow: 0.05, z: wood },
    { x0: 0, y0: 0.32, w0: 0.024, x1: 0.22, y1: 0.68, w1: 0.009, bow: -0.05, z: wood },
    { x0: 0, y0: 0.33, w0: 0.02, x1: 0.02, y1: 0.8, w1: 0.008, bow: 0.02, z: wood },
  ];
  const n = 27;
  for (let i = 0; i < n; i++) {
    const back = i % 3 === 1;
    const u = clamp((i / (n - 1)) * 2 - 1 + rng.range(-0.05, 0.05), -0.95, 0.95);
    const x = u * half * 0.88;
    // Its boughs arch over at a few heights, so its top is in steps and its hem uneven.
    const top = 0.94 - 0.34 * Math.abs(u) ** 1.8 - rng.range(0, 0.13) - (back ? 0 : 0.04);
    const hem = back ? rng.range(0.24, 0.36) : Math.min(rng.range(0.08, 0.5), top - 0.28);
    const w = rng.range(0.028, 0.046);
    const z = (back ? -0.55 : 0.1) + 0.012 * ((i * 11) % n);
    const of: Crown = { x: x * 0.92, y: top - 0.1, rx: w * 2.6, ry: 0.26 };
    const steps = 8;
    for (let j = 0; j < steps; j++) {
      const t = j / (steps - 1);
      const r = w * (j === 0 ? 1.5 : 1.1 - 0.55 * t);
      clumps.push({ x: clamp(x + u * 0.03 * Math.sin(t * 1.5) + rng.range(-0.008, 0.008), -half + r * 1.4, half - r * 1.4), y: mix(top - 0.03, hem + 0.05, t), z, rx: r, ry: ((top - hem) / steps) * 1.05, deep: (back ? 0.95 : 0.08) + 0.5 * t, leaf: 0.0075, hang: 1, tone: rng.range(-0.06, 0.06), of, turn: [0.45, 0.65] });
    }
    // Single withies before it and hanging lower than the rest.
    for (let k = 0; k < (back ? 3 : 9); k++) {
      const long = rng.range(0.05, 0.13);
      const y = k % 2 ? hem + rng.range(-0.05, 0.03) : mix(hem, top, rng.range(0.15, 0.75));
      strokes.push({ x: clamp(x + rng.range(-1.2, 1.2) * w, -half + 0.02, half - 0.02), y: Math.max(y, long + 0.02), hl: long, hw: 0.0038, turn: Math.PI / 2 + rng.range(-0.06, 0.06), nx: 0.4 * u + rng.range(-0.2, 0.2), ny: k % 2 ? -0.2 : 0.25, tone: rng.range(0.3, 0.62), z: z + 0.005 });
    }
  }
  return { clumps, limbs, strokes, crown: { x: 0, y: 0.6, rx: half, ry: 0.42 } };
}

export const STAND_PLANS: Record<WoodCard, (rng: Random, variant: number) => TreePlan> = {
  stand, cane: (rng, v) => cane(v, rng), sugiWall, caneWall, leafWall, ferns: (rng, v) => ferns(v, rng), willow,
};
